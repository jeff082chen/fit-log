"""Only run with a disposable, network-disabled PostgreSQL fixture."""

import unittest, subprocess, uuid
import food

DB = "fitweb-test-" + uuid.uuid4().hex[:12]


def setUpModule():
    import time

    subprocess.run(
        [
            "docker",
            "run",
            "--rm",
            "-d",
            "--name",
            DB,
            "--network",
            "none",
            "--tmpfs",
            "/var/lib/postgresql/data",
            "-e",
            "POSTGRES_HOST_AUTH_METHOD=trust",
            "postgres:17.12-alpine",
        ],
        check=True,
        capture_output=True,
    )
    unittest.addModuleCleanup(
        subprocess.run, ["docker", "stop", DB], check=True, capture_output=True
    )
    for _ in range(60):
        if (
            subprocess.run(
                [
                    "docker",
                    "exec",
                    DB,
                    "pg_isready",
                    "-h",
                    "127.0.0.1",
                    "-U",
                    "postgres",
                ],
                capture_output=True,
            ).returncode
            == 0
        ):
            return
        time.sleep(0.25)
    raise RuntimeError("disposable PostgreSQL not ready")


def fixture(sql):
    return subprocess.run(
        [
            "docker",
            "exec",
            "-i",
            DB,
            "psql",
            "-XqAt",
            "-U",
            "postgres",
            "-v",
            "ON_ERROR_STOP=1",
        ],
        input=sql + ";\n",
        text=True,
        check=True,
        capture_output=True,
    ).stdout.strip()


class Web(unittest.TestCase):
    def setUp(self):
        self.old = food.run
        food.run = fixture
        self.addCleanup(setattr, food, "run", self.old)
        fixture("""DROP TABLE IF EXISTS food_logs,food_gaps,settings;
        CREATE TABLE settings(user_id uuid,nutrition_targets jsonb);
        INSERT INTO settings VALUES(gen_random_uuid(),'{}');
        CREATE TABLE food_logs(id bigserial primary key, user_id uuid,date date,client_id uuid unique,item text,amount text,meal text,time time,source text,extra jsonb,note text,
        kcal numeric,protein_g numeric,fat_g numeric,sat_fat_g numeric,carbs_g numeric,sugar_g numeric,fiber_g numeric,sodium_mg numeric);
        CREATE TABLE food_gaps(id bigserial,date date);""")
        self.day = "2001-01-01"
        self.row = dict(item="白飯", amount="1 碗", kcal=200, source="估算")

    def test_idempotent(self):
        key = str(uuid.uuid4())
        for n in (1, 0):
            result = food.request("add", self.day, rows=[self.row], request_key=key)
            self.assertEqual(len(result["affected_ids"]), n)
            self.assertEqual(len(result["logs"]), 1)

    def test_stale(self):
        old = food.request("add", self.day, rows=[self.row])["logs"][0]

        def edit():
            return food.request(
                "edit",
                self.day,
                record_id=old["id"],
                rows=[{"amount": "2 碗"}],
                expected=old,
            )["affected_ids"]

        self.assertEqual(edit(), [old["id"]])
        self.assertFalse(edit())
        self.assertFalse(
            food.request("delete", self.day, record_id=old["id"], expected=old)[
                "affected_ids"
            ]
        )
        new = food.request("read", self.day)["logs"][0]
        self.assertFalse(
            food.request("delete", self.day, record_id=new["id"], expected=new)["logs"]
        )

    def test_confirm(self):
        from webapi import process, confirm, Reject

        old = food.request("add", self.day, rows=[self.row])["logs"][0]
        ask = dict(
            day=self.day, record_id=old["id"], mode="manage", text="減半", meal=None
        )
        plan = dict(
            action="edit",
            day=self.day,
            record_id=old["id"],
            rows=[dict(kcal=100)],
            message="減半",
        )
        key = str(uuid.uuid4())
        with self.assertRaises(Reject):
            process(dict(ask, mode="query"), plan, key, old)
        with self.assertRaises(Reject):
            process(ask, dict(plan, record_id=999), key, old)
        preview = process(ask, plan, key, old)
        self.assertEqual(food.request("read", self.day)["logs"][0]["kcal"], 200)
        with self.assertRaises(Reject):
            confirm("invalid")
        self.assertEqual(confirm(preview["token"])["rows"][0]["kcal"], 100)
        with self.assertRaises(Reject):
            confirm(preview["token"])

    def test_auth(self):
        from webapi import app
        from starlette.testclient import TestClient

        c = TestClient(app)
        self.assertEqual(c.get("/api/nutrition/capabilities").status_code, 401)
        self.assertEqual(
            c.post(
                "/api/nutrition/ask", headers={"Origin": "https://bad.invalid"}, json={}
            ).status_code,
            403,
        )

    def test_image(self):
        from webapi import clean, Reject
        import io, base64
        from PIL import Image

        f = io.BytesIO()
        im = Image.new("RGB", (25, 25))
        ex = im.getexif()
        ex[270] = "private"
        im.save(f, "JPEG", exif=ex)
        result = clean(base64.b64encode(f.getvalue()).decode())
        self.assertFalse(Image.open(io.BytesIO(base64.b64decode(result))).getexif())
        with self.assertRaises(Reject):
            clean("ABC")

    def test_add(self):
        from webapi import process, Reject

        ask = dict(mode="log", meal="早餐")
        plan = dict(action="add", message="測試", day=self.day, rows=[self.row])
        key = str(uuid.uuid4())
        self.assertEqual(process(ask, plan, key)["rows"][0]["meal"], "早餐")
        with self.assertRaises(Reject):
            process(ask, plan, key)

    def test_query_target(self):
        import webapi as w
        from unittest.mock import patch

        row = food.request("add", self.day, rows=[self.row])["logs"][0]
        with patch.object(
            w, "worker", return_value={"plan": {"action": "answer", "message": "唯讀"}}
        ):
            result = w.ask(
                dict(day=self.day, mode="query", record_id=row["id"], text="多少熱量"),
                "test",
            )
            self.assertEqual(result["action"], "answer")


if __name__ == "__main__":
    unittest.main()
