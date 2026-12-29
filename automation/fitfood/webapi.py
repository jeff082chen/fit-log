"""Account-scoped Fit Log API. Single process, loopback, same-origin reverse proxy."""

import base64, hashlib, io, json, os, secrets, subprocess, sys, time, uuid, threading, sqlite3, datetime as dt, zoneinfo, tempfile
from pathlib import Path
from PIL import Image, ImageOps
import food
import inbody
from starlette.responses import FileResponse

TZ = zoneinfo.ZoneInfo("Asia/Taipei")
MEALS = ["早餐", "午餐", "晚餐", "點心", "飲料", "宵夜"]


class Reject(Exception):
    pass


def require(ok, msg="資料格式不符，請重新輸入"):
    if not ok:
        raise Reject(msg)


def today():
    return dt.datetime.now(TZ).date().isoformat()


def daycheck(day):
    require(
        dt.date.fromisoformat(day).isoformat() == day and day <= today(), "請核對日期"
    )


def read(day):
    return food.request("read", day)["logs"]


def find(rows, rid):
    require(type(rid) == int and rid > 0)
    hit = next((r for r in rows if r["id"] == rid), None)
    require(hit, "找不到該筆紀錄，請同步後再試")
    return hit


pending = {}


def prune():
    for k, (exp, *_) in list(pending.items()):
        if exp < time.monotonic():
            pending.pop(k, None)


def validate(row):
    require(isinstance(row, dict) and row and not set(row) - food.fields)
    for k, v in row.items():
        if k in food.nums:
            require(
                (v is None and k != "kcal")
                or type(v) in (int, float)
                and 0 <= v <= 1000000
            )
        elif k == "extra":
            require(
                isinstance(v, dict)
                and all(type(x) in (str, int, float) for x in v.values())
            )
        else:
            require(
                (v is None and k not in ("item", "source"))
                or isinstance(v, str)
                and 0 < len(v.strip()) <= 1500
            )
    if "source" in row:
        require(row["source"] in ("估算", "標示", "官方"))
    require(row.get("meal") in MEALS + [None])
    if row.get("time"):
        dt.time.fromisoformat(row["time"])


def scaled(old, changes, ratio):
    # The model identifies the portion; never re-estimate known values for a uniform portion.
    require(type(ratio) in (int, float) and 0 <= ratio <= 40 and ratio != 1)
    require(changes.get("amount") and changes["amount"] != old.get("amount"))
    result = dict(changes)
    for k in food.nums:
        if old.get(k) is not None:
            result[k] = round(old[k] * ratio, 2)
    extra = {**(old.get("extra") or {}), **changes.get("extra", {})}
    for k, v in (old.get("extra") or {}).items():
        if type(v) in (int, float) and k.endswith(("_g", "_mg", "_mcg", "_ug", "_µg")):
            extra[k] = round(v * ratio, 2)
    if extra:
        result["extra"] = extra
    validate(result)
    return result


