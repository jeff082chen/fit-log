"""Local Fit Log biweekly snapshots. No raw rows, notes or account IDs in model output."""

import argparse
import hashlib
import json
import re
import subprocess
import sys
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from statistics import mean
from zoneinfo import ZoneInfo
from uuid import UUID
from render import local_set_log, render

DB = "webmaster-fitdb-1"
TAIPEI = ZoneInfo("Asia/Taipei")
NUTRIENTS = "kcal protein_g fat_g carbs_g fiber_g sat_fat_g sugar_g sodium_mg".split()
DAY = "steps total_kcal active_kcal moderate_min vigorous_min resting_hr stress_avg bb_low bb_high distance_m resp_avg".split()
NIGHT = "sleep_s sleep_score hrv_ms deep_s rem_s awake_s".split()
SECTIONS = "summary training cycle food body watch links review limits".split()


ANCHOR = date(2026, 12, 21)
STEP = timedelta(days=14)


def previous(m):
    return m - STEP


def closed(today):
    return previous(ANCHOR + ((today - ANCHOR) // STEP) * STEP)


def window(m):
    return [previous(previous(m)), previous(m), m]


def stat(values):
    a = [v for v in values if v is not None]
    return dict(avg=round(mean(a), 2) if a else None, n=len(a))


def training(rows, days, events):
    dates = {r["date"] for r in rows}
    cardio = [r for r in rows if r["measure"] == "cardio"]
    strength = [r for r in rows if r["measure"] != "cardio"]
    groups = defaultdict(set)
    visits = defaultdict(set)
    for r in strength:
        visits[r["category"]].add(r["date"])
        if r.get("reps") is not None or r.get("seconds") is not None:
            groups[r["category"], r["entry_id"], r["idx"]].add(r["side"])
    counts = Counter(
        k[0] for k, v in groups.items() if "both" in v or {"left", "right"} <= v
    )
    total = sum(counts.values())
    durations = [r["seconds"] for r in cardio if r["seconds"] is not None]
    return dict(
        days=len(dates),
        strengthDays=len({r["date"] for r in strength}),
        calendar=sorted(d for d in dates),
        sets=total,
        weekly=round(len(dates) * 7 / days, 2),
        weeklySets=round(total * 7 / days, 2),
        events=Counter(r["kind"] for r in events),
        categories=[
            dict(
                name=k,
                sets=counts[k],
                days=len(v),
                weekly=round(len(v) * 7 / days, 2),
                weeklySets=round(counts[k] * 7 / days, 2),
            )
            for k, v in sorted(
                visits.items(), key=lambda pair: (-counts[pair[0]], pair[0])
            )
        ],
        cardioDays=len({r["date"] for r in cardio}),
        cardioEntries=len(cardio),
        timed=len(durations),
        minutes=round(sum(durations) / 60, 1) if durations else None,
        hr=stat(r["avg_hr"] for r in cardio),
    )


def hit(k, v, t):
    if k in ("kcal", "fat_g", "carbs_g"):
        return 9 * t <= v * 10 <= 11 * t
    return v >= t if k in ("fiber_g", "protein_g") else v <= t


def nutrition(rows, gaps, days, targets, weights):
    items = defaultdict(list)
    for r in rows:
        if r["date"] not in gaps:
            items[r["date"]].append(r)
    metrics = {}
    daily = defaultdict(dict)
    for key in NUTRIENTS:
        partial = []
        for d, food in items.items():
            values = [r[key] for r in food if r.get(key) is not None]
            if len(values) == len(food):
                daily[key][d] = round(sum(values), 4)
            elif values:
                partial.append({"day": d, "min": round(sum(values), 2)})
        v = daily[key].values()
        t = targets.get(key)
        metrics[key] = dict(
            **stat(v),
            target=t,
            partial=partial,
            hit=sum(hit(key, x, t) for x in v) if t is not None else None,
        )
    density = []
    for d, p in daily["protein_g"].items():
        available = [w for w in weights if w <= d]
        if available:
            density.append(p / weights[max(available)])
    sources = Counter()
    confidence = Counter()
    estimated = total = 0
    for food in items.values():
        for r in food:
            source = r.get("source")
            sources[source if source in ("估算", "官方", "標示") else "未標"] += 1
            c = r.get("confidence")
            confidence[
                c if c in ("high", "medium", "low", "高", "中", "低") else "未標"
            ] += 1
            total += r.get("kcal") or 0
            if source == "估算":
                estimated += r.get("kcal") or 0
    return dict(
        metrics=metrics,
        days=len(items),
        gaps=len(gaps),
        missing=days - len(items) - len(gaps),
        sources=sources,
        confidence=confidence,
        perKg=stat(density),
        estimated=round(100 * estimated / total, 1) if total else None,
    ), daily


def composition(rows, height):
    result = {}
    for key in ["weight", "smm", "body_fat_pct", "ffmi"]:
        points = []
        for r in sorted(rows, key=lambda r: r["date"]):
            value = r.get(key)
            if (
                key == "ffmi"
                and height
                and r.get("weight")
                and r.get("body_fat_pct") is not None
            ):
                value = (
                    r["weight"] * (1 - r["body_fat_pct"] / 100) / (height / 100) ** 2
                )
            if value is not None:
                points.append([r["date"], round(value, 2)])
        result[key] = dict(**stat(p[1] for p in points), points=points)
    return result


def wearable(rows):
    valid = [r for r in rows if r["day_ok"]]
    values = {}
    for k in DAY + NIGHT:
        scale = (
            3600
            if k == "sleep_s"
            else 60
            if k in ("deep_s", "rem_s", "awake_s")
            else 1000
            if k == "distance_m"
            else 1
        )
        values[k] = {
            r["date"]: r[k] / scale
            for r in (valid if k in DAY else rows)
            if r.get(k) is not None
        }
    return dict(
        metrics={k: stat(v.values()) for k, v in values.items()},
        valid=len(valid),
        partial=len(rows) - len(valid),
        latest=max((r["date"] for r in valid), default=None),
    ), values


def pairs(daily, watch, work, start):
    energy = stat(
        kcal - watch["total_kcal"][d]
        for d, kcal in daily["kcal"].items()
        if d in watch["total_kcal"]
    )
    result = {"energy": energy}
    for k in ["sleep_s", "hrv_ms"]:
        matched = [
            ((date.fromisoformat(d) - timedelta(days=1)).isoformat() in work, v)
            for d, v in watch[k].items()
            if d != start
        ]
        result[k] = [
            stat(v for trained, v in matched if trained == yes) for yes in (True, False)
        ]
    for k in ["kcal", "protein_g"]:
        result[k] = [
            stat(
                v
                for d, v in daily[k].items()
                if (date.fromisoformat(d).weekday() < 5) == weekday
            )
            for weekday in (True, False)
        ]
    return result


def highlights(training, daily, food, values, body):
    facts = []
    cats = training["categories"]
    if training["sets"]:
        top = cats[0]
        share = round(top["sets"] * 100 / training["sets"])
        facts.append(
            f"重訓共 {training['sets']} 組，其中「{top['name']}」{top['sets']} 組，占 {share}%。"
        )
    protein = food["metrics"]["protein_g"]
    goal = protein["target"]
    if goal is not None and protein["n"] >= 7:
        short = [goal - p for p in daily["protein_g"].values() if p < goal]
        fact = f"蛋白質有 {protein['n']} 天可評估，{protein['hit']} 天達到 {goal:g} g。"
        if short:
            fact += f"未達標日平均差 {round(mean(short), 1):g} g。"
        facts.append(fact)
    sleep = values["sleep_s"]
    if len(sleep) >= 7:
        facts.append(
            f"睡眠有 {len(sleep)} 晚紀錄，其中 {sum(v < 7 for v in sleep.values())} 晚少於 7 小時。"
        )
    points = body["weight"]["points"]
    if len(points) >= 2:
        weights = [v for _, v in points]
        facts.append(
            f"體重共量測 {len(points)} 天，介於 {min(weights):g}–{max(weights):g} kg。"
        )
    return facts[:3]


def summarize(m, data, targets, height):
    start = str(m)
    end = str(m + timedelta(days=13))
    days = STEP.days

    def rows(field):
        return [r for r in data.get(field, []) if start <= r["date"] <= end]

    weights = {
        r["date"]: r["weight"]
        for r in data.get("body", [])
        if r.get("weight") and r["weight"] > 0
    }
    food, daily = nutrition(
        rows("food"), {r["date"] for r in rows("gaps")}, days, targets, weights
    )
    health, values = wearable(rows("watch"))
    health["unavailable"] = data.get("unavailable", False)
    t = training(rows("sets"), days, rows("events"))
    body = composition(rows("body"), height)
    return dict(
        start=start,
        end=end,
        days=days,
        training=t,
        food=food,
        watch=health,
        body=body,
        highlights=highlights(t, daily, food, values, body),
        cycle=data.get("cycle" + start, []),
        last=data.get("last" + start, []),
        pairs=pairs(daily, values, {r["date"] for r in rows("sets")}, start),
    )


def sql(query, role="fit_report"):
    run = subprocess.run(
        [
            "/usr/local/bin/docker",
            "exec",
            "-i",
            DB,
            "psql",
            "-XAtq",
            "-v",
            "ON_ERROR_STOP=1",
            "-U",
            role,
            "-d",
            "postgres",
        ],
        input=query,
        text=True,
        capture_output=True,
        timeout=70,
    )
    if run.returncode:
        raise RuntimeError(
            "database: " + run.stderr.splitlines()[0][:130]
            if run.stderr
            else "database inaccessible"
        )
    return run.stdout.strip()


def snapshot(m):
    periods = window(m)
    end = m + timedelta(days=13)
    start = periods[0]
    uid = "(select user_id from public.settings)"
    bounds = f"user_id={uid} and date between date '{start}' and date '{end}'"
    # Reuse the same scoped set_log, Cycle and latest-visit definitions as the analyst.
    text = render("report", "local")
    queries = [
        s
        for b in re.findall(r"```sql\n(.*?)```", text, re.S)
        for s in b.split(";")
        if s.strip()
    ]
    cycle, last = queries[7:9]
    if "-- 8." not in cycle or "-- 9." not in last:
        raise ValueError("review biweekly SQL")
    view = local_set_log() + "\nwhere s.user_id=(select user_id from public.settings)"
    source = {
        "settings": "select user_id,height_cm,nutrition_targets from public.settings",
        "sets": f"select date,category,measure,entry_id,idx,side,seconds,reps,avg_hr from ({view}) x where {bounds} and kind='working' order by date,entry_id,idx,side",
        "events": f"select date,kind from public.progression_events where {bounds}",
        "food": f"select date,source,extra->>'portion_confidence' confidence,{','.join(NUTRIENTS)} from public.food_logs where {bounds} order by date,id",
        "gaps": f"select distinct date from public.food_gaps where {bounds}",
        "body": f"select date,weight,body_fat_pct,smm from public.body_metrics where ({bounds}) or (user_id={uid} and date=(select max(date) from public.body_metrics where user_id={uid} and weight>0 and date<date '{start}')) order by date",
    }
    for first in periods:
        cutoff = first + timedelta(days=13)
        for label, statement in [("cycle", cycle), ("last", last)]:
            source[label + str(first)] = statement.replace(":uid", uid).replace(
                ":to", f"date '{cutoff}'"
            )

    def collect(s):
        return "select coalesce(jsonb_agg(to_jsonb(z)),'[]') from (\n" + s + "\n) z;\n"

    lines = sql(
        "begin isolation level repeatable read read only;\n"
        + "".join(map(collect, source.values()))
        + "commit;"
    ).splitlines()
    if len(lines) != len(source):
        raise ValueError("missing query result")
    data = dict(zip(source, map(json.loads, lines)))
    (settings,) = data.pop("settings")
    owner = UUID(settings["user_id"])
    try:
        data["watch"] = json.loads(
            sql(
                collect(
                    f"select date,day_ok,{','.join(DAY + NIGHT)} from garmin.daily where {bounds} and user_id='{owner}' order by date"
                )
            )
        )
    except (RuntimeError, subprocess.TimeoutExpired):
        data["unavailable"] = True
    return owner, dict(
        version=1,
        periods=[
            summarize(
                d, data, settings["nutrition_targets"] or {}, settings["height_cm"]
            )
            for d in periods
        ],
    )


def validate(note):
    if not isinstance(note, dict) or set(note) != set(SECTIONS + ["actions"]):
        raise ValueError("wrong sections")
    actions = note["actions"]
    if not isinstance(actions, list) or not 1 <= len(actions) <= 3:
        raise ValueError("need 1-3 actions")
    for line in [note[k] for k in SECTIONS] + actions:
        if (
            not isinstance(line, str)
            or not 1 <= len(line.strip()) <= 1800
            or re.search(r"\x00|<[^>]+>|https?://|[\da-f]{8}-[\da-f]{4}-", line, re.I)
        ):
            raise ValueError("expected plain text without links or identifiers")
    if len(json.dumps(note, ensure_ascii=False).encode()) > 46000:
        raise ValueError("analysis too long")


def stored(owner, m):
    return json.loads(
        sql(f"select coalesce(biweekly.readback('{owner}','{m}'),'null'::jsonb);")
    )


def digest(payload):
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()


def literal(value):
    # Only hex crosses the psql parser, never narrative or user-controlled strings.
    return (
        "convert_from(decode('"
        + json.dumps(value, ensure_ascii=False).encode().hex()
        + "','hex'),'UTF8')::jsonb"
    )


def has_data(payload):
    r = payload["periods"][-1]
    w = r["watch"]
    return bool(
        r["training"]["days"]
        or r["food"]["days"]
        or w["valid"]
        or w["partial"]
        or any(v["n"] for v in r["body"].values())
    )


def main():
    p = argparse.ArgumentParser()
    p.add_argument("command", choices=["prepare", "save", "preview"])
    p.add_argument("--period")
    args = p.parse_args()
    now = datetime.now(TAIPEI)
    m = closed(now.date())
    if args.period:
        if args.command != "preview":
            p.error("preview only")
        m = date.fromisoformat(args.period)
        if m > closed(now.date()) or (m - ANCHOR) % STEP:
            p.error("closed periods only")
    owner, payload = snapshot(m)
    if args.command == "preview":
        print(json.dumps(payload, ensure_ascii=False))
        return
    if stored(owner, m) is not None:
        print(m, "already archived")
        return
    if not has_data(payload):
        raise ValueError("no data for period")
    token = digest(payload)
    if args.command == "prepare":
        prior = stored(owner, previous(m)) or {}
        print(
            json.dumps(
                dict(
                    time=now.isoformat(),
                    digest=token,
                    previousActions=(prior.get("analysis") or {}).get("actions", []),
                    **payload,
                ),
                ensure_ascii=False,
            )
        )
        return
    request = json.load(sys.stdin)
    analysis = request["analysis"]
    validate(analysis)
    if request["digest"] != token:
        raise ValueError("snapshot changed: prepare again")
    if (
        sql(
            f"select biweekly.publish('{owner}','{m}',{literal(payload)},{literal(analysis)});",
            "fit_biweekly_writer",
        )
        != "t"
    ):
        raise ValueError("conflict")
    check = stored(owner, m)
    if (
        not check
        or check["snapshot"] != payload
        or check["analysis"] != analysis
        or check["kind"] != "ai"
    ):
        raise ValueError("readback failed")
    print(m, "verified")


if __name__ == "__main__":
    main()
