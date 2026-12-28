"""Restarts the app after a git pull, when it runs from a git clone.

Python can't swap the code of a running program, so the app runs in a second process,
the worker, and this one starts another when a new version is checked out. This process
keeps what must outlive a worker:

- The lock that makes this the only running copy.
- The port. It is never let go during a restart, so requests wait instead of failing,
  and no other program can take the port and be sent the page's key.
- The page's key, so that open pages stay signed in. The worker gets it over a pipe: it
  is not on disk, nor in the list of running programs. Tickets don't outlive a worker.

The running version stays until the new one is known to load. The code here stays as it
was until the app is started again by hand, so keep it small.
"""

import contextlib
import json
import os
import socket
import subprocess
import time

from .app import say, stop_signals
from .checkout import Checkout, worker_command, worker_environment

PAUSE = 0.2  # seconds between looks
KEPT = (
    "The version that you checked out can’t start, so the one before it is still"
    " running. The terminal says why."
)


class Reloader:
    def __init__(
        self, checkout: Checkout, listener: socket.socket, key: str, browser: bool
    ) -> None:
        self._checkout, self._listener, self._key = checkout, listener, key
        self._browser = browser
        self._stopping = False
        self._asked: list[int] = []

    def run(self) -> int:
        """Run until asked to stop. The exit status."""
        self._asked, _ = stop_signals()
        started_by_hand = True
        while True:
            worker = self._start(started_by_hand)
            replaced = self._watch(worker)
            if self._stopping or (not replaced and started_by_hand):
                return max(worker.returncode, 0) if not self._stopping else 0
            started_by_hand = False
            if replaced:
                continue
            if worker.returncode == 0:  # something else asked it to stop
                return 0
            say(
                "\nThe new version stopped. The next git pull starts the app again."
                "\nTo start it yourself, press Ctrl+C and run github-inbox."
            )
            self._checkout.failed = True
            if not self._wait_for_a_version():
                return 1

    def _start(self, by_hand: bool) -> subprocess.Popen[str]:
        self._listener.set_inheritable(True)
        number = self._listener.fileno()
        posix = os.name == "posix"
        worker = subprocess.Popen(
            worker_command(),
            env=worker_environment(),
            stdin=subprocess.PIPE,
            text=True,
            pass_fds=(number,) if posix else (),
            close_fds=posix,  # Windows passes on what is inheritable: only the port
        )
        order: dict[str, object] = {
            "listener": number,
            "key": self._key,
            "browser": self._browser,
            "commit": "" if by_hand else self._checkout.commit,
        }
        self._tell(worker, order)
        return worker

    def _watch(self, worker: subprocess.Popen[str]) -> bool:
        """Wait for a worker to end. Whether that was to make place for another."""
        leaving = False
        while worker.poll() is None:
            time.sleep(PAUSE)
            if self._asked:
                self._asked.clear()
                self._stop(worker)
            elif not leaving and not self._stopping and self._checkout.moved():
                say("\nAnother version was checked out. Getting it ready.")
                if problem := self._checkout.prepare(self._asked):
                    if not self._asked:
                        say(f"\n{problem}\n\n{KEPT.split(' The terminal')[0]}")
                        self._tell(worker, {"notice": KEPT})
                else:
                    leaving = True
                    self._tell(worker, {"leave": True})
        with contextlib.suppress(OSError):
            if worker.stdin:
                worker.stdin.close()
        return leaving

    def _stop(self, worker: subprocess.Popen[str]) -> None:
        if self._stopping:  # asked twice
            worker.kill()
            return
        self._stopping = True
        self._listener.close()  # the worker has its own
        with contextlib.suppress(OSError):
            if worker.stdin:
                worker.stdin.close()  # which tells it to stop

    def _tell(self, worker: subprocess.Popen[str], order: dict[str, object]) -> None:
        with contextlib.suppress(OSError):  # it ended
            if worker.stdin:
                worker.stdin.write(json.dumps(order) + "\n")
                worker.stdin.flush()

    def _wait_for_a_version(self) -> bool:
        """Wait for one that can start. False if asked to stop."""
        while not self._asked:
            time.sleep(PAUSE)
            if self._checkout.moved():
                problem = self._checkout.prepare(self._asked)
                if not problem:
                    return True
                say(f"\n{problem}\n\nThis version can’t start either.")
        return False
