# /// script
# requires-python = ">=3.11"
# dependencies = ["psycopg[binary]==3.3.10"]
# ///
import garmin as g
import argparse, subprocess, json, sys, uuid, hashlib, os, fcntl
from datetime import date, timedelta
from keyring_mac import keychain

DB = "webmaster-fitdb-1"
from pathlib import Path

home = Path.home() / ".local/share/webmaster"


def sql(statement):
    proc = subprocess.run(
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
            "fit_devices",
            "-d",
            "postgres",
        ],
        input=statement,
        text=True,
        capture_output=True,
        timeout=35,
    )
    if proc.returncode:
        raise RuntimeError("database transaction failed")
    return proc.stdout.strip()


def scoped(uid, query):
    uid = str(uuid.UUID(uid))
    return sql(f"set fit.account='{uid}';\n" + query)


def status(uid):
    row = scoped(
        uid,
        "select json_build_object('enabled',enabled,'failed',failed,'last_ok',last_ok) from household.devices;",
    )
    return json.loads(row) if row else dict(enabled=False, failed=False, last_ok=None)


def match(pin, profile, history, overlap):
    if pin and pin != profile:
        raise ValueError("account mismatch")
    if not pin and history and overlap < 2:
        raise ValueError("history mismatch")


class EmptySource(Exception):
    pass


def collect(who, key, enroll):
    today = g.today()
    first = max(date(2026, 12, 1), today - timedelta(days=14))
    end = today - timedelta(days=1)
    history = json.loads(
        scoped(
            who,
            f"select coalesce(jsonb_object_agg(date,to_jsonb(d)-'user_id'),'{{}}') from garmin.daily d where date between '{first}' and '{end}';",
        )
    )
    if not enroll:
        while first < end - timedelta(days=2) and history.get(str(first), {}).get(
            "day_ok"
        ):
            first += timedelta(days=1)
    fetch = g.client(key)
    batches = []
    profile = None
    while first <= end:
        a, b = str(first), str(min(first + timedelta(days=6), end))
        first += timedelta(days=7)
        daily, sleep, hrv = fetch(a, b)
        if not daily["data"] and not sleep and not hrv["hrvSummaries"]:
            continue
        if not profile:
            ids = {str(x["userProfilePk"]) for x in daily["data"]} | {
                str(x["userProfilePK"]) for x in sleep if x.get("calendarDate")
            }
            if len(ids) != 1:
                raise ValueError("unverified identity")
            profile = ids.pop()
            if not profile.isdigit():
                raise ValueError("invalid identity")
        batch = g.rows(daily, sleep, hrv, profile, a, b)
        if batch:
            batches.append(batch)
    if not batches:
        raise EmptySource("empty")

    pin = scoped(who, "select profile from household.devices;")
    current = hashlib.sha256(("fit:" + profile).encode()).hexdigest()
    legacy = home / "garmin.binding"
    if enroll and legacy.exists():
        primary = primary_id()
        old_profile = hashlib.sha256((primary + ":" + profile).encode()).hexdigest()
        if (legacy.read_text().strip() == old_profile) != (primary == who):
            raise ValueError("legacy binding mismatch")
    days = [x for batch in batches for x in batch]
    matched = sum(
        sum(
            x.get(k, 0) > 0 and x[k] == history.get(x["date"], {}).get(k)
            for k in (
                "steps",
                "sleep_s",
                "hrv_ms",
                "active_kcal",
                "distance_m",
                "resting_hr",
            )
        )
        >= 2
        for x in days
    )

    existing = scoped(who, "select exists(select from garmin.daily);") == "t"
    match(pin, current, existing, matched)
    if not enroll and not pin:
        raise ValueError("missing binding")
    return current, batches, days, end


def primary_id():
    proc = subprocess.run(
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
            "garmin_sync",
            "-d",
            "postgres",
        ],
        input="select user_id from public.settings;",
        text=True,
        capture_output=True,
        timeout=10,
        check=True,
    )
    return str(uuid.UUID(proc.stdout.strip()))


