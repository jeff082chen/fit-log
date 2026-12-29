import unittest
from datetime import date
import biweekly as b


class ReviewTest(unittest.TestCase):
    def test_series(self):
        d = "2025-03-03"
        rows = dict(
            body=[dict(date=d, weight=x, body_fat_pct=20) for x in [60, 62]],
            food=[
                dict(
                    date=d, meal="午餐", kcal=100, protein_g=10, fat_g=3, source="估算"
                ),
                dict(date=d, meal="晚餐", kcal=100, protein_g=10),
            ],
            watch=[dict(date=d, day_ok=False, steps=10, sleep_s=21600)],
        )
        snap = b.summarize(date.fromisoformat(d), rows, {}, 170)
        self.assertIn("series", snap)
        s = snap["series"]
        self.assertEqual(len(s), 14)
        self.assertEqual(s[0]["weight"], 61)
        self.assertEqual(s[0]["meal1"], 10)
        self.assertEqual(s[0]["portion"], 50)
        self.assertNotIn("fat_g", s[0])
        self.assertNotIn("steps", s[0])
        self.assertEqual(s[0]["sleep_s"], 6)
        self.assertEqual(s[1], {})
        self.assertEqual(snap["food"]["metrics"]["fat_g"]["partial"][0]["min"], 3)
        self.assertEqual(snap["body"]["weight"]["n"], 1)

    def test_catalog(self):
        snap = b.summarize(date(2025, 3, 3), {}, {}, None)
        self.assertTrue(hasattr(b, "catalog"))
        cat = b.catalog(snap)
        self.assertEqual(len(cat), 55)
        self.assertTrue(all(row["value"] is None for row in cat.values()))
        snap["series"][0]["sets"] = 0
        self.assertEqual(b.catalog(snap)["sets"]["value"], 0)
        self.assertEqual(b.catalog(snap)["sets"]["n"], 1)

    def test_validation(self):
        self.assertTrue(hasattr(b, "questions"))
        for invalid in ([], ["a"] * 4, ["x", "y", "<script>"], ["a", "b", 42]):
            with self.assertRaises(ValueError):
                b.questions(invalid)
        b.questions(["a", "b", "c"])
        with self.assertRaises(ValueError):
            b.validate({"findings": [{}]})