def process(ask, plan, key, target=None):
    prune()
    action = plan["action"]
    msg = plan["message"]
    require(isinstance(msg, str) and len(msg) <= 8000)
    if action == "answer":
        return dict(action="answer", message=msg)
    require(ask["mode"] != "query", "這是唯讀查詢，未寫入")
    if ask["mode"] == "adjust":
        require(
            action in ("edit", "batch_edit"), "更正模式不會新增或刪除，請核對日期與品項"
        )
    day = plan["day"]
    daycheck(day)
    rows = plan.get("rows") or []
    require(isinstance(rows, list) and len(rows) <= 40)
    for row in rows:
        validate(row)
    current = read(day)
    if action == "batch_edit":
        require(
            ask["mode"] in ("log", "adjust") and not ask.get("record_id") and not rows
        )
        require(
            ask.get("batch_preview") is True or ask["mode"] == "adjust",
            "請更新頁面後再預覽多筆更正",
        )
        require(day == ask["day"] and not plan.get("record_id"), "請選擇要更正的日期")
        edits = plan.get("edits")
        require(isinstance(edits, list) and 2 <= len(edits) <= 40)
        require(isinstance(target, list) and len(target) == len(edits))
        originals, patches, preview = [], [], []
        for e, seen in zip(edits, target):
            require(
                isinstance(e, dict) and set(e) - {"ratio"} == {"record_id", "changes"}
            )
            old = find(current, e["record_id"])
            require(
                old == seen and old not in originals, "原紀錄重複或已變動，請重新核對"
            )
            require(
                not ask.get("meal") or old.get("meal") == ask["meal"],
                "餐別不符，請重新核對",
            )
            patch = e["changes"]
            validate(patch)
            if "ratio" in e:
                patch = scaled(old, patch, e["ratio"])
            after = {**old, **patch}
            require(after != old, "請只列出有變更的品項")
            originals.append(old)
            patches.append(patch)
            preview.append(dict(before=old, after=after))
        token = secrets.token_urlsafe(32)
        pending[food.account.get(), token] = (
            time.monotonic() + 600,
            originals,
            patches,
        )
        return dict(action=action, day=day, message=msg, token=token, edits=preview)
    if action == "add":
        require(
            ask["mode"] == "log" and not target and not ask.get("record_id") and rows
        )
        for row in rows:
            if ask.get("meal"):
                row["meal"] = ask["meal"]
            require(
                all(row.get(x) for x in ("item", "amount", "source"))
                and row.get("kcal") is not None
            )
        # Identical food in the same meal needs manual review instead of a second automatic insert.
        require(
            not any(
                r["item"].strip() == x["item"].strip()
                and r.get("meal") == x.get("meal")
                and r.get("amount") == x.get("amount")
                for r in rows
                for x in current
            ),
            "同餐已有相同品項及份量，請核對；確定要再記一次請手動新增",
        )
        ids = food.request("add", day, rows=rows, request_key=key)["affected_ids"]
        require(len(ids) == len(rows), "請求可能已處理，請重新同步核對")
        fresh = read(day)
        saved = [find(fresh, i) for i in ids]
        require(
            all(matches(x, y) for x, y in zip(saved, rows)),
            "入帳結果需要確認，請先同步，不要重送",
        )
        # The model wrote its explanation before the INSERT. Only the verified
        # ledger may report the outcome; retain estimates on each saved row.
        return dict(
            action="saved",
            message=f"已新增 {len(saved)} 筆，已回讀核對。",
            day=day,
            rows=saved,
        )
    require(action in ("edit", "delete") and len(rows) == int(action == "edit"))
    old = find(current, plan["record_id"])
    if ask["mode"] == "adjust":
        require(
            day == ask["day"]
            and (not ask.get("meal") or old.get("meal") == ask["meal"])
        )
    if target or ask.get("record_id"):
        require(target == old, "指定紀錄已變更或不符，請重新查詢")
    if action == "edit" and "ratio" in plan:
        rows = [scaled(old, rows[0], plan["ratio"])]
    after = {**old, **rows[0]} if rows else None
    require(after != old, "內容沒有變更")
    token = secrets.token_urlsafe(32)
    pending[food.account.get(), token] = (time.monotonic() + 600, old, rows)
    return dict(
        action=action, message=msg, token=token, before=old, after=after, day=day
    )


def matches(saved, values):
    return all(
        saved.get(k) == v
        or (
            k == "time"
            and v
            and saved.get(k)
            and dt.time.fromisoformat(saved[k]) == dt.time.fromisoformat(v)
        )
        for k, v in values.items()
    )


def confirm(token):
    prune()
    token = (food.account.get(), token)
    require(token in pending, "確認已失效，請重新查詢")
    _, old, rows = pending.pop(token)
    if isinstance(old, list):
        day = old[0]["date"]
        ids = food.edit_many(day, old, rows)
        require(
            set(ids) == {r["id"] for r in old}, "原紀錄已變動，整批未套用，請重新同步"
        )
        fresh = read(day)
        saved = [find(fresh, r["id"]) for r in old]
        require(
            all(matches(r, patch) for r, patch in zip(saved, rows)),
            "請同步核對結果，不要重送",
        )
        return dict(
            action="saved", message=f"已修改 {len(rows)} 筆", day=day, rows=saved
        )
    day = old["date"]
    rid = old["id"]
    action = "edit" if rows else "delete"
    ids = food.request(action, day, rows=rows, record_id=rid, expected=old)[
        "affected_ids"
    ]
    require(ids == [rid], "資料已變動，未套用，請重新同步")
    fresh = read(day)
    if rows:
        require(matches(find(fresh, rid), rows[0]), "修改結果需重新確認")
    else:
        require(not any(x["id"] == rid for x in fresh), "刪除結果需重新確認")
    return dict(
        action="saved",
        message="已修改" if rows else "已刪除",
        day=day,
        rows=[find(fresh, rid)] if rows else [],
    )


import httpx, uvicorn, asyncio
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Route

HERE = Path(__file__).resolve().parent
PROFILE = Path.home() / ".hermes/profiles/nutrition"
BASE = "/api/nutrition/"
ORIGINS = set(os.environ.get("FIT_ORIGINS", "http://127.0.0.1:8082").split(","))
STATE = Path.home() / ".local/share/webmaster/fit-api-state"
lock = threading.Lock()
cache = {}
health_until = 0


