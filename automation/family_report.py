"""Household reports: one scoped database read and one stateless model call per phase."""

import fcntl, json, os, sys, time
from datetime import date, timedelta, datetime, timezone
from pathlib import Path
from uuid import UUID
import biweekly as b
from render import config, load

ROLE = "fit_family_report"
PROFILE = Path.home() / ".hermes/profiles" / config["profile"]
RUN = Path.home() / ".local/share/webmaster/family-state"


def scoped(uid, query):
    return b.sql(f"set fit.account='{UUID(uid)}';\n" + query, ROLE)


def queue():
    return b.sql("select * from household.queue();", ROLE).splitlines()


def task(uid):
    return json.loads(scoped(uid, "select household.task();") or "null")


def snapshot(uid, ctx):
    m = date.fromisoformat(ctx["period"])
    dates = b.window(m)
    bounds = f"date between date '{dates[0]}' and date '{m + timedelta(days=13)}'"
    queries = {
        "settings": "select height_cm,nutrition_targets from public.settings",
        "body": f"select date,weight,smm,body_fat_pct from public.body_metrics where {bounds} order by date,weight,smm,body_fat_pct",
        "food": f"select date,meal,item,source,{','.join(b.NUTRIENTS)} from public.food_logs where {bounds} order by date,id",
        "gaps": f"select distinct date from public.food_gaps where {bounds} order by date",
        "watch": f"select date,day_ok,{','.join(b.DAY + b.NIGHT)} from garmin.daily where {bounds} order by date",
    }
    q = "".join(
        f"select coalesce(jsonb_agg(to_jsonb(x)),'[]') from ({v}) x;\n"
        for v in queries.values()
    )
    out = scoped(
        uid, "begin isolation level repeatable read read only;\n" + q + "commit;"
    )
    data = dict(zip(queries, map(json.loads, out.splitlines()), strict=True))
    (settings,) = data.pop("settings")
    periods = [
        b.summarize(d, data, settings["nutrition_targets"] or {}, settings["height_cm"])
        for d in dates
    ]
    active = {
        k for k, v in b.catalog(periods[-1]).items() if v["n"] and v["group"] != "訓練"
    }
    if not active:
        return None
    for p in periods:
        p["catalog"] = {k: v for k, v in b.catalog(p).items() if k in active}
        p["series"] = [
            {k: v for k, v in day.items() if k in active} for day in p["series"]
        ]
        for k in ("training", "moves", "pairs", "last", "cycle", "highlights"):
            del p[k]
    return dict(
        version=2,
        family=True,
        periods=periods,
        context={k: v for k, v in ctx.items() if k != "previousActions"},
    )


def model_input(ctx, payload):
    periods = payload["periods"]
    p = periods[-1]
    metrics = p["catalog"]
    return dict(
        context=ctx,
        start=p["start"],
        end=p["end"],
        metrics=metrics,
        groups=sorted({v["group"] for v in metrics.values()}),
        daily=p["series"],
        previous=[
            dict(
                start=q["start"],
                metrics={
                    k: [v["value"], v["n"]] for k, v in q["catalog"].items() if v["n"]
                },
            )
            for q in periods[:-1]
        ],
        foodGapDays=p["food"]["gaps"],
    )


def generate(data):
    import anthropic, httpx
    from dotenv import dotenv_values

    spec = next(j for j in config["jobs"] if j["key"] == "report")
    key = dotenv_values(PROFILE / ".env", interpolate=False).get("ANTHROPIC_API_KEY")
    if spec["provider"] != "anthropic" or not key:
        raise RuntimeError("missing profile API configuration")
    with anthropic.Anthropic(
        api_key=key,
        base_url="https://api.anthropic.com",
        http_client=httpx.Client(trust_env=False),
        max_retries=0,
        timeout=180,
    ) as client:
        res = client.messages.create(
            model=spec["model"],
            thinking={"type": "adaptive"},
            output_config={"effort": spec["reasoning_effort"]},
            system=load("automation/family-report.md"),
            max_tokens=10000,
            messages=[
                {
                    "role": "user",
                    "content": json.dumps(data, ensure_ascii=False, allow_nan=False),
                }
            ],
        )
    usage = dict(
        timestamp=datetime.now(timezone.utc).isoformat(),
        source="fit-family",
        model=spec["model"],
        provider="anthropic",
        auth="api_key",
        input_tokens=res.usage.input_tokens,
        output_tokens=res.usage.output_tokens,
        estimated_cost_usd=None,
        cost_status="unknown",
    )
    with os.fdopen(
        os.open(
            RUN / "usage.jsonl",
            os.O_CREAT | os.O_NOFOLLOW | os.O_APPEND | os.O_WRONLY,
            0o600,
        ),
        "a",
    ) as file:
        file.write(json.dumps(usage) + "\n")
    if res.stop_reason != "end_turn":
        raise ValueError("incomplete response")
    return json.loads(
        "".join(x.text for x in res.content if x.type == "text")
        .strip()
        .removeprefix("```json")
        .removesuffix("```")
    )


def process(uid, make):
    ctx = task(uid)
    if not ctx or ctx["stage"] not in ("ask", "answered", "expired"):
        return "skip"
    payload = snapshot(uid, ctx)
    if not payload:
        return "skip"
    data = model_input(ctx, payload)
    note = make(data)
    ask = ctx["stage"] == "ask"
    if ask:
        b.questions(note)
    else:
        b.validate(note, data["groups"], data["metrics"])
        for hit in note["findings"]:
            if hit["chart"] not in ("period", "daily"):
                raise ValueError("unsupported chart")
            if hit["chart"] == "period" and any(
                not payload["periods"][1]["catalog"][k]["n"] for k in hit["keys"]
            ):
                raise ValueError("missing baseline")
    if b.digest(snapshot(uid, ctx)) != b.digest(payload):
        raise RuntimeError("data changed")
    args = ",".join(b.literal(x) for x in (ctx, None if ask else payload, note))
    if scoped(uid, f"select household.save({args});") != "t":
        raise RuntimeError("not published")
    if ask:
        check = task(uid)
        if not check or check["period"] != ctx["period"] or check["questions"] != note:
            raise RuntimeError("question mismatch")
    else:
        saved = scoped(
            uid, f"select household.saved('{date.fromisoformat(ctx['period'])}');"
        )
        if json.loads(saved) != dict(snapshot=payload, analysis=note):
            raise RuntimeError("report mismatch")
    return ctx["stage"]


def once(uid, data):
    ctx = data["context"]
    marker = RUN / b.digest([uid, ctx["period"], ctx["stage"]])
    if marker.exists() and time.time() - marker.stat().st_mtime < 86400:
        raise RuntimeError("cooldown")
    marker.touch(mode=0o600)
    return generate(data)


def main():
    os.umask(0o077)
    RUN.mkdir(mode=0o700, exist_ok=True)
    failed = done = 0
    with (RUN / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        for uid in queue():
            try:
                done += int(process(uid, lambda x: once(uid, x)) != "skip")
            except Exception:
                failed += 1
    print("published", done, "failed", failed)
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("family runner unavailable")
