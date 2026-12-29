"""Create one member in private GoTrue. Requires a pre-authorized admin bearer, never the signing secret."""

from getpass import getpass
import sys
from uuid import UUID
import httpx


def create(client, admin, email, password):
    if not email or "@" not in email or len(password) < 12 or not admin:
        raise ValueError("invalid credentials")
    if (
        client.get("/auth/v1/settings").raise_for_status().json().get("disable_signup")
        is not True
    ):
        raise RuntimeError("check signup policy")
    headers = {"Authorization": "Bearer " + admin}
    url = "/auth/v1/admin/users"
    user = (
        client.post(
            url,
            headers=headers,
            json={
                "email": email,
                "password": password,
                "email_confirm": True,
                "role": "authenticated",
            },
        )
        .raise_for_status()
        .json()
    )
    uid = str(UUID(user["id"]))
    row = client.get(url + "/" + uid, headers=headers).raise_for_status().json()
    if (
        row.get("id") != uid
        or row.get("email", "").casefold() != email.casefold()
        or row.get("role") != "authenticated"
        or not row.get("email_confirmed_at")
    ):
        raise RuntimeError("account not verified")
    return uid


def main():
    if not sys.stdin.isatty():
        sys.exit("請在 Mac 本機終端機執行。")
    email = input("已確認的家人 Email：").strip()
    admin = getpass("此站的 GoTrue 管理權杖（非 JWT 簽章密鑰）：").strip()
    password = getpass("由本人設定密碼（至少 12 字）：")
    if password != getpass("再輸入一次密碼："):
        sys.exit("密碼不一致。")
    with httpx.Client(
        base_url="http://127.0.0.1:8082",
        trust_env=False,
        timeout=10,
        follow_redirects=False,
    ) as client:
        try:
            create(client, admin, email, password)
        except Exception:
            sys.exit("未確認建立成功；請先核對帳號清單，不要直接重送。")
    print("已建立並核對。請到 /fit-log/#family 首次登入。")


if __name__ == "__main__":
    main()
