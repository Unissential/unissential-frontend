#!/usr/bin/env python3
import argparse
import json
import os
import re
import secrets
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path


ROOT = Path(__file__).resolve().parents[4]
INFRA = ROOT / "infra" / "aws" / "development"


def command(args, *, env, timeout=120, check=True):
    result = subprocess.run(
        args, env=env, text=True, capture_output=True, timeout=timeout, check=False,
    )
    if check and result.returncode:
        raise RuntimeError(f"{args[0]} failed ({result.returncode}): {result.stderr[-1500:]}")
    return result


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def parse_memory(value):
    match = re.fullmatch(r"\s*([\d.]+)\s*([KMGT]?i?B)\s*", value)
    if not match:
        raise ValueError(f"Unrecognized Docker memory value: {value}")
    unit = match.group(2)
    powers = {"B": 0, "K": 1, "M": 2, "G": 3, "T": 4}
    base = 1024 if "i" in unit else 1000
    return int(float(match.group(1)) * base ** powers[unit[0]])


def is_reusable_network(network):
    config = network.get("IPAM", {}).get("Config", [])
    label = (network.get("Labels") or {}).get("com.docker.compose.project", "")
    return bool(label.startswith("unissential-dev-capacity-") and network.get("Internal")
                and not network.get("Containers")
                and config == [{"Subnet": "172.29.231.0/24", "Gateway": "172.29.231.254"}])


def sample_covers_phase(phase, names, project):
    if phase not in ("idle", "workload"):
        return True
    expected = {f"{project}-{service}-1" for service in ("postgres", "backend", "caddy", "broker")}
    if phase == "workload":
        expected.add(f"{project}-workload")
    return expected.issubset(names)


class Recorder:
    def __init__(self, path):
        self.file = path.open("x", encoding="utf-8", buffering=1)
        self.lock = threading.Lock()

    def write(self, kind, **values):
        with self.lock:
            self.file.write(json.dumps({"time": time.time(), "kind": kind, **values}) + "\n")
            self.file.flush()

    def close(self):
        self.file.close()


