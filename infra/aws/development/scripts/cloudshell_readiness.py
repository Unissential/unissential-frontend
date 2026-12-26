#!/usr/bin/env python3
"""Read-only, redacted AWS account and pricing checks for Day 032."""

import datetime
import json
import os
import re
import subprocess
import sys
from decimal import Decimal, InvalidOperation


REGION = "us-east-2"
BILLING_REGION = "us-east-1"
READ_ONLY = {
    ("sts", "get-caller-identity"),
    ("freetier", "get-account-plan-state"),
    ("billing", "get-credits"),
    ("budgets", "describe-budgets"),
    ("budgets", "describe-notifications-for-budget"),
    ("budgets", "describe-subscribers-for-notification"),
    ("sns", "list-subscriptions-by-topic"),
    ("cloudformation", "describe-stacks"),
    ("ec2", "describe-instances"),
    ("ec2", "describe-volumes"),
    ("ec2", "describe-addresses"),
    ("ec2", "describe-vpcs"),
    ("ec2", "describe-nat-gateways"),
    ("ec2", "describe-vpc-endpoints"),
    ("rds", "describe-db-instances"),
    ("elbv2", "describe-load-balancers"),
    ("s3api", "list-buckets"),
    ("amplify", "list-apps"),
    ("lambda", "list-functions"),
    ("sesv2", "get-account"),
    ("sesv2", "list-email-identities"),
    ("pricing", "get-products"),
}


class Inspector:
    def __init__(self):
        self.failures = 0
        self.env = os.environ.copy()
        self.env.update({
            "AWS_PAGER": "",
            "AWS_CLI_AUTO_PROMPT": "off",
            "AWS_IGNORE_CONFIGURED_ENDPOINT_URLS": "true",
            "AWS_MAX_ATTEMPTS": "2",
        })

    def report(self, label, value):
        print(json.dumps({"check": label, "result": value}, sort_keys=True))

    def incomplete(self, label, reason):
        self.failures += 1
        self.report(label, {"status": "NOT VERIFIED", "reason": reason})

    def list_field(self, label, data, key):
        value = data.get(key) if isinstance(data, dict) else None
        if not isinstance(value, list):
            self.incomplete(label, "missing or invalid " + key)
            return None
        return value

    def aws(self, label, service, operation, *args, region=REGION):
        if (service, operation) not in READ_ONLY:
            raise ValueError("Operation is not on the read-only allowlist")
        command = [
            "aws", service, operation, *args, "--region", region,
            "--no-cli-pager", "--no-cli-auto-prompt", "--output", "json",
            "--cli-connect-timeout", "10", "--cli-read-timeout", "30",
        ]
        try:
            result = subprocess.run(
                command, capture_output=True, text=True, timeout=90,
                env=self.env, check=False,
            )
        except (OSError, subprocess.TimeoutExpired):
            self.incomplete(label, "AWS CLI unavailable or timed out")
            return None
        if result.returncode:
            match = re.search(r"An error occurred \(([A-Za-z0-9._-]+)\)", result.stderr)
            self.incomplete(label, match.group(1) if match else "AWS CLI failed; check access and connectivity")
            return None
        try:
            data = json.loads(result.stdout)
        except json.JSONDecodeError:
            self.incomplete(label, "AWS CLI returned invalid JSON")
            return None
        if data is None:
            self.incomplete(label, "AWS CLI returned null")
            return None
        return data


def matching_budgets(budgets):
    matches = []
    for budget in budgets:
        limit = budget.get("BudgetLimit") or {}
        try:
            amount = Decimal(str(limit.get("Amount")))
        except InvalidOperation:
            continue
        if (
            budget.get("BudgetType") == "COST"
            and budget.get("TimeUnit") == "MONTHLY"
            and limit.get("Unit") == "USD"
            and amount == Decimal("15")
        ):
            matches.append(budget)
    return matches


