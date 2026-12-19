#!/usr/bin/env python3
import json
import os
import secrets
import subprocess
import sys
from pathlib import Path

from secure_runtime_files import atomic_write, directory
from write_tls_material import write_tls_material


def read_properties(path):
    values = {}
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        if not line or line.lstrip().startswith("#"):
            continue
        key, separator, value = line.partition("=")
        if not separator or not key or key.strip() != key:
            raise ValueError("Invalid non-secret runtime property file")
        values[key] = value
    return values


def fetch_secret(region, name):
    result = subprocess.run(
        ["aws", "secretsmanager", "get-secret-value", "--region", region,
         "--secret-id", name, "--query", "SecretString", "--output", "text",
         "--no-cli-pager"],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True, timeout=30,
    )
    return json.loads(result.stdout)


def write_runtime(public, app, auth, run_fd):
    required = ("DB_USER", "DB_PASSWORD", "SMTP_USER", "SMTP_PASSWORD", "EMAIL_FROM")
    if any(not isinstance(app.get(key), str) or not app[key] or
           "\n" in app[key] or "\r" in app[key] for key in required):
        raise ValueError("Application secret is incomplete or contains line breaks")
    jwt = auth.get("JWT_SECRET")
    if not isinstance(jwt, str) or len(jwt) < 32 or "\n" in jwt or "\r" in jwt:
        raise ValueError("JWT secret is missing, too short, or contains line breaks")
    region = public["AWS_REGION"]
    if not region or not all(c.islower() or c.isdigit() or c == "-" for c in region):
        raise ValueError("Invalid AWS region")

    root = directory(run_fd, "unissential", 0, 0o700)
    try:
        for name, group, fields in (
            ("backend", 1001, {
                "db-user": app["DB_USER"], "db-password": app["DB_PASSWORD"],
                "jwt-secret": jwt, "smtp-user": app["SMTP_USER"],
                "smtp-password": app["SMTP_PASSWORD"], "email-from": app["EMAIL_FROM"],
                "broker-token": secrets.token_urlsafe(48),
            }),
            ("migration", 1000, {"db-user": app["DB_USER"], "db-password": app["DB_PASSWORD"]}),
            ("postgres", 70, {"db-user": app["DB_USER"], "db-password": app["DB_PASSWORD"]}),
        ):
            target = directory(root, name, group, 0o750)
            try:
                for filename, value in fields.items():
                    atomic_write(target, filename, value + "\n", group)
            finally:
                os.close(target)
        tls = directory(root, "tls", 70, 0o750)
        try:
            write_tls_material(app, tls)
        finally:
            os.close(tls)
        atomic_write(root, "runtime.env", f"SMTP_HOST=email-smtp.{region}.amazonaws.com\n", 0, 0o600)
    finally:
        os.close(root)


def main():
    if len(sys.argv) != 2:
        raise SystemExit("Expected non-secret configuration path")
    public = read_properties(sys.argv[1])
    filesystem = subprocess.run(
        ["findmnt", "-n", "-o", "FSTYPE", "--target", "/run"],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, check=True, timeout=10,
    ).stdout.strip()
    if filesystem != "tmpfs":
        raise RuntimeError("/run must be tmpfs for runtime secrets")
    app = fetch_secret(public["AWS_REGION"], public["APP_SECRET_NAME"])
    auth = fetch_secret(public["AWS_REGION"], public["JWT_SECRET_NAME"])
    run_fd = os.open("/run", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        write_runtime(public, app, auth, run_fd)
    finally:
        os.close(run_fd)


if __name__ == "__main__":
    main()