def clean(s):
    try:
        require(isinstance(s, str) and len(s) <= 3200000)
        im = Image.open(
            io.BytesIO(base64.b64decode(s, validate=True)),
            formats=["JPEG", "PNG", "WEBP"],
        )
        require(im.width * im.height <= 6000000)
        im = ImageOps.exif_transpose(im).convert("RGB")
        im.thumbnail((1600, 1600))
        im.info.clear()
        buf = io.BytesIO()
        im.save(buf, format="JPEG", quality=89)
        return base64.b64encode(buf.getvalue()).decode()
    except Exception:
        raise Reject("圖片無效或過大，請換一張照片") from None


def worker(data):
    with tempfile.TemporaryDirectory() as tmp:
        env = dict(
            os.environ,
            HERMES_HOME=str(PROFILE),
            TMPDIR=tmp,
            PYTHONDONTWRITEBYTECODE="1",
        )
        p = subprocess.run(
            [sys.executable, str(HERE / "webworker.py")],
            input=json.dumps({**data, "_verified_account": food.account.get()}),
            text=True,
            capture_output=True,
            env=env,
            cwd=tmp,
            timeout=330,
        )
        if p.returncode:
            raise RuntimeError("worker")
        return json.loads(p.stdout.rsplit("FITRESULT:", 1)[1])


def ready():
    global health_until
    if health_until < time.monotonic():
        if (
            not (PROFILE / "skills/fit-log-food/SKILL.md").is_file()
            or not worker({"probe": True})["ready"]
        ):
            raise RuntimeError("profile")
        health_until = time.monotonic() + 90
    return {"version": 1, "available": True, "selection": True}


def owner(auth):
    if not auth.startswith("Bearer ") or len(auth) > 8192:
        return False
    res = httpx.get(
        "http://127.0.0.1:8082/auth/v1/user",
        headers={"Authorization": auth},
        timeout=4,
        trust_env=False,
    )
    if res.status_code != 200:
        return None
    uid = str(uuid.UUID(res.json()["id"]))
    with food.scope(uid):
        return uid if food.run("SELECT user_id FROM public.settings") == uid else None


def ask(data, key):
    mode = data["mode"]
    require(mode in ("log", "manage", "query", "adjust"))
    day = data["day"]
    daycheck(day)
    meal = data.get("meal")
    require(meal in MEALS + [None])
    text = data.get("text", "").strip()
    images = data.get("images", [])
    require(
        isinstance(images, list)
        and len(images) <= 4
        and (text or images)
        and len(text) <= 3000
    )
    rid = data.get("record_id")
    target = None
    if rid is not None:
        require(mode in ("manage", "query"))
        target = find(read(day), rid)
    targets = []
    if "record_ids" in data:
        ids = data["record_ids"]
        require(rid is None and mode in ("query", "adjust"), "勾選後只能查詢或預覽更正")
        require(isinstance(ids, list) and 1 <= len(ids) <= 40, "一次請勾選 1–40 筆")
        require(
            all(type(i) is int and i > 0 for i in ids) and len(set(ids)) == len(ids)
        )
        ledger = read(day)
        targets = [find(ledger, i) for i in ids]
        require(not meal or all(x.get("meal") == meal for x in targets), "請核對餐別")
    request = dict(
        targets=targets,
        mode=mode,
        day=day,
        meal=meal,
        text=text,
        record_id=rid,
        target=target,
        today=today(),
        images=[clean(s) for s in images],
    )
    result = worker(request)
    request["batch_preview"] = data.get("batch_preview") is True
    plan = result["plan"]
    # Resolve the model's proposal against the original server-side selection,
    # never against client-supplied food values or worker-supplied history.
    if targets:
        action = plan["action"]
        require(action in ("answer", "edit", "batch_edit"))
        if action != "answer":
            require(mode == "adjust" and plan["day"] == day)
            if action == "batch_edit":
                edits = plan.get("edits")
                require(isinstance(edits, list) and 2 <= len(edits) <= len(targets))
                target = [find(targets, e["record_id"]) for e in edits]
            else:
                target = find(targets, plan["record_id"])
        return process(request, plan, key, target)
    if plan["action"] == "batch_edit":
        require(not target)
        target = result.get("originals")
    if plan["action"] in ("edit", "delete") and not target:
        target = result.get("original")
        require(target, "尚未查到原始紀錄，請選取要修改的品項")
    return process(request, plan, key, target)


