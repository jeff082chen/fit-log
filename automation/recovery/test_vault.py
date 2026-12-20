import tempfile, unittest, sqlite3
from pathlib import Path
import vault as v


class Test(unittest.TestCase):
    def test_snapshot(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp)
            db = sqlite3.connect(p / "a.db")
            db.execute("pragma journal_mode=wal")
            db.execute("create table t(id)")
            db.execute("insert into t values(1)")
            db.commit()
            v.snapshot(p / "a.db", p / "b.db")
            self.assertEqual(
                sqlite3.connect(p / "b.db").execute("select * from t").fetchall(),
                [(1,)],
            )
            db.close()

    def test_traversal(self):
        for name in ["../bad", "/bad", "ok/../../bad"]:
            with self.assertRaises(ValueError):
                v.safe(name)

    def test_wrong_target(self):
        with self.assertRaises(ValueError):
            v.drive(Path.home())

    def test_checksum(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp)
            (p / "CHECKSUMS").write_text("0" * 64 + "  bad.age\n")
            with self.assertRaises(ValueError):
                v.verify(p)


if __name__ == "__main__":
    unittest.main()