class Harness:
    def __init__(self, recorder, reuse_network=None):
        self.record = recorder
        self.project = "unissential-dev-capacity-" + secrets.token_hex(6)
        self.env = dict(os.environ)
        if self.env.get("DOCKER_HOST") or self.env.get("DOCKER_CONTEXT"):
            raise RuntimeError("Explicit Docker endpoint overrides must be unset before this local-only test")
        for key in list(self.env):
            if key.startswith(("AWS_", "COMPOSE_", "DOCKER_HOST", "DOCKER_CONTEXT")):
                del self.env[key]
        self.env.update({
            "AWS_REGION": "us-east-2", "API_HOSTNAME": "development.test",
            "CLIENT_URL": "https://frontend.example.test",
            "LOG_GROUP": "unissential-dev-synthetic-unused", "IMAGE_BUCKET": "unissential-dev-synthetic-unused",
            "SMTP_HOST": "smtp.example.test", "HTTPS_PORT": str(free_port()),
            "CAPACITY_MIGRATION_IMAGE": self.project + "-migration:local",
            "COMPOSE_DISABLE_ENV_FILE": "1", "DB_NAME": "unissential",
        })
        self.compose = [
            "docker", "compose", "--project-name", self.project, "--project-directory", str(INFRA),
            "-f", str(INFRA / "compose.yaml"), "-f", str(INFRA / "capacity.override.yaml"),
        ]
        self.reuse_network = reuse_network
        if reuse_network:
            self.env["CAPACITY_REUSE_NETWORK"] = reuse_network
            self.compose.extend(["-f", str(INFRA / "tests" / "capacity-reuse-network.yaml")])
        self.phase = "setup"
        self.stop_sampling = threading.Event()
        self.sampler = None
        self.sample_counts = {}
        self.sample_error = None
        self.owns_resources = False

    def run(self, args, timeout=120, check=True):
        return command(args, env=self.env, timeout=timeout, check=check)

    def dc(self, *args, timeout=120, check=True):
        return self.run(self.compose + list(args), timeout=timeout, check=check)

    def set_phase(self, phase):
        self.phase = phase
        self.record.write("phase", name=phase)
        print(phase, flush=True)

    def sample(self):
        while not self.stop_sampling.is_set():
            try:
                phase = self.phase
                ids = self.run([
                    "docker", "ps", "-q", "--filter",
                    f"label=com.docker.compose.project={self.project}",
                ], timeout=10).stdout.split()
                if ids:
                    result = self.run([
                        "docker", "stats", "--no-stream", "--format", "{{json .}}", *ids,
                    ], timeout=20)
                    if phase != self.phase:
                        phase = "transition"
                    memory = 0
                    cpu = 0.0
                    names = []
                    active = set()
                    for line in result.stdout.splitlines():
                        stats = json.loads(line)
                        usage = parse_memory(stats["MemUsage"].split("/")[0])
                        memory += usage
                        cpu += float(stats["CPUPerc"].rstrip("%"))
                        names.append(stats["Name"])
                        if usage:
                            active.add(stats["Name"])
                        self.record.write("container_stats", phase=phase, stats=stats)
                    self.record.write("sample_total", phase=phase, memory_bytes=memory,
                                      cpu_percent=cpu, containers=names)
                    if sample_covers_phase(phase, active, self.project):
                        self.sample_counts[phase] = self.sample_counts.get(phase, 0) + 1
            except (subprocess.TimeoutExpired, RuntimeError, ValueError, KeyError) as error:
                self.sample_error = str(error)
                self.record.write("sampling_error", phase=self.phase, error=str(error))
                return
            self.stop_sampling.wait(1)

    def wait_container(self, name, timeout):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            result = self.run([
                "docker", "inspect", "--format",
                "{{.State.Status}} {{.State.ExitCode}} {{.State.OOMKilled}} {{.RestartCount}}", name,
            ], timeout=15)
            status, code, oom, restarts = result.stdout.strip().split()
            if status in ("exited", "dead"):
                self.record.write("container_exit", name=name, code=int(code),
                                  oom=oom == "true", restarts=int(restarts))
                logs = self.run(["docker", "logs", name], timeout=15, check=False)
                self.record.write("task_log", name=name, stdout=logs.stdout[-8000:],
                                  stderr=logs.stderr[-2000:])
                if int(code) != 0 or oom == "true":
                    raise RuntimeError(f"{name} failed: exit={code}, OOM={oom}")
                if name.endswith(("-migration", "-recovery")) and not (
                    "CAPACITY_CGROUP_MEMORY_PEAK_BYTES=" in logs.stdout
                    and "CAPACITY_CGROUP_CPU_USAGE_USEC=" in logs.stdout
                    and "CAPACITY_CGROUP_OOM=0\n" in logs.stdout
                    and "CAPACITY_CGROUP_OOM_KILL=0\n" in logs.stdout
                ):
                    raise RuntimeError(f"{name} had an OOM event or incomplete cgroup metrics")
                if "-workload" in name:
                    summary = json.loads(logs.stdout.strip())
                    events = dict(line.split() for line in summary.get("cgroupMemoryEvents", "").splitlines())
                    if (not summary.get("cgroupMemoryPeakBytes") or not summary.get("cgroupCpuStat")
                            or events.get("oom") != "0" or events.get("oom_kill") != "0"):
                        raise RuntimeError(f"{name} had an OOM event or incomplete cgroup metrics")
                return
            time.sleep(1)
        raise TimeoutError(f"{name} exceeded {timeout} seconds")

    def task(self, profile, service, suffix, timeout=180):
        name = f"{self.project}-{suffix}"
        self.dc("--profile", profile, "run", "-d", "--no-deps", "--name", name, service)
        self.wait_container(name, timeout)

    def wait_health(self, service, timeout=180):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            container = self.dc("ps", "-q", service).stdout.strip()
            if container:
                result = self.run([
                    "docker", "inspect", "--format",
                    "{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}",
                    container,
                ], timeout=15).stdout.strip()
                if result == "running healthy":
                    return
                if result.startswith(("exited", "dead")) or result.endswith("unhealthy"):
                    raise RuntimeError(f"{service} failed health check: {result}")
            time.sleep(2)
        raise TimeoutError(f"{service} did not become healthy")

    def verify_broker(self):
        code = (
            "const h=require('http');"
            "const deny=a=>new Promise((resolve,reject)=>{"
            "const headers=a?{Authorization:a}:{};"
            "h.get('http://172.29.231.1:8185/credentials',{headers},r=>{"
            "r.resume();r.on('end',()=>r.statusCode===401?resolve():reject(Error('expected 401')));"
            "}).on('error',reject)});"
            "(async()=>{await deny(null);await deny('Bearer invalid');"
            "const p=require('@aws-sdk/credential-provider-node').defaultProvider();"
            "const c=await p();if(c.accessKeyId!=='synthetic-access')throw Error('wrong credentials');"
            "console.log('missing and invalid tokens rejected; SDK authenticated synthetic credentials');"
            "})().catch(e=>{console.error(e.message);process.exit(1)});"
        )
        result = self.dc("exec", "-T", "backend", "node", "-e", code, timeout=60)
        self.record.write("broker_check", result=result.stdout.strip())

    def capture_memory_events(self, phase):
        for service in ("postgres", "backend", "caddy", "broker"):
            result = self.dc("exec", "-T", service, "cat", "/sys/fs/cgroup/memory.events", timeout=15)
            events = dict(line.split() for line in result.stdout.splitlines())
            self.record.write("memory_events", phase=phase, service=service, events=events)
            if events.get("oom") != "0" or events.get("oom_kill") != "0":
                raise RuntimeError(f"{service} reported OOM events or incomplete cgroup metrics")

    def inspect(self):
        ids = self.run([
            "docker", "ps", "-aq", "--filter",
            f"label=com.docker.compose.project={self.project}",
        ], timeout=15).stdout.split()
        for container in ids:
            result = self.run([
                "docker", "inspect", "--format",
                "{{.Name}} {{.State.Status}} {{.State.ExitCode}} {{.State.OOMKilled}} {{.RestartCount}}",
                container,
            ], timeout=10)
            self.record.write("container_state", state=result.stdout.strip())

    def stop_owned(self):
        result = self.dc("stop", "-t", "30", timeout=150, check=False)
        if result.returncode:
            raise RuntimeError("Unable to stop test services: " + result.stderr[-1500:])
        running = self.run([
            "docker", "ps", "--format", "{{.ID}} {{.Names}}", "--filter",
            f"label=com.docker.compose.project={self.project}",
        ], timeout=15).stdout.splitlines()
        ids = []
        for line in running:
            container, name = line.split()
            if not name.startswith(self.project + "-") or not re.fullmatch(r"[a-f0-9]{12,64}", container):
                raise RuntimeError("Refusing to stop a container outside the test project")
            ids.append(container)
        if ids:
            self.run(["docker", "stop", "-t", "30", *ids], timeout=300)

    def execute(self):
        context = self.run(["docker", "context", "show"], timeout=15).stdout.strip()
        details = self.run(["docker", "context", "inspect", context], timeout=15)
        endpoint = json.loads(details.stdout)[0]["Endpoints"]["docker"]["Host"]
        allowed = endpoint == "npipe:////./pipe/dockerDesktopLinuxEngine" if os.name == "nt" else endpoint.startswith("unix://")
        if not allowed:
            raise RuntimeError(f"Refusing non-local Docker endpoint: {endpoint}")
        if self.reuse_network:
            details = self.run(["docker", "network", "inspect", self.reuse_network], timeout=15)
            network = json.loads(details.stdout)[0]
            if not is_reusable_network(network):
                raise RuntimeError("Refusing to reuse a nonempty or non-test network")
            self.record.write("reused_network", name=self.reuse_network)
        info = self.run(["docker", "info", "--format", "{{json .}}"], timeout=30)
        host = json.loads(info.stdout)
        self.record.write("engine", cpus=host["NCPU"], memory_bytes=host["MemTotal"],
                          note="Shared host: aggregate 2-vCPU/2-GiB limit and host overhead are not enforced or measured.")
        self.record.write("project", name=self.project, https_port=self.env["HTTPS_PORT"])
        self.set_phase("build")
        self.dc("--profile", "migration", "build", "backend", "migrate", timeout=900)
        self.set_phase("fixtures")
        self.owns_resources = True
        self.task("setup", "fixtures", "fixtures", timeout=120)
        self.dc("up", "-d", "--no-deps", "postgres", "broker", timeout=180)
        self.sampler = threading.Thread(target=self.sample, daemon=True)
        self.sampler.start()
        self.wait_health("postgres")
        self.set_phase("migration")
        self.task("migration", "migrate", "migration", timeout=180)
        self.set_phase("startup")
        self.dc("up", "-d", "--no-deps", "backend", "caddy", timeout=180)
        self.wait_health("backend")
        self.wait_health("caddy")
        self.verify_broker()
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            result = self.dc("exec", "-T", "caddy", "test", "-f",
                             "/data/caddy/pki/authorities/local/root.crt", check=False, timeout=15)
            if result.returncode == 0:
                break
            time.sleep(2)
        else:
            raise TimeoutError("Caddy did not issue its local test CA")
        self.set_phase("idle")
        time.sleep(15)
        self.set_phase("workload")
        self.task("workload", "workload", "workload", timeout=180)
        self.set_phase("backup_restore")
        self.task("recovery", "recovery", "recovery", timeout=180)
        postgres_peak = self.dc(
            "exec", "-T", "postgres", "sh", "-ec",
            "cat /sys/fs/cgroup/memory.peak; cat /sys/fs/cgroup/cpu.stat",
        )
        self.record.write("postgres_cgroup_after_recovery", output=postgres_peak.stdout.strip())
        self.capture_memory_events("before_restart")
        self.set_phase("restart")
        self.dc("stop", "-t", "30", "caddy", "backend", "postgres", timeout=180)
        self.inspect()
        self.dc("up", "-d", "--no-deps", "postgres", timeout=180)
        self.wait_health("postgres")
        self.dc("up", "-d", "--no-deps", "backend", timeout=180)
        self.wait_health("backend")
        self.dc("up", "-d", "--no-deps", "caddy", timeout=180)
        self.wait_health("caddy")
        check = (
            'export PGUSER="$(cat /run/development/secrets/db-user)"; '
            "test \"$(psql -w -XAt -d unissential -c "
            "\"SELECT count(*) FROM development_capacity_probe WHERE value = 'synthetic'\")\" = 1"
        )
        self.dc("exec", "-T", "postgres", "sh", "-ec", check)
        self.task("workload", "workload", "workload-restart", timeout=180)
        self.capture_memory_events("after_restart")
        if self.sample_error:
            raise RuntimeError(f"Resource sampling failed: {self.sample_error}")
        missing = [phase for phase in ("idle", "workload")
                   if not self.sample_counts.get(phase)]
        if missing:
            raise RuntimeError("Resource sampling missed phases: " + ", ".join(missing))
        self.set_phase("completed")


