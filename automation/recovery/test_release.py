import tempfile
import unittest
from pathlib import Path
from release import switch, validate, SITES


class Release(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.a, self.b = [Path(tmp.name) / s for s in ("old", "new")]
        for base in (self.a, self.b):
            for site in SITES:
                root = base / site
                (root / "js").mkdir(parents=True)
                (root / "index.html").write_text('<script src="js/config.js"></script>')
                (root / "js/config.js").write_text(
                    "window.location.origin; sb_publishable_webmaster_local"
                )
                (root / "sw.js").write_text(base.name)
                (root / "manifest.webmanifest").write_text("{}")

    def versions(self):
        return [(self.a / s / "sw.js").read_text() for s in SITES]

    def test_bad_asset(self):
        validate(self.b)
        (self.b / "fit-log/js/config.js").unlink()
        with self.assertRaises(ValueError):
            switch(self.a, self.b, lambda: None)
        self.assertEqual(self.versions(), ["old", "old"])

    def test_cloud_reference(self):
        (self.b / "fit-log/legacy.js").write_text(
            "https://" + "a" * 20 + ".supabase.co"
        )
        with self.assertRaises(ValueError):
            validate(self.b)

    def test_missing_entry(self):
        (self.b / "daily-vocab/index.html").write_text("<html>empty</html>")
        with self.assertRaises(ValueError):
            validate(self.b)

    def test_failed_smoke(self):
        def fail():
            self.assertEqual(self.versions(), ["new", "new"])
            raise RuntimeError("offline")

        with self.assertRaises(RuntimeError):
            switch(self.a, self.b, fail)
        self.assertEqual(self.versions(), ["old", "old"])

    def test_rollback(self):
        switch(self.a, self.b, lambda: None)
        self.assertEqual(self.versions(), ["new", "new"])
        switch(self.a, self.b, lambda: None)
        self.assertEqual(self.versions(), ["old", "old"])
