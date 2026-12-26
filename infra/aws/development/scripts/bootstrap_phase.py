#!/usr/bin/env python3
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

try:
    import fcntl
except ImportError:
    fcntl = None

from dns_update import get_public_ip, update_record, validate_initial_record
from write_runtime_env import fetch_secret, read_properties


CONFIG = Path("/etc/unissential/compose.env")
DNS_CONFIG = Path("/etc/unissential/dns.env")
INFRA = Path("/opt/unissential/infra/aws/development")
SUCCESS_MARKER = Path("/run/unissential/finalization-complete")
READY_TOKEN = Path("/run/unissential-dev-finalization-boot-id")
BOOT_ID = Path("/proc/sys/kernel/random/boot_id")
FINALIZED_RECORD = Path("/etc/unissential/finalized-record")
RUNTIME_ENV = Path("/run/unissential/runtime.env")
PHASE_STATE = Path("/var/lib/unissential/phase-state")
SCHEDULE_WAIT_SECONDS = 30
PHASE_LOCK = Path("/run/lock/unissential-dev-phase.lock")


def run(*args, timeout=1200):
    subprocess.run(args, check=True, timeout=timeout)


def schedule_states(public, timeout=0):
    names = schedule_names(public)
    deadline = time.monotonic() + timeout
    while True:
        states = []
        for name in names:
            result = subprocess.run(
                ["aws", "scheduler", "get-schedule", "--region", public["AWS_REGION"],
                 "--name", name, "--output", "json", "--no-cli-pager"],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30,
            )
            if result.returncode:
                if b"ResourceNotFoundException" not in result.stderr:
                    raise RuntimeError("Unable to verify schedule state")
                states.append(None)
                continue
            state = json.loads(result.stdout).get("State")
            if state not in ("ENABLED", "DISABLED"):
                raise RuntimeError("Unexpected schedule state")
            states.append(state)
        if all(state == "ENABLED" for state in states) or not any(
            state == "ENABLED" for state in states
        ):
            return states
        if time.monotonic() >= deadline:
            return states
        time.sleep(5)


def schedule_names(public):
    stack = public["STACK_NAME"]
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9-]{0,127}", stack):
        raise ValueError("Invalid stack name")
    return [f"unissential-dev-{kind}" for kind in ("start", "stop")]


def set_schedules_enabled(public, enabled):
    failures = []
    fields = (
        "Name", "GroupName", "State", "ScheduleExpression",
        "ScheduleExpressionTimezone", "StartDate", "EndDate", "Description",
        "KmsKeyArn", "Target", "FlexibleTimeWindow", "ActionAfterCompletion",
    )
    for name in schedule_names(public):
        try:
            get_result = subprocess.run(
                ["aws", "scheduler", "get-schedule", "--region", public["AWS_REGION"],
                 "--name", name, "--output", "json", "--no-cli-pager"],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30,
            )
            if get_result.returncode:
                if b"ResourceNotFoundException" in get_result.stderr:
                    continue
                raise RuntimeError("Unable to read development schedule")
            existing = json.loads(get_result.stdout)
            desired = "ENABLED" if enabled else "DISABLED"
            if existing.get("State") == desired:
                continue
            update = {field: existing[field] for field in fields if field in existing}
            update.update(Name=name, GroupName=existing.get("GroupName", "default"), State=desired)
            for required in ("ScheduleExpression", "Target", "FlexibleTimeWindow"):
                if required not in update:
                    raise ValueError("Schedule response is missing required configuration")
            result = subprocess.run(
                ["aws", "scheduler", "update-schedule", "--region", public["AWS_REGION"],
                 "--cli-input-json", json.dumps(update, separators=(",", ":")),
                 "--no-cli-pager"],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30,
            )
            if result.returncode:
                raise RuntimeError(f"Unable to set development schedule {desired.lower()}")
        except Exception as error:
            failures.append(error)
    if failures:
        action = "enabled" if enabled else "disabled"
        raise RuntimeError(f"One or more development schedules could not be {action}") from failures[0]


def disable_schedules(public):
    set_schedules_enabled(public, False)


def enable_schedules(public):
    set_schedules_enabled(public, True)


@contextmanager
def phase_lock():
    PHASE_LOCK.parent.mkdir(parents=True, exist_ok=True)
    if fcntl is None:
        yield
        return
    with PHASE_LOCK.open("a", encoding="ascii") as lock:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock.fileno(), fcntl.LOCK_UN)


