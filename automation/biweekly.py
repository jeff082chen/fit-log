"""Local Fit Log biweekly snapshots. Scoped statistics, interview and publication."""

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
DAY = "steps total_kcal active_kcal moderate_min vigorous_min resting_hr stress_avg bb_low bb_high distance_m resp_avg max_hr".split()
NIGHT = "sleep_s sleep_score hrv_ms deep_s rem_s awake_s hrv_7d_ms".split()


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


MEALS = ["早餐", "午餐", "晚餐", "點心", "宵夜", "飲料"]
CATEGORIES = ["推", "腿", "拉", "引體", "核心"]


def by_day(rows):
    out = defaultdict(list)
    for row in rows:
        out[row["date"]].append(row)
    return out


def body_days(rows, height):
    for d, measurements in sorted(by_day(rows).items()):
        values = defaultdict(list)
        for x in measurements:
            for k in ("weight", "smm", "body_fat_pct"):
                if x.get(k) is not None:
                    values[k].append(x[k])
            if x.get("weight") and x.get("body_fat_pct") is not None:
                fat = x["weight"] * x["body_fat_pct"] / 100
                lean = x["weight"] - fat
                values["fm"].append(fat)
                values["ffm"].append(lean)
                if height:
                    values["ffmi"].append(lean / (height / 100) ** 2)
        yield dict(date=d, **{k: mean(a) for k, a in values.items()})


def make_series(m, rows, daily, values, weights, height):
    series = {(m + timedelta(days=i)).isoformat(): {} for i in range(14)}
    for k, days in {**daily, **values}.items():
        for d, val in days.items():
            series[d][k] = val
    for row in body_days(rows("body"), height):
        d = row.pop("date")
        series[d].update(row)
    for d, items in by_day(rows("sets")).items():
        point = series[d]
        point["train"] = 1
        t = training(items, 1, [])
        if t["cardioDays"]:
            point["cardio"] = 1
        if t["strengthDays"]:
            fail = {
                (x["entry_id"], x["idx"])
                for x in items
                if x.get("failure") and x["measure"] != "cardio"
            }
            point.update(strength=1, sets=t["sets"], each=t["sets"], failure=len(fail))
            for c in t["categories"]:
                if c["name"] in CATEGORIES:
                    point["c" + str(CATEGORIES.index(c["name"]))] = c["sets"]
    for d, events in by_day(rows("events")).items():
        series[d].update(
            Counter(x["kind"] for x in events if x["kind"] in ("increase", "adjust"))
        )
    gaps = {x["date"] for x in rows("gaps")}
    sodium = {}
    for d, items in by_day(rows("food")).items():
        if d in gaps:
            continue
        point = series[d]
        if point.get("kcal"):
            point["portion"] = (
                100
                * sum(x["kcal"] for x in items if x.get("source") == "估算")
                / point["kcal"]
            )
        if "kcal" in point and "total_kcal" in point:
            point["balance"] = point["kcal"] - point["total_kcal"]
        prior = max((k for k in weights if k <= d), default=None)
        if prior and "protein_g" in point:
            point["perkg"] = point["protein_g"] / weights[prior]
        for i, meal in enumerate(MEALS):
            group = [x.get("protein_g") for x in items if x.get("meal") == meal]
            if group and None not in group:
                point["meal" + str(i)] = sum(group)
        sodium[d] = sorted(
            [
                [str(x.get("item") or "未命名")[:60], x["sodium_mg"]]
                for x in items
                if x.get("sodium_mg") is not None
            ],
            key=lambda z: -z[1],
        )[:3]
    return list(series.values()), sodium


def summarize(m, data, targets, height):
    start = str(m)
    end = str(m + timedelta(days=13))
    days = STEP.days

    def rows(field):
        return [r for r in data.get(field, []) if start <= r["date"] <= end]

    weights = {
        r["date"]: r["weight"]
        for r in body_days(data.get("body", []), height)
        if r.get("weight") and r["weight"] > 0
    }
    food, daily = nutrition(
        rows("food"), {r["date"] for r in rows("gaps")}, days, targets, weights
    )
    health, values = wearable(rows("watch"))
    health["unavailable"] = data.get("unavailable", False)
    t = training(rows("sets"), days, rows("events"))
    body = composition(list(body_days(rows("body"), height)), height)
    series, sodium = make_series(m, rows, daily, values, weights, height)
    moves = [
        [
            z.get(k)
            for k in (
                "date",
                "exercise",
                "idx",
                "side",
                "kg",
                "reps",
                "seconds",
                "failure",
            )
        ]
        for z in rows("sets")
        if z["measure"] != "cardio"
    ]
    return dict(
        start=start,
        series=series,
        sodium=sodium,
        moves=moves,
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
        "sets": f"select date,exercise,failure,kg,category,measure,entry_id,idx,side,seconds,reps,avg_hr from ({view}) x where {bounds} and kind='working' order by date,entry_id,idx,side",
        "events": f"select date,kind from public.progression_events where {bounds} order by date,kind",
        "food": f"select date,meal,item,source,extra->>'portion_confidence' confidence,{','.join(NUTRIENTS)} from public.food_logs where {bounds} order by date,id",
        "gaps": f"select distinct date from public.food_gaps where {bounds}",
        "body": f"select date,weight,body_fat_pct,smm from public.body_metrics where ({bounds}) or (user_id={uid} and date=(select max(date) from public.body_metrics where user_id={uid} and weight>0 and date<date '{start}')) order by date,weight,smm,body_fat_pct",
    }
    last = last.replace("order by last_date", "order by last_date, category")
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
    summaries = [
        summarize(d, data, settings["nutrition_targets"] or {}, settings["height_cm"])
        for d in periods
    ]
    for item in summaries:
        item["catalog"] = catalog(item)
    return owner, dict(version=2, periods=summaries)


