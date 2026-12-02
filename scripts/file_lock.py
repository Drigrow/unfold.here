"""Cross-platform process locks for workers and shared build dependencies."""
import os
import time


def acquire_lock(path, message, timeout=0):
    """Keep an exclusive lock until the returned handle is closed."""
    handle = open(path, 'a+b')
    if not handle.seek(0, os.SEEK_END):
        handle.write(b'0'); handle.flush()
    deadline = time.monotonic() + timeout
    while True:
        handle.seek(0)
        try:
            if os.name == 'nt':
                import msvcrt
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return handle
        except OSError as error:
            if time.monotonic() >= deadline:
                handle.close()
                raise RuntimeError(message) from error
            time.sleep(.1)
