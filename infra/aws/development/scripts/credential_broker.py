#!/usr/bin/env python3
import json
import hmac
import os
import socket
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer


def assume_image_role(role_arn, region):
    result = subprocess.run(
        ["aws", "sts", "assume-role", "--role-arn", role_arn,
         "--role-session-name", "unissential-dev-backend-images", "--duration-seconds", "3600",
         "--region", region, "--output", "json", "--no-cli-pager"],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True, timeout=30,
    )
    credentials = json.loads(result.stdout)["Credentials"]
    return {
        "Version": 1,
        "AccessKeyId": credentials["AccessKeyId"],
        "SecretAccessKey": credentials["SecretAccessKey"],
        "SessionToken": credentials["SessionToken"],
        "Expiration": credentials["Expiration"],
    }


class CredentialCache:
    def __init__(self, provider, clock):
        self.provider = provider
        self.clock = clock
        self.credentials = None
        self.expiration = None

    def get(self):
        now = self.clock()
        if self.expiration is None or self.expiration <= now + timedelta(minutes=5):
            credentials = self.provider()
            expiration = datetime.fromisoformat(credentials["Expiration"].replace("Z", "+00:00"))
            if expiration.tzinfo is None or expiration <= now + timedelta(minutes=5):
                raise ValueError("Image role credentials expire too soon")
            self.credentials = credentials
            self.expiration = expiration
        return self.credentials


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/credentials":
            self.send_error(404)
            return
        headers = self.headers.get_all("Authorization", [])
        if (len(headers) != 1 or len(headers[0]) > 256 or
                not hmac.compare_digest(headers[0].encode("utf-8"), self.server.authorization)):
            self.send_error(401, "Unauthorized")
            return
        try:
            credentials = self.server.credential_cache.get()
            body = json.dumps(credentials).encode("utf-8")
        except (KeyError, ValueError, subprocess.SubprocessError, OSError):
            print("Unable to obtain image role credentials", file=sys.stderr, flush=True)
            self.send_error(503, "Unable to obtain image role credentials")
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format, *args):
        pass


def notify_ready(address):
    if not address:
        raise RuntimeError("Systemd readiness socket is required")
    if address.startswith("@"):
        address = "\0" + address[1:]
    with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as notifier:
        notifier.connect(address)
        notifier.sendall(b"READY=1")


if __name__ == "__main__":
    token_fd = os.open("/run/unissential/backend/broker-token", os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(token_fd, "rb") as token_file:
        token = token_file.read(257).strip()
    if len(token) < 48 or len(token) > 256:
        raise RuntimeError("Broker authentication token is invalid")
    server = HTTPServer(("172.29.231.1", 8185), Handler)
    server.authorization = b"Bearer " + token
    server.credential_cache = CredentialCache(
        lambda: assume_image_role(os.environ["IMAGE_ROLE_ARN"], os.environ["AWS_REGION"]),
        lambda: datetime.now(timezone.utc),
    )
    notify_ready(os.environ.get("NOTIFY_SOCKET"))
    server.serve_forever()
