import os
import sys
import textwrap
import types
import unittest
from pathlib import Path
from unittest.mock import patch

from cfnlint.decode import decode


ROOT = Path(__file__).resolve().parents[4]
TEMPLATE = ROOT / "infra" / "aws" / "day031-development" / "template.yaml"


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
            {"INSTANCE_ID": "i-day031-test", "ALERT_TOPIC_ARN": "arn:test:topic"},
        )
        env_patch.start()
        self.addCleanup(env_patch.stop)
        return namespace["handler"], calls

    def test_only_stops_after_backup_and_graceful_shutdown_succeed(self):
        handler, calls = self.load_handler()
        result = handler({}, None)

        self.assertEqual(result, {"state": "stopping", "backup": "success"})
        self.assertEqual(calls["commands"][0]["Parameters"]["commands"], [
            "sudo /bin/bash /opt/unissential/infra/aws/day031-development/scripts/stop.sh"
        ])
        self.assertEqual(len(calls["stops"]), 1)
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


if __name__ == "__main__":
    unittest.main()