def inspect_budgets(inspector, account):
    data = inspector.aws("budgets", "budgets", "describe-budgets",
                         "--account-id", account, "--show-filter-expression", region=BILLING_REGION)
    if data is None:
        return
    budgets = inspector.list_field("budgets", data, "Budgets")
    if budgets is None:
        return
    matches = matching_budgets(budgets)
    inspector.report("budgets", {"total": len(budgets), "monthly_15_usd_cost": len(matches)})
    for number, budget in enumerate(matches, 1):
        label = f"budget_{number}"
        scope = "filtered" if budget.get("CostFilters") or budget.get("FilterExpression") else "unfiltered"
        inspector.report(label, {
            "scope": scope, "limit": budget["BudgetLimit"],
            "actual_spend": budget.get("CalculatedSpend", {}).get("ActualSpend"),
            "forecasted_spend": budget.get("CalculatedSpend", {}).get("ForecastedSpend"),
        })
        args = ("--account-id", account, "--budget-name", budget["BudgetName"])
        notifications = inspector.aws(label + "_notifications", "budgets",
                                      "describe-notifications-for-budget", *args,
                                      region=BILLING_REGION)
        if notifications is None:
            continue
        items = inspector.list_field(label + "_notifications", notifications, "Notifications")
        if items is None:
            continue
        if not items:
            inspector.report(label + "_notifications", [])
        for index, notification in enumerate(items, 1):
            nlabel = f"{label}_notification_{index}"
            fields = ("NotificationType", "ComparisonOperator", "Threshold", "ThresholdType", "NotificationState")
            inspector.report(nlabel, {key: notification.get(key) for key in fields})
            selected = {key: notification[key] for key in fields if key in notification}
            subscribers = inspector.aws(
                nlabel + "_subscribers", "budgets", "describe-subscribers-for-notification",
                *args, "--notification", json.dumps(selected), region=BILLING_REGION,
            )
            if subscribers is None:
                continue
            summary = []
            subscriber_list = inspector.list_field(nlabel + "_subscribers", subscribers, "Subscribers")
            if subscriber_list is None:
                continue
            for subscriber in subscriber_list:
                kind = subscriber.get("SubscriptionType")
                if kind != "SNS":
                    summary.append({"type": kind, "confirmation": "not exposed by Budgets"})
                    continue
                topic = subscriber.get("Address")
                match = re.fullmatch(r"arn:[a-z0-9-]+:sns:([a-z0-9-]+):[0-9]{12}:[A-Za-z0-9_.-]+", topic or "")
                if not match:
                    inspector.incomplete(nlabel + "_sns", "SNS topic ARN unavailable")
                    continue
                details = inspector.aws(nlabel + "_sns", "sns", "list-subscriptions-by-topic",
                                        "--topic-arn", topic, region=match.group(1))
                if details is None:
                    continue
                topic_subscriptions = inspector.list_field(nlabel + "_sns", details, "Subscriptions")
                if topic_subscriptions is None:
                    continue
                states = []
                for item in topic_subscriptions:
                    arn = item.get("SubscriptionArn")
                    state = "pending" if arn == "PendingConfirmation" else (
                        "confirmed" if isinstance(arn, str) and arn.startswith("arn:") else "unknown"
                    )
                    states.append({"protocol": item.get("Protocol"), "confirmation": state})
                summary.append({"type": "SNS", "subscriptions": states})
            inspector.report(nlabel + "_subscribers", summary)


def inspect_inventory(inspector):
    queries = [
        ("cloudformation_stacks", "cloudformation", "describe-stacks", "length(Stacks)"),
        ("ec2_instances", "ec2", "describe-instances", "length(Reservations[].Instances[])"),
        ("ebs_volumes", "ec2", "describe-volumes", "length(Volumes)"),
        ("elastic_ips", "ec2", "describe-addresses", "length(Addresses)"),
        ("vpcs", "ec2", "describe-vpcs", "length(Vpcs)"),
        ("nat_gateways", "ec2", "describe-nat-gateways", "length(NatGateways)"),
        ("vpc_endpoints", "ec2", "describe-vpc-endpoints", "length(VpcEndpoints)"),
        ("rds_instances", "rds", "describe-db-instances", "length(DBInstances)"),
        ("load_balancers", "elbv2", "describe-load-balancers", "length(LoadBalancers)"),
        ("s3_buckets_account_wide", "s3api", "list-buckets", "length(Buckets)"),
        ("amplify_apps", "amplify", "list-apps", "length(apps)"),
        ("lambda_functions", "lambda", "list-functions", "length(Functions)"),
    ]
    for label, service, operation, query in queries:
        paging = ("--page-size", "1000") if service == "s3api" else ()
        data = inspector.aws(label, service, operation, "--query", query, *paging)
        if data is None:
            continue
        if isinstance(data, int) and not isinstance(data, bool) and data >= 0:
            inspector.report(label, data)
        else:
            inspector.incomplete(label, "invalid inventory count")


