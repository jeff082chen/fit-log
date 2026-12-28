import unittest
from datetime import date
from biweekly import closed, window, summarize, validate


class Biweekly(unittest.TestCase):
    def test_calendar(self):
        self.assertEqual(closed(date(2027, 1, 3)), date(2026, 12, 7))
        self.assertEqual(closed(date(2027, 1, 4)), date(2026, 12, 21))
        self.assertEqual(closed(date(2027, 1, 17)), date(2026, 12, 21))
        self.assertEqual(closed(date(2027, 1, 18)), date(2027, 1, 4))
        self.assertEqual(
            [str(d) for d in window(date(2027, 1, 4))],
            ["2026-12-07", "2026-12-21", "2027-01-04"],
        )
        self.assertEqual(self.report()["days"], 14)
        r = summarize(
            date(2026, 12, 21),
            dict(
                watch=[
                    dict(date=d, day_ok=True, hrv_ms=10)
                    for d in ["2026-12-21", "2027-01-01", "2027-01-03", "2027-01-04"]
                ]
            ),
            {},
            None,
        )
        self.assertEqual(r["pairs"]["hrv_ms"][1]["n"], 2)

    def report(self, **values):
        return summarize(date(2024, 2, 1), values, {"kcal": 100, "protein_g": 8}, 170)

    def test_highlights_require_coverage(self):
        self.assertEqual(self.report()["highlights"], [])
        r = self.report(
            food=[dict(date=f"2024-02-{i:02}", protein_g=6) for i in range(1, 8)]
        )
        self.assertIn("7 天", r["highlights"][0])
        self.assertIn("2 g", r["highlights"][0])

    def test_missing_is_not_zero(self):
        food = [
            dict(date="2024-02-01", kcal=50, protein_g=8),
            dict(date="2024-02-01", kcal=50, protein_g=None),
            dict(date="2024-02-02", kcal=900, protein_g=55),
        ]
        result = self.report(
            food=food,
            gaps=[{"date": "2024-02-02"}] * 2,
            watch=[
                dict(
                    date="2024-02-01",
                    day_ok=False,
                    steps=500,
                    sleep_s=21600,
                    total_kcal=2500,
                )
            ],
        )
        n = result["food"]
        self.assertEqual((n["days"], n["missing"], n["gaps"]), (1, 12, 1))
        self.assertEqual(n["metrics"]["kcal"]["hit"], 1)
        self.assertEqual(n["metrics"]["protein_g"]["n"], 0)
        self.assertIsNone(result["pairs"]["energy"]["avg"])
        self.assertIsNone(result["watch"]["metrics"]["steps"]["avg"])
        self.assertEqual(result["watch"]["metrics"]["sleep_s"]["avg"], 6)

    def test_later_weight_not_used(self):
        r = self.report(
            body=[dict(date="2024-02-02", weight=50)],
            food=[
                dict(date="2024-02-01", protein_g=40),
                dict(date="2024-02-02", protein_g=100),
            ],
        )
        self.assertEqual(r["food"]["perKg"], {"n": 1, "avg": 2})

    def test_sides_and_sleep_boundary(self):
        base = dict(
            date="2024-02-01", entry_id="x", idx=1, category="A", measure="reps", reps=3
        )
        r = self.report(
            sets=[
                dict(base, side="left"),
                dict(base, side="right"),
                dict(base, idx=2, side="left"),
                dict(base, idx=3, side="both", reps=None),
            ],
            watch=[
                dict(date="2024-02-01", day_ok=True, hrv_ms=80),
                dict(date="2024-02-02", day_ok=False, hrv_ms=40),
            ],
        )
        self.assertEqual(r["training"]["sets"], 1)
        self.assertEqual(r["pairs"]["hrv_ms"][0], {"n": 1, "avg": 40})
        self.assertEqual(r["pairs"]["hrv_ms"][1]["n"], 0)

    def test_reject_partial_text(self):
        with self.assertRaises(ValueError):
            validate({"summary": "x"})


if __name__ == "__main__":
    unittest.main()
