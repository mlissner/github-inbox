"""The running app: the inbox and its server, from start to stop."""

import contextlib
import shutil
import signal
import socket
import sqlite3
import threading
import webbrowser
from collections.abc import Callable
from pathlib import Path

from .access import TICKET_LIFE, Access, make_ticket
from .engine import Engine
from .github import GitHub, find_token
from .instance import Instance
from .server import HOST, Server
from .store import Store

NO_GH = """\
GitHub inbox uses the login of GitHub's command line tool, which isn't installed.

  1. Install it from https://cli.github.com
  2. Run: gh auth login
  3. Start github-inbox again
"""
SIGNED_OUT = """\
GitHub's command line tool is installed, but it isn't signed in.

  1. Run: gh auth login
  2. Start github-inbox again
"""
OR_TOKEN = """
Or set GITHUB_INBOX_TOKEN to a classic personal access token with the "repo" scope."""
SENDING = (
    "\nSending your last changes to GitHub. "
    "Press Ctrl+C again to leave without waiting."
)


class Problem(Exception):
    """Something the person can fix. The message says how."""


def say(text: str) -> None:
    # Once the terminal is closed this fails, which must not stop the last changes from
    # being sent.
    with contextlib.suppress(OSError):
        print(text, flush=True)


def show(port: int, secret: str, browser: bool) -> None:
    """Open the app, or print a link to it."""
    address = f"http://{HOST}:{port}/"
    # Browsers never send what follows the # to a server.
    link = f"{address}#ticket={make_ticket(secret)}"
    if browser:
        with contextlib.suppress(webbrowser.Error):
            if webbrowser.open(link):
                return say(f"GitHub inbox is open in your browser, at {address}")
        say("No browser could be opened.")
    say(
        f"Open GitHub inbox with this link:\n\n  {link}\n\n"
        f"It works once, within {TICKET_LIFE // 60} minutes. "
        "Run github-inbox again for another."
    )


def stop_signals() -> tuple[list[int], Callable[[], None]]:
    """A list that fills when asked to stop, and what makes the next request final.

    It isn't an Event, because a signal handler interrupts the main thread wherever that
    is. If that were inside Event.wait, Event.set would wait forever for its lock.
    """
    asked: list[int] = []
    caught: list[int] = []
    # Closing the terminal sends SIGHUP. SIGBREAK is Ctrl+Break on Windows.
    for name in ("SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"):
        number = getattr(signal, name, None)
        # nohup has SIGHUP ignored, and so has a script SIGINT in the background.
        if number is not None and signal.getsignal(number) != signal.SIG_IGN:
            signal.signal(number, lambda number, _: asked.append(number))
            caught.append(number)

    def let_go() -> None:
        for number in caught:
            signal.signal(number, signal.SIG_DFL)

    return asked, let_go


class App:
    """The inbox and its server, on a port that is already taken."""

    def __init__(
        self,
        folder: Path,
        instance: Instance,
        listener: socket.socket,
        key: str | None = None,
    ) -> None:
        self._instance = instance
        self._access = Access(key)
        token = find_token()
        if not token:
            raise Problem((SIGNED_OUT if shutil.which("gh") else NO_GH) + OR_TOKEN)
        database = folder / "inbox.db"
        try:
            store = Store(database)
        except sqlite3.Error as e:
            raise _unusable(database, e) from e
        try:
            self.engine = Engine(GitHub(token), store)
        except sqlite3.Error as e:
            store.close()
            raise _unusable(database, e) from e
        self._server = Server(self.engine, self._access, listener)

    def run(self) -> None:
        """Start working, in other threads."""
        threading.Thread(target=self._server.serve_forever, daemon=True).start()
        self.engine.run()
        self._instance.announce(self._server.server_port, self._access.secret)

    def show(self, browser: bool) -> None:
        # In some systems this waits until the browser is closed.
        show(self._server.server_port, self._access.secret, browser)

    def stop(self) -> None:
        """Stop, after sending the changes that still wait."""
        self._instance.withdraw()
        self._server.stop()
        try:
            self.engine.stop()
        except Exception as e:
            say(f"Some changes were not sent, and will be next time: {e}")
        for problem in self.engine.replies.problems():
            say(problem)
        self._server.finish_answers()
        self._server.server_close()


def _unusable(database: Path, error: sqlite3.Error) -> Problem:
    return Problem(f"The inbox's data in {database} can't be opened: {error}.")
