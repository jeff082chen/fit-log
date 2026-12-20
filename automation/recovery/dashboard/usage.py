import sqlite3, json, datetime as dt, math, subprocess
from contextlib import closing
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = Path.home() / ".hermes"
HERE = Path(__file__).resolve().parent
TZ = dt.timezone(dt.timedelta(hours=8))
import os

HOST = os.getenv("USAGE_HTTPS_HOST", "")
TS = [
    "/opt/homebrew/bin/tailscale",
    "--socket=" + str(Path.home() / ".local/share/webmaster/tailscale/ts.sock"),
]
LABELS = {"default": "主智慧體", "webmaster": "Webmaster", "nutrition": "Nutrition"}
JOBS = json.loads(os.getenv("USAGE_JOB_LABELS", "{}"))


def local(t):
    return dt.datetime.fromtimestamp(t, TZ).strftime("%Y-%m-%d %H:%M")


def report():
    warnings = []
    rows = []
    profiles = ROOT / "profiles"
    try:
        names = {
            j["name"]: JOBS.get(j["id"], "其他排程")
            for j in json.loads((profiles / "webmaster/cron/jobs.json").read_text())[
                "jobs"
            ]
            if not j.get("no_agent")
        }
    except Exception:
        names = {}
        warnings.append("排程名稱無法讀取")

    def add(r, group, stamp, kind, run=None):
        tokens = [
            int(r.get(k + "_tokens") or 0)
            for k in ("input", "output", "cache_read", "cache_write")
        ]
        cost = r.get("estimated_cost_usd")
        provider = r.get("billing_provider") or r.get("provider") or "unknown"
        if (
            cost is None
            or not math.isfinite(cost)
            or r.get("cost_status") in ("unknown", "unavailable")
        ):
            cost = None
        if provider == "openai-codex" or r.get("cost_status") == "included":
            cost = None
        rows.append(
            dict(
                group=group,
                time=local(stamp),
                kind=kind,
                model=r["model"],
                provider=provider,
                tokens=tokens,
                usd=cost,
                calls=r.get("api_call_count"),
                run=run,
            )
        )

    for n, label in LABELS.items():
        home = ROOT if n == "default" else profiles / n
        try:
            with closing(
                sqlite3.connect(
                    (home / "state.db").as_uri() + "?mode=ro", uri=True, timeout=2
                )
            ) as db:
                db.row_factory = sqlite3.Row
                db.execute("pragma query_only=on")
                sql = """select s.source,case when s.source='cron' then s.title end as job_title,s.started_at,s.api_call_count as total_calls,u.model,u.billing_provider,u.api_call_count,u.input_tokens,u.output_tokens,u.cache_read_tokens,u.cache_write_tokens,u.estimated_cost_usd,u.cost_status,u.last_seen from sessions s left join session_model_usage u on s.id=u.session_id order by s.started_at"""
                for row in db.execute(sql):
                    r = dict(row)
                    cron = r["source"] == "cron"
                    start = r["started_at"]
                    if not cron and not r["model"]:
                        continue
                    group = (
                        next(
                            (
                                v
                                for k, v in names.items()
                                if (r["job_title"] or "").startswith(k + " · ")
                                or r["job_title"] == k
                            ),
                            "其他排程",
                        )
                        if cron
                        else label
                    )
                    if not r["model"] and not r["total_calls"]:
                        r.update(
                            estimated_cost_usd=0, api_call_count=0, model="未呼叫模型"
                        )
                    add(
                        r,
                        group,
                        start if cron else r["last_seen"] or start,
                        "排程" if cron else "對話",
                        start if cron else None,
                    )
        except Exception:
            warnings.append(label + " 紀錄不完整")
    try:
        with (profiles / "nutrition/fit-usage.jsonl").open() as stream:
            for line in stream:
                try:
                    r = json.loads(line)
                    stamp = dt.datetime.fromisoformat(
                        r["timestamp"].replace("Z", "+00:00")
                    ).timestamp()
                    if r.get("cost_status") == "unknown" and not any(
                        v for k, v in r.items() if k.endswith("_tokens")
                    ):
                        continue
                    add(r, "網站飲食辨識", stamp, "網站")
                except Exception:
                    warnings.append("有無法解析的網站紀錄")
    except OSError:
        warnings.append("網站紀錄無法讀取")
    return dict(
        rows=sorted(rows, key=lambda a: a["time"], reverse=True),
        warnings=list(set(warnings)),
        now=local(dt.datetime.now().timestamp()),
        groups=list(LABELS.values())
        + ["網站飲食辨識"]
        + list(dict.fromkeys(names.values())),
    )


def allowed(headers):
    if headers.get("Sec-Fetch-Site") == "cross-site":
        return False
    if headers.get("Host") == "127.0.0.1:18765" and not headers.get("X-Forwarded-For"):
        return True
    login = headers.get("Tailscale-User-Login")
    if not HOST or headers.get("Host") != HOST or not login:
        return False
    try:
        info = json.loads(
            subprocess.check_output(
                TS + ["status", "--json"], timeout=4, stderr=subprocess.DEVNULL
            )
        )
        return login == info["User"][str(info["Self"]["UserID"])]["LoginName"]
    except Exception:
        return False


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if not allowed(self.headers):
            return self.send_error(403)
        if self.path != "/":
            return self.send_error(404)
        try:
            data = json.dumps(report(), ensure_ascii=True, allow_nan=False).replace(
                "<", r"\u003c"
            )
            body = (
                (HERE / "index.html").read_text().replace("/*DATA*/null", data).encode()
            )
        except Exception:
            return self.send_error(503)
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        )
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 18765), Handler).serve_forever()
