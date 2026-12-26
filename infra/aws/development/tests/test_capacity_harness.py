import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch


TESTS = Path(__file__).resolve().parent
INFRA = TESTS.parent
spec = importlib.util.spec_from_file_location("capacity", TESTS / "run_local_capacity.py")
capacity = importlib.util.module_from_spec(spec)
spec.loader.exec_module(capacity)


class CapacityHarnessTests(unittest.TestCase):
    def test_stats_memory_units(self):
        self.assertEqual(capacity.parse_memory("1.5GiB"), 1610612736)
        self.assertEqual(capacity.parse_memory("24 MB"), 24000000)
        with self.assertRaises(ValueError):
            capacity.parse_memory("unavailable")

    def test_idle_and_workload_samples_require_all_active_containers(self):
        project = "unissential-dev-capacity-test"
        services = {f"{project}-{name}-1" for name in ("postgres", "backend", "caddy", "broker")}
        self.assertTrue(capacity.sample_covers_phase("idle", services, project))
        self.assertFalse(capacity.sample_covers_phase("workload", services, project))
        self.assertTrue(capacity.sample_covers_phase("workload", services | {project + "-workload"}, project))
        self.assertFalse(capacity.sample_covers_phase("idle", services - {project + "-caddy-1"}, project))

    def test_recorder_preserves_partial_events_and_refuses_overwrite(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "results.jsonl"
            recorder = capacity.Recorder(path)
            recorder.write("phase", name="migration")
            self.assertEqual(json.loads(path.read_text())["name"], "migration")
            recorder.close()
            with self.assertRaises(FileExistsError):
                capacity.Recorder(path)

    def test_only_empty_isolated_test_network_may_be_reused(self):
        network = {
            "Labels": {"com.docker.compose.project": "unissential-dev-capacity-synthetic"},
            "Internal": True, "Containers": {},
            "IPAM": {"Config": [{"Subnet": "172.29.231.0/24", "Gateway": "172.29.231.254"}]},
        }
        self.assertTrue(capacity.is_reusable_network(network))
        self.assertFalse(capacity.is_reusable_network(dict(network, Containers={"existing": {}})))
        self.assertFalse(capacity.is_reusable_network(dict(network, Internal=False)))
        self.assertFalse(capacity.is_reusable_network(dict(network, Labels={"com.docker.compose.project": "production"})))

    def test_harness_removes_aws_credentials_from_environment(self):
        with tempfile.TemporaryDirectory() as directory:
            recorder = capacity.Recorder(Path(directory) / "results.jsonl")
            try:
                with patch.dict(os.environ, {"AWS_ACCESS_KEY_ID": "synthetic", "AWS_SECRET_ACCESS_KEY": "synthetic"}):
                    harness = capacity.Harness(recorder)
                self.assertNotIn("AWS_ACCESS_KEY_ID", harness.env)
                self.assertNotIn("AWS_SECRET_ACCESS_KEY", harness.env)
                self.assertEqual(harness.env["AWS_REGION"], "us-east-2")
                self.assertEqual(harness.env["COMPOSE_DISABLE_ENV_FILE"], "1")
                self.assertEqual(harness.env["DB_NAME"], "unissential")
                self.assertFalse(harness.owns_resources)
            finally:
                recorder.close()

    def test_explicit_docker_endpoint_is_rejected_without_docker_commands(self):
        with tempfile.TemporaryDirectory() as directory:
            output = str(Path(directory) / "results.jsonl")
            with patch.dict(os.environ, {"DOCKER_HOST": "tcp://example.test:2375"}), \
                    patch.object(sys, "argv", ["capacity", "--output", output]), \
                    patch.object(capacity, "command") as command:
                self.assertEqual(capacity.main(), 1)
            command.assert_not_called()
            self.assertEqual(json.loads(Path(output).read_text())["phase"], "initialization")

    def test_failed_service_stop_marks_run_incomplete(self):
        with tempfile.TemporaryDirectory() as directory:
            output = str(Path(directory) / "results.jsonl")
            harness = MagicMock()
            harness.sampler = None
            harness.owns_resources = True
            harness.project = "unissential-dev-capacity-test"
            harness.stop_owned.side_effect = RuntimeError("synthetic stop error")
            with patch.object(sys, "argv", ["capacity", "--output", output]), \
                    patch.object(capacity, "Harness", return_value=harness):
                self.assertEqual(capacity.main(), 1)
            events = [json.loads(line) for line in Path(output).read_text().splitlines()]
            self.assertTrue(any(event["kind"] == "finalization_error" for event in events))

    def test_interrupted_one_off_container_is_stopped_only_if_owned(self):
        with tempfile.TemporaryDirectory() as directory:
            recorder = capacity.Recorder(Path(directory) / "results.jsonl")
            try:
                harness = capacity.Harness(recorder)
                harness.dc = MagicMock(return_value=subprocess.CompletedProcess([], 0, "", ""))
                harness.run = MagicMock(side_effect=[
                    subprocess.CompletedProcess([], 0, f"abcdef123456 {harness.project}-workload\n", ""),
                    subprocess.CompletedProcess([], 0, "", ""),
                ])
                harness.stop_owned()
                self.assertEqual(harness.run.call_args.args[0], ["docker", "stop", "-t", "30", "abcdef123456"])
                harness.run = MagicMock(return_value=subprocess.CompletedProcess([], 0, "abcdef123456 unrelated\n", ""))
                with self.assertRaises(RuntimeError):
                    harness.stop_owned()
                self.assertEqual(harness.run.call_count, 1)
            finally:
                recorder.close()

    def test_compose_uses_private_networks_and_test_only_database_volume(self):
        with tempfile.TemporaryDirectory() as directory:
            recorder = capacity.Recorder(Path(directory) / "results.jsonl")
            try:
                harness = capacity.Harness(recorder)
                result = subprocess.run(
                    harness.compose + [
                        "--profile", "setup", "--profile", "migration", "--profile", "workload",
                        "--profile", "recovery", "config", "--format", "json",
                    ],
                    env=harness.env, capture_output=True, text=True, timeout=30, check=True,
                )
                config = json.loads(result.stdout)
                services = config["services"]
                postgres = services["postgres"]
                data = next(v for v in postgres["volumes"] if v["target"] == "/var/lib/postgresql/data")
                self.assertEqual((data["type"], data["source"]), ("volume", "capacity_postgres"))
                for service in services.values():
                    for volume in service.get("volumes", []):
                        self.assertNotIn("/srv/unissential", str(volume.get("source", "")))
                    for key in ("DATABASE_URL", "DB_PASSWORD", "JWT_SECRET", "SMTP_PASSWORD"):
                        self.assertNotIn(key, service.get("environment", {}))
                self.assertTrue(config["networks"]["app"]["internal"])
                self.assertTrue(config["networks"]["database"]["internal"])
                self.assertEqual(services["broker"]["networks"]["app"]["ipv4_address"], "172.29.231.1")
                self.assertEqual(services["backend"]["networks"]["app"]["ipv4_address"], "172.29.231.2")
                self.assertEqual(services["workload"]["environment"]["UNISSENTIAL_SECRET_SCOPE"], "migration")
            finally:
                recorder.close()


if __name__ == "__main__":
    unittest.main()