def submit(path, data):
    request_id = uuid.UUID(data["key"])
    key = (
        str(uuid.uuid5(uuid.UUID(food.account.get()), str(request_id)))
        if food.account.get()
        else str(request_id)
    )
    now = time.time()
    if not lock.acquire(blocking=False):
        raise Reject("正在處理另一則請求，請稍後再試")
    try:
        for k in list(cache):
            if cache[k][0] < now:
                del cache[k]
        digest = hashlib.sha256(
            (path + json.dumps(data, sort_keys=True)).encode()
        ).digest()
        if key in cache:
            _, prior, res = cache[key]
            require(prior == digest, "請勿重複使用請求編號")
            return res
        STATE.mkdir(exist_ok=True, mode=0o700)
        with sqlite3.connect(STATE / "requests.db") as db:
            db.execute("create table if not exists seen(id text primary key, ts real)")
            db.execute("delete from seen where ts<?", (now - 86400 * 30,))
            require(
                db.execute(
                    "insert or ignore into seen values(?,?)", (key, now)
                ).rowcount
                == 1,
                "此請求已受理，請先同步核對，勿再次送出",
            )
        res = confirm(data["token"]) if path == "confirm" else ask(data, key)
        cache[key] = (time.time() + 600, digest, res)
        return res
    finally:
        lock.release()


def response(status, **kwargs):
    return JSONResponse(
        kwargs,
        status_code=status,
        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
    )


def garmin_action(uid, data):
    # Same interpreter for web enrollment and the scheduled reader, same lock.
    runtime = Path.home() / ".local/share/webmaster"
    result = subprocess.run(
        [
            str(runtime / "envs/garmin/bin/python"),
            "-B",
            str(runtime / "garmin-runtime/garmin_local.py"),
            "--web",
        ],
        input=json.dumps([uid, data]),
        text=True,
        capture_output=True,
        timeout=145,
    )
    if result.returncode:
        raise Reject("無法確認 Garmin 設定，請核對金鑰與帳號")
    status = json.loads(result.stdout)
    return {k: status[k] for k in ("enabled", "failed", "last_ok")}


async def endpoint(req):
    try:
        if req.headers.get("origin") not in ORIGINS and (
            req.method == "POST" or "origin" in req.headers
        ):
            return response(403)
        uid = await asyncio.to_thread(owner, req.headers.get("authorization", ""))
        if not uid:
            return response(401)
        device = req.url.path == BASE + "garmin"
        if req.method == "GET":
            if device:
                return response(
                    200, **await asyncio.to_thread(garmin_action, uid, None)
                )
            return response(200, **await asyncio.to_thread(ready))
        if req.headers.get("content-type") != "application/json":
            return response(415)
        raw = bytearray()
        async for part in req.stream():
            if len(raw) + len(part) > (4096 if device else 13000000):
                return response(413)
            raw.extend(part)
        data = json.loads(raw)
        require(isinstance(data, dict))
        if device:
            return response(200, **await asyncio.to_thread(garmin_action, uid, data))
        with food.scope(uid):
            res = await asyncio.to_thread(submit, req.url.path.split("/")[-1], data)
        return response(200, **res)
    except Reject as e:
        return response(409, error=str(e))
    except (KeyError, TypeError, ValueError, AttributeError):
        return response(422, error="無法確認資料格式，請核對紀錄後再試")
    except Exception:
        return response(503, error="暫時無法確認結果，請先同步核對，勿直接重送")


async def body_api(req):
    return await inbody.endpoint(req, owner, ORIGINS)


async def shortcut(req):
    return FileResponse(
        Path(__file__).with_name("fitlog.shortcut"),
        filename="Fit Log InBody.shortcut",
        media_type="application/octet-stream",
        headers={"Cache-Control": "no-store"},
    )


app = Starlette(
    routes=[
        Route(BASE + "inbody", body_api, methods=["GET", "POST"]),
        Route(BASE + "inbody/share", body_api, methods=["POST"]),
        Route(BASE + "inbody/shortcut", shortcut, methods=["GET"]),
        Route(BASE + "garmin", endpoint, methods=["GET", "POST"]),
        Route(BASE + "capabilities", endpoint, methods=["GET"]),
        Route(BASE + "ask", endpoint, methods=["POST"]),
        Route(BASE + "confirm", endpoint, methods=["POST"]),
    ]
)
if __name__ == "__main__":
    os.umask(0o077)
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=18762,
        access_log=False,
        proxy_headers=False,
        log_level="warning",
        limit_concurrency=12,
    )