def main():
    parser = argparse.ArgumentParser(description="Run isolated synthetic Development capacity checks")
    parser.add_argument("--output", type=Path, required=True, help="New JSONL result file outside the repository")
    parser.add_argument("--reuse-network", help="Empty retained Development test network to reuse")
    args = parser.parse_args()
    output = args.output.resolve()
    if output == ROOT or ROOT in output.parents:
        parser.error("--output must be outside the repository")
    recorder = Recorder(output)
    harness = None
    status = 0
    try:
        harness = Harness(recorder, args.reuse_network)
        harness.execute()
    except (RuntimeError, ValueError, OSError, subprocess.TimeoutExpired, KeyboardInterrupt) as error:
        recorder.write("failure", phase=harness.phase if harness else "initialization", error=str(error))
        print(f"Capacity run incomplete: {error}", file=sys.stderr)
        status = 1
    finally:
        if harness:
            harness.stop_sampling.set()
            if harness.sampler:
                harness.sampler.join(timeout=40)
                if harness.sampler.is_alive():
                    recorder.write("finalization_error", error="Resource sampler did not stop")
                    print("Capacity finalization failed: resource sampler did not stop", file=sys.stderr)
                    status = 1
            if harness.owns_resources:
                try:
                    harness.inspect()
                except (RuntimeError, subprocess.TimeoutExpired) as error:
                    recorder.write("finalization_error", error=str(error))
                    print(f"Capacity inspection failed: {error}", file=sys.stderr)
                    status = 1
                try:
                    harness.stop_owned()
                except (RuntimeError, subprocess.TimeoutExpired) as error:
                    recorder.write("finalization_error", error=str(error))
                    print(f"Capacity finalization failed: {error}", file=sys.stderr)
                    status = 1
                recorder.write("retained", project=harness.project,
                               note="Synthetic test volumes and containers retained; no cleanup performed.")
                print(f"Test project retained: {harness.project}", flush=True)
        recorder.close()
        print(f"Partial or complete results: {output}", flush=True)
    return status


if __name__ == "__main__":
    raise SystemExit(main())