def postgres_running():
    result = subprocess.run(
        ["docker", "ps", "--quiet",
         "--filter", "label=com.docker.compose.project=unissential-development",
         "--filter", "label=com.docker.compose.service=postgres"],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, check=True, timeout=30,
    )
    return bool(result.stdout.strip())


def atomic_state(value):
    atomic_config(PHASE_STATE, value + "\n")


def deactivate():
    try:
        state = PHASE_STATE.read_text(encoding="ascii").strip()
    except OSError:
        state = ""
    if state.startswith("stop-in-progress:"):
        raise RuntimeError("Scheduled shutdown must finish before phase changes")
    failures = []
    try:
        disable_schedules(read_properties(CONFIG))
    except Exception as error:
        failures.append(error)
    try:
        atomic_state("bootstrap")
    except Exception as error:
        failures.append(error)
    try:
        SUCCESS_MARKER.unlink(missing_ok=True)
    except OSError as error:
        failures.append(error)
    try:
        READY_TOKEN.unlink(missing_ok=True)
    except OSError as error:
        failures.append(error)
    commands = [
        ("systemctl", "disable", "unissential-dev-dns-update.timer"),
        ("systemctl", "stop", "unissential-dev-dns-update.timer"),
        ("systemctl", "stop", "unissential-dev-dns-update.service"),
    ]
    if RUNTIME_ENV.exists():
        try:
            if postgres_running():
                commands.append(("bash", str(INFRA / "scripts" / "backup.sh")))
        except Exception as error:
            failures.append(error)
    commands.extend([
        ("systemctl", "disable", "unissential.service"),
        ("systemctl", "stop", "unissential.service"),
        ("bash", str(INFRA / "scripts" / "services-stop.sh")),
    ])
    for command in commands:
        try:
            run(*command, timeout=900 if command[0] == "bash" else 120)
        except Exception as error:
            failures.append(error)
    for path in (DNS_CONFIG,):
        try:
            path.unlink(missing_ok=True)
        except OSError as error:
            failures.append(error)
    if failures:
        raise RuntimeError("One or more bootstrap deactivation steps failed") from failures[0]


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


def assert_service_start_allowed(service):
    try:
        state = PHASE_STATE.read_text(encoding="ascii").strip()
    except OSError as error:
        raise RuntimeError("Bootstrap phase state is unavailable") from error
    if state == "ready" and service in ("application", "dns"):
        try:
            if READY_TOKEN.read_text(encoding="ascii").strip() == BOOT_ID.read_text(
                encoding="ascii"
            ).strip():
                return
        except OSError as error:
            raise RuntimeError("Finalization transition token is unavailable") from error
        raise RuntimeError("Finalization transition token is stale")
    if state != "finalized" or not FINALIZED_RECORD.is_file():
        raise RuntimeError("Development service is not finalized")


def finalize(record_id):
    try:
        starting_state = PHASE_STATE.read_text(encoding="ascii").strip()
        if starting_state.startswith("stop-in-progress:"):
            raise RuntimeError("Scheduled shutdown is pending; reject phase changes")
        SUCCESS_MARKER.unlink(missing_ok=True)
        atomic_state("finalizing")
        if not re.fullmatch(r"[a-f0-9]{32}", record_id or ""):
            raise ValueError("A valid development record ID is required")
        public = read_properties(CONFIG)
        if public["API_HOSTNAME"] != "dev-api.unissential.org":
            raise ValueError("Unexpected development hostname")
        secret = fetch_secret(public["AWS_REGION"], public["CLOUDFLARE_SECRET_NAME"])
        token = secret.get("api_token", "")
        address = get_public_ip()
        if FINALIZED_RECORD.exists():
            previous_record_id = FINALIZED_RECORD.read_text(encoding="ascii").strip()
            if previous_record_id != record_id and starting_state != "bootstrap":
                raise ValueError("Return to bootstrap before changing the record")
            if previous_record_id == record_id:
                update_record(
                    public["CLOUDFLARE_ZONE_ID"], record_id, public["API_HOSTNAME"],
                    address, token,
                )
                validate_initial_record(
                    public["CLOUDFLARE_ZONE_ID"], record_id, address, token,
                )
            else:
                validate_initial_record(
                    public["CLOUDFLARE_ZONE_ID"], record_id, address, token,
                )
        else:
            validate_initial_record(
                public["CLOUDFLARE_ZONE_ID"], record_id, address, token,
            )
        atomic_config(DNS_CONFIG, f"CLOUDFLARE_RECORD_ID={record_id}\n")
        atomic_config(FINALIZED_RECORD, record_id + "\n")
        boot_id = BOOT_ID.read_text(encoding="ascii").strip()
        if not boot_id:
            raise RuntimeError("Current boot ID is unavailable")
        atomic_config(READY_TOKEN, boot_id + "\n")
        atomic_state("ready")
        run("systemctl", "start", "unissential.service")
        check_readiness()
        atomic_state("finalized")
        READY_TOKEN.unlink(missing_ok=True)
        run("systemctl", "enable", "unissential.service")
        run("systemctl", "enable", "--now", "unissential-dev-dns-update.timer")
        SUCCESS_MARKER.touch(mode=0o600)
    except Exception:
        deactivate()
        raise


