"""Private InBody+ share sheet. No model, original image files, or user-selected URLs."""

import asyncio
import datetime as dt
import hashlib
import io
import json
import re
import secrets
import subprocess
import uuid
import zoneinfo
from pathlib import Path
from PIL import Image, ImageOps
from starlette.responses import JSONResponse, PlainTextResponse

DB = "webmaster-fitdb-1"
VISION = Path(__file__).with_name("vision")
KEY = re.compile(r"ib1_[a-f0-9]{64}")
TZ = zoneinfo.ZoneInfo("Asia/Taipei")
LIMIT = 10 * 1024 * 1024
BUSY = asyncio.Lock()


def call(action, *, uid=None, key=None, data=None, job=None):
    # Only the trusted web handler may supply a GoTrue-verified account.
    p = {"action": action}
    if uid:
        p["uid"] = str(uuid.UUID(uid))
    if key:
        if not KEY.fullmatch(key):
            raise ValueError()
        p["digest"] = hashlib.sha256(key.encode()).hexdigest()
    if job:
        p["job"] = str(uuid.UUID(job))
    if data:
        p["data"] = data
    # No credentials or unescaped text in argv, psql commands or error logs.
    raw = json.dumps(p, allow_nan=False).encode().hex()
    q = (
        "set statement_timeout='7s';set lock_timeout='3s';select inbody.request(convert_from(decode('"
        + raw
        + "','hex'),'UTF8')::jsonb);\n"
    )
    cp = subprocess.run(
        [
            "/usr/local/bin/docker",
            "exec",
            "-i",
            DB,
            "psql",
            "-XqAt",
            "-v",
            "ON_ERROR_STOP=1",
            "-U",
            "fit_inbody",
            "-d",
            "postgres",
        ],
        input=q,
        text=True,
        capture_output=True,
        timeout=12,
    )
    if cp.returncode:
        raise RuntimeError("storage unavailable")
    return json.loads(cp.stdout)


def issue(uid):
    k = "ib1_" + secrets.token_hex(32)
    if (
        call("issue", uid=uid, key=k)["status"] != "issued"
        or not call("check", key=k)["enabled"]
    ):
        raise RuntimeError()
    return k


def validate(item):
    d = dt.date.fromisoformat(item["date"])
    if not dt.date(2000, 1, 1) <= d <= dt.datetime.now(TZ).date():
        raise ValueError()
    w, m, f, s = (item[k] for k in ("weight", "smm", "body_fat_pct", "fit_score"))
    if not all(
        type(v) in (float, int) and 0 <= v <= 500 and round(v, 1) == v
        for v in (w, m, f)
    ):
        raise ValueError()
    if not (
        1 <= w
        and f < 100
        and 0 < m <= w * (1 - f / 100)
        and type(s) is int
        and 0 <= s <= 1000
    ):
        raise ValueError()
    return dict(date=d.isoformat(), weight=w, smm=m, body_fat_pct=f, fit_score=s)


DATES = re.compile(r"(?<!\d)(\d{4}/\d{1,2}/\d{1,2})(?!\d)")
PAIR = re.compile(r"^\s*(\d{1,4}(?:\.\d)?)\s*[>→›—–➜\-]+\s*(\d{1,4}(?:\.\d)?)(?=\s|$)")
LABELS = ["fitscore", "體重(kg)", "骨骼肌重(kg)", "體脂肪率(%)"]


class ImportProblem(ValueError):
    """Only fixed public messages: never include OCR, headers or image data."""


FIELDS = ("FitScore", "體重", "骨骼肌重", "體脂肪率")


