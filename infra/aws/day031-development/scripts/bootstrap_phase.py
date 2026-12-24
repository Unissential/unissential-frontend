#!/usr/bin/env python3
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from dns_update import get_public_ip, update_record, validate_initial_record
from write_runtime_env import fetch_secret, read_properties


CONFIG = Path("/etc/unissential/compose.env")
DNS_CONFIG = Path("/etc/unissential/dns.env")
INFRA = Path("/opt/unissential/infra/aws/day031-development")
SUCCESS_MARKER = Path("/run/unissential/finalization-complete")
FINALIZED_RECORD = Path("/etc/unissential/finalized-record")
RUNTIME_ENV = Path("/run/unissential/runtime.env")


def run(*args, timeout=1200):
    subprocess.run(args, check=True, timeout=timeout)


def wait_for_schedules(public, timeout=900):
    stack = public["STACK_NAME"]
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9-]{0,127}", stack):
        raise ValueError("Invalid stack name")
    deadline = time.monotonic() + timeout
    names = [f"unissential-day031-{kind}-{stack}" for kind in ("start", "stop")]
    while True:
        inactive = True
        for name in names:
            result = subprocess.run(
                ["aws", "scheduler", "get-schedule", "--region", public["AWS_REGION"],
                 "--name", name, "--output", "json", "--no-cli-pager"],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30,
            )
            if result.returncode:
                if b"ResourceNotFoundException" not in result.stderr:
                    raise RuntimeError("Unable to verify schedule state")
                continue
            state = json.loads(result.stdout).get("State")
            if state not in ("ENABLED", "DISABLED"):
                raise RuntimeError("Unexpected schedule state")
            inactive = inactive and state == "DISABLED"
        if inactive:
            return
        if time.monotonic() >= deadline:
            raise TimeoutError("Schedules remained enabled during bootstrap")
        time.sleep(5)


def deactivate():
    SUCCESS_MARKER.unlink(missing_ok=True)
    run("systemctl", "disable", "--now", "day031-dns-update.timer")
    run("systemctl", "disable", "--now", "unissential.service")
    if RUNTIME_ENV.exists():
        run("bash", str(INFRA / "scripts" / "services-stop.sh"), timeout=900)
    DNS_CONFIG.unlink(missing_ok=True)
    FINALIZED_RECORD.unlink(missing_ok=True)


def atomic_config(path, value):
    descriptor, temporary = tempfile.mkstemp(prefix=".phase-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "w", encoding="ascii") as output:
            os.fchmod(output.fileno(), 0o600)
            output.write(value)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def check_readiness():
    compose = (
        "docker", "compose", "--project-directory", str(INFRA),
        "--env-file", str(CONFIG), "--env-file", "/run/unissential/runtime.env",
        "-f", str(INFRA / "compose.yaml"), "exec", "-T",
    )
    run(*compose, "backend", "curl", "--fail", "--silent", "--max-time", "3",
        "http://127.0.0.1:5000/api/ready", timeout=30)
    run(*compose, "caddy", "caddy", "validate", "--config", "/etc/caddy/Caddyfile",
        timeout=30)
    for attempt in range(60):
        try:
            run("curl", "--fail", "--silent", "--output", "/dev/null", "--noproxy", "*",
                "--max-time", "5", "--resolve", "dev-api.unissential.org:443:127.0.0.1",
                "https://dev-api.unissential.org/api/ready", timeout=10)
            return
        except subprocess.CalledProcessError as error:
            if attempt == 59:
                raise RuntimeError("HTTPS readiness did not succeed") from error
            time.sleep(5)


def finalize(record_id):
    SUCCESS_MARKER.unlink(missing_ok=True)
    try:
        if not re.fullmatch(r"[a-f0-9]{32}", record_id or ""):
            raise ValueError("A valid development record ID is required")
        public = read_properties(CONFIG)
        if public["API_HOSTNAME"] != "dev-api.unissential.org":
            raise ValueError("Unexpected development hostname")
        secret = fetch_secret(public["AWS_REGION"], public["CLOUDFLARE_SECRET_NAME"])
        token = secret.get("api_token", "")
        address = get_public_ip()
        if FINALIZED_RECORD.exists():
            if FINALIZED_RECORD.read_text(encoding="ascii").strip() != record_id:
                raise ValueError("Return to bootstrap before changing the record")
            update_record(
                public["CLOUDFLARE_ZONE_ID"], record_id, public["API_HOSTNAME"],
                address, token,
            )
        validate_initial_record(
            public["CLOUDFLARE_ZONE_ID"], record_id, address, token,
        )
        atomic_config(DNS_CONFIG, f"CLOUDFLARE_RECORD_ID={record_id}\n")
        run("systemctl", "start", "unissential.service")
        check_readiness()
        run("systemctl", "enable", "unissential.service")
        run("systemctl", "enable", "--now", "day031-dns-update.timer")
        atomic_config(FINALIZED_RECORD, record_id + "\n")
        SUCCESS_MARKER.touch(mode=0o600)
    except Exception:
        deactivate()
        raise


def recover():
    if not SUCCESS_MARKER.exists():
        deactivate()


def main(argv):
    if argv == ["bootstrap"]:
        wait_for_schedules(read_properties(CONFIG))
        deactivate()
    elif len(argv) == 2 and argv[0] == "finalize":
        finalize(argv[1])
    elif argv == ["recover"]:
        recover()
    else:
        raise ValueError("Expected bootstrap or finalize with a record ID")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except Exception as error:
        print(f"Development bootstrap failed: {error.__class__.__name__}", file=sys.stderr)
        raise SystemExit(1)
