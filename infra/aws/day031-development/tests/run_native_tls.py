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
INFRA = ROOT / "infra" / "aws" / "day031-development"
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

    with tempfile.TemporaryDirectory(prefix="day031-native-tls-") as directory:
        temp = Path(directory)
        data = temp / "data"
        password = secrets.token_urlsafe(32)
        password_file = temp / "password"
        # Synthetic runtime-only credential: temporary directory is deleted after this test.
        password_file.write_text(password + "\n", encoding="utf-8")
        os.chmod(password_file, 0o600)
        for prefix in ("ca", "wrong-ca"):
            command([
                args.openssl, "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                "-keyout", temp / f"{prefix}.key", "-out", temp / f"{prefix}.crt",
                "-days", "1", "-subj", f"/CN=synthetic-day031-{prefix}",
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
            pg("initdb"), "-D", data, "-U", "day031", "--pwfile", password_file,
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
            env = dict(
                os.environ, PGHOST="127.0.0.1", PGPORT=str(port), PGUSER="day031",
                PGDATABASE="postgres", PGPASSWORD=password, PGSSLMODE="verify-full",
                PGSSLROOTCERT=str(temp / "ca.crt"), PGCONNECT_TIMEOUT="5",
            )
            psql = [pg("psql"), "-X", "-w", "-At", "-c"]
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

            command([pg("createdb"), "-w", "day031_synthetic"], env)
            certificate = quote(str(temp / "ca.crt").replace("\\", "/"), safe="/:")
            secret_directory = temp / "migration-secrets"
            secret_directory.mkdir()
            (secret_directory / "db-user").write_text("day031\n", encoding="utf-8")
            # Synthetic runtime-only credential: temporary directory is deleted after this test.
            db_password_file = secret_directory / "db-password"
            db_password_file.write_text(password + "\n", encoding="utf-8")
            os.chmod(db_password_file, 0o600)
            loaded = command(
                [args.node, "-e", "require(process.argv[1]).loadRuntimeSecrets();process.stdout.write(process.env.DATABASE_URL)",
                 ROOT / "backend" / "scripts" / "with-runtime-secrets.cjs"],
                dict(env, DAY031_RUNTIME_SECRETS_DIR=str(secret_directory), DAY031_SECRET_SCOPE="migration"),
            ).stdout
            expected = "@postgres:5432/unissential?schema=public&sslmode=require&sslaccept=strict&sslcert=%2Frun%2Fday031%2Fca.crt"
            if expected not in loaded:
                raise RuntimeError("Runtime loader did not generate the strict PostgreSQL TLS URL")
            url = loaded.replace(
                expected,
                f"@127.0.0.1:{port}/day031_synthetic?schema=public&sslmode=require&sslaccept=strict&sslcert={certificate}",
            )
            expected_local_url = (
                f"postgresql://day031:{password}@127.0.0.1:{port}/day031_synthetic"
                f"?schema=public&sslmode=require&sslaccept=strict&sslcert={certificate}"
            )
            if url != expected_local_url:
                raise RuntimeError("Runtime loader produced unexpected synthetic database credentials")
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
            env["PGDATABASE"] = "day031_synthetic"
            command(psql + ["CREATE TABLE day031_probe (value text); INSERT INTO day031_probe VALUES ('synthetic');"], env)
            migration_query = 'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL'
            if command(psql + [migration_query], env).stdout.strip() != "6":
                raise RuntimeError("Source database does not contain all six completed migrations")
            print("Prisma migration over verified TLS (six migrations): PASS")

            archive = temp / "synthetic.dump"
            command([pg("pg_dump"), "-w", "-Fc", "--no-owner", "--no-acl", "-f", archive], env)
            command([pg("pg_restore"), "--list", archive])
            command([pg("createdb"), "-w", "day031_restore_verify"], dict(env, PGDATABASE="postgres"))
            restored_env = dict(env, PGDATABASE="day031_restore_verify")
            command([pg("pg_restore"), "-w", "--exit-on-error", "--no-owner", "--no-acl", "-d", "day031_restore_verify", archive], restored_env)
            if command(psql + [migration_query], restored_env).stdout.strip() != "6":
                raise RuntimeError("Restored database does not contain all six migrations")
            if command(psql + ["SELECT value FROM day031_probe"], restored_env).stdout.strip() != "synthetic":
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
