"""Keeps the app to one running copy per data folder, and lets later starts find it.

The running copy holds a lock on one file, which the system releases even after a crash,
and writes its port and ticket secret to another. That a port answers proves nothing,
because any program could be listening there. The lock does: only a program that can
write to this folder can hold it.
"""

import contextlib
import json
import os
import sys
import time
from pathlib import Path
from typing import IO

if sys.platform == "win32":
    import msvcrt

    def _lock(file: IO[str]) -> None:
        file.seek(0)
        msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK, 1)
else:
    import fcntl

    def _lock(file: IO[str]) -> None:
        fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)


class Instance:
    def __init__(self, folder: Path) -> None:
        self._lock_path = folder / "lock"
        self._info_path = folder / "running.json"
        self._file: IO[str] | None = None

    def claim(self) -> bool:
        """Become the running copy. False if there is one already."""
        with contextlib.ExitStack() as undo:
            file = undo.enter_context(self._lock_path.open("a+"))
            try:
                _lock(file)
            except (BlockingIOError, PermissionError):  # taken, on Unix and on Windows
                return False
            undo.pop_all()  # keep it open: closing it releases the lock
        self._file = file
        self.withdraw()  # left behind by a crash
        return True

    def announce(self, port: int, secret: str) -> None:
        """Tell later starts how to reach this copy. Only this user can read it."""
        self.withdraw()
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
        with os.fdopen(os.open(self._info_path, flags, 0o600), "w") as f:
            json.dump({"port": port, "secret": secret}, f)

    def withdraw(self) -> None:
        self._info_path.unlink(missing_ok=True)

    def release(self) -> None:
        if self._file:
            self._file.close()
            self._file = None

    def find(self, wait: float = 5) -> tuple[int, str] | None:
        """The running copy's port and secret. None if it is starting or stopping."""
        end = time.monotonic() + wait
        while True:
            try:
                info = json.loads(self._info_path.read_text())
                return info["port"], info["secret"]
            except (OSError, ValueError):  # not there yet, or half written
                if time.monotonic() > end:
                    return None
            time.sleep(0.05)