def inspect_ses_identities(inspector, expected_identity=""):
    counts = {}
    matched = []
    seen = set()
    token = None
    for _ in range(100):
        args = ("--next-token", token) if token else ()
        data = inspector.aws("ses_identities", "sesv2", "list-email-identities", *args)
        if data is None:
            return
        identities = inspector.list_field("ses_identities", data, "EmailIdentities")
        if identities is None:
            return
        for item in identities:
            status = item.get("VerificationStatus", "UNKNOWN")
            counts[status] = counts.get(status, 0) + 1
            name = item.get("IdentityName")
            if expected_identity and isinstance(name, str) and name.casefold() == expected_identity.casefold():
                matched.append({"verification": status, "sending_enabled": item.get("SendingEnabled")})
        token = data.get("NextToken")
        if not token:
            inspector.report("ses_identities", {
                "verification_status_counts": counts,
                "exact_requested_identity": matched if expected_identity else "not checked",
            })
            return
        if token in seen:
            inspector.incomplete("ses_identities", "repeated pagination token")
            return
        seen.add(token)
    inspector.incomplete("ses_identities", "more than 100 pages")


def inspect_prices(inspector):
    common = [{"Type": "TERM_MATCH", "Field": "regionCode", "Value": REGION}]
    compute = [
        {"Type": "TERM_MATCH", "Field": key, "Value": value}
        for key, value in (
            ("instanceType", "t3.small"), ("operatingSystem", "Linux"),
            ("tenancy", "Shared"), ("preInstalledSw", "NA"), ("capacitystatus", "Used"),
        )
    ]
    meters = [
        ("ec2_t3_small", "AmazonEC2", compute),
        ("ebs_gp3_storage", "AmazonEC2", [("usagetype", "VolumeUsage.gp3")]),
        ("public_ipv4_in_use", "AmazonEC2", [("usagetype", "PublicIPv4:InUseAddress")]),
        ("ec2_internet_egress", "AmazonEC2", [("usagetype", "DataTransfer-Out-Bytes")]),
        ("s3_storage", "AmazonS3", [("usagetype", "TimedStorage-ByteHrs")]),
        ("s3_requests", "AmazonS3", [("usagetype", "Requests-Tier")]),
        ("ses_essentials_outbound", "AmazonSES", [("feature", "Outbound-Email"), ("pricingPlans", "Essentials")]),
        ("secrets_manager", "AWSSecretsManager", [("usagetype", "Secret")]),
        ("cloudwatch_logs", "AmazonCloudWatch", [("usagetype", "DataProcessing-Bytes")]),
        ("cloudwatch_log_storage", "AmazonCloudWatch", [("usagetype", "TimedStorage-ByteHrs")]),
        ("cloudwatch_metrics", "AmazonCloudWatch", [("usagetype", "MetricMonitorUsage")]),
        ("cloudwatch_alarms", "AmazonCloudWatch", [("usagetype", "AlarmMonitorUsage")]),
        ("sns_email", "AmazonSNS", [("usagetype", "Email")]),
        ("scheduler", "AWSEvents", [("usagetype", "ScheduledInvocation")]),
        ("lambda_requests", "AWSLambda", [("usagetype", "Request")]),
        ("lambda_duration", "AWSLambda", [("usagetype", "GB-Second")]),
        ("amplify_build", "AWSAmplify", [("usagetype", "Build")]),
        ("amplify_storage", "AWSAmplify", [("usagetype", "Storage")]),
        ("amplify_transfer", "AWSAmplify", [("usagetype", "DataTransfer")]),
        ("amplify_ssr", "AWSAmplify", [("usagetype", "SSR")]),
    ]
    for label, service, criteria in meters:
        filters = common + (criteria if label == "ec2_t3_small" else [
            {"Type": "CONTAINS", "Field": key, "Value": value} for key, value in criteria
        ])
        data = inspector.aws("price_" + label, "pricing", "get-products",
                             "--service-code", service, "--filters", json.dumps(filters),
                             "--max-items", "10", region=BILLING_REGION)
        if data is None:
            continue
        if data.get("NextToken"):
            inspector.incomplete("price_" + label, "more than 10 products; narrow the catalog query")
            continue
        prices = []
        try:
            for raw in data.get("PriceList", []):
                product = json.loads(raw)
                usage = product.get("product", {}).get("attributes", {}).get("usagetype")
                for term in product.get("terms", {}).get("OnDemand", {}).values():
                    for dimension in term.get("priceDimensions", {}).values():
                        prices.append({
                            "usage": usage, "unit": dimension.get("unit"),
                            "begin": dimension.get("beginRange"), "end": dimension.get("endRange"),
                            "usd": dimension.get("pricePerUnit", {}).get("USD"),
                            "description": dimension.get("description"),
                        })
        except (TypeError, json.JSONDecodeError):
            inspector.incomplete("price_" + label, "invalid price catalog response")
            continue
        if not prices:
            inspector.incomplete("price_" + label, "no matching on-demand price; check AWS pricing page")
        else:
            inspector.report("price_" + label, prices)
    inspector.report("price_scope", "Catalog matches require review of units, tiers, SES plan, SSR and additional charges; not an account quote.")


