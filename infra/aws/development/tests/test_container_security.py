import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

INFRA = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(INFRA))

class ContainerSecurityTests(unittest.TestCase):
    def test_compose_uses_only_readonly_secret_mounts_and_network_restrictions(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            public = root / "public.env"
            runtime = root / "runtime.env"
            public.write_text(
                "AWS_REGION=us-east-2\nAPI_HOSTNAME=dev-api.example.test\n"
                "CLIENT_URL=https://student.example.test\n"
                "LOG_GROUP=/aws/unissential/development/test\nIMAGE_BUCKET=unissential-dev-test-images\n",
                encoding="utf-8",
            )
            runtime.write_text("SMTP_HOST=email-smtp.us-east-2.amazonaws.com\n", encoding="utf-8")
            env = dict(os.environ)
            for key in (
                "AWS_REGION", "API_HOSTNAME", "CLIENT_URL", "LOG_GROUP", "IMAGE_BUCKET",
                "DB_USER", "DB_PASSWORD", "DATABASE_URL", "JWT_SECRET", "SMTP_HOST",
                "SMTP_USER", "SMTP_PASSWORD", "EMAIL_FROM",
            ):
                env.pop(key, None)
            result = subprocess.run(
                ["docker", "compose", "--env-file", str(public), "--env-file", str(runtime),
                 "-f", str(INFRA / "compose.yaml"), "--profile", "migration",
                 "config", "--format", "json"],
                env=env, capture_output=True, text=True, check=True,
            )
            config = json.loads(result.stdout)
            services = config["services"]
            for name in ("postgres", "migrate", "backend", "caddy"):
                environment = services[name].get("environment", {})
                for key in (
                    "POSTGRES_USER", "POSTGRES_PASSWORD", "DB_USER", "DB_PASSWORD",
                    "DATABASE_URL", "JWT_SECRET", "SMTP_USER", "SMTP_PASSWORD", "EMAIL_FROM",
                ):
                    self.assertNotIn(key, environment)
            for name in ("postgres", "migrate", "backend"):
                mounts = services[name]["volumes"]
                secret_mount = next(mount for mount in mounts if mount["target"] == "/run/development/secrets")
                self.assertTrue(secret_mount["read_only"])
            self.assertEqual(services["backend"]["networks"]["app"]["ipv4_address"], "172.29.231.2")
            self.assertEqual(services["backend"]["environment"]["AWS_PROFILE"], "unissential-dev-image")
            self.assertEqual(services["backend"]["environment"]["AWS_EC2_METADATA_DISABLED"], "true")
            for name in ("postgres", "migrate", "backend", "caddy"):
                self.assertIn("NET_RAW", services[name]["cap_drop"])
                self.assertIn("NET_ADMIN", services[name]["cap_drop"])
            self.assertEqual(config["networks"]["database"]["internal"], True)
            self.assertNotIn("ports", services["postgres"])

    def test_firewall_blocks_imds_and_limits_broker_to_backend_bridge(self):
        bash = r"C:\Program Files\Git\bin\bash.exe" if os.name == "nt" else "bash"
        mock = r"""
iptables() {
  case "$1 $2" in
    '-S DOCKER-USER') return 0 ;;
    '-S UNISSENTIAL_DEV_CREDS'|'-C UNISSENTIAL_DEV_CREDS'|'-C DOCKER-USER'|'-C INPUT') return 1 ;;
    *) printf '%s\n' "$*" ;;
  esac
}
export -f iptables
bash "$1"
"""
        result = subprocess.run(
            [bash, "-c", mock, "test-firewall", str(INFRA / "scripts" / "imds-firewall.sh")],
            capture_output=True, text=True, check=True,
        )
        self.assertEqual(result.stdout.splitlines(), [
            "-I DOCKER-USER 1 -d 169.254.169.254/32 -j REJECT",
            "-N UNISSENTIAL_DEV_CREDS",
            "-A UNISSENTIAL_DEV_CREDS -j REJECT",
            "-I UNISSENTIAL_DEV_CREDS 1 -i unissential-dev-app0 -s 172.29.231.2/32 -d 172.29.231.1/32 -j RETURN",
            "-I INPUT 1 -p tcp --dport 8185 -j UNISSENTIAL_DEV_CREDS",
        ])

    def test_firewall_fails_closed_when_docker_user_chain_is_missing(self):
        bash = r"C:\Program Files\Git\bin\bash.exe" if os.name == "nt" else "bash"
        mock = 'iptables() { return 1; }; export -f iptables; bash "$1"'
        result = subprocess.run(
            [bash, "-c", mock, "test-firewall", str(INFRA / "scripts" / "imds-firewall.sh")],
            capture_output=True, text=True,
        )
        self.assertNotEqual(result.returncode, 0)


if __name__ == "__main__":
    unittest.main()