def recover():
    try:
        state = PHASE_STATE.read_text(encoding="ascii").strip()
    except OSError:
        state = ""
    if state in ("finalizing", "ready") and not SUCCESS_MARKER.exists():
        deactivate()
        return
    if state.startswith("stop-in-progress:"):
        stopped_boot = state.partition(":")[2]
        current_boot = BOOT_ID.read_text(encoding="ascii").strip()
        if stopped_boot != current_boot:
            atomic_state("finalized")
            enable_schedules(read_properties(CONFIG))
        return
    if not SUCCESS_MARKER.exists():
        deactivate()


def recover_scheduled_stop():
    try:
        state = PHASE_STATE.read_text(encoding="ascii").strip()
    except OSError as error:
        raise RuntimeError("Bootstrap phase state is unavailable") from error
    if not state.startswith("stop-in-progress:"):
        return
    stopped_boot = state.partition(":")[2]
    current_boot = BOOT_ID.read_text(encoding="ascii").strip()
    if stopped_boot == current_boot:
        raise RuntimeError("Scheduled stop has not completed")
    atomic_state("finalized")
    enable_schedules(read_properties(CONFIG))


def restore_scheduled_stop():
    try:
        state = PHASE_STATE.read_text(encoding="ascii").strip()
        if state.startswith("stop-in-progress:"):
            atomic_state("finalized")
            public = read_properties(CONFIG)
            run("systemctl", "reset-failed", "unissential.service")
            run("systemctl", "restart", "unissential.service")
            check_readiness()
            enable_schedules(public)
            run("systemctl", "enable", "--now", "unissential-dev-dns-update.timer")
        elif state != "finalized":
            raise RuntimeError("Development phase changed during scheduled shutdown")
    except Exception:
        deactivate()
        raise


def boot_recover():
    try:
        state = PHASE_STATE.read_text(encoding="ascii").strip()
    except OSError:
        state = ""
    if state in ("ready", "finalizing"):
        deactivate()


def main(argv):
    locked = argv in (
        ["bootstrap"],
        ["rollback"],
        ["restore-scheduled-stop"],
    ) or (len(argv) == 2 and argv[0] in ("finalize",))
    if locked:
        with phase_lock():
            return main_unlocked(argv)
    return main_unlocked(argv)


def main_unlocked(argv):
    if argv == ["bootstrap"]:
        deactivate()
    elif len(argv) == 2 and argv[0] == "finalize":
        finalize(argv[1])
    elif argv == ["recover"]:
        recover()
    elif argv == ["recover-scheduled-stop"]:
        recover_scheduled_stop()
    elif argv == ["boot-recover"]:
        boot_recover()
    elif argv == ["readiness"]:
        check_readiness()
    elif argv == ["restore-scheduled-stop"]:
        restore_scheduled_stop()
    elif len(argv) == 2 and argv[0] == "guard":
        assert_service_start_allowed(argv[1])
    elif argv == ["rollback"]:
        deactivate()
    else:
        raise ValueError("Expected bootstrap or finalize with a record ID")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except Exception as error:
        message = str(error) if isinstance(error, (ValueError, RuntimeError, TimeoutError)) else error.__class__.__name__
        print(f"Development bootstrap failed: {message}", file=sys.stderr)
        raise SystemExit(1)
