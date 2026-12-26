import json
import subprocess
import sys
import threading
import unittest
from datetime import datetime, timedelta, timezone
from http.server import HTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from unittest.mock import patch

from cfnlint.decode import decode

INFRA = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(INFRA))
from scripts.credential_broker import CredentialCache, Handler, assume_image_role, notify_ready


class CredentialIsolationTests(unittest.TestCase):
    def test_template_has_image_only_backend_and_host_backup_permissions(self):
        template, errors = decode(str(INFRA / "template.yaml"))
        self.assertFalse(errors)
        resources = template["Resources"]
        role = resources["BackendImageRole"]["Properties"]
        self.assertEqual(
            role["AssumeRolePolicyDocument"]["Statement"][0]["Principal"],
            {"AWS": {"Fn::GetAtt": ["RuntimeRole", "Arn"]}},
        )
        statements = role["Policies"][0]["PolicyDocument"]["Statement"]
        actions = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        image = {"Fn::Sub": "${ImageBucket.Arn}/*"}
        self.assertEqual(statements, [
            {"Effect": "Allow", "Action": actions, "Resource": image},
            {"Effect": "Deny", "NotAction": actions, "Resource": "*"},
            {"Effect": "Deny", "Action": actions, "NotResource": image},
        ])
        for action, resource, expected in [
            ("s3:GetObject", "image", True),
            ("s3:PutObject", "image", True),
            ("s3:DeleteObject", "image", True),
            ("s3:GetObject", "backup", False),
            ("s3:PutObject", "backup", False),
            ("secretsmanager:GetSecretValue", "secret", False),
            ("ec2:StopInstances", "instance", False),
            ("sts:AssumeRole", "role", False),
        ]:
            allowed = action in actions and resource == "image"
            denied = action not in actions or (action in actions and resource != "image")
            self.assertEqual(allowed and not denied, expected, (action, resource))
        host_policies = resources["RuntimeRole"]["Properties"]["Policies"]
        backup = next(policy for policy in host_policies if policy["PolicyName"] == "unissential-dev-database-backups")
        self.assertEqual(backup["PolicyDocument"]["Statement"][0]["Action"], ["s3:GetObject", "s3:PutObject"])
        self.assertEqual(
            backup["PolicyDocument"]["Statement"][0]["Resource"],
            {"Fn::Sub": "${BackupBucket.Arn}/postgres/*"},
        )
        self.assertEqual(resources["DevelopmentInstance"]["Properties"]["MetadataOptions"]["HttpPutResponseHopLimit"], 1)
        self.assertEqual(resources["DevelopmentInstance"]["Properties"]["MetadataOptions"]["HttpTokens"], "required")
        assume = resources["RuntimeAssumeImagePolicy"]["Properties"]["PolicyDocument"]["Statement"][0]
        self.assertEqual(assume["Action"], "sts:AssumeRole")
        self.assertEqual(assume["Resource"], {"Fn::GetAtt": ["BackendImageRole", "Arn"]})

    def test_assume_role_returns_only_temporary_process_credentials(self):
        response = {"Credentials": {
            "AccessKeyId": "synthetic-access", "SecretAccessKey": "synthetic-secret",
            "SessionToken": "synthetic-token", "Expiration": "2030-01-01T01:00:00Z",
        }}
        with patch("scripts.credential_broker.subprocess.run") as run:
            run.return_value = subprocess.CompletedProcess([], 0, json.dumps(response).encode(), b"")
            result = assume_image_role("arn:aws:iam::123456789012:role/image", "us-east-2")
        self.assertEqual(result["Version"], 1)
        self.assertEqual(result["SessionToken"], "synthetic-token")
        self.assertIn("assume-role", run.call_args.args[0])
        self.assertTrue(run.call_args.kwargs["check"])

    def test_cache_refreshes_before_expiration_and_fails_closed(self):
        now = datetime(2030, 1, 1, tzinfo=timezone.utc)
        times = [now]
        calls = []

        def provider():
            calls.append(1)
            if len(calls) == 3:
                raise subprocess.CalledProcessError(1, ["synthetic"])
            return {"Expiration": (times[0] + timedelta(hours=1)).isoformat(), "token": len(calls)}

        cache = CredentialCache(provider, lambda: times[0])
        self.assertEqual(cache.get()["token"], 1)
        self.assertEqual(cache.get()["token"], 1)
        times[0] += timedelta(minutes=56)
        self.assertEqual(cache.get()["token"], 2)
        times[0] += timedelta(minutes=56)
        with self.assertRaises(subprocess.CalledProcessError):
            cache.get()
        with self.assertRaises(ValueError):
            CredentialCache(lambda: {"Expiration": now.isoformat()}, lambda: now).get()

    def test_broker_signals_readiness_only_with_a_systemd_socket(self):
        with self.assertRaises(RuntimeError):
            notify_ready(None)
        with patch("scripts.credential_broker.socket.AF_UNIX", 1, create=True), \
                patch("scripts.credential_broker.socket.socket") as socket_factory:
            notifier = socket_factory.return_value.__enter__.return_value
            notify_ready("@synthetic-notify")
            notifier.connect.assert_called_once_with("\0synthetic-notify")
            notifier.sendall.assert_called_once_with(b"READY=1")

    def test_broker_serves_process_credentials_and_reports_provider_failure(self):
        now = datetime.now(timezone.utc)
        credentials = {
            "Version": 1, "AccessKeyId": "synthetic-access", "SecretAccessKey": "synthetic-secret",
            "SessionToken": "synthetic-session", "Expiration": (now + timedelta(hours=1)).isoformat(),
        }
        server = HTTPServer(("127.0.0.1", 0), Handler)
        server.authorization = b"Bearer " + b"synthetic-token-" * 4
        server.credential_cache = CredentialCache(lambda: credentials, lambda: now)
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_port}/credentials"
            for header in (None, "Bearer wrong"):
                request = Request(url, headers={} if header is None else {"Authorization": header})
                with self.assertRaises(HTTPError) as error:
                    urlopen(request, timeout=2)
                self.assertEqual(error.exception.code, 401)
            request = Request(url, headers={"Authorization": server.authorization.decode()})
            with urlopen(request, timeout=2) as response:
                self.assertEqual(json.load(response), credentials)
                self.assertEqual(response.headers["Cache-Control"], "no-store")
            server.credential_cache = CredentialCache(
                lambda: (_ for _ in ()).throw(subprocess.CalledProcessError(1, ["synthetic"])),
                lambda: now,
            )
            with self.assertRaises(HTTPError) as error:
                urlopen(request, timeout=2)
            self.assertEqual(error.exception.code, 503)
        finally:
            server.shutdown()
            thread.join()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
