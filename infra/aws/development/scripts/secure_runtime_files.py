import os
import secrets
import stat


def directory(parent_fd, name, group, mode):
    try:
        os.mkdir(name, mode=mode, dir_fd=parent_fd)
    except FileExistsError:
        pass
    fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent_fd)
    ready = False
    try:
        info = os.fstat(fd)
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0:
            raise RuntimeError("Runtime secret directory is not root-owned")
        os.fchown(fd, 0, group)
        os.fchmod(fd, mode)
        ready = True
        return fd
    finally:
        if not ready:
            os.close(fd)


def atomic_write(directory_fd, name, value, group, mode=0o440):
    replaced = False
    try:
        existing = os.stat(name, dir_fd=directory_fd, follow_symlinks=False)
    except FileNotFoundError:
        existing = None
    if existing is not None and not stat.S_ISREG(existing.st_mode):
        raise RuntimeError("Runtime secret target is not a regular file")
    temporary = ".new-" + secrets.token_hex(16)
    fd = os.open(
        temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
        0o600, dir_fd=directory_fd,
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as output:
            os.fchown(output.fileno(), 0, group)
            os.fchmod(output.fileno(), mode)
            output.write(value)
            output.flush()
        os.replace(temporary, name, src_dir_fd=directory_fd, dst_dir_fd=directory_fd)
        replaced = True
    finally:
        if not replaced:
            try:
                os.unlink(temporary, dir_fd=directory_fd)
            except FileNotFoundError:
                pass
