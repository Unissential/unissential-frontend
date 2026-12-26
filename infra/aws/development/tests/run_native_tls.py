#!/usr/bin/env python3
import argparse
import os
import secrets
import socket
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import quote


ROOT = Path(__file__).resolve().parents[4]
INFRA = ROOT / "infra" / "aws" / "development"
def command(args, env=None, expect_success=True):
    result = subprocess.run(
        [str(arg) for arg in args],
        env=env,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=120,
    )
    if expect_success and result.returncode:
        raise RuntimeError(f"{Path(args[0]).name} failed: {result.stderr[-1000:]}")
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pg-bin", required=True, type=Path)
    parser.add_argument("--openssl", required=True, type=Path)
    parser.add_argument("--node", default="node")
    args = parser.parse_args()
    pg = lambda name: args.pg_bin / (name + (".exe" if os.name == "nt" else ""))
    prisma = ROOT / "backend" / "node_modules" / "prisma" / "build" / "index.js"
    if not prisma.is_file():
        raise RuntimeError("Backend Prisma dependencies are not installed")

    with tempfile.TemporaryDirectory(prefix="unissential-dev-native-tls-") as directory:
        temp = Path(directory)
        data = temp / "data"
        password = secrets.token_urlsafe(32)
        for prefix in ("ca", "wrong-ca"):
            command([
                args.openssl, "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                "-keyout", temp / f"{prefix}.key", "-out", temp / f"{prefix}.crt",
                "-days", "1", "-subj", f"/CN=synthetic-development-{prefix}",
            ])
        command([
            args.openssl, "req", "-newkey", "rsa:2048", "-nodes",
            "-keyout", temp / "server.key", "-out", temp / "server.csr",
            "-subj", "/CN=postgres", "-addext",
            "subjectAltName=IP:127.0.0.1,DNS:postgres",
        ])
        command([
            args.openssl, "x509", "-req", "-in", temp / "server.csr",
            "-CA", temp / "ca.crt", "-CAkey", temp / "ca.key", "-CAcreateserial",
            "-out", temp / "server.crt", "-days", "1", "-copy_extensions", "copy",
        ])
        os.chmod(temp / "server.key", 0o600)
        command([
            pg("initdb"), "-D", data, "-U", "development",
            "--auth-host=scram-sha-256", "--auth-local=trust", "--no-instructions",
        ])
        hba = temp / "pg_hba.conf"
        hba.write_text(
            "\n".join(
                line for line in (INFRA / "pg_hba.conf").read_text().splitlines()
                if os.name != "nt" or not line.startswith("local ")
            ) + "\n",
            encoding="utf-8",
        )
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        with (data / "postgresql.conf").open("a", encoding="utf-8") as config:
            config.write(
                "\nlisten_addresses = '127.0.0.1'\n"
                f"port = {port}\nssl = on\n"
                f"ssl_cert_file = '{(temp / 'server.crt').as_posix()}'\n"
                f"ssl_key_file = '{(temp / 'server.key').as_posix()}'\n"
                f"hba_file = '{hba.as_posix()}'\n"
            )
        started = False
        try:
            with (temp / "control.log").open("w") as log:
                subprocess.run(
                    [str(pg("pg_ctl")), "-D", str(data), "-l", str(temp / "server.log"), "-w", "start"],
                    stdout=log, stderr=log, check=True, timeout=60,
                )
            started = True
            psql = [pg("psql"), "-X", "-w", "-h", "", "-At", "-c"]
            local_env = dict(
                os.environ, PGPORT=str(port), PGUSER="development",
                PGDATABASE="postgres",
            )
            command(psql + [f"ALTER ROLE development WITH PASSWORD '{password}'"], local_env)
            env = dict(
                os.environ, PGHOST="127.0.0.1", PGPORT=str(port), PGUSER="development",
                PGDATABASE="postgres", PGPASSWORD=password, PGSSLMODE="verify-full",
                PGSSLROOTCERT=str(temp / "ca.crt"), PGCONNECT_TIMEOUT="5",
            )
            result = command(psql + ["SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()"], env)
            if result.stdout.strip() != "t":
                raise RuntimeError("PostgreSQL connection did not use TLS")
            print("Trusted CA and matching hostname: PASS")
            for label, overrides in (
                ("Wrong CA", {"PGSSLROOTCERT": str(temp / "wrong-ca.crt")}),
                ("Hostname mismatch", {"PGHOST": "localhost"}),
                ("Non-TLS connection", {"PGSSLMODE": "disable"}),
            ):
                failed = command(psql + ["SELECT 1"], dict(env, **overrides), expect_success=False)
                if failed.returncode == 0:
                    raise RuntimeError(f"{label} unexpectedly succeeded")
                if label != "Non-TLS connection" and "certificate" not in failed.stderr.lower():
                    raise RuntimeError(f"{label} failed for an unexpected reason: {failed.stderr[-400:]}")
                if label == "Non-TLS connection" and "reject" not in failed.stderr.lower():
                    raise RuntimeError(f"Plaintext connection failed for an unexpected reason: {failed.stderr[-400:]}")
                print(f"{label} rejection: PASS")

            command([pg("createdb"), "-w", "development_synthetic"], env)
            certificate = quote(str(temp / "ca.crt").replace("\\", "/"), safe="/:")
            url = (
                f"postgresql://development:{password}@127.0.0.1:{port}/development_synthetic"
                f"?schema=public&sslmode=require&sslaccept=strict&sslcert={certificate}"
            )
            migrate_env = dict(env, DATABASE_URL=url)
            command([
                args.node, prisma, "migrate", "deploy", "--schema",
                ROOT / "backend" / "prisma" / "schema.prisma",
            ], migrate_env)
            for label, rejected_url in (
                ("Prisma wrong CA", url.replace(certificate, quote(str(temp / "wrong-ca.crt").replace("\\", "/"), safe="/:"))),
                ("Prisma hostname mismatch", url.replace("@127.0.0.1:", "@localhost:")),
            ):
                failed = command(
                    [args.node, prisma, "migrate", "status", "--schema", ROOT / "backend" / "prisma" / "schema.prisma"],
                    dict(env, DATABASE_URL=rejected_url),
                    expect_success=False,
                )
                if failed.returncode == 0:
                    raise RuntimeError(f"{label} unexpectedly succeeded")
                if not any(term in (failed.stdout + failed.stderr).lower() for term in ("tls", "ssl", "certificate")):
                    raise RuntimeError(f"{label} failed for an unexpected reason: {failed.stderr[-400:]}")
                print(f"{label} rejection: PASS")
            env["PGDATABASE"] = "development_synthetic"
            command(psql + ["CREATE TABLE development_probe (value text); INSERT INTO development_probe VALUES ('synthetic');"], env)
            migration_query = 'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL'
            if command(psql + [migration_query], env).stdout.strip() != "6":
                raise RuntimeError("Source database does not contain all six completed migrations")
            print("Prisma migration over verified TLS (six migrations): PASS")

            archive = temp / "synthetic.dump"
            command([pg("pg_dump"), "-w", "-Fc", "--no-owner", "--no-acl", "-f", archive], env)
            command([pg("pg_restore"), "--list", archive])
            command([pg("createdb"), "-w", "development_restore_verify"], dict(env, PGDATABASE="postgres"))
            restored_env = dict(env, PGDATABASE="development_restore_verify")
            command([pg("pg_restore"), "-w", "--exit-on-error", "--no-owner", "--no-acl", "-d", "development_restore_verify", archive], restored_env)
            if command(psql + [migration_query], restored_env).stdout.strip() != "6":
                raise RuntimeError("Restored database does not contain all six migrations")
            if command(psql + ["SELECT value FROM development_probe"], restored_env).stdout.strip() != "synthetic":
                raise RuntimeError("Restored synthetic data does not match")
            print("TLS backup and restore, six migration records and synthetic data: PASS")
        finally:
            if started:
                with (temp / "control-stop.log").open("w") as log:
                    subprocess.run(
                        [str(pg("pg_ctl")), "-D", str(data), "-m", "fast", "-w", "stop"],
                        stdout=log, stderr=log, check=True, timeout=60,
                    )


if __name__ == "__main__":
    main()
