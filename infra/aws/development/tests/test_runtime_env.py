import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import mock_open, patch

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
import secure_runtime_files
from write_runtime_env import write_runtime


class RuntimeEnvironmentTests(unittest.TestCase):
    def test_runtime_env_contains_no_secrets_and_workloads_are_separated(self):
        app = {
            "DB_USER": "synthetic-user", "DB_PASSWORD": "synthetic-db-password",
            "SMTP_USER": "synthetic-smtp-user", "SMTP_PASSWORD": "synthetic-smtp-password",
            "EMAIL_FROM": "synthetic@example.test", "DB_CA_CERT": "synthetic-ca",
            "DB_SERVER_CERT": "synthetic-cert", "DB_SERVER_KEY": "synthetic-private-key",
        }
        auth = {"JWT_SECRET": "synthetic-jwt-" * 4}
        writes = []
        with patch("write_runtime_env.directory", side_effect=[10, 11, 12, 13, 14]), \
                patch("write_runtime_env.os.close"), \
                patch("write_runtime_env.atomic_write", side_effect=lambda *args: writes.append(args)), \
                patch("write_runtime_env.write_tls_material") as tls:
            write_runtime({"AWS_REGION": "us-east-2"}, app, auth, 1)
        runtime = next(value for fd, name, value, *_ in writes if name == "runtime.env")
        for secret in list(app.values()) + list(auth.values()):
            self.assertNotIn(secret, runtime)
        backend = {name for fd, name, *_ in writes if fd == 11}
        migration = {name for fd, name, *_ in writes if fd == 12}
        postgres = {name for fd, name, *_ in writes if fd == 13}
        self.assertIn("broker-token", backend)
        self.assertEqual(migration, {"db-user", "db-password"})
        self.assertEqual(postgres, migration)
        self.assertNotIn("broker-token", migration | postgres)
        tls.assert_called_once_with(app, 14)

    def test_missing_credentials_fail_before_writing(self):
        with patch("write_runtime_env.directory") as create:
            with self.assertRaises(ValueError):
                write_runtime({"AWS_REGION": "us-east-2"}, {}, {}, 1)
            create.assert_not_called()

    def test_atomic_writer_rejects_symlink_before_opening(self):
        link = os.stat_result((stat.S_IFLNK | 0o777, 0, 0, 1, 0, 0, 0, 0, 0, 0))
        with patch.object(secure_runtime_files.os, "stat", return_value=link), \
                patch.object(secure_runtime_files.os, "open") as opener:
            with self.assertRaisesRegex(RuntimeError, "not a regular file"):
                secure_runtime_files.atomic_write(10, "db-password", "synthetic", 1001)
            opener.assert_not_called()

    def test_atomic_writer_uses_restricted_nofollow_file_and_atomic_replace(self):
        opened = mock_open()
        with patch.object(secure_runtime_files.os, "O_NOFOLLOW", 0x20000, create=True), \
                patch.object(secure_runtime_files.os, "stat", side_effect=FileNotFoundError), \
                patch.object(secure_runtime_files.os, "open", return_value=42) as create, \
                patch.object(secure_runtime_files.os, "fdopen", opened), \
                patch.object(secure_runtime_files.os, "fchown", create=True) as chown, \
                patch.object(secure_runtime_files.os, "fchmod", create=True) as chmod, \
                patch.object(secure_runtime_files.os, "replace") as replace:
            secure_runtime_files.atomic_write(10, "db-password", "synthetic", 1001)
        flags = create.call_args.args[1]
        self.assertTrue(flags & 0x20000)
        self.assertTrue(flags & os.O_EXCL)
        self.assertEqual(create.call_args.args[2], 0o600)
        chown.assert_called_once_with(opened().fileno(), 0, 1001)
        chmod.assert_called_once_with(opened().fileno(), 0o440)
        self.assertEqual(replace.call_args.args[1], "db-password")
        self.assertEqual(replace.call_args.kwargs, {"src_dir_fd": 10, "dst_dir_fd": 10})

    @unittest.skipUnless(os.name == "posix" and os.geteuid() == 0, "requires root on isolated POSIX host")
    def test_posix_atomic_file_permissions_and_symlink_rejection(self):
        with tempfile.TemporaryDirectory() as root:
            fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
            try:
                secure_runtime_files.atomic_write(fd, "secret", "synthetic", 0)
                self.assertEqual(stat.S_IMODE(os.stat(Path(root) / "secret").st_mode), 0o440)
                os.symlink("secret", Path(root) / "link")
                with self.assertRaises(RuntimeError):
                    secure_runtime_files.atomic_write(fd, "link", "different", 0)
                self.assertEqual((Path(root) / "secret").read_text(), "synthetic")
            finally:
                os.close(fd)


if __name__ == "__main__":
    unittest.main()
