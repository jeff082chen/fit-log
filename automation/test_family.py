"""Integration on an ephemeral, networkless PostgreSQL. No real keys or model calls."""

import json
import sys
import subprocess
import time
import unittest
from pathlib import Path
from uuid import uuid4
from unittest.mock import patch
from tempfile import TemporaryDirectory
import biweekly as b
import family_report as f

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "automation" / x) for x in ["fitfood", "garmin"]]
import food
import garmin_local as g


class Family(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        name = "fit-family-" + uuid4().hex[:12]
        ident = subprocess.check_output(
            [
                "docker",
                "run",
                "--rm",
                "-d",
                "--network",
                "none",
                "--name",
                name,
                "--tmpfs",
                "/var/lib/postgresql/data",
                "-e",
                "POSTGRES_HOST_AUTH_METHOD=trust",
                "postgres:17.12-alpine",
            ],
            text=True,
        ).strip()
        cls.addClassCleanup(
            subprocess.run, ["docker", "rm", "-fv", ident], capture_output=True
        )
        for m in (b, g, food):
            p = patch.object(m, "DB", ident)
            p.start()
            cls.addClassCleanup(p.stop)
        # initdb's transient Unix socket goes away before the real server starts.
        for _ in range(80):
            if (
                subprocess.run(
                    [
                        "docker",
                        "exec",
                        ident,
                        "pg_isready",
                        "-q",
                        "-h",
                        "127.0.0.1",
                        "-U",
                        "postgres",
                        "-d",
                        "postgres",
                    ],
                    capture_output=True,
                ).returncode
                == 0
            ):
                break
            time.sleep(0.15)
        else:
            raise RuntimeError("disposable Postgres not ready")

        def read(path):
            return (ROOT / path).read_text()

        def migration(x):
            return read("automation/adapters/local-postgres/" + x + ".sql")

        cls.primary, cls.one, cls.two = [str(uuid4()) for _ in range(3)]
        users = ",".join("('" + x + "')" for x in (cls.primary, cls.one, cls.two))
        q = [
            read("supabase/test/stub.sql"),
            "create role service_role;",
            *[
                read("supabase/" + x + ".sql")
                for x in ("schema", "garmin", "garmin_web")
            ],
            f"insert into auth.users(id) values {users};insert into public.settings(user_id) values('{cls.primary}');",
            *[
                migration(x)
                for x in [
                    "fit_jobs",
                    "nutrition_role",
                    "garmin_role",
                    "biweekly",
                    "review",
                    "review",
                    "family",
                    "inbody",
                ]
            ],
            f"insert into public.settings(user_id) values('{cls.one}'),('{cls.two}');",
        ]
        b.sql("\n".join(q), "postgres")
        cls.period = b.sql("select biweekly.slot();", "postgres")

    def rpc(self, uid, q):
        return b.sql(
            f"set role authenticated;set request.jwt.claim.sub='{uid}';select {q};",
            "postgres",
        )

    def test_direct_receipts(self):
        import inbody as ib
        import webapi
        from starlette.testclient import TestClient

        path = webapi.BASE + "inbody"
        headers = {
            "Origin": next(iter(webapi.ORIGINS)),
            "Authorization": "Bearer isolated",
        }
        client = TestClient(webapi.app)
        item = dict(
            date="2023-02-05",
            weight=66.2,
            smm=29.8,
            body_fat_pct=21.5,
            fit_score=689,
            caution=True,
        )
        with (
            patch.object(ib, "DB", b.DB),
            patch.object(ib, "recognize", return_value=item),
        ):
            for who in (self.primary, self.two):
                with (
                    self.subTest(primary=who == self.primary),
                    patch.object(webapi, "owner", return_value=who),
                ):
                    key = ib.issue(who)
                    try:
                        receipt = client.post(
                            path + "/share",
                            content=b"fixture",
                            headers={"X-Fit-Key": key},
                        )
                        self.assertEqual(receipt.status_code, 200)
                        self.assertIn("已新增量測", receipt.text)
                        self.assertIn("FitScore 689", receipt.text)
                        self.assertNotIn("待確認", receipt.text)
                        self.assertEqual(
                            self.rpc(
                                who,
                                "count(*) from public.body_metrics where fit_score=689",
                            ),
                            "1",
                        )
                        self.assertEqual(
                            self.rpc(
                                self.one,
                                "count(*) from public.body_metrics where fit_score=689",
                            ),
                            "0",
                        )
                        self.assertEqual(
                            client.post(
                                path, headers=headers, content=b"fixture"
                            ).json()["status"],
                            "duplicate",
                        )
                        with patch.object(
                            ib, "recognize", return_value=dict(item, weight=66.3)
                        ):
                            self.assertEqual(
                                client.post(
                                    path, headers=headers, content=b"fixture"
                                ).json()["status"],
                                "saved",
                            )
                        self.assertEqual(
                            self.rpc(
                                who,
                                "count(*) from public.body_metrics where fit_score=689",
                            ),
                            "2",
                        )
                        for op in ("accept", "discard"):
                            self.assertEqual(
                                client.post(
                                    path,
                                    headers=headers,
                                    json={
                                        "action": op,
                                        "job": str(uuid4()),
                                        "item": item,
                                    },
                                ).status_code,
                                422,
                            )
                    finally:
                        ib.call("revoke", uid=who)
                        b.sql(
                            f"delete from public.body_metrics where user_id='{who}' and fit_score=689;",
                            "postgres",
                        )

    def test_inbody(self):
        import inbody as ib
        from datetime import datetime
        from zoneinfo import ZoneInfo

        day = datetime.now(ZoneInfo("Asia/Taipei")).date().isoformat()
        uid = self.two
        item = dict(
            date=day,
            weight=71.4,
            smm=31.2,
            body_fat_pct=18.5,
            fit_score=742,
            caution=False,
        )

        def rows(who):
            return self.rpc(
                who,
                "count(*) from public.body_metrics where date=current_date or weight=71.4",
            )

        with patch.object(ib, "DB", b.DB):
            key = ib.issue(uid)
            self.assertTrue(ib.call("check", key=key)["enabled"])
            self.assertEqual(ib.call("submit", key=key, data=item)["status"], "saved")
            self.assertEqual(
                ib.call("submit", key=key, data=item)["status"], "duplicate"
            )
            self.assertEqual(
                self.rpc(uid, "fit_score from public.body_metrics where weight=71.4"),
                "742",
            )
            self.assertEqual(rows(self.one), "0")
            self.assertEqual(rows(uid), "1")
            # Both web uploads and Shortcuts write directly, including old dates,
            # independent OCR mismatches and a second measurement on the same day.
            conflict = dict(item, weight=72.2, caution=True)
            self.assertEqual(
                ib.call("submit", uid=uid, data=conflict)["status"], "saved"
            )
            self.assertEqual(rows(uid), "2")
            self.assertEqual(
                ib.call("submit", key=key, data=conflict)["status"], "duplicate"
            )
            self.assertEqual(
                ib.call("submit", key=key, data=dict(item, fit_score=741))["status"],
                "score_conflict",
            )
            self.assertEqual(
                self.rpc(uid, "fit_score from public.body_metrics where weight=71.4"),
                "742",
            )
            past = dict(item, date="2021-03-25", caution=True)
            self.assertEqual(ib.call("submit", key=key, data=past)["status"], "saved")
            self.assertEqual(self.rpc(uid, "count(*) from public.body_metrics"), "3")
            self.assertEqual(
                self.rpc(self.primary, "count(*) from public.body_metrics"), "0"
            )
            self.assertEqual(
                self.rpc(self.one, "count(*) from public.body_metrics"), "0"
            )
            self.assertEqual(ib.call("status", uid=uid).get("pending", []), [])
            with self.assertRaises(RuntimeError):
                ib.call("accept", uid=uid, data=item)
            for who in (self.primary, self.one):
                self.assertEqual(
                    ib.call("submit", uid=who, data=past)["status"], "saved"
                )
                self.assertEqual(
                    self.rpc(who, "count(*) from public.body_metrics"), "1"
                )
                b.sql(
                    f"delete from public.body_metrics where user_id='{who}';",
                    "postgres",
                )
            nextkey = ib.issue(uid)
            self.assertFalse(ib.call("check", key=key)["enabled"])
            ib.call("revoke", uid=uid)
            self.assertEqual(
                ib.call("submit", key=nextkey, data=item)["status"], "unauthorized"
            )
            with self.assertRaises(RuntimeError):
                b.sql("select * from public.body_metrics;", "fit_inbody")
            with self.assertRaises(RuntimeError):
                self.rpc(uid, "inbody.request('{}'::jsonb)")
            b.sql(f"delete from public.body_metrics where user_id='{uid}';", "postgres")

    def test_scope(self):
        self.assertEqual(self.rpc(self.primary, "fit_is_family()"), "f")
        self.assertEqual(self.rpc(self.one, "fit_is_family()"), "t")
        for role in ["fit_report", "nutrition_agent", "garmin_sync"]:
            self.assertEqual(
                b.sql("select user_id from public.settings;", role), self.primary
            )
        self.assertEqual(
            f.scoped(self.primary, "select user_id from public.settings;"), ""
        )
        self.assertEqual(b.sql("select user_id from public.settings;", f.ROLE), "")
        self.assertEqual(
            f.scoped(self.one, "select user_id from public.settings;"), self.one
        )
        self.assertTrue(json.loads(b.sql("select biweekly.task();"))["period"])
        with self.assertRaises(RuntimeError):
            f.scoped(self.one, "select * from public.sessions;")
        with self.assertRaises(RuntimeError):
            self.rpc(self.one, "household.queue()")

    def test_browser_authorization(self):
        for user in (self.one, self.two):
            self.assertEqual(self.rpc(user, "count(*) from public.settings"), "1")
            with self.assertRaises(RuntimeError):
                b.sql(
                    f"set role authenticated;set request.jwt.claim.sub='{user}';insert into public.categories(name) values('denied');",
                    "postgres",
                )
            with self.assertRaises(RuntimeError):
                b.sql(
                    f"set role authenticated;set request.jwt.claim.sub='{user}';insert into public.body_metrics(user_id,date,weight) values('{self.primary}',current_date,50);",
                    "postgres",
                )
        self.assertEqual(f.process(self.primary, lambda x: self.fail()), "skip")

    def test_food_and_report(self):
        with food.scope(self.one):
            row = dict(
                item="fixture",
                meal="午餐",
                amount="一碗",
                kcal=123,
                source="估算",
                protein_g=22,
            )
            (idx,) = food.request("add", self.period, rows=[row])["affected_ids"]
        with food.scope(self.two):
            self.assertFalse(food.request("read", self.period)["logs"])
            self.assertFalse(
                food.request("delete", self.period, record_id=idx)["affected_ids"]
            )
        self.assertFalse(food.request("read", self.period)["logs"])
        self.assertIn(self.one, f.queue())
        qs = ["份量有變嗎？", "哪天漏記？", "下期想觀察什麼？"]
        self.assertEqual(f.process(self.one, lambda x: qs), "ask")
        self.assertIsNone(
            json.loads(self.rpc(self.two, "coalesce(fit_questions(),'null'::jsonb)"))
        )
        self.assertEqual(f.process(self.one, lambda x: self.fail()), "skip")
        self.assertEqual(
            self.rpc(self.two, f"fit_answer('{self.period}','[\"A\",\"B\",\"C\"]','')"),
            "f",
        )
        self.assertEqual(
            self.rpc(self.one, f"fit_answer('{self.period}','[\"A\",\"B\",\"C\"]','')"),
            "t",
        )

        def generate(x):
            self.assertNotIn(self.one, json.dumps(x))
            self.assertNotIn("訓練", json.dumps(x, ensure_ascii=False))
            self.assertEqual(x["context"]["answers"], list("ABC"))
            self.assertEqual(set(x["groups"]), {"營養", "餐次"})
            return dict(
                title="一餐",
                summary="僅有一筆",
                limits="只有一天",
                review="無上期",
                actions=["補記"],
                groups=dict(營養="資料少", 餐次="午餐"),
                findings=[
                    dict(
                        id="meal",
                        title="午餐",
                        take="記錄一天",
                        detail="不推算整期",
                        keys=["protein_g"],
                        chart="daily",
                    )
                ],
            )

        self.assertEqual(f.process(self.one, generate), "answered")
        self.assertNotIn(self.one, f.queue())
        self.assertEqual(self.rpc(self.two, "fit_periods()"), "[]")
        report = json.loads(self.rpc(self.one, f"fit_period('{self.period}')"))
        self.assertEqual(
            report["snapshot"]["periods"][2]["catalog"]["kcal"]["value"], 123
        )
        self.assertEqual(f.process(self.one, lambda x: self.fail()), "skip")

    def test_closed_day_quality(self):
        from datetime import date
        end = date(2026, 12, 30)
        full = dict(duration_ms=82800000, sleep_s=1, hrv_ms=1)
        self.assertEqual(g.coverage([dict(full, date=str(end))], end), 'complete')
        for rows in ([], [dict(full, date='2026-12-29')],
                     [dict(full, date=str(end), duration_ms=6480000)],
                     [dict(date=str(end), duration_ms=86400000)]):
            self.assertEqual(g.coverage(rows, end), 'partial')

    def test_devices(self):
        keys = {}

        def vault(u, action, key=None):
            if action == "save":
                keys[u] = key
            if action == "remove":
                keys.pop(u, None)
            if action == "read":
                return keys.get(u)

        def fake(key):
            def get(a, end):
                row = dict(
                    userProfilePk=int(key),
                    calendarDate=end,
                    includesWellnessData=True,
                    wellnessChronology={"totalDurationInMillis": 86400000},
                    movement={"steps": {"value": 1234}},
                )
                return dict(data=[row]), [], {"hrvSummaries": []}

            return get

        with (
            TemporaryDirectory() as tmp,
            patch.object(g, "home", Path(tmp)),
            patch.object(g, "keychain", vault),
            patch.object(g.g, "client", side_effect=fake) as fetch,
        ):
            self.assertEqual(g.run_all(True), (0, 0, 0))
            fetch.assert_not_called()
            data = {"action": "save", "key": "42"}
            self.assertTrue(g.change(self.two, data)["enabled"])
            with self.assertRaises(RuntimeError):
                g.change(self.one, data)
            self.assertNotIn(self.one, keys)
            self.assertTrue(g.sync(self.two, False))
            self.assertEqual(
                g.scoped(self.two, "select count(*) from garmin.daily;"), "0"
            )
            self.assertEqual(g.run_all(True), (0, 1, 0))
            self.assertIsNone(g.status(self.two)['last_ok'])
            self.assertFalse(g.status(self.two)['failed'])
            self.assertEqual(
                g.scoped(self.two, "select count(*) from garmin.daily;"), "2"
            )
            self.assertEqual(
                g.scoped(self.one, "select count(*) from garmin.daily;"), "0"
            )
            # A missing credential after restore must not cause a request or a fallback.
            keys.clear()
            fetch.reset_mock()
            self.assertEqual(g.run_all(True), (0, 0, 0))
            fetch.assert_not_called()
            self.assertFalse(g.status(self.two)["enabled"])
            self.assertTrue(g.change(self.two, data)["enabled"])
            with patch.object(g, "keychain", side_effect=RuntimeError("locked")):
                with self.assertRaises(RuntimeError):
                    g.change(self.two, {"action": "remove"})
                self.assertFalse(g.status(self.two)["enabled"])
                self.assertTrue(g.status(self.two)["failed"])
            self.assertFalse(g.change(self.two, {"action": "remove"})["enabled"])
            self.assertFalse(g.status(self.two)["failed"])
            fetch.reset_mock()
            self.assertEqual(g.run_all(True), (0, 0, 0))
            fetch.assert_not_called()
            with self.assertRaises(ValueError):
                g.change(self.two, dict(action="save", key="43"))
