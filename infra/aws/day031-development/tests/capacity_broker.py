import signal
import sys
import threading
from datetime import datetime, timedelta, timezone
from http.server import HTTPServer
from pathlib import Path

sys.path.insert(0, "/scripts")
from credential_broker import CredentialCache, Handler

token = Path("/run/day031/unissential/backend/broker-token").read_bytes().strip()
if not 48 <= len(token) <= 256:
    raise RuntimeError("Invalid synthetic broker token")


def credentials():
    return {
        "Version": 1,
        "AccessKeyId": "synthetic-access",
        "SecretAccessKey": "synthetic-secret",
        "SessionToken": "synthetic-session",
        "Expiration": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
    }


server = HTTPServer(("172.29.231.1", 8185), Handler)
server.authorization = b"Bearer " + token
server.credential_cache = CredentialCache(credentials, lambda: datetime.now(timezone.utc))
signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=server.shutdown, daemon=True).start())
try:
    server.serve_forever()
finally:
    server.server_close()
