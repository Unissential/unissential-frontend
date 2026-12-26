import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts.dns_update import update_record, validate_initial_record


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
            if request.full_url.endswith("/zones/" + "b" * 32):
                return FakeResponse({"success": True, "result": {
                    "id": "b" * 32, "name": "unissential.org"
                }})
            if request.method == "GET":
                return FakeResponse(
                    {
                        "success": True,
                        "result": {
                            "id": "a" * 32,
                            "type": "A",
                            "name": "dev-api.unissential.org",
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
                        "name": "dev-api.unissential.org",
                        "content": "192.0.2.20",
                        "proxied": False,
                    },
                }
            )

        changed = update_record(
            "b" * 32,
            "a" * 32,
            "dev-api.unissential.org",
            "192.0.2.20",
            "test-token",
            opener=opener,
        )

        self.assertTrue(changed)
        self.assertEqual([request.method for request in calls], ["GET", "GET", "PATCH"])
        self.assertTrue(all("/dns_records/" + "a" * 32 in request.full_url for request in calls[1:]))
        self.assertEqual(json.loads(calls[2].data), {"content": "192.0.2.20"})

    def test_refuses_a_record_id_that_does_not_match_the_dev_hostname(self):
        def opener(request, timeout=None):
            if "/dns_records/" not in request.full_url:
                return FakeResponse({"success": True, "result": {
                    "id": "b" * 32, "name": "unissential.org"
                }})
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
                "dev-api.unissential.org",
                "192.0.2.20",
                "test-token",
                opener=opener,
            )

    def test_refuses_non_development_hostnames_before_contacting_cloudflare(self):
        def unexpected_request(*_args, **_kwargs):
            self.fail("Cloudflare must not be contacted for a non-development hostname")

        for hostname in ("api.example.test", "dev-other.unissential.org"):
            with self.subTest(hostname=hostname):
                with self.assertRaisesRegex(ValueError, "dedicated development hostname"):
                    update_record(
                        "b" * 32,
                        "a" * 32,
                        hostname,
                        "192.0.2.20",
                        "test-token",
                        opener=unexpected_request,
                    )

    def test_updater_refuses_the_wrong_zone_without_touching_a_record(self):
        calls = []

        def opener(request, timeout=None):
            calls.append(request)
            return FakeResponse({"success": True, "result": {
                "id": "b" * 32, "name": "other.example"
            }})

        with self.assertRaisesRegex(ValueError, "zone"):
            update_record(
                "b" * 32, "a" * 32, "dev-api.unissential.org",
                "192.0.2.20", "test-token", opener,
            )
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0].method, "GET")

    def test_updater_rejects_an_update_confirmation_that_is_proxied(self):
        def opener(request, timeout=None):
            if "/dns_records/" not in request.full_url:
                result = {"id": "b" * 32, "name": "unissential.org"}
            else:
                result = {
                    "id": "a" * 32, "name": "dev-api.unissential.org", "type": "A",
                    "content": "192.0.2.20" if request.method == "PATCH" else "192.0.2.10",
                    "proxied": request.method == "PATCH",
                }
            return FakeResponse({"success": True, "result": result})

        with self.assertRaisesRegex(RuntimeError, "did not confirm"):
            update_record(
                "b" * 32, "a" * 32, "dev-api.unissential.org",
                "192.0.2.20", "test-token", opener,
            )

    def test_does_not_patch_when_the_ip_is_already_current(self):
        calls = []

        def opener(request, timeout=None):
            calls.append(request.method)
            if "/dns_records/" not in request.full_url:
                return FakeResponse({"success": True, "result": {
                    "id": "b" * 32, "name": "unissential.org"
                }})
            return FakeResponse(
                {
                    "success": True,
                    "result": {
                        "id": "a" * 32,
                        "type": "A",
                        "name": "dev-api.unissential.org",
                        "content": "192.0.2.20",
                        "proxied": False,
                    },
                }
            )

        self.assertFalse(
            update_record(
                "b" * 32,
                "a" * 32,
                "dev-api.unissential.org",
                "192.0.2.20",
                "test-token",
                opener=opener,
            )
        )
        self.assertEqual(calls, ["GET", "GET"])

    def test_initial_record_requires_exact_zone_record_and_current_ip(self):
        zone_id = "b" * 32
        record_id = "a" * 32
        zone = {"id": zone_id, "name": "unissential.org"}
        record = {
            "id": record_id, "name": "dev-api.unissential.org", "type": "A",
            "proxied": False, "content": "192.0.2.20",
        }

        def verify(zone_value, record_value):
            calls = []

            def opener(request, timeout=None):
                calls.append(request)
                result = record_value if "/dns_records/" in request.full_url else zone_value
                return FakeResponse({"success": True, "result": result})

            validate_initial_record(zone_id, record_id, "192.0.2.20", "test-token", opener)
            self.assertEqual([request.method for request in calls], ["GET", "GET"])

        verify(zone, record)
        for bad_zone, bad_record in [
            ({**zone, "id": "c" * 32}, record),
            ({**zone, "name": "other.example"}, record),
            (zone, {**record, "id": "c" * 32}),
            (zone, {**record, "name": "dev-other.unissential.org"}),
            (zone, {**record, "type": "AAAA"}),
            (zone, {**record, "proxied": True}),
            (zone, {**record, "content": "192.0.2.21"}),
        ]:
            with self.subTest(zone=bad_zone, record=bad_record):
                with self.assertRaises(ValueError):
                    verify(bad_zone, bad_record)

    def test_initial_record_rejects_missing_or_invalid_ids_before_requests(self):
        def unexpected(*_args, **_kwargs):
            self.fail("Invalid configuration must not contact Cloudflare")

        for zone_id, record_id in [("", "a" * 32), ("b" * 32, ""), ("b" * 32, "invalid")]:
            with self.subTest(zone=zone_id, record=record_id):
                with self.assertRaises(ValueError):
                    validate_initial_record(zone_id, record_id, "192.0.2.20", "test-token", unexpected)


if __name__ == "__main__":
    unittest.main()
