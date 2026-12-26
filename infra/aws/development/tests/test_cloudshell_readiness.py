import contextlib
import importlib.util
import io
import json
import subprocess
import unittest
from pathlib import Path
from unittest import mock


path = Path(__file__).resolve().parents[1] / "scripts" / "cloudshell_readiness.py"
spec = importlib.util.spec_from_file_location("cloudshell_readiness", path)
readiness = importlib.util.module_from_spec(spec)
spec.loader.exec_module(readiness)


class CloudShellReadinessTests(unittest.TestCase):
    def test_account_mismatch_stops_before_other_checks(self):
        response = subprocess.CompletedProcess([], 0, '{"Account":"999999999999"}', "")
        with mock.patch("builtins.input", return_value="111111111111"), \
             mock.patch.object(readiness.subprocess, "run", return_value=response) as run, \
             contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(readiness.main(), 1)
        self.assertEqual(run.call_count, 1)
        self.assertEqual(run.call_args.args[0][1:3], ["sts", "get-caller-identity"])

    def test_complete_read_only_flow_with_synthetic_data(self):
        price = json.dumps({
            "product": {"attributes": {"usagetype": "test"}},
            "terms": {"OnDemand": {"term": {"priceDimensions": {
                "dimension": {"unit": "Hours", "pricePerUnit": {"USD": "0.01"}}
            }}}},
        })

        def fake_aws(inspector, label, service, operation, *args, **kwargs):
            self.assertIn((service, operation), readiness.READ_ONLY)
            if service == "sts":
                return {"Account": "111111111111"}
            if service == "freetier":
                return {"accountPlanType": "FREE", "accountPlanStatus": "ACTIVE"}
            if service == "billing":
                return {"credits": []}
            if operation == "describe-budgets":
                return {"Budgets": []}
            if operation == "get-account":
                return {"ProductionAccessEnabled": False, "SendingEnabled": True}
            if operation == "list-email-identities":
                return {"EmailIdentities": []}
            if service == "pricing":
                return {"PriceList": [price]}
            return 0

        output = io.StringIO()
        with mock.patch("builtins.input", side_effect=["111111111111", ""]), \
             mock.patch.object(readiness.Inspector, "aws", autospec=True, side_effect=fake_aws), \
             contextlib.redirect_stdout(output):
            self.assertEqual(readiness.main(), 0)
        self.assertIn("Read-only checks finished", output.getvalue())
        self.assertNotIn("111111111111", output.getvalue())

    def test_errors_are_redacted_and_endpoint_overrides_ignored(self):
        response = subprocess.CompletedProcess(
            [], 1, "", "An error occurred (AccessDeniedException): secret-token-value",
        )
        output = io.StringIO()
        with mock.patch.object(readiness.subprocess, "run", return_value=response) as run, \
             contextlib.redirect_stdout(output):
            inspector = readiness.Inspector()
            self.assertIsNone(inspector.aws("test", "sts", "get-caller-identity"))
        self.assertEqual(inspector.failures, 1)
        self.assertIn("AccessDeniedException", output.getvalue())
        self.assertNotIn("secret-token-value", output.getvalue())
        self.assertEqual(run.call_args.kwargs["env"]["AWS_IGNORE_CONFIGURED_ENDPOINT_URLS"], "true")
        with self.assertRaises(ValueError):
            inspector.aws("test", "ec2", "stop-instances")

    def test_missing_data_is_not_reported_as_empty_success(self):
        response = subprocess.CompletedProcess([], 0, "null", "")
        with mock.patch.object(readiness.subprocess, "run", return_value=response), \
             contextlib.redirect_stdout(io.StringIO()):
            inspector = readiness.Inspector()
            self.assertIsNone(inspector.aws("test", "sts", "get-caller-identity"))
            self.assertIsNone(inspector.list_field("budgets", {}, "Budgets"))
        self.assertEqual(inspector.failures, 2)

    def test_budget_match_is_limited_to_monthly_usd_cost(self):
        good = {"BudgetType": "COST", "TimeUnit": "MONTHLY",
                "BudgetLimit": {"Amount": "15.00", "Unit": "USD"}}
        cases = [good, {**good, "TimeUnit": "DAILY"}, {**good, "BudgetType": "USAGE"},
                 {**good, "BudgetLimit": {"Amount": "invalid", "Unit": "USD"}}]
        self.assertEqual(readiness.matching_budgets(cases), [good])

    def test_ses_identities_are_paginated_and_names_are_not_reported(self):
        inspector = readiness.Inspector()
        pages = [
            {"EmailIdentities": [{"IdentityName": "private@example.test", "VerificationStatus": "SUCCESS"}],
             "NextToken": "token"},
            {"EmailIdentities": [{"IdentityName": "other@example.test", "VerificationStatus": "PENDING"}]},
        ]
        output = io.StringIO()
        with mock.patch.object(inspector, "aws", side_effect=pages) as aws, \
             contextlib.redirect_stdout(output):
            readiness.inspect_ses_identities(inspector, "PRIVATE@example.test")
        self.assertEqual(aws.call_count, 2)
        self.assertEqual(aws.call_args.args[-2:], ("--next-token", "token"))
        self.assertNotIn("example.test", output.getvalue())
        result = json.loads(output.getvalue())["result"]
        self.assertEqual(result["verification_status_counts"], {"SUCCESS": 1, "PENDING": 1})
        self.assertEqual(result["exact_requested_identity"],
                         [{"verification": "SUCCESS", "sending_enabled": None}])

    def test_repeated_ses_page_is_incomplete(self):
        inspector = readiness.Inspector()
        page = {"EmailIdentities": [], "NextToken": "same"}
        with mock.patch.object(inspector, "aws", return_value=page), \
             contextlib.redirect_stdout(io.StringIO()):
            readiness.inspect_ses_identities(inspector)
        self.assertEqual(inspector.failures, 1)

    def test_budget_subscribers_are_redacted_and_sns_state_is_checked(self):
        inspector = readiness.Inspector()
        budget = {"BudgetName": "private-budget", "BudgetType": "COST", "TimeUnit": "MONTHLY",
                  "BudgetLimit": {"Amount": "15", "Unit": "USD"}}
        notification = {"NotificationType": "ACTUAL", "ComparisonOperator": "GREATER_THAN",
                        "Threshold": 80, "ThresholdType": "PERCENTAGE", "NotificationState": "OK"}
        pages = [
            {"Budgets": [budget]},
            {"Notifications": [notification]},
            {"Subscribers": [{"SubscriptionType": "EMAIL", "Address": "private@example.test"},
                             {"SubscriptionType": "SNS", "Address": "arn:aws:sns:us-east-2:111111111111:topic"}]},
            {"Subscriptions": [{"Protocol": "email", "SubscriptionArn": "PendingConfirmation",
                                "Endpoint": "private@example.test"}]},
        ]
        output = io.StringIO()
        with mock.patch.object(inspector, "aws", side_effect=pages) as aws, \
             contextlib.redirect_stdout(output):
            readiness.inspect_budgets(inspector, "111111111111")
        self.assertEqual(inspector.failures, 0)
        self.assertEqual(aws.call_args.kwargs["region"], "us-east-2")
        self.assertIn("pending", output.getvalue())
        self.assertNotIn("private", output.getvalue())
        self.assertNotIn("111111111111", output.getvalue())

    def test_truncated_price_results_are_not_reported_as_complete(self):
        inspector = readiness.Inspector()
        result = {"PriceList": [], "NextToken": "token"}
        output = io.StringIO()
        with mock.patch.object(inspector, "aws", return_value=result), \
             contextlib.redirect_stdout(output):
            readiness.inspect_prices(inspector)
        self.assertGreater(inspector.failures, 0)
        self.assertIn("NOT VERIFIED", output.getvalue())
        self.assertNotIn('"usd"', output.getvalue())


if __name__ == "__main__":
    unittest.main()
