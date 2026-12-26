import json
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import call, patch

from cfnlint.decode import decode

INFRA = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(INFRA / "scripts"))
import bootstrap_phase


class BootstrapPhaseTests(unittest.TestCase):
    def setUp(self):
        self.public = {
            "API_HOSTNAME": "dev-api.unissential.org",
            "AWS_REGION": "us-east-2",
            "CLOUDFLARE_SECRET_NAME": "synthetic-secret",
            "CLOUDFLARE_ZONE_ID": "b" * 32,
            "STACK_NAME": "test-stack",
        }

    def invoke(self, *, validation_error=None, readiness_error=None):
        with patch.object(bootstrap_phase, "SUCCESS_MARKER"), \
                patch.object(bootstrap_phase, "READY_TOKEN"), \
                patch.object(bootstrap_phase, "BOOT_ID") as boot_id, \
                patch.object(bootstrap_phase, "FINALIZED_RECORD") as previous, \
                patch.object(bootstrap_phase, "PHASE_STATE") as phase_state, \
                patch.object(bootstrap_phase, "read_properties", return_value=self.public), \
                patch.object(bootstrap_phase, "fetch_secret", return_value={"api_token": "synthetic-token"}), \
                patch.object(bootstrap_phase, "get_public_ip", return_value="192.0.2.20"), \
                patch.object(bootstrap_phase, "validate_initial_record", side_effect=validation_error) as validate, \
                patch.object(bootstrap_phase, "atomic_config") as write, \
                patch.object(bootstrap_phase, "run") as run, \
                patch.object(bootstrap_phase, "check_readiness", side_effect=readiness_error) as ready, \
                patch.object(bootstrap_phase, "enable_schedules"), \
                patch.object(bootstrap_phase, "deactivate") as deactivate:
            previous.exists.return_value = False
            phase_state.read_text.return_value = "bootstrap"
            boot_id.read_text.return_value = "synthetic-boot-id"
            try:
                bootstrap_phase.finalize("a" * 32)
            except Exception:
                return validate, write, run, ready, deactivate, sys.exc_info()[1]
            return validate, write, run, ready, deactivate, None

    def test_finalization_validates_before_start_and_readiness_precedes_cf_activation(self):
        events = []
        with patch.object(bootstrap_phase, "SUCCESS_MARKER"), \
                patch.object(bootstrap_phase, "READY_TOKEN"), \
                patch.object(bootstrap_phase, "BOOT_ID") as boot_id, \
                patch.object(bootstrap_phase, "FINALIZED_RECORD") as previous, \
                patch.object(bootstrap_phase, "PHASE_STATE") as phase_state, \
                patch.object(bootstrap_phase, "read_properties", return_value=self.public), \
                patch.object(bootstrap_phase, "fetch_secret", return_value={"api_token": "synthetic-token"}), \
                patch.object(bootstrap_phase, "get_public_ip", return_value="192.0.2.20"), \
                patch.object(bootstrap_phase, "validate_initial_record", side_effect=lambda *a: events.append("validate")), \
                patch.object(bootstrap_phase, "atomic_config", side_effect=lambda *a: events.append("write")), \
                patch.object(bootstrap_phase, "run", side_effect=lambda *a, **k: events.append(a[1])), \
                patch.object(bootstrap_phase, "check_readiness", side_effect=lambda: events.append("ready")), \
                patch.object(bootstrap_phase, "deactivate") as deactivate:
            previous.exists.return_value = False
            phase_state.read_text.return_value = "bootstrap"
            boot_id.read_text.return_value = "synthetic-boot-id"
            bootstrap_phase.finalize("a" * 32)
        self.assertEqual(events.count("validate"), 1)
        self.assertLess(events.index("validate"), events.index("start"))
        self.assertIn("ready", events)
        deactivate.assert_not_called()

    def test_validation_failure_never_starts_or_enables_services(self):
        validate, write, run, ready, deactivate, error = self.invoke(validation_error=ValueError("invalid"))
        self.assertIsInstance(error, ValueError)
        self.assertEqual(write.call_count, 1)
        run.assert_not_called()
        ready.assert_not_called()
        deactivate.assert_called_once()

    def test_readiness_failure_deactivates_without_enabling_services(self):
        validate, write, run, ready, deactivate, error = self.invoke(readiness_error=RuntimeError("not ready"))
        self.assertIsInstance(error, RuntimeError)
        self.assertEqual(run.call_args_list, [call("systemctl", "start", "unissential.service")])
        deactivate.assert_called_once()

    def test_https_readiness_retries_without_disabling_certificate_validation(self):
        failure = subprocess.CalledProcessError(1, ["curl"])
        with patch.object(bootstrap_phase, "run", side_effect=[None, None, failure, None]) as run, \
                patch.object(bootstrap_phase.time, "sleep") as sleep:
            bootstrap_phase.check_readiness()
        self.assertEqual(run.call_count, 4)
        sleep.assert_called_once_with(5)
        command = run.call_args.args
        self.assertIn("--resolve", command)
        self.assertNotIn("--insecure", command)
        self.assertEqual(command[-1], "https://dev-api.unissential.org/api/ready")

    def test_invalid_record_fails_before_network(self):
        with patch.object(bootstrap_phase, "SUCCESS_MARKER"), \
                patch.object(bootstrap_phase, "PHASE_STATE") as phase_state, \
                patch.object(bootstrap_phase, "atomic_config"), \
                patch.object(bootstrap_phase, "read_properties") as read, \
                patch.object(bootstrap_phase, "deactivate") as deactivate:
            phase_state.read_text.return_value = "bootstrap"
            with self.assertRaises(ValueError):
                bootstrap_phase.finalize("")
        read.assert_not_called()
        deactivate.assert_called_once()

    def test_repeated_finalization_is_safe(self):
        first = self.invoke()
        second = self.invoke()
        self.assertIsNone(first[-1])
        self.assertIsNone(second[-1])
        self.assertEqual(first[2].call_args_list, second[2].call_args_list)

    def test_interruption_cleanup_fails_closed(self):
        with patch.object(bootstrap_phase, "SUCCESS_MARKER") as marker, \
                patch.object(bootstrap_phase, "deactivate") as deactivate:
            marker.exists.return_value = False
            bootstrap_phase.recover()
            deactivate.assert_called_once()
            marker.exists.return_value = True
            bootstrap_phase.recover()
            deactivate.assert_called_once()

    def test_finalization_rejects_pending_scheduled_stop_before_markers_change(self):
        with patch.object(bootstrap_phase, "PHASE_STATE") as phase_state, \
                patch.object(bootstrap_phase, "SUCCESS_MARKER") as marker, \
                patch.object(bootstrap_phase, "atomic_state") as state, \
                patch.object(bootstrap_phase, "deactivate") as deactivate:
            phase_state.read_text.return_value = "stop-in-progress:old-boot"
            with self.assertRaisesRegex(RuntimeError, "pending"):
                bootstrap_phase.finalize("a" * 32)
        marker.unlink.assert_not_called()
        state.assert_not_called()
        deactivate.assert_called_once()

    def test_boot_recovery_deactivates_ready_or_finalizing_state(self):
        with patch.object(bootstrap_phase, "PHASE_STATE") as phase_state, \
                patch.object(bootstrap_phase, "deactivate") as deactivate:
            phase_state.read_text.return_value = "ready"
            bootstrap_phase.boot_recover()
            deactivate.assert_called_once()

    def test_ready_service_guard_rejects_token_from_a_previous_boot(self):
        with patch.object(bootstrap_phase, "PHASE_STATE") as phase_state, \
                patch.object(bootstrap_phase, "READY_TOKEN") as ready_token, \
                patch.object(bootstrap_phase, "BOOT_ID") as boot_id:
            phase_state.read_text.return_value = "ready"
            ready_token.read_text.return_value = "old-boot"
            boot_id.read_text.return_value = "new-boot"
            with self.assertRaisesRegex(RuntimeError, "stale"):
                bootstrap_phase.assert_service_start_allowed("application")

    def test_ready_service_guard_accepts_only_current_boot_token(self):
        with patch.object(bootstrap_phase, "PHASE_STATE") as phase_state, \
                patch.object(bootstrap_phase, "READY_TOKEN") as ready_token, \
                patch.object(bootstrap_phase, "BOOT_ID") as boot_id:
            phase_state.read_text.return_value = "ready"
            ready_token.read_text.return_value = "same-boot"
            boot_id.read_text.return_value = "same-boot"
            bootstrap_phase.assert_service_start_allowed("dns")

    def test_schedule_disable_preserves_configuration_and_skips_missing_or_disabled_schedules(self):
        names = bootstrap_phase.schedule_names(self.public)
        enabled = subprocess.CompletedProcess(
            [], 0, (
                '{"Name":"' + names[0] + '","GroupName":"default","State":"ENABLED",'
                '"ScheduleExpression":"cron(0 16 ? * MON-FRI *)",'
                '"ScheduleExpressionTimezone":"America/New_York",'
                '"FlexibleTimeWindow":{"Mode":"OFF"},'
                '"Target":{"Arn":"arn:aws:lambda:us-east-2:123:function:stop",'
                '"RoleArn":"arn:aws:iam::123:role:schedule","RetryPolicy":'
                '{"MaximumEventAgeInSeconds":3600,"MaximumRetryAttempts":2}}}'
            ).encode(), b"",
        )
        updated = subprocess.CompletedProcess([], 0, b"{}", b"")
        disabled = subprocess.CompletedProcess(
            [], 0, ('{"Name":"' + names[1] + '","State":"DISABLED"}').encode(), b"",
        )
        with patch.object(bootstrap_phase.subprocess, "run",
                          side_effect=[enabled, updated, disabled]) as aws:
            bootstrap_phase.disable_schedules(self.public)

        self.assertEqual(aws.call_count, 3)
        update_args = aws.call_args_list[1].args[0]
        payload = json.loads(update_args[update_args.index("--cli-input-json") + 1])
        self.assertEqual(payload["State"], "DISABLED")
        self.assertEqual(payload["Target"]["Arn"], "arn:aws:lambda:us-east-2:123:function:stop")
        self.assertEqual(payload["ScheduleExpressionTimezone"], "America/New_York")

    def test_schedule_disable_attempts_the_second_schedule_after_a_failure(self):
        denied = subprocess.CompletedProcess([], 1, b"", b"AccessDeniedException")
        missing = subprocess.CompletedProcess([], 1, b"", b"ResourceNotFoundException")
        with patch.object(bootstrap_phase.subprocess, "run", side_effect=[denied, missing]) as aws:
            with self.assertRaisesRegex(RuntimeError, "could not be disabled"):
                bootstrap_phase.disable_schedules(self.public)
        self.assertEqual(aws.call_count, 2)

    def test_existing_finalization_updates_changed_ip_before_revalidation(self):
        events = []
        with patch.object(bootstrap_phase, "SUCCESS_MARKER"), \
                patch.object(bootstrap_phase, "READY_TOKEN"), \
                patch.object(bootstrap_phase, "BOOT_ID") as boot_id, \
                patch.object(bootstrap_phase, "FINALIZED_RECORD") as previous, \
                patch.object(bootstrap_phase, "PHASE_STATE") as phase_state, \
                patch.object(bootstrap_phase, "read_properties", return_value=self.public), \
                patch.object(bootstrap_phase, "fetch_secret", return_value={"api_token": "synthetic-token"}), \
                patch.object(bootstrap_phase, "get_public_ip", return_value="192.0.2.21"), \
                patch.object(bootstrap_phase, "update_record", side_effect=lambda *a: events.append("update")), \
                patch.object(bootstrap_phase, "validate_initial_record", side_effect=lambda *a: events.append("validate")), \
                patch.object(bootstrap_phase, "atomic_config"), \
                patch.object(bootstrap_phase, "run"), \
                patch.object(bootstrap_phase, "check_readiness"), \
                patch.object(bootstrap_phase, "enable_schedules"), \
                patch.object(bootstrap_phase, "deactivate"):
            previous.exists.return_value = True
            previous.read_text.return_value = "a" * 32
            phase_state.read_text.return_value = "finalized"
            boot_id.read_text.return_value = "synthetic-boot-id"
            bootstrap_phase.finalize("a" * 32)
        self.assertEqual(events, ["update", "validate"])

    def test_bootstrap_disables_services_without_touching_database(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            dns = root / "dns.env"
            final = root / "finalized-record"
            marker = root / "success"
            database = root / "database"
            events = []
            for path in (dns, final, marker, database):
                path.write_text("synthetic", encoding="ascii")
            with patch.object(bootstrap_phase, "DNS_CONFIG", dns), \
                    patch.object(bootstrap_phase, "FINALIZED_RECORD", final), \
                    patch.object(bootstrap_phase, "SUCCESS_MARKER", marker), \
                    patch.object(bootstrap_phase, "READY_TOKEN", root / "ready-token"), \
                    patch.object(bootstrap_phase, "RUNTIME_ENV", root / "missing-runtime"), \
                    patch.object(bootstrap_phase, "PHASE_STATE", root / "phase-state"), \
                    patch.object(bootstrap_phase, "read_properties", return_value=self.public), \
                    patch.object(bootstrap_phase, "disable_schedules",
                                 side_effect=lambda _public: events.append("schedules")) as disable_schedules, \
                    patch.object(bootstrap_phase, "atomic_config"), \
                    patch.object(bootstrap_phase, "run", side_effect=lambda *a, **k: events.append("shutdown")) as run:
                bootstrap_phase.main(["bootstrap"])
            disable_schedules.assert_called_once_with(self.public)
            self.assertEqual(events[0], "schedules")
            self.assertEqual(run.call_args_list, [
                call("systemctl", "disable", "unissential-dev-dns-update.timer", timeout=120),
                call("systemctl", "stop", "unissential-dev-dns-update.timer", timeout=120),
                call("systemctl", "stop", "unissential-dev-dns-update.service", timeout=120),
                call("systemctl", "disable", "unissential.service", timeout=120),
                call("systemctl", "stop", "unissential.service", timeout=120),
                call("bash", str(bootstrap_phase.INFRA / "scripts" / "services-stop.sh"), timeout=900),
            ])
            self.assertFalse(dns.exists())
            self.assertTrue(final.exists())
            self.assertFalse(marker.exists())
            self.assertEqual(database.read_text(encoding="ascii"), "synthetic")

    def test_bootstrap_preserves_record_identity_for_retry_and_rollback(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            final = root / "finalized-record"
            final.write_text("a" * 32, encoding="ascii")
            with patch.object(bootstrap_phase, "FINALIZED_RECORD", final), \
                    patch.object(bootstrap_phase, "SUCCESS_MARKER"), \
                    patch.object(bootstrap_phase, "READY_TOKEN", root / "ready-token"), \
                    patch.object(bootstrap_phase, "DNS_CONFIG"), \
                    patch.object(bootstrap_phase, "RUNTIME_ENV") as runtime, \
                    patch.object(bootstrap_phase, "read_properties", return_value=self.public), \
                    patch.object(bootstrap_phase, "disable_schedules"), \
                    patch.object(bootstrap_phase, "atomic_config"), \
                    patch.object(bootstrap_phase, "run"):
                runtime.exists.return_value = False
                bootstrap_phase.deactivate()
            self.assertEqual(final.read_text(encoding="ascii"), "a" * 32)

    def test_cleanup_stops_containers_even_when_start_service_failed(self):
        with tempfile.TemporaryDirectory() as root:
            with patch.object(bootstrap_phase, "SUCCESS_MARKER", Path(root) / "success"), \
                patch.object(bootstrap_phase, "DNS_CONFIG", Path(root) / "dns.env"), \
                patch.object(bootstrap_phase, "PHASE_STATE", Path(root) / "phase-state"), \
                patch.object(bootstrap_phase, "READY_TOKEN", Path(root) / "ready-token"), \
                patch.object(bootstrap_phase, "FINALIZED_RECORD", Path(root) / "finalized-record"), \
                patch.object(bootstrap_phase, "RUNTIME_ENV") as runtime, \
                patch.object(bootstrap_phase, "read_properties", return_value=self.public), \
                patch.object(bootstrap_phase, "disable_schedules"), \
                patch.object(bootstrap_phase, "postgres_running", return_value=False), \
                patch.object(bootstrap_phase, "atomic_config"), \
                patch.object(bootstrap_phase, "run") as run:
                runtime.exists.return_value = True
                bootstrap_phase.deactivate()
            self.assertEqual(run.call_args_list[-1], call(
                "bash", str(bootstrap_phase.INFRA / "scripts" / "services-stop.sh"), timeout=900
            ))
            self.assertNotIn(call(
                "bash", str(bootstrap_phase.INFRA / "scripts" / "backup.sh"), timeout=900
            ), run.call_args_list)

    def test_cleanup_attempts_remaining_steps_after_a_shutdown_failure(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            dns = root / "dns.env"
            dns.write_text("synthetic", encoding="ascii")

            def run_command(*args, **kwargs):
                if args[:3] == ("systemctl", "stop", "unissential-dev-dns-update.service"):
                    raise subprocess.CalledProcessError(1, args)

            with patch.object(bootstrap_phase, "SUCCESS_MARKER", root / "success"), \
                    patch.object(bootstrap_phase, "DNS_CONFIG", dns), \
                    patch.object(bootstrap_phase, "PHASE_STATE", root / "phase-state"), \
                    patch.object(bootstrap_phase, "READY_TOKEN", root / "ready-token"), \
                    patch.object(bootstrap_phase, "FINALIZED_RECORD", root / "finalized-record"), \
                    patch.object(bootstrap_phase, "RUNTIME_ENV", root / "missing-runtime"), \
                    patch.object(bootstrap_phase, "read_properties", return_value=self.public), \
                    patch.object(bootstrap_phase, "disable_schedules"), \
                    patch.object(bootstrap_phase, "atomic_config"), \
                    patch.object(bootstrap_phase, "run", side_effect=run_command) as run:
                with self.assertRaisesRegex(RuntimeError, "deactivation steps"):
                    bootstrap_phase.deactivate()

            self.assertEqual(run.call_count, 6)
            self.assertFalse(dns.exists())
            self.assertEqual(run.call_args_list[-1].args[:2], ("bash", str(
                bootstrap_phase.INFRA / "scripts" / "services-stop.sh"
            )))

    def test_backup_failure_is_reported_after_all_shutdown_steps_are_attempted(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            backup = str(bootstrap_phase.INFRA / "scripts" / "backup.sh")
            runtime = root / "runtime.env"
            runtime.write_text("synthetic", encoding="ascii")

            def run_command(*args, **kwargs):
                if args[:2] == ("bash", backup):
                    raise subprocess.CalledProcessError(1, args)

            with patch.object(bootstrap_phase, "SUCCESS_MARKER", root / "success"), \
                    patch.object(bootstrap_phase, "READY_TOKEN", root / "ready-token"), \
                    patch.object(bootstrap_phase, "DNS_CONFIG", root / "dns.env"), \
                    patch.object(bootstrap_phase, "PHASE_STATE", root / "phase-state"), \
                    patch.object(bootstrap_phase, "FINALIZED_RECORD", root / "finalized-record"), \
                    patch.object(bootstrap_phase, "RUNTIME_ENV", runtime), \
                    patch.object(bootstrap_phase, "read_properties", return_value=self.public), \
                    patch.object(bootstrap_phase, "disable_schedules"), \
                    patch.object(bootstrap_phase, "postgres_running", return_value=True), \
                    patch.object(bootstrap_phase, "atomic_config"), \
                    patch.object(bootstrap_phase, "run", side_effect=run_command) as run:
                with self.assertRaisesRegex(RuntimeError, "deactivation steps"):
                    bootstrap_phase.deactivate()

            backup_call = call("bash", backup, timeout=900)
            stop_call = call(
                "bash", str(bootstrap_phase.INFRA / "scripts" / "services-stop.sh"), timeout=900
            )
            self.assertLess(run.call_args_list.index(backup_call), run.call_args_list.index(stop_call))

    def test_wrong_previously_finalized_record_fails_without_dns_update(self):
        with patch.object(bootstrap_phase, "SUCCESS_MARKER"), \
                patch.object(bootstrap_phase, "FINALIZED_RECORD") as previous, \
                patch.object(bootstrap_phase, "PHASE_STATE") as phase_state, \
                patch.object(bootstrap_phase, "read_properties", return_value=self.public), \
                patch.object(bootstrap_phase, "fetch_secret", return_value={"api_token": "synthetic-token"}), \
                patch.object(bootstrap_phase, "get_public_ip", return_value="192.0.2.21"), \
                patch.object(bootstrap_phase, "update_record") as update, \
                patch.object(bootstrap_phase, "atomic_config"), \
                patch.object(bootstrap_phase, "deactivate") as deactivate:
            previous.exists.return_value = True
            previous.read_text.return_value = "c" * 32
            phase_state.read_text.return_value = "finalized"
            with self.assertRaisesRegex(ValueError, "bootstrap"):
                bootstrap_phase.finalize("a" * 32)
        update.assert_not_called()
        deactivate.assert_called_once()

    def test_template_sequences_one_phase_association_and_disabled_bootstrap_schedules(self):
        template, errors = decode(str(INFRA / "template.yaml"))
        self.assertFalse(errors)
        resources = template["Resources"]
        association = resources["PhaseAssociation"]
        self.assertEqual(association["Properties"]["Targets"], [
            {"Key": "InstanceIds", "Values": [{"Ref": "DevelopmentInstance"}]}
        ])
        commands = association["Properties"]["Parameters"]["commands"][0]["Fn::Sub"]
        self.assertIn("DeploymentPhase", commands)
        self.assertIn("bootstrap_phase.py bootstrap", commands)
        self.assertIn("unissential-dev-finalize.service", commands)
        self.assertIn("systemctl start unissential-dev-finalize.service", commands)
        self.assertNotIn("flock -x -w 120 /run/lock/unissential-dev-finalize.lock systemctl start", commands)
        for name in ("StartInstanceSchedule", "StopInstanceSchedule"):
            self.assertEqual(resources[name]["DependsOn"], "PhaseAssociation")
            self.assertEqual(
                resources[name]["Properties"]["State"]["Fn::If"],
                ["IsFinalized", "ENABLED", "DISABLED"],
            )
        self.assertNotIn("BootstrapAssociation", resources)
        self.assertNotIn("FinalizationAssociation", resources)
        self.assertNotIn("FinalizationCompensation", resources)
        self.assertNotIn("FinalizationCleanupFunction", resources)
        self.assertNotIn("FinalizationCleanupRole", resources)
        user_data = str(resources["DevelopmentInstance"]["Properties"]["UserData"])
        self.assertNotIn("${CloudflareRecordId}", user_data)
        self.assertNotIn("${DeploymentPhase}", user_data)
        self.assertIn("systemctl start unissential-dev-dns-update.service", user_data)
        self.assertIn("guard application", user_data)
        self.assertIn("for attempt in $(seq 1 12)", user_data)
        self.assertIn("bootstrap_phase.py recover", user_data)
        self.assertIn("bootstrap_phase.py boot-recover", user_data)
        self.assertIn("/var/lib/unissential/phase-state", user_data)
        self.assertIn("bootstrap-ready", user_data)
        self.assertNotIn("systemctl enable --now unissential-dev-dns-update.timer", user_data)
        self.assertNotIn("systemctl start unissential.service", user_data)
        self.assertFalse(resources["DevelopmentInstance"]["Properties"]["BlockDeviceMappings"][0]["Ebs"]["DeleteOnTermination"])
        policies = resources["RuntimeRole"]["Properties"]["Policies"]
        schedule_policy = next(policy for policy in policies if policy["PolicyName"] == "unissential-dev-schedule-control")
        statement = schedule_policy["PolicyDocument"]["Statement"][0]
        self.assertEqual(statement["Action"], ["scheduler:GetSchedule", "scheduler:UpdateSchedule"])
        self.assertEqual(len(statement["Resource"]), 2)
        self.assertEqual(statement["Resource"], [
            {"Fn::Sub": "arn:${AWS::Partition}:scheduler:${AWS::Region}:${AWS::AccountId}:schedule/default/unissential-dev-start"},
            {"Fn::Sub": "arn:${AWS::Partition}:scheduler:${AWS::Region}:${AWS::AccountId}:schedule/default/unissential-dev-stop"},
        ])
        pass_role = schedule_policy["PolicyDocument"]["Statement"][1]
        self.assertEqual(pass_role["Action"], "iam:PassRole")
        self.assertEqual(pass_role["Condition"]["StringEquals"]["iam:PassedToService"],
                         "scheduler.amazonaws.com")
        ami = template["Parameters"]["ImageAmi"]
        self.assertEqual(ami["Type"], "AWS::EC2::Image::Id")
        self.assertIn("ami-", ami["AllowedPattern"])
        service = user_data
        self.assertIn("Restart=on-failure", service)
        self.assertIn("RestartSec=30", service)

    def test_template_conditionally_requires_a_valid_record(self):
        template, errors = decode(str(INFRA / "template.yaml"))
        self.assertFalse(errors)
        parameter = template["Parameters"]["CloudflareRecordId"]
        rule = template["Rules"]["FinalizedRequiresRecord"]

        def evaluate(expression, values):
            if not isinstance(expression, dict):
                return expression
            if "Ref" in expression:
                return values[expression["Ref"]]
            if "Fn::Equals" in expression:
                left, right = expression["Fn::Equals"]
                return evaluate(left, values) == evaluate(right, values)
            if "Fn::Not" in expression:
                return not evaluate(expression["Fn::Not"][0], values)
            raise AssertionError("Unexpected rule expression")

        for phase, record, expected in [
            ("bootstrap", "", True), ("finalized", "", False),
            ("finalized", "invalid", False), ("finalized", "a" * 32, True),
        ]:
            values = {"DeploymentPhase": phase, "CloudflareRecordId": record}
            valid_pattern = re.fullmatch(parameter["AllowedPattern"], record) is not None
            condition = evaluate(rule["RuleCondition"], values)
            assertion = evaluate(rule["Assertions"][0]["Assert"], values)
            self.assertEqual(valid_pattern and (not condition or assertion), expected)


if __name__ == "__main__":
    unittest.main()
