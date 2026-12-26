import os
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, "/scripts")
from write_runtime_env import write_runtime


def main():
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp)
        def openssl(*args):
            subprocess.run(
                ["openssl", *map(str, args)], check=True, timeout=30,
                stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
            )
        openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                "-keyout", path / "ca.key", "-out", path / "ca.crt", "-subj", "/CN=unissential-dev-test-ca")
        openssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", path / "server.key",
                "-out", path / "server.csr", "-subj", "/CN=postgres",
                "-addext", "subjectAltName=DNS:postgres")
        openssl("x509", "-req", "-in", path / "server.csr", "-CA", path / "ca.crt",
                "-CAkey", path / "ca.key", "-CAcreateserial", "-out", path / "server.crt",
                "-days", "1", "-copy_extensions", "copy")
        app = {
            "DB_USER": "capacitytest", "DB_PASSWORD": "capacity-synthetic-password",
            "SMTP_USER": "synthetic-smtp", "SMTP_PASSWORD": "synthetic-smtp-password",
            "EMAIL_FROM": "capacity@example.test", "DB_CA_CERT": (path / "ca.crt").read_text(),
            "DB_SERVER_CERT": (path / "server.crt").read_text(),
            "DB_SERVER_KEY": (path / "server.key").read_text(),
        }
        fd = os.open("/scratch", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            write_runtime({"AWS_REGION": "us-east-2"}, app,
                          {"JWT_SECRET": "capacity-synthetic-jwt-key-" * 3}, fd)
        finally:
            os.close(fd)


if __name__ == "__main__":
    main()