def change(who, data):
    who = str(uuid.UUID(who))
    if scoped(who, "select user_id from public.settings;") != who:
        raise ValueError("unknown user")
    if data is None:
        return status(who)
    if data == {"action": "remove"}:
        # Disable first; a locked Keychain must leave a visible retry option.
        scoped(who, "update household.devices set enabled=false, failed=true;")
        keychain(who, "remove")
        if keychain(who, "read") is not None or status(who)["enabled"]:
            raise RuntimeError("removal failed")
        scoped(who, "update household.devices set failed=false;")
        return status(who)
    if set(data) != {"action", "key"} or data["action"] != "save":
        raise ValueError("bad request")
    key = data["key"]
    profile, _, _, _ = collect(who, key, True)
    # Unique profile constraint is checked before any credential change.
    scoped(
        who,
        f"insert into household.devices(owner,profile) values('{who}','{profile}') on conflict(owner) do nothing;",
    )
    if scoped(who, "select profile from household.devices;") != profile:
        raise ValueError("profile changed")
    old = keychain(who, "read")
    prior = status(who)
    try:
        keychain(who, "save", key)
        if keychain(who, "read") != key:
            raise RuntimeError("key not saved")
        scoped(who, "update household.devices set enabled=true,failed=false;")
        now = status(who)
        if not now["enabled"]:
            raise RuntimeError("not enabled")
        return now
    except Exception:
        if old:
            keychain(who, "save", old)
        else:
            keychain(who, "remove")
        if not prior["enabled"]:
            scoped(who, "update household.devices set enabled=false;")
        raise


def coverage(days, end):
    # Use fresh source rows, not preserved metrics from older merges.
    yesterday = next((x for x in days if x['date'] == str(end)), {})
    if ((yesterday.get('duration_ms') or 0) >= 82800000
            and (yesterday.get('sleep_s') or 0) > 0
            and (yesterday.get('hrv_ms') or 0) > 0):
        return 'complete'
    return 'partial'


def sync(who, apply):
    if not status(who)["enabled"]:
        return False
    key = keychain(who, "read")
    if not key:
        if apply:
            scoped(who, "update household.devices set enabled=false;")
        return False
    try:
        _, batches, days, end = collect(who, key, False)
    except EmptySource:
        return 'partial'
    quality = coverage(days, end)
    stmts = ["begin;", "set local lock_timeout='5s';"]
    for batch in batches:
        raw = json.dumps(batch, allow_nan=False)
        if "'" in raw:
            raise ValueError("bad payload")
        stmts.append(
            f"do $$ begin perform garmin.sync_days('{who}','{raw}'::jsonb); end $$;"
        )
    stmts.append(
        f"select coalesce(jsonb_object_agg(date,to_jsonb(d)-'user_id'),'{{}}') from garmin.daily d where user_id='{who}' and date between '{days[0]['date']}' and '{end}';"
    )

    def verify(data):
        for x in days:
            actual = data[x["date"]]
            for k, v in x.items():
                if actual.get(k) == v:
                    continue
                if k in g.FIELDS[0] and (actual.get("duration_ms") or 0) > x.get(
                    "duration_ms", 0
                ):
                    continue
                raise ValueError("incorrect metric")

    query = "\n".join(stmts)
    verify(json.loads(scoped(who, query + "\nrollback;")))
    if apply:
        scoped(who, query + "\ncommit;")
        verify(json.loads(scoped(who, stmts[-1])))

        if quality == 'complete':
            scoped(who, "update household.devices set last_ok=now(),failed=false;")
        else:
            scoped(who, "update household.devices set failed=false;")
    return quality


def run_all(apply):
    done = partial = failed = 0
    for who in sql("select * from household.enabled();").splitlines():
        try:
            result = sync(who, apply)
            done += result == 'complete'
            partial += result == 'partial'
        except Exception:
            failed += 1
            if apply:
                try:
                    scoped(who, "update household.devices set failed=true;")
                except Exception:
                    pass
    return done, partial, failed


def main():
    parser = argparse.ArgumentParser()
    opt = parser.add_mutually_exclusive_group(required=True)
    for flag in ("--apply", "--dry-run", "--web"):
        opt.add_argument(flag, action="store_true")
    args = parser.parse_args()
    os.umask(0o077)
    with (home / "garmin.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if args.web:
            uid, data = json.load(sys.stdin)
            print(json.dumps(change(uid, data)))
            return
        done, partial, failed = run_all(args.apply)
        print("applied" if args.apply else "dry run", "complete", done, "partial", partial, "failed", failed)
        if failed:
            sys.exit(1)
        if partial:
            sys.exit(3)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("Garmin operation failed")