def parse(lines, text):
    import unicodedata

    lines = [unicodedata.normalize("NFKC", x) for x in lines]
    tags = [x.replace(" ", "").lower() for x in lines]
    if not any("inbody+" in x for x in tags):
        raise ImportProblem("看不清 InBody+ 標誌，請分享完整四圖，不要裁切。")
    idx = [next((i for i, s in enumerate(tags) if k in s), -1) for k in LABELS]
    if -1 in idx:
        raise ImportProblem(
            f"讀不到「{FIELDS[idx.index(-1)]}」標題或單位。請用繁中、公斤的完整四圖。"
        )
    if min(idx) < 1 or sorted(set(idx)) != idx:
        raise ImportProblem(
            "圖表順序不符，請使用 FitScore、體重、骨骼肌重、體脂肪率四圖。"
        )
    dates = DATES.findall(" ".join(lines[: idx[0]]))
    if len(dates) != 2:
        raise ImportProblem("讀不到完整的起訖日期，請保留圖片上方的日期。")
    start, end = [dt.datetime.strptime(x, "%Y/%m/%d").date() for x in dates]
    if end < start:
        raise ValueError()

    def pairs(rows):
        return [m.groups() for s in rows if (m := PAIR.match(s))]

    headers = []
    for lo, hi in zip(idx, idx[1:] + [len(lines)]):
        choices = pairs(lines[lo + 1 : hi])
        if len(choices) != 1:
            raise ImportProblem(
                f"看不清「{FIELDS[len(headers)]}」的起訖數值。請傳原圖，或在身體頁手動輸入。"
            )
        headers.append(choices[0])
    a = values(end, headers)
    # Match both endpoints of each summary. Ignore graph extrema and the change badges.
    a["review"] = dates != DATES.findall(text) or headers != pairs(text.splitlines())
    return a


def values(end, headers):
    score, w, m, f = [z for _, z in headers]
    if not score.isdigit() or not all(
        re.fullmatch(r"\d{1,3}\.\d", z) for z in [w, m, f]
    ):
        raise ValueError()
    return validate(
        dict(
            date=end.isoformat(),
            weight=float(w),
            smm=float(m),
            body_fat_pct=float(f),
            fit_score=int(score),
        )
    )


def recognize(raw):
    if not raw:
        raise ImportProblem("沒有收到圖片，請從照片分享一張 InBody+ 四圖。")
    try:
        with Image.open(io.BytesIO(raw), formats=["PNG", "JPEG"]) as im:
            if (
                im.width * im.height > 12000000
                or max(im.size) > 6000
                or getattr(im, "n_frames", 1) != 1
            ):
                raise ImportProblem(
                    "圖片過大或含多張影像。請一次傳一張，最長邊不超過 6000 像素、總計不超過 1200 萬像素。"
                )
            pixels = ImageOps.exif_transpose(im).convert("RGB")
            if not (320 <= pixels.width and 1.6 < pixels.height / pixels.width < 4):
                raise ImportProblem(
                    "收到的圖片太小或比例不符，請傳完整直式四圖，不要裁切。"
                )
            pixels.info.clear()
            buf = io.BytesIO()
            pixels.save(buf, format="PNG")
    except ImportProblem:
        raise
    except (Image.DecompressionBombError, OSError, SyntaxError, ValueError):
        raise ImportProblem(
            "無法開啟圖片。請從照片分享 PNG 或 JPEG，或在身體頁直接選檔。"
        ) from None
    # Independent encodings; neither includes source metadata.

    def invoke(cmd, stream, timeout):
        cp = subprocess.run(
            cmd, input=stream.getvalue(), timeout=timeout, capture_output=True
        )
        if cp.returncode:
            raise RuntimeError("OCR unavailable")
        return cp.stdout.decode()

    unavailable = (OSError, RuntimeError, subprocess.TimeoutExpired)
    try:
        text = invoke(
            [
                "/opt/homebrew/bin/tesseract",
                "stdin",
                "stdout",
                "-l",
                "eng",
                "--psm",
                "11",
            ],
            buf,
            12,
        )
    except unavailable:
        text = ""

    def vision(image, timeout):
        jpg = io.BytesIO()
        image.save(jpg, format="JPEG", quality=97)
        return json.loads(invoke([str(VISION)], jpg, timeout))

    try:
        lines = vision(pixels, 28)
    except unavailable:
        if not text:
            raise
        try:
            return single_engine(text)
        except ValueError:
            raise ImportProblem("本機辨識暫時無法完成，請稍後再傳。") from None
    try:
        return parse(lines, text)
    except ValueError as original:
        # At some scales Vision merges the two endpoints across the arrow.
        # Re-read the pixels, never split a merged number or mix fields from passes.
        for height in (2048, 2560):
            if height == pixels.height:
                continue
            resized = pixels.resize(
                (round(pixels.width * height / pixels.height), height),
                Image.Resampling.LANCZOS,
            )
            try:
                return parse(vision(resized, 6), text) | {"review": True}
            except unavailable:
                break
            except ValueError:
                continue
        if isinstance(original, ImportProblem):
            raise
        raise ImportProblem(
            "起訖日期或數值未通過檢查。請核對量測日期及單位，或在身體頁手動輸入。"
        ) from None