def main():
    try:
        expected = input("Expected AWS account ID (12 digits): ").strip()
    except (EOFError, KeyboardInterrupt):
        print("Account confirmation cancelled.", file=sys.stderr)
        return 1
    if not re.fullmatch(r"[0-9]{12}", expected):
        print("Expected account ID must contain exactly 12 digits.", file=sys.stderr)
        return 1
    inspector = Inspector()
    identity = inspector.aws("identity", "sts", "get-caller-identity")
    if identity is None:
        return 1
    if not isinstance(identity, dict) or identity.get("Account") != expected:
        print("Account mismatch; no inventory or billing checks performed.", file=sys.stderr)
        return 1
    inspector.report("identity", {"account_match": True, "account_suffix": expected[-4:]})
    try:
        expected_identity = input("Intended SES identity/domain (optional, Enter to skip): ").strip()
    except (EOFError, KeyboardInterrupt):
        print("SES identity confirmation cancelled.", file=sys.stderr)
        return 1
    plan = inspector.aws("free_plan", "freetier", "get-account-plan-state", region=BILLING_REGION)
    if plan is not None:
        fields = ("accountPlanType", "accountPlanStatus", "accountPlanRemainingCredits", "accountPlanExpirationDate")
        if not isinstance(plan, dict) or not all(key in plan for key in fields[:2]):
            inspector.incomplete("free_plan", "missing account plan status")
        else:
            inspector.report("free_plan", {key: plan.get(key) for key in fields})
    start = int((datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=364)).timestamp())
    credits = inspector.aws("credits", "billing", "get-credits", "--account-id", expected,
                            "--start-date", str(start), region=BILLING_REGION)
    if credits is not None:
        items = inspector.list_field("credits", credits, "credits")
        if items is not None:
            fields = ("creditType", "remainingAmount", "endDate", "creditStatus", "applicableProductNames")
            inspector.report("credits", [{key: credit.get(key) for key in fields} for credit in items])
    inspect_budgets(inspector, expected)
    inspect_inventory(inspector)
    ses = inspector.aws("ses_account", "sesv2", "get-account")
    if ses is not None:
        fields = ("ProductionAccessEnabled", "SendingEnabled", "SendQuota", "PricingAttributes")
        if not isinstance(ses, dict) or not all(key in ses for key in fields[:2]):
            inspector.incomplete("ses_account", "missing SES sending status")
        else:
            inspector.report("ses_account", {key: ses.get(key) for key in fields})
    inspect_ses_identities(inspector, expected_identity)
    inspect_prices(inspector)
    if inspector.failures:
        print(f"INCOMPLETE: {inspector.failures} checks require manual verification.", file=sys.stderr)
        return 1
    print("Read-only checks finished. Review pricing and deployment prerequisites separately.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
