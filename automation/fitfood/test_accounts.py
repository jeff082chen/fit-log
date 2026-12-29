import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4
import food
import webapi as api


class Accounts(unittest.TestCase):
    def test_scoped_requests(self):
        x, y, key = [str(uuid4()) for _ in range(3)]
        with (
            tempfile.TemporaryDirectory() as d,
            patch.object(api, "STATE", Path(d)),
            patch.object(api, "ask", lambda data, k: food.account.get()),
        ):
            for uid in [x, y, x]:
                with food.scope(uid):
                    self.assertEqual(api.submit("ask", {"key": key}), uid)
        self.assertIsNone(food.account.get())

    def test_confirmation_requires_same_user(self):
        x, y = [str(uuid4()) for _ in range(2)]
        with food.scope(x):
            api.pending[(x, "example")] = (float("inf"), {}, [])
        try:
            with food.scope(y), self.assertRaises(api.Reject):
                api.confirm("example")
            self.assertIn((x, "example"), api.pending)
        finally:
            api.pending.pop((x, "example"), None)

    def test_invalid_scope(self):
        with self.assertRaises(ValueError), food.scope("bad"):
            self.fail("untrusted id")
