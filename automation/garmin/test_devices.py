from unittest import TestCase
from unittest.mock import patch
import garmin_local as app


class Devices(TestCase):
    def test_empty_key_never_falls_back_to_personal(self):
        with patch.object(app.g, "request") as client:
            with self.assertRaises(ValueError):
                app.g.client("")
            client.assert_not_called()

    def test_no_accounts(self):
        with (
            patch.object(app, "sql", return_value=""),
            patch.object(app.g, "client") as client,
        ):
            self.assertEqual(app.run_all(True), (0, 0, 0))
            client.assert_not_called()

    def test_bad_account_does_not_block_remaining_accounts(self):
        with (patch.object(app, 'sql', return_value='a\nb\nc'),
              patch.object(app, 'sync', side_effect=[RuntimeError(), 'partial', 'complete']),
              patch.object(app, 'scoped') as mark):
            self.assertEqual(app.run_all(True), (1, 1, 1))
            mark.assert_called_once_with('a', 'update household.devices set failed=true;')

    def test_unverified_user_cannot_claim_history(self):
        with self.assertRaises(ValueError):
            app.match("profile-a", "profile-b", True, 4)
        with self.assertRaises(ValueError):
            app.match(None, "profile-b", True, 1)
        app.match(None, "profile-b", False, 0)
        app.match(None, "profile-b", True, 2)
