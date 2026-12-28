"""The git clone that the app runs from, if it does: notices a pull, and gets ready.

It watches which commit is checked out, not the files. Git moves to the new commit only
when it has written every file, so a half-finished pull is never taken for a new
version, and neither is a file you are editing.
"""

import os
import subprocess
import sys
import time
from pathlib import Path

from .programs import find_program

QUIET = 1  # seconds without a change before a new commit is looked at
APP = ("src", "pyproject.toml", "uv.lock")  # what the app is made of
# These change when another commit is checked out, and at a few other times.
SIGNS = ("HEAD", "logs/HEAD", "index", "reftable/tables.list")
# These exist while Git is in the middle of something.
BUSY = ("index.lock", "MERGE_HEAD", "MERGE_AUTOSTASH", "rebase-merge", "rebase-apply")
CHECK = "--check"
# What reloader.py and worker.py expect of each other. Raise it when that changes: a
# reloader that is still running then asks for a full restart.
PROTOCOL = "1"


def worker_command(*more: str) -> list[str]:
    # -P: the current folder must not supply modules
    return [sys.executable, "-P", "-m", "github_inbox.worker", PROTOCOL, *more]


def worker_environment() -> dict[str, str]:
    """Has the worker use this copy of the code, however this one was found."""
    paths = [str(Path(__file__).parents[1]), os.environ.get("PYTHONPATH", "")]
    return {**os.environ, "PYTHONPATH": os.pathsep.join(filter(None, paths))}


class Checkout:
    def __init__(self, root: Path, git: str) -> None:
        self._root, self._git = root, git
        self._folder = Path(self._ask("rev-parse", "--absolute-git-dir"))
        self._running = self._seen = self._ask("rev-parse", "HEAD")
        self._signs = self._read_signs()
        self._quiet_at: float | None = None  # when to look, after the signs changed
        self.failed = False  # the last version didn't start, so any other is welcome

    def _ask(self, *command: str) -> str:
        """Git's answer. Raises OSError or CalledProcessError without one."""
        return subprocess.run(
            [self._git, "-C", str(self._root), *command],
            capture_output=True,
            text=True,
            stdin=subprocess.DEVNULL,
            check=True,
        ).stdout.strip()

    @property
    def commit(self) -> str:
        return self._running[:7]

    def moved(self) -> bool:
        """Whether another version of the app was checked out. Cheap to ask often."""
        signs = self._read_signs()
        if signs != self._signs:
            self._signs, self._quiet_at = signs, time.monotonic() + QUIET
        if self._quiet_at is None or time.monotonic() < self._quiet_at:
            return False
        if any((self._folder / name).exists() for name in BUSY):
            return False
        self._quiet_at = None
        try:
            head = self._ask("rev-parse", "HEAD")
        except (OSError, subprocess.CalledProcessError):
            return False
        if head == self._seen:
            return False
        self._seen = head
        return self.failed or self._differs(head)

    def _read_signs(self) -> list[tuple[int, int] | None]:
        signs: list[tuple[int, int] | None] = []
        for name in SIGNS:
            try:
                found = (self._folder / name).stat()
                signs.append((found.st_mtime_ns, found.st_size))
            except OSError:
                signs.append(None)
        return signs

    def _differs(self, commit: str) -> bool:
        try:
            self._ask("diff", "--quiet", self._running, commit, "--", *APP)
        except (OSError, subprocess.CalledProcessError):
            return True
        return False

    def prepare(self, asked_to_stop: list[int]) -> str | None:
        """Get the new version ready to start. What went wrong, if it can't."""
        commands = [(worker_command(CHECK), worker_environment())]
        if sync := self._sync_command():
            commands.insert(0, sync)
        for command, environment in commands:
            if problem := self._try(command, environment, asked_to_stop):
                self.failed = True
                return problem
        self.failed = False
        self._running = self._seen
        return None

    def _sync_command(self) -> tuple[list[str], dict[str, str]] | None:
        """Installs the packages that the new version asks for, and removes nothing.

        The app's own entry stays as it is: Windows can't replace a program that runs.
        """
        uv = os.environ.get("UV") or find_program("uv")  # `uv run` sets UV
        if not uv or sys.prefix == sys.base_prefix:
            return None  # never install into the system's Python
        environment = {
            name: value
            for name, value in os.environ.items()
            if name not in ("UV_LOCKED", "UV_FROZEN")  # they clash with --frozen
        }
        environment["UV_PROJECT_ENVIRONMENT"] = sys.prefix
        options = ["--frozen", "--inexact", "--no-dev", "--no-install-project"]
        # Naming this Python stops uv from replacing the environment that is in use.
        return [uv, "sync", *options, "--python", sys.executable], environment

    def _try(
        self, command: list[str], environment: dict[str, str], asked_to_stop: list[int]
    ) -> str | None:
        try:
            process = subprocess.Popen(
                command,
                cwd=self._root,
                env=environment,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                errors="replace",
            )
        except OSError as e:
            return str(e)
        with process:
            while True:
                try:
                    output = process.communicate(timeout=0.2)[0]
                    break
                except subprocess.TimeoutExpired:
                    if asked_to_stop:
                        process.kill()
        return (output.strip() or "It gave no reason.") if process.returncode else None


def find_checkout() -> Checkout | None:
    """The clone that this code is in. None for an installed copy, or without Git."""
    package = Path(__file__).resolve().parent
    root = package.parents[1]
    git = find_program("git")
    if (
        not git
        or package != root / "src" / "github_inbox"
        or not (root / "pyproject.toml").is_file()
        or not (root / ".git").exists()  # a file, in a worktree
    ):
        return None
    try:
        return Checkout(root, git)
    except (OSError, subprocess.CalledProcessError):
        return None
