#!/usr/bin/env python3
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
from ipaddress import IPv4Address


API_ROOT = "https://api.cloudflare.com/client/v4"
IMDS_ROOT = "http://169.254.169.254"
DEVELOPMENT_HOSTNAME = "dev-api.unissential.org"
DEVELOPMENT_ZONE = "unissential.org"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def cloudflare_open(request, timeout):
    return urllib.request.build_opener(NoRedirect()).open(request, timeout=timeout)


def request_json(url, token, method="GET", body=None, opener=cloudflare_open):
    payload = None if body is None else json.dumps(body).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=payload,
        method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
    )
    with opener(request, timeout=10) as response:
        data = json.loads(response.read().decode("utf-8"))
    if not data.get("success"):
        raise RuntimeError("Cloudflare rejected the development DNS update")
    return data["result"]


def get_public_ip(opener=urllib.request.urlopen):
    token_request = urllib.request.Request(
        f"{IMDS_ROOT}/latest/api/token",
        data=b"",
        method="PUT",
        headers={"X-aws-ec2-metadata-token-ttl-seconds": "60"},
    )
    with opener(token_request, timeout=2) as response:
        metadata_token = response.read().decode("ascii")
    ip_request = urllib.request.Request(
        f"{IMDS_ROOT}/latest/meta-data/public-ipv4",
        headers={"X-aws-ec2-metadata-token": metadata_token},
    )
    with opener(ip_request, timeout=2) as response:
        return str(IPv4Address(response.read().decode("ascii").strip()))


def validate_zone(zone_id, token, opener):
    zone = request_json(f"{API_ROOT}/zones/{zone_id}", token, opener=opener)
    if zone.get("id") != zone_id or zone.get("name") != DEVELOPMENT_ZONE:
        raise ValueError("Configured zone must match the development domain")


def validate_initial_record(zone_id, record_id, public_ip, token, opener=cloudflare_open):
    if (
        not re.fullmatch(r"[a-f0-9]{32}", zone_id or "")
        or not re.fullmatch(r"[a-f0-9]{32}", record_id or "")
        or not token
        or token == "REPLACE_ME"
    ):
        raise ValueError("Development DNS identifiers and token must be configured")
    address = str(IPv4Address(public_ip))
    validate_zone(zone_id, token, opener)
    record = request_json(
        f"{API_ROOT}/zones/{zone_id}/dns_records/{record_id}", token, opener=opener
    )
    if (
        record.get("id") != record_id
        or record.get("type") != "A"
        or record.get("name") != DEVELOPMENT_HOSTNAME
        or record.get("proxied") is not False
        or record.get("content") != address
    ):
        raise ValueError("Development DNS record does not match the instance")


def update_record(zone_id, record_id, hostname, public_ip, token, opener=cloudflare_open):
    if (
        not re.fullmatch(r"[a-f0-9]{32}", zone_id or "")
        or not re.fullmatch(r"[a-f0-9]{32}", record_id or "")
        or not hostname
        or not token
        or token == "REPLACE_ME"
    ):
        raise ValueError("Development DNS identifiers and token must be configured")
    if hostname != DEVELOPMENT_HOSTNAME:
        raise ValueError("API hostname must match the dedicated development hostname")
    address = str(IPv4Address(public_ip))
    validate_zone(zone_id, token, opener)
    record_url = f"{API_ROOT}/zones/{zone_id}/dns_records/{record_id}"
    record = request_json(record_url, token, opener=opener)
    if record.get("id") != record_id or record.get("type") != "A" or record.get("name") != hostname:
        raise ValueError("Configured DNS record ID must match the dedicated development A record")
    if record.get("proxied") is not False:
        raise ValueError("Development API DNS record must be DNS-only for direct Caddy TLS")
    if record.get("content") == address:
        return False
    updated = request_json(
        record_url,
        token,
        method="PATCH",
        body={"content": address},
        opener=opener,
    )
    if (
        updated.get("id") != record_id
        or updated.get("name") != hostname
        or updated.get("type") != "A"
        or updated.get("content") != address
        or updated.get("proxied") is not False
    ):
        raise RuntimeError("Cloudflare did not confirm the requested development DNS update")
    return True


def main():
    region = os.environ["AWS_REGION"]
    secret_name = os.environ["CLOUDFLARE_SECRET_NAME"]
    secret = subprocess.run(
        [
            "aws",
            "secretsmanager",
            "get-secret-value",
            "--region",
            region,
            "--secret-id",
            secret_name,
            "--query",
            "SecretString",
            "--output",
            "text",
        ],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    token = json.loads(secret).get("api_token", "")
    changed = update_record(
        os.environ["CLOUDFLARE_ZONE_ID"],
        os.environ["CLOUDFLARE_RECORD_ID"],
        os.environ["API_HOSTNAME"],
        get_public_ip(),
        token,
    )
    print("Development DNS updated" if changed else "Development DNS already current")


if __name__ == "__main__":
    try:
        main()
    except (KeyError, ValueError, RuntimeError, subprocess.CalledProcessError, urllib.error.URLError) as exc:
        print(f"Development DNS update failed: {exc.__class__.__name__}", file=sys.stderr)
        raise SystemExit(1)
