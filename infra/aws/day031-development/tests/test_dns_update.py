import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts.dns_update import update_record


class FakeResponse:
    def __init__(self, value):
        self.value = value

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def read(self):
        return json.dumps(self.value).encode("utf-8")


class DnsUpdateTests(unittest.TestCase):
    def test_patches_only_the_configured_development_record(self):
        calls = []

        def opener(request, timeout=None):
            calls.append(request)
            if request.method == "GET":
                return FakeResponse(
                    {
                        "success": True,
                        "result": {
                            "id": "a" * 32,
                            "type": "A",
                            "name": "dev-api.example.test",
                            "content": "192.0.2.10",
                            "proxied": False,
                        },
                    }
                )
            return FakeResponse(
                {
                    "success": True,
                    "result": {
                        "id": "a" * 32,
                        "type": "A",
                        "name": "dev-api.example.test",
                        "content": "192.0.2.20",
                    },
                }
            )

        changed = update_record(
            "b" * 32,
            "a" * 32,
            "dev-api.example.test",
            "192.0.2.20",
            "test-token",
            opener=opener,
        )

        self.assertTrue(changed)
        self.assertEqual([request.method for request in calls], ["GET", "PATCH"])
        self.assertTrue(all("/dns_records/" + "a" * 32 in request.full_url for request in calls))
        self.assertEqual(json.loads(calls[1].data), {"content": "192.0.2.20"})

    def test_refuses_a_record_id_that_does_not_match_the_dev_hostname(self):
        def opener(_request, timeout=None):
            return FakeResponse(
                {
                    "success": True,
                    "result": {
                        "id": "c" * 32,
                        "type": "A",
                        "name": "production.example.test",
                        "content": "192.0.2.10",
                        "proxied": False,
                    },
                }
            )

        with self.assertRaisesRegex(ValueError, "dedicated development A record"):
            update_record(
                "b" * 32,
                "a" * 32,
                "dev-api.example.test",
                "192.0.2.20",
                "test-token",
                opener=opener,
            )

    def test_refuses_non_development_hostnames_before_contacting_cloudflare(self):
        def unexpected_request(*_args, **_kwargs):
            self.fail("Cloudflare must not be contacted for a non-development hostname")

        with self.assertRaisesRegex(ValueError, "dev-prefixed"):
            update_record(
                "b" * 32,
                "a" * 32,
                "api.example.test",
                "192.0.2.20",
                "test-token",
                opener=unexpected_request,
            )

    def test_does_not_patch_when_the_ip_is_already_current(self):
        calls = []

        def opener(request, timeout=None):
            calls.append(request.method)
            return FakeResponse(
                {
                    "success": True,
                    "result": {
                        "id": "a" * 32,
                        "type": "A",
                        "name": "dev-api.example.test",
                        "content": "192.0.2.20",
                        "proxied": False,
                    },
                }
            )

        self.assertFalse(
            update_record(
                "b" * 32,
                "a" * 32,
                "dev-api.example.test",
                "192.0.2.20",
                "test-token",
                opener=opener,
            )
        )
        self.assertEqual(calls, ["GET"])


if __name__ == "__main__":
    unittest.main()
