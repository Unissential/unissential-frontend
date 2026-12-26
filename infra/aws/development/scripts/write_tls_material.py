from secure_runtime_files import atomic_write


def write_tls_material(secret, directory_fd):
    fields = {
        "ca.crt": "DB_CA_CERT",
        "server.crt": "DB_SERVER_CERT",
        "server.key": "DB_SERVER_KEY",
    }
    if any(not isinstance(secret.get(key), str) or not secret[key].strip() for key in fields.values()):
        raise ValueError("Database TLS CA, server certificate and private key must be configured")
    for filename, key in fields.items():
        mode = 0o440 if filename == "server.key" else 0o444
        atomic_write(directory_fd, filename, secret[key].strip() + "\n", 70, mode)