# One versioned inventory drives the model contract, list and drill-downs.
GROUPS = {
    "訓練": "train:訓練日:天 strength:重訓日:天 cardio:有氧日:天 sets:完整重訓:組 each:每重訓日:組 failure:標記力竭:組 increase:加重設定:筆 adjust:計畫調整:筆 "
    + " ".join(f"c{i}:{name}:組" for i, name in enumerate(CATEGORIES)),
    "體態": "weight:體重:kg smm:骨骼肌:kg body_fat_pct:體脂率:% fm:脂肪量:kg ffm:除脂體重:kg ffmi:除脂體重指數:kg/m²",
    "營養": "kcal:熱量:kcal protein_g:蛋白質:g perkg:每公斤蛋白質:g/kg carbs_g:碳水化合物:g fat_g:脂肪:g sat_fat_g:飽和脂肪:g sodium_mg:鈉:mg fiber_g:膳食纖維:g sugar_g:糖:g portion:估算熱量占比:%",
    "餐次": " ".join(f"meal{i}:{name}蛋白質:g" for i, name in enumerate(MEALS)),
    "活動": "steps:步數:步 distance_m:移動距離:km moderate_min:中強度:分 vigorous_min:高強度:分 active_kcal:活動消耗:kcal total_kcal:總消耗:kcal balance:攝取減總消耗:kcal",
    "睡眠": "sleep_s:睡眠時間:小時 sleep_score:睡眠分數:分 deep_s:深睡:分 rem_s:快速動眼期:分 awake_s:夜間清醒:分",
    "恢復": "hrv_ms:夜間HRV:ms hrv_7d_ms:HRV七日均值:ms resting_hr:靜息心率:bpm max_hr:最高心率:bpm resp_avg:呼吸頻率:次/分 stress_avg:平均壓力:分 bb_high:身體電量高點:分 bb_low:身體電量低點:分",
}
FIELDS = {
    s.split(":")[0]: (group, *s.split(":")[1:])
    for group, items in GROUPS.items()
    for s in items.split()
}


def catalog(period):
    result = {}
    for k, (group, label, unit) in FIELDS.items():
        values = [d[k] for d in period["series"] if k in d]
        mode = (
            "合計"
            if group == "訓練" and k != "each"
            else "整期"
            if k == "portion"
            else "日均"
        )
        val = None
        if values:
            val = (
                sum(values)
                if mode == "合計"
                else period["food"]["estimated"]
                if k == "portion"
                else mean(values)
            )
        goal = period["food"]["metrics"].get(k, {}).get("target")
        result[k] = dict(
            rank=len(result),
            group=group,
            label=label,
            unit=unit,
            mode=mode,
            n=len(values),
            value=val,
            goal=goal,
            hit=sum(hit(k, x, goal) for x in values) if goal is not None else None,
        )
    return result


def text(x, limit):
    if (
        not isinstance(x, str)
        or not 1 <= len(x.strip()) <= limit
        or re.search(r"\x00|<[^>]+>|https?://|[\da-f]{8}-[\da-f]{4}-", x, re.I)
    ):
        raise ValueError("invalid text")


def questions(qs):
    if not isinstance(qs, list) or not 3 <= len(qs) <= 5:
        raise ValueError("need 3–5 questions")
    for q in qs:
        text(q, 160)
    if len(set(x.strip() for x in qs)) != len(qs):
        raise ValueError("duplicate questions")


