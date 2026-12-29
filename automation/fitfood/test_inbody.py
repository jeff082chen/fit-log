"""Synthetic labels only. Optional local image stays outside the checkout."""

import datetime as dt
import os
import unittest
from pathlib import Path
import inbody as ib

V = [
    "2022/1/1›2024/1/2",
    "FitScore（積分）",
    "610 >700",
    "720",
    "體重（kg）",
    "61.5→62.3",
    "骨骼肌重（kg）",
    "25.4→26.1",
    "29.8",
    "體脂肪率（%）",
    "15.1→15.3 0.24",
    "InBody+",
]
T = "2022/1/1— 2024/1/2\nFitScore\n610 — 700\n720\n61.5 — 62.3 0.8\n25.4 — 26.1 0.74\n29.8\n15.1 —- 15.3 0.2"


class OCR(unittest.TestCase):
    def test_summary_only(self):
        a = ib.parse(V, T)
        self.assertEqual(
            a,
            dict(
                date="2024-01-02",
                weight=62.3,
                smm=26.1,
                body_fat_pct=15.3,
                fit_score=700,
                caution=False,
            ),
        )

    def test_disagreement(self):
        for t in [
            T.replace("26.1", "28.1"),
            T.replace("2024", "2023"),
            T.replace("15.3", "153"),
            T + "\n25.4 — 27.0",
        ]:
            self.assertTrue(ib.parse(V, t)["caution"])

    def test_missing_labels_dates_units(self):
        for v in [
            V[:-1],
            V[:6] + V[8:],
            ["2100/1/1→2100/2/3"] + V[1:],
            [s.replace("kg", "lb") for s in V],
            [s.replace("26.1", "261") for s in V],
        ]:
            with self.assertRaises(ValueError):
                ib.parse(v, T)

    def test_bad_file(self):
        with self.assertRaises(ValueError):
            ib.recognize(b"not an image")

    @unittest.skipUnless(os.environ.get("FIT_OCR_LOCAL_IMAGE"), "optional Mac image")
    def test_real(self):
        a = ib.recognize(Path(os.environ["FIT_OCR_LOCAL_IMAGE"]).read_bytes())
        self.assertFalse(a["caution"])
        self.assertLessEqual(dt.date.fromisoformat(a["date"]), dt.date.today())

    def test_single_engine_requires_caution(self):
        s = (
            T.replace("61.5", "(kg)\n61.5")
            .replace("25.4", "(kg)\n25.4")
            .replace("15.1", "(%)\n15.1")
            + "\nInBody*"
        )
        self.assertTrue(ib.single_engine(s)["caution"])
        with self.assertRaises(ValueError):
            ib.single_engine(s.replace("kg", "lb"))

    def test_routes(self):
        from starlette.testclient import TestClient
        import webapi

        client = TestClient(webapi.app)
        path = webapi.BASE + "inbody"
        self.assertEqual(client.get(path).status_code, 401)
        self.assertEqual(
            client.post(path, json={"action": "issue", "uid": "someone"}).status_code,
            403,
        )
        self.assertEqual(
            client.post(
                path + "/share", headers={"Authorization": "Bearer bogus"}, content=b"x"
            ).status_code,
            401,
        )
        self.assertEqual(client.get(path + "/share").status_code, 405)

    def test_unpaired_shortcut(self):
        from build_shortcut import workflow

        spec = workflow("https://example.invalid:8443")
        self.assertEqual(spec["WFWorkflowImportQuestions"][0]["ActionIndex"], 0)
        key, convert, post, receipt = [
            a["WFWorkflowActionParameters"] for a in spec["WFWorkflowActions"]
        ]
        self.assertEqual(key["WFTextActionText"], "")
        self.assertFalse(convert["WFImagePreserveMetadata"])
        self.assertEqual(
            post["WFURL"], "https://example.invalid:8443/api/nutrition/inbody/share"
        )
        self.assertEqual(post["WFHTTPMethod"], "POST")
        self.assertEqual(post["WFHTTPBodyType"], "File")
        self.assertEqual(
            post["WFRequestVariable"]["Value"]["OutputUUID"], convert["UUID"]
        )
        self.assertIn(key["UUID"], str(post["WFHTTPHeaders"]))
        self.assertIn(post["UUID"], str(receipt["Text"]))
        with self.assertRaises(ValueError):
            workflow("http://example.invalid")

    def test_missing_arrow_retries_pixels_with_caution(self):
        import io
        import json
        from unittest.mock import patch
        from PIL import Image
        from subprocess import CompletedProcess

        source = io.BytesIO()
        Image.new("RGB", (720, 1920), "white").save(source, "PNG")
        widths = []

        def read(cmd, **kw):
            if cmd[0] == str(ib.VISION):
                with Image.open(io.BytesIO(kw["input"])) as image:
                    widths.append(image.width)
                rows = (
                    [x.replace("25.4→26.1", "25.426.1") for x in V]
                    if len(widths) == 1
                    else V
                )
                return CompletedProcess(cmd, 0, json.dumps(rows).encode())
            return CompletedProcess(cmd, 0, T.encode())

        with patch.object(ib.subprocess, "run", side_effect=read):
            item = ib.recognize(source.getvalue())
        self.assertEqual(item["smm"], 26.1)
        self.assertTrue(item["caution"])
        self.assertEqual(len(set(widths)), 2)

    def test_bad_upload_distinguishes_nonimage_and_crop(self):
        import io
        from PIL import Image

        with self.assertRaisesRegex(ValueError, "PNG"):
            ib.recognize(b"not a PNG")
        raw = io.BytesIO()
        Image.new("RGB", (500, 500)).save(raw, "PNG")
        with self.assertRaisesRegex(ValueError, "完整"):
            ib.recognize(raw.getvalue())

    def test_unreadable_field_names_no_raw_values(self):
        with self.assertRaisesRegex(ValueError, "骨骼肌"):
            ib.parse([x.replace("25.4→26.1", "25.426.1") for x in V], T)
