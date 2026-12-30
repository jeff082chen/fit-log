"""Local operator only. Never import from the website, worker, or a scheduled job."""

from getpass import getpass, GetPassWarning
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import time
from uuid import UUID
import warnings

import httpx
import jwt
from dotenv import dotenv_values

ORIGIN = "http://127.0.0.1:8082"
CONFIG = Path.home() / ".local/share/webmaster/stage/.env"
USERS = "/auth/v1/admin/users"
UNCERTAIN = "無法確認是否已建立；請先查詢帳號，不要直接重送。"


class Stop(Exception):
    """Only fixed, safe diagnostics may reach the operator."""


def local_key(path):
    try:
        with os.fdopen(
            os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), encoding="utf-8"
        ) as stream:
            info = os.fstat(stream.fileno())
            if (
                not stat.S_ISREG(info.st_mode)
                or info.st_uid != os.getuid()
                or info.st_mode & 0o077
            ):
                raise Stop("設定檔須由目前 Mac 使用者持有，且僅限本人讀寫。")
            key = dotenv_values(stream=stream, interpolate=False).get("fitjwt")
    except OSError:
        raise Stop(
            "無法讀取本機 Fit Log 部署設定，請用站台管理者的 Mac 帳號執行。"
        ) from None
    if not key or len(key.encode()) < 32:
        raise Stop("本機 Fit Log 部署設定不完整。")
    return key


def authorization(key):
    # GoTrue's admin API needs a service role. No token is returned to the operator.
    now = int(time.time())
    token = jwt.encode(
        {"role": "service_role", "aud": "authenticated", "iat": now, "exp": now + 45},
        key,
        algorithm="HS256",
    )
    return {"Authorization": "Bearer " + token}


def policy(client):
    if (
        client.base_url not in (httpx.URL(ORIGIN), httpx.URL(ORIGIN + "/"))
        or client.follow_redirects
    ):
        raise Stop("只允許本機 Fit Log，禁止轉址。")
    if (
        client.get("/auth/v1/settings").raise_for_status().json().get("disable_signup")
        is not True
    ):
        raise Stop("公開註冊未關閉，已停止。")


def check(client, key):
    policy(client)
    result = client.get(
        USERS, params={"page": 1, "per_page": 1}, headers=authorization(key)
    )
    if result.status_code != 200 or not result.json().get("users"):
        raise Stop("本機管理授權或站台初始化檢查失敗，未建立帳號。")


def validate(email, password):
    if len(email) > 254 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise Stop("請確認 Email 格式。")
    if len(password) < 12 or len(password.encode()) > 72 or not password.strip():
        raise Stop("密碼至少 12 字，UTF-8 編碼不得超過 72 bytes。")


def create(client, key, email, password):
    validate(email, password)
    policy(client)
    headers = authorization(key)
    try:
        result = client.post(
            USERS,
            headers=headers,
            json={
                "email": email,
                "password": password,
                "email_confirm": True,
                "role": "authenticated",
            },
        )
        if result.status_code in (401, 403):
            raise Stop("本機 GoTrue 管理授權失敗，未建立帳號。請執行 --check。")
        if result.status_code in (400, 409, 422):
            reason = result.json().get("error_code")
            if reason in ("email_exists", "user_already_exists"):
                raise Stop("此信箱已註冊，未修改原帳號或密碼。")
            if reason == "weak_password":
                raise Stop("密碼未符合站台要求。")
            raise Stop("GoTrue 拒絕開帳，請核對信箱是否已使用、格式及密碼規則。")
        uid = str(UUID(result.raise_for_status().json()["id"]))
        row = client.get(USERS + "/" + uid, headers=headers).raise_for_status().json()
        if (
            row.get("id") != uid
            or row.get("email", "").casefold() != email.casefold()
            or row.get("role") != "authenticated"
            or not row.get("email_confirmed_at")
            or row.get("is_super_admin")
        ):
            raise Stop(UNCERTAIN)
        return uid
    except Stop:
        raise
    except Exception:
        raise Stop(UNCERTAIN) from None


def deployment():
    # Pin Docker to the local Mac; do not honor a remote development context.
    docker = [
        "/usr/local/bin/docker",
        "--host",
        "unix://" + str(Path.home() / ".docker/run/docker.sock"),
    ]

    port = subprocess.run(
        [*docker, "port", "webmaster-fitweb-1", "80/tcp"],
        text=True,
        capture_output=True,
        check=True,
        timeout=10,
    ).stdout.strip()
    if port != "127.0.0.1:8082":
        raise Stop("Fit Log 本機連接埠不符，已停止。")
    return docker


def household(docker, uid=None):
    query = """begin read only;
        select (select count(*) from biweekly.primary_owner b join auth.users u on u.id=b.user_id)=1
        and to_regprocedure('public.fit_is_family()') is not null
        and exists(select 1 from pg_policies where schemaname='public' and tablename='sessions' and policyname='primary_only' and permissive='RESTRICTIVE');"""
    if uid is not None:
        member = UUID(uid)
        query += f"""select exists(select 1 from auth.users where id='{member}' and role='authenticated' and email_confirmed_at is not null)
            and exists(select 1 from auth.identities where user_id='{member}' and provider='email');
            set local role authenticated;set local request.jwt.claim.sub='{member}';select public.fit_is_family();"""
    result = subprocess.run(
        [
            *docker,
            "exec",
            "-i",
            "webmaster-fitdb-1",
            "psql",
            "-XAtq",
            "-v",
            "ON_ERROR_STOP=1",
            "-U",
            "postgres",
            "-d",
            "postgres",
        ],
        input=query + "commit;",
        text=True,
        capture_output=True,
        timeout=10,
    )
    if result.returncode or result.stdout.splitlines() != (
        ["t", "t", "t"] if uid else ["t"]
    ):
        raise Stop(UNCERTAIN if uid else "站台家人版或主帳號檢查失敗，未建立帳號。")


def main():
    if sys.argv[1:] not in ([], ["--check"]):
        raise Stop("僅接受 --check，不要用命令列傳入帳密。")
    dry = bool(sys.argv[1:])
    if not dry and not sys.stdin.isatty():
        raise Stop("請在 Mac 本機終端機執行。")
    warnings.simplefilter("error", GetPassWarning)
    docker = deployment()
    household(docker)
    key = local_key(CONFIG)
    with httpx.Client(
        base_url=ORIGIN, trust_env=False, timeout=10, follow_redirects=False
    ) as client:
        check(client, key)
        if dry:
            print("本機 GoTrue 管理授權正常，公開註冊已關閉。未寫入。")
            return
        print("僅為已同意且信箱歸屬已確認的家人開帳；不另寄驗證信。")
        email = input("家人 Email：").strip()
        password = getpass("由本人設定新密碼（至少 12 字）：")
        validate(email, password)
        if password != getpass("再輸入一次密碼："):
            raise Stop("密碼不一致，未送出。")
        uid = create(client, key, email, password)
        try:
            household(docker, uid)
        except Exception:
            raise Stop(
                "已建立帳號，但家人權限未完成核對；請勿重建，請管理者檢查。"
            ) from None
    print("已建立並核對。請到 /fit-log/#family 首次登入。")


if __name__ == "__main__":
    try:
        main()
    except Stop as exc:
        sys.exit(str(exc))
    except (KeyboardInterrupt, EOFError):
        sys.exit("已中止；若已送出請先查詢帳號。")
    except Exception:
        sys.exit("請確認本機 Fit Log 服務、部署設定與執行環境；若已送出請先查詢帳號。")