def validate(note, groups=GROUPS, fields=FIELDS):
    if not isinstance(note, dict) or set(note) != set(
        "title summary groups findings limits review actions".split()
    ):
        raise ValueError("wrong sections")
    for name, limit in [
        ("title", 42),
        ("summary", 160),
        ("limits", 550),
        ("review", 550),
    ]:
        text(note[name], limit)
    if not isinstance(note["groups"], dict) or set(note["groups"]) != set(groups):
        raise ValueError("missing group")
    for x in note["groups"].values():
        text(x, 140)
    if not isinstance(note["actions"], list) or not 1 <= len(note["actions"]) <= 3:
        raise ValueError("need 1–3 actions")
    for x in note["actions"]:
        text(x, 130)
    findings = note["findings"]
    if not isinstance(findings, list) or not 1 <= len(findings) <= 6:
        raise ValueError("invalid findings")
    for f in findings:
        if not isinstance(f, dict) or set(f) != set(
            "id title take detail keys chart".split()
        ):
            raise ValueError("invalid finding")
        for name, limit in [("id", 40), ("title", 44), ("take", 160), ("detail", 1500)]:
            text(f[name], limit)
        if not re.fullmatch("[a-z][a-z0-9_]*", f["id"]) or f["chart"] not in (
            "period",
            "daily",
            "strength",
            "rest",
            "sleep",
        ):
            raise ValueError("invalid chart")
        keys = f["keys"]
        if (
            not isinstance(keys, list)
            or not 1 <= len(keys) <= 6
            or not all(isinstance(k, str) and k in fields for k in keys)
            or len(set(keys)) != len(keys)
        ):
            raise ValueError("unknown metric")
    if (
        len({f["id"] for f in findings}) != len(findings)
        or len(json.dumps(note, ensure_ascii=False).encode()) > 46000
    ):
        raise ValueError("duplicate or oversized")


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


def model_input(now, token, payload):
    # Omit repeated labels, empty metrics and per-set rows. Detailed moves via scoped SQL.
    periods = []
    for item in payload["periods"]:
        brief = {
            k: item[k] for k in ("start", "end", "training", "cycle", "last", "pairs")
        }
        brief["watch"] = {
            k: item["watch"][k] for k in ("valid", "partial", "unavailable")
        }
        brief["food"] = {
            k: item["food"][k]
            for k in ("days", "gaps", "sources", "estimated", "metrics")
        }
        brief["values"] = {
            k: [round(m["value"], 3), m["n"]]
            for k, m in item["catalog"].items()
            if m["n"]
        }
        if item is payload["periods"][-1]:
            brief["series"] = [
                {k: round(v, 4) for k, v in d.items()} for d in item["series"]
            ]
            brief["sodium"] = item["sodium"]
        periods.append(brief)
    return dict(
        time=now.isoformat(),
        digest=token,
        context=payload["context"],
        previousActions=payload["previousActions"],
        groups=GROUPS,
        periods=periods,
    )


def task():
    return json.loads(sql("select biweekly.task()"))


def publish(owner, m, payload, note, retro=False):
    validate(note)
    result = sql(
        f"select biweekly.finish('{owner}','{m}',{literal(payload)},{literal(note)},{'true' if retro else 'false'});",
        "postgres" if retro else "fit_biweekly_writer",
    )
    check = stored(owner, m)
    if (
        result != "t"
        or not check
        or check["snapshot"] != {**payload, "retrospective": retro}
        or check["analysis"] != note
        or check["kind"] != "ai"
    ):
        raise ValueError("conflict or readback failed")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("command", choices=["prepare", "offer", "save", "preview"])
    p.add_argument("--period")
    args = p.parse_args()
    now = datetime.now(TAIPEI)
    if args.command == "preview":
        m = date.fromisoformat(args.period) if args.period else closed(now.date())
        if m > closed(now.date()) or (m - ANCHOR) % STEP:
            p.error("closed periods only")
        print(json.dumps(snapshot(m)[1], ensure_ascii=False))
        return
    if args.period:
        p.error("preview only")
    ctx = task()
    if not ctx or ctx["stage"] == "waiting":
        print("no action")
        return
    m = date.fromisoformat(ctx["period"])
    owner, payload = snapshot(m)
    if not has_data(payload):
        raise ValueError("no data for period")
    prior = stored(owner, previous(m)) or {}
    payload["context"] = ctx
    payload["previousActions"] = (
        []
        if prior.get("snapshot", {}).get("retrospective")
        else (prior.get("analysis") or {}).get("actions", [])
    )
    token = digest(payload)
    if args.command == "prepare":
        print(
            json.dumps(
                model_input(now, token, payload),
                ensure_ascii=False,
                separators=(",", ":"),
            )
        )
        return
    req = json.load(sys.stdin)
    if req["digest"] != token:
        raise ValueError("snapshot or answers changed: prepare again")
    if args.command == "offer":
        qs = req["questions"]
        questions(qs)
        if (
            ctx["stage"] != "ask"
            or sql(f"select biweekly.offer('{m}',{literal(qs)})", "fit_biweekly_writer")
            != "t"
        ):
            raise ValueError("offer conflict")
        saved = task()
        if saved.get("period") != str(m) or saved.get("questions") != qs:
            raise ValueError("readback failed")
        print(m, "questions verified", saved["deadline"])
        return
    if ctx["stage"] not in ("answered", "expired"):
        raise ValueError("interview required")
    publish(owner, m, payload, req["analysis"])
    print(m, "report verified")


if __name__ == "__main__":
    main()
