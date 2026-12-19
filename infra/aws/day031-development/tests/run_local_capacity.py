#!/usr/bin/env python3
import json
import os
import re
import secrets
import socket
import ssl
import subprocess
import tempfile
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


ROOT = Path(__file__).resolve().parents[4]
INFRA = ROOT / "infra" / "aws" / "day031-development"
DB_USER = "day031_test"
DB_PASSWORD = "synthetic-only-password"
DATABASE_URL = f"postgresql://{DB_USER}:{DB_PASSWORD}@postgres:5432/unissential?schema=public"


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def container_stats(container_id):
    output = subprocess.check_output(
        ["docker", "stats", "--no-stream", "--format", "{{.MemUsage}};{{.CPUPerc}}", container_id],
        text=True,
    ).strip()
    memory, cpu = output.split(";", 1)
    memory_bytes = 0
    match = re.match(r"([\d.]+)([KMG]i?B)", memory)
    if match:
        scale = {"B": 1, "KB": 1000, "KiB": 1024, "MB": 1000**2, "MiB": 1024**2,
                 "GB": 1000**3, "GiB": 1024**3}
        memory_bytes = int(float(match.group(1)) * scale[match.group(2)])
    return memory_bytes, float(cpu.rstrip("%"))


def run(command, *, input_bytes=None, check=True):
    result = subprocess.run(
        command,
        input=input_bytes,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    if check and result.returncode:
        raise RuntimeError(
            "Command failed: "
            + " ".join(str(part) for part in command)
            + "\n"
            + result.stderr.decode(errors="replace")
        )
    return result


def main():
    project = "day031-capacity-" + secrets.token_hex(4)
    http_port, https_port = free_port(), free_port()
    with tempfile.TemporaryDirectory(prefix="unissential-day031-") as temp:
        env_file = Path(temp) / "capacity.env"
        env_file.write_text(
            "\n".join(
                [
                    "AWS_REGION=us-east-2",
                    "API_HOSTNAME=localhost",
                    "PUBLISH_ADDRESS=127.0.0.1",
                    f"HTTP_PORT={http_port}",
                    f"HTTPS_PORT={https_port}",
                    "CLIENT_URL=https://localhost",
                    "LOG_GROUP=/aws/unissential/day031/local-test",
                    "IMAGE_BUCKET=unissential-day031-local-images",
                    "BACKUP_BUCKET=unissential-day031-local-backups",
                    f"DB_USER={DB_USER}",
                    f"DB_PASSWORD={DB_PASSWORD}",
                    f"DATABASE_URL={DATABASE_URL}",
                    "JWT_SECRET=" + "j" * 64,
                    "SMTP_HOST=email-smtp.us-east-2.amazonaws.com",
                    "SMTP_USER=synthetic-ses-user",
                    "SMTP_PASSWORD=synthetic-ses-password",
                    "EMAIL_FROM=dev@example.test",
                    "",
                ]
            ),
            encoding="utf-8",
        )
        base = [
            "docker", "compose", "--project-name", project, "--project-directory", str(INFRA),
            "--env-file", str(env_file),
            "-f", str(INFRA / "compose.yaml"), "-f", str(INFRA / "capacity.override.yaml"),
        ]
        try:
            run(base + ["up", "--build", "--detach", "postgres"])
            run(base + ["--profile", "migration", "run", "--rm", "migrate"])
            run(base + ["up", "--build", "--detach", "backend", "caddy"])

            backend_id = run(base + ["ps", "-q", "backend"]).stdout.decode().strip()
            postgres_id = run(base + ["ps", "-q", "postgres"]).stdout.decode().strip()
            caddy_id = run(base + ["ps", "-q", "caddy"]).stdout.decode().strip()
            if not all((backend_id, postgres_id, caddy_id)):
                raise RuntimeError("One or more capacity-test containers did not start")

            for attempt in range(60):
                health = run(
                    base + ["exec", "-T", "backend", "curl", "--fail", "--silent",
                            "http://127.0.0.1:5000/api/ready"],
                    check=False,
                )
                if health.returncode == 0:
                    break
                if attempt == 59:
                    raise RuntimeError("Backend did not become ready against PostgreSQL")
                time.sleep(2)
            print("API and PostgreSQL readiness: PASS")

            tls_context = ssl.create_default_context(cafile=str(Path(temp) / "caddy-root.crt"))
            url = f"https://localhost:{https_port}/api/ready"
            request = urllib.request.Request(url, headers={"Host": "localhost"})
            with urllib.request.urlopen(request, context=tls_context, timeout=10) as response:
                proxy_health = json.loads(response.read())
                if response.status != 200 or proxy_health.get("ready") is not True:
                    raise RuntimeError("Caddy HTTPS health check did not return ready")
            print("Local Caddy HTTPS reverse proxy: PASS (self-signed localhost certificate)")

            run(
                base + ["exec", "-T", "postgres", "psql", "-U", DB_USER, "-d", "unissential",
                        "-c", "CREATE TABLE day031_restore_probe (id integer primary key, value text);"
                              "INSERT INTO day031_restore_probe VALUES (1, 'persisted');"]
            )
            dump = run(
                base + ["exec", "-T", "postgres", "sh", "-ec",
                        'PGPASSWORD="$POSTGRES_PASSWORD" pg_dump --no-password --format=custom '
                        '--no-owner --no-acl --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"']
            ).stdout
            run(base + ["exec", "-T", "postgres", "pg_restore", "--list"], input_bytes=dump)
            run(base + ["exec", "-T", "postgres", "createdb", "-U", DB_USER, "day031_restore_verify"])
            run(
                base + ["exec", "-T", "postgres", "pg_restore", "--exit-on-error", "--no-owner",
                        "--no-acl", "-U", DB_USER, "-d", "day031_restore_verify"],
                input_bytes=dump,
            )
            count = run(
                base + ["exec", "-T", "postgres", "psql", "-U", DB_USER, "-d",
                        "day031_restore_verify", "-At", "-c",
                        "SELECT count(*) FROM day031_restore_probe WHERE value = 'persisted';"]
            ).stdout.decode().strip()
            if count != "1":
                raise RuntimeError("Synthetic pg_dump restore did not retain the probe row")
            run(base + ["restart", "postgres"])
            run(
                base + ["exec", "-T", "postgres", "psql", "-U", DB_USER, "-d", "unissential",
                        "-At", "-c", "SELECT count(*) FROM day031_restore_probe;"]
            )
            print("Synthetic backup, archive validation, restore, and database restart persistence: PASS")

            limits = {}
            for name, container_id in (("backend", backend_id), ("postgres", postgres_id), ("caddy", caddy_id)):
                limit = int(run(["docker", "inspect", "--format", "{{.HostConfig.Memory}}", container_id])
                            .stdout.decode().strip())
                expected = {"backend": 384, "postgres": 384, "caddy": 64}[name] * 1024 * 1024
                if limit != expected:
                    raise RuntimeError(f"{name} memory limit mismatch: {limit} != {expected}")
                limits[name] = limit

            cpu_script = (
                "const data=Buffer.alloc(64*1024*1024,1);"
                "let value=0;const end=Date.now()+10000;"
                "while(Date.now()<end){for(let i=0;i<data.length;i+=4096)value+=data[i];}"
                "console.log(value)"
            )
            probe = subprocess.Popen(
                base + ["exec", "-T", "backend", "node", "-e", cpu_script],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            peaks = {name: [0, 0.0] for name in limits}
            while probe.poll() is None:
                for name, container_id in (("backend", backend_id), ("postgres", postgres_id), ("caddy", caddy_id)):
                    memory, cpu = container_stats(container_id)
                    peaks[name][0] = max(peaks[name][0], memory)
                    peaks[name][1] = max(peaks[name][1], cpu)
                time.sleep(0.5)
            stdout, stderr = probe.communicate()
            if probe.returncode:
                raise RuntimeError(f"Constrained CPU/memory probe failed: {stderr.decode(errors='replace')}")
            print("CPU/memory stress under Compose limits: PASS")
            for name, (memory, cpu) in peaks.items():
                print(f"  {name}: peak {memory / 1024**2:.1f} MiB / {limits[name] / 1024**2:.0f} MiB; peak CPU {cpu:.1f}%")

            with ThreadPoolExecutor(max_workers=8) as pool:
                def check_https(_index):
                    request = urllib.request.Request(url, headers={"Host": "localhost"})
                    with urllib.request.urlopen(request, context=tls_context, timeout=10) as response:
                        return response.status == 200 and json.loads(response.read()).get("ready") is True
                results = list(pool.map(check_https, range(40)))
            if not all(results):
                raise RuntimeError("Concurrent HTTPS readiness requests failed")
            print("40 concurrent HTTPS/API readiness requests: PASS")
        finally:
            print(f"Test project may have resources for owner inspection: {project}")


if __name__ == "__main__":
    raise SystemExit(
        "Capacity harness disabled: it does not yet provision trusted PostgreSQL/Caddy TLS "
        "or model the complete 2-GiB host. Do not use it to assess deployment readiness."
    )