def single_engine(text):
    # English OCR cannot read the Chinese labels. Offer a draft ONLY on a Vision outage.
    if (
        not re.search(r"InBody[+*]", text, re.I)
        or "FitScore" not in text
        or re.search("lb", text, re.I)
    ):
        raise ValueError()
    units = re.findall(r"\((kg|%)\)", text)
    dates = DATES.findall(text)
    pairs = [s for s in text.splitlines() if PAIR.match(s)]
    if units != ["kg", "kg", "%"] or len(pairs) != 4 or len(dates) != 2:
        raise ValueError()
    start, end = [dt.datetime.strptime(x, "%Y/%m/%d").date() for x in dates]
    if end < start:
        raise ValueError()
    return values(end, [PAIR.match(s).groups() for s in pairs]) | {"review": True}


NOTICES = {
    "saved": "已新增量測",
    "supplemented": "已補上 FitScore，原量測不變",
    "review": "待確認，請到 Fit Log → 身體量測核對",
    "discarded": "已略過",
    "duplicate": "已有相同量測，未重複新增",
    "full": "待確認已滿，請先整理後再傳",
    "stale": "這筆已處理，請重新整理",
    "unauthorized": "金鑰已失效",
    "revoked": "已停用捷徑",
}


async def endpoint(req, owner, origins):
    share = req.url.path.endswith("/share")

    def reply(code=200, message="", **data):
        headers = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}
        if share:
            return PlainTextResponse(message, status_code=code, headers=headers)
        return JSONResponse(
            dict(message=message, **data), status_code=code, headers=headers
        )

    async def read(limit):
        raw = bytearray()
        async for chunk in req.stream():
            if len(raw) + len(chunk) > limit:
                raise OverflowError()
            raw.extend(chunk)
        return raw

    try:
        origin = req.headers.get("origin")
        if (
            origin is not None or (not share and req.method == "POST")
        ) and origin not in origins:
            return reply(403, "來源不符")
        uid = key = item = None
        if share:
            key = req.headers.get("x-fit-key", "").strip()
            if (
                not KEY.fullmatch(key)
                or not (await asyncio.to_thread(call, "check", key=key))["enabled"]
            ):
                return reply(401, "請檢查捷徑金鑰")
        else:
            uid = await asyncio.to_thread(owner, req.headers.get("authorization", ""))
            if not uid:
                return reply(401, "請重新登入")
        if req.method == "GET":
            return reply(**await asyncio.to_thread(call, "status", uid=uid))
        if (
            not share
            and req.headers.get("content-type", "").split(";")[0] == "application/json"
        ):
            body = json.loads(await read(4096))
            action = body["action"]
            if action == "issue":
                return reply(key=await asyncio.to_thread(issue, uid), status="issued")
            if action == "revoke":
                res = await asyncio.to_thread(call, action, uid=uid)
            elif action in ("accept", "discard"):
                if action == "accept":
                    item = validate(body["item"])
                res = await asyncio.to_thread(
                    call, action, uid=uid, job=str(uuid.UUID(body["job"])), data=item
                )
            else:
                raise ValueError()
        else:
            if BUSY.locked():
                return reply(429, "正在辨識其他圖片，請稍後再傳")
            async with BUSY:
                raw = await asyncio.wait_for(read(LIMIT), timeout=18)
                item = await asyncio.to_thread(recognize, raw)
                res = await asyncio.to_thread(
                    call, "submit", uid=uid, key=key, data=item
                )
        status = res["status"]
        msg = NOTICES[status]
        if item and status in ("saved", "duplicate", "supplemented", "review"):
            msg += f"\n{item['date']} · 體重 {item['weight']} kg · 骨骼肌 {item['smm']} kg · 體脂 {item['body_fat_pct']}% · FitScore {item['fit_score']}"
        return reply(
            {"unauthorized": 401, "stale": 409, "full": 409}.get(status, 200),
            msg,
            status=status,
        )
    except ImportProblem as error:
        return reply(422, str(error))
    except OverflowError:
        return reply(413, "圖片限 10 MB 以內")
    except (KeyError, TypeError, ValueError, AttributeError):
        return reply(
            422,
            "請核對日期與數值，或改用完整的 InBody+ 四圖分享圖片（公斤、PNG 或 JPEG）",
        )
    except Exception:
        return reply(503, "未能確認結果，請先到身體量測核對紀錄與分數")
