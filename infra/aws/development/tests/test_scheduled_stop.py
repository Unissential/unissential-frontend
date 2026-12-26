import os
import sys
import textwrap
import types
import unittest
from pathlib import Path
from unittest.mock import patch

from cfnlint.decode import decode


ROOT = Path(__file__).resolve().parents[4]
TEMPLATE = ROOT / "infra" / "aws" / "development" / "template.yaml"


class FakeClientError(Exception):
    def __init__(self, code):
        self.response = {"Error": {"Code": code}}


class SchedulerStopTests(unittest.TestCase):
    def load_handler(self, command_status="Success", instance_state="running"):
        calls = {"stops": [], "commands": [], "notifications": []}

        class FakeEc2:
            def describe_instances(self, **_kwargs):
                return {
                    "Reservations": [
                        {"Instances": [{"State": {"Name": instance_state}}]}
                    ]
                }

            def stop_instances(self, **kwargs):
                calls["stops"].append(kwargs)

        class FakeSsm:
            def send_command(self, **kwargs):
                calls["commands"].append(kwargs)
                return {"Command": {"CommandId": "synthetic-command"}}

            def get_command_invocation(self, **_kwargs):
                return {"Status": command_status}

        class FakeSns:
            def publish(self, **kwargs):
                calls["notifications"].append(kwargs)

        clients = {"ec2": FakeEc2(), "ssm": FakeSsm(), "sns": FakeSns()}
        fake_boto3 = types.ModuleType("boto3")
        fake_boto3.client = lambda name: clients[name]
        fake_botocore = types.ModuleType("botocore")
        fake_botocore.__path__ = []
        fake_exceptions = types.ModuleType("botocore.exceptions")
        fake_exceptions.ClientError = FakeClientError
        fake_botocore.exceptions = fake_exceptions

        template, errors = decode(str(TEMPLATE))
        self.assertFalse(errors)
        source = template["Resources"]["GracefulStopFunction"]["Properties"]["Code"]["ZipFile"]
        namespace = {}
        with patch.dict(
            sys.modules,
            {"boto3": fake_boto3, "botocore": fake_botocore, "botocore.exceptions": fake_exceptions},
        ):
            exec(compile(textwrap.dedent(source), "scheduled-stop-lambda", "exec"), namespace)
        env_patch = patch.dict(
            os.environ,
            {"INSTANCE_ID": "i-development-test", "ALERT_TOPIC_ARN": "arn:test:topic"},
        )
        env_patch.start()
        self.addCleanup(env_patch.stop)
        return namespace["handler"], calls

    def test_only_stops_after_backup_and_graceful_shutdown_succeed(self):
        handler, calls = self.load_handler()
        result = handler({}, None)

        self.assertEqual(result, {"state": "stopping", "backup": "success"})
        self.assertEqual(calls["commands"][0]["Parameters"]["commands"], [
            "sudo /bin/bash /opt/unissential/infra/aws/development/scripts/stop.sh i-development-test"
        ])
        self.assertEqual(calls["stops"], [])
        self.assertEqual(calls["notifications"], [])

    def test_failed_backup_does_not_stop_and_sends_an_alert(self):
        handler, calls = self.load_handler(command_status="Failed")

        with self.assertRaisesRegex(RuntimeError, "command failed"):
            handler({}, None)

        self.assertEqual(calls["stops"], [])
        self.assertEqual(len(calls["notifications"]), 1)

    def test_already_stopped_instance_skips_backup_and_stop_calls(self):
        handler, calls = self.load_handler(instance_state="stopped")

        self.assertEqual(handler({}, None), {"state": "stopped", "backup": "not-needed"})
        self.assertEqual(calls["commands"], [])
        self.assertEqual(calls["stops"], [])

    def test_default_schedules_are_timezone_aware_weekday_eight_hour_windows(self):
        template = TEMPLATE.read_text(encoding="utf-8")
        self.assertIn("Default: cron(0 8 ? * MON-FRI *)", template)
        self.assertIn("Default: cron(0 16 ? * MON-FRI *)", template)
        self.assertIn("ScheduleExpressionTimezone: !Ref ScheduleTimezone", template)

    def test_scheduled_stop_is_phase_gated_and_fresh_boot_cleanup_needs_no_runtime_env(self):
        infra = TEMPLATE.parent
        stop_script = (infra / "scripts" / "stop.sh").read_text(encoding="utf-8")
        stop_services = (infra / "scripts" / "services-stop.sh").read_text(encoding="utf-8")
        guard = stop_script.index("phase-state")
        backup = stop_script.index("backup.sh")
        self.assertLess(guard, backup)
        self.assertIn('!= "finalized"', stop_script)
        self.assertIn("stop-in-progress:", stop_script)
        self.assertNotIn("runtime.env", stop_services)
        self.assertIn("com.docker.compose.project=unissential-development", stop_services)
        self.assertIn("com.docker.compose.service=${service}", stop_services)
        self.assertIn("flock -x -w 120", stop_script)
        self.assertIn("aws ec2 stop-instances", stop_script)
        self.assertIn("systemctl stop unissential.service", stop_script)
        self.assertIn("restore-scheduled-stop", stop_script)

    def test_lambda_restoration_is_locked_and_preserves_stop_status(self):
        template = TEMPLATE.read_text(encoding="utf-8")
        self.assertIn("restore-scheduled-stop", template)
        self.assertIn("flock -x -w 120 /run/lock/unissential-dev-finalize.lock", template)
        self.assertIn("restoration ", template)


if __name__ == "__main__":
    unittest.main()
