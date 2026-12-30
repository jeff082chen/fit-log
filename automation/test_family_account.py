import os
from pathlib import Path
import secrets
import tempfile
import unittest
from unittest.mock import patch
import uuid

import httpx
import jwt
import family_account as account


class FamilyAccount(unittest.TestCase):
    def setUp(self):
        self.key = secrets.token_urlsafe(36)
        self.pwd = secrets.token_urlsafe(20)
        self.email = "member@example.invalid"
        self.uid = str(uuid.uuid4())
        self.requests = []
        self.disabled = True
        self.role = "authenticated"
        self.status = 200
        self.client = httpx.Client(
            base_url=account.ORIGIN, transport=httpx.MockTransport(self.handle)
        )
        self.addCleanup(self.client.close)

    def handle(self, req):
        import json

        path = req.url.path
        self.requests.append(req.method)
        self.assertNotIn(self.pwd, str(req.url))
        if path == "/auth/v1/settings":
            self.assertNotIn("authorization", req.headers)
            return httpx.Response(200, json={"disable_signup": self.disabled})
        token = req.headers["authorization"].removeprefix("Bearer ")
        claims = jwt.decode(
            token, self.key, algorithms=["HS256"], audience="authenticated"
        )
        self.assertEqual(claims["role"], "service_role")
        self.assertLessEqual(claims["exp"] - claims["iat"], 60)
        if req.method == "POST":
            self.assertEqual(path, "/auth/v1/admin/users")
            self.assertTrue(
                json.loads(req.content)
                == dict(
                    email=self.email,
                    password=self.pwd,
                    email_confirm=True,
                    role="authenticated",
                )
            )
            return httpx.Response(self.status, json={"id": self.uid, "msg": self.pwd})
        self.assertEqual(path, "/auth/v1/admin/users/" + self.uid)
        return httpx.Response(
            200,
            json=dict(
                id=self.uid, email=self.email, email_confirmed_at="now", role=self.role
            ),
        )

    def enroll(self):
        return account.create(self.client, self.key, self.email, self.pwd)

    def test_verified(self):
        self.assertEqual(self.enroll(), self.uid)
        self.assertEqual(self.requests, ["GET", "POST", "GET"])

    def test_no_signup(self):
        self.disabled = False
        with self.assertRaises(account.Stop):
            self.enroll()
        self.assertEqual(self.requests, ["GET"])

    def test_wrong_role(self):
        self.role = "service_role"
        with self.assertRaises(account.Stop):
            self.enroll()

    def test_no_retry_or_secret_output(self):
        for status in [403, 422, 500, 307]:
            self.status = status
            self.requests.clear()
            with self.assertRaises(account.Stop) as error:
                self.enroll()
            self.assertNotIn(self.pwd, str(error.exception))
            self.assertEqual(self.requests.count("POST"), 1)

    def test_password(self):
        for pwd in ["short", "字" * 25]:
            self.pwd = pwd
            with self.assertRaises(account.Stop):
                self.enroll()
        self.assertEqual(self.requests, [])

    def test_private_config_only(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / ".env"
            path.write_text("fitjwt=" + self.key + "\n")
            os.chmod(path, 0o644)
            with self.assertRaises(account.Stop):
                account.local_key(path)
            os.chmod(path, 0o600)
            self.assertTrue(account.local_key(path) == self.key)
            link = path.with_suffix(".link")
            link.symlink_to(path)
            with self.assertRaises(account.Stop):
                account.local_key(link)

    def test_abort_before_credentials_on_wrong_site(self):
        for url, redirect in [("http://127.0.0.1:8081", False), (account.ORIGIN, True)]:
            with httpx.Client(
                base_url=url,
                follow_redirects=redirect,
                transport=httpx.MockTransport(self.handle),
            ) as other:
                with self.assertRaises(account.Stop):
                    account.check(other, self.key)
        self.assertEqual(self.requests, [])

    def test_no_admin_prompt_and_mismatch_stops(self):
        with (
            patch.object(account.sys, "argv", ["tool"]),
            patch.object(account.sys.stdin, "isatty", return_value=True),
            patch.object(account, "local_key", return_value=self.key),
            patch.object(account, "deployment"),
            patch.object(account, "household"),
            patch.object(account, "check"),
            patch("builtins.input", return_value=self.email),
            patch.object(
                account, "getpass", side_effect=[self.pwd, self.pwd + "!"]
            ) as prompt,
            patch.object(account, "create") as create,
        ):
            with self.assertRaisesRegex(account.Stop, "密碼不一致"):
                account.main()
            self.assertEqual(prompt.call_count, 2)
            create.assert_not_called()

    def test_role_must_be_family(self):
        with patch.object(account.subprocess, "run") as run:
            run.return_value.returncode = 0
            run.return_value.stdout = "t\nt\nf\n"
            with self.assertRaises(account.Stop):
                account.household(["docker"], self.uid)
