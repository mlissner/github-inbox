"""What several test files share."""

import json
import os
import signal
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request
from collections.abc import Callable
from pathlib import Path
from types import ModuleType
from typing import Any, cast, override

from fake_github import FakeGitHub, sample

import github_inbox
from github_inbox import engine as engine_module
from github_inbox import github, sync
from github_inbox.engine import Engine
from github_inbox.inbox import Entry
from github_inbox.model import Event, Move, Notification, State, Thread, make_event
from github_inbox.store import Store

WINDOWS = sys.platform == "win32"
if sys.platform == "win32":
    NEW_GROUP = subprocess.CREATE_NEW_PROCESS_GROUP  # so that only the app is stopped
    INTERRUPT = signal.CTRL_BREAK_EVENT
else:
    NEW_GROUP, INTERRUPT = 0, signal.SIGINT

NOON = "2026-03-02T12:00:00Z"
ONE, TWO, SEVEN = "acme/atlas#1", "acme/atlas#2", "acme/compass#7"


def notification(updated_at: str = NOON, **changes: Any) -> Notification:
    values: dict[str, Any] = {
        "id": "1",
        "repo": "acme/atlas",
        "subject": "Issue",
        "title": "Map labels overlap",
        "api_url": f"{github.API}/repos/acme/atlas/issues/1",
        "reason": "mention",
        "updated_at": updated_at,
        "last_read_at": "",
        "unread": True,
        "done": False,
    }
    return Notification(**{**values, **changes})


def event(
    at: str, kind: str = "comment", actor: str = "ana-lopez", **changes: Any
) -> Event:
    return cast(Event, {**make_event(kind, actor, at), **changes})


class EngineTest(unittest.TestCase):
    """An engine on a stand-in GitHub. Tests drive it step by step, with no waiting."""

    @override
    def setUp(self) -> None:
        self.gh = FakeGitHub()
        self.addCleanup(self.gh.stop)
        self.patch(github, "API", self.gh.url)
        self.patch(engine_module, "UNDO_SECONDS", 0)
        self.patch(sync, "SETTLE_SECONDS", 0)
        sample(self.gh)
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "inbox.db"
        self.start()
        self.addCleanup(lambda: self.store.close())

    def patch(self, module: ModuleType, name: str, value: Any) -> None:
        old = getattr(module, name)
        self.addCleanup(setattr, module, name, old)
        setattr(module, name, value)

    def start(self) -> None:
        self.store = Store(self.path)
        self.engine = Engine(github.GitHub("token"), self.store)

    def restart(self) -> None:
        self.store.close()
        self.start()

    def sync(self, details: bool = True) -> None:
        """One sync, then the details that it asked for."""
        self.engine.sync()
        while details and self.engine._queued:
            self.fetch(next(iter(self.engine._queued)))

    def fetch(self, thread_id: str) -> None:
        self.engine._queued.pop(thread_id, None)
        self.engine.fetch_thread(thread_id)

    def entry(self, thread_id: str) -> Entry:
        entry = self.engine.inbox.entry(thread_id)
        assert entry
        return entry

    def thread(self, thread_id: str) -> Thread:
        return self.entry(thread_id).thread

    def state(self, thread_id: str) -> State:
        return self.engine.view()["states"][thread_id]

    def act(self, action: str, *thread_ids: str, until: str = "") -> dict[str, Any]:
        seen = {i: self.thread(i)["version"] for i in thread_ids}
        return self.engine.act(action, seen, until)

    def send(self, thread_id: str, text: str = "", move: Move = "") -> None:
        """Send a reply, and don't wait for the time to undo it."""
        self.engine.send_reply(thread_id, text, move)
        self.engine.replies.send_due(everything=True)

    def eventually(self, check: Callable[[], object], seconds: float = 10) -> None:
        end = time.time() + seconds
        while not check():
            self.assertLess(time.time(), end, "this never happened")
            time.sleep(0.02)


class ProgramTest(unittest.TestCase):
    """Runs the whole program, as its own process."""

    python = sys.executable

    @override
    def setUp(self) -> None:
        gh = FakeGitHub()
        self.addCleanup(gh.server.server_close)
        self.addCleanup(gh.server.shutdown)
        sample(gh)
        self.gh = gh
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.env = {
            **os.environ,
            "GITHUB_INBOX_API": gh.url,
            "GITHUB_INBOX_DATA": folder.name,
            "GITHUB_INBOX_TOKEN": "token",
            "PYTHONPATH": str(Path(github_inbox.__file__).parent.parent),
        }

    def start(self) -> tuple[subprocess.Popen[str], str]:
        """Start the app on a free port. The process and the printed link."""
        app = subprocess.Popen(
            [self.python, "-m", "github_inbox", "--port=0", "--no-browser"],
            env=self.env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            creationflags=NEW_GROUP,
        )
        assert app.stdout
        self.addCleanup(app.stdout.close)
        self.addCleanup(app.wait)
        self.addCleanup(app.kill)
        for line in app.stdout:
            if "#ticket=" in line:
                return app, line.strip()
        self.fail("the app ended without printing a link")

    def sign_in(self, link: str) -> tuple[str, str]:
        """What the page does with a link: the server's address and the key."""
        origin, ticket = link.split("/#ticket=")
        return origin, self.post(origin, "session", {"ticket": ticket})["key"]

    def post(self, origin: str, path: str, body: object, key: str = "") -> Any:
        request = urllib.request.Request(
            f"{origin}/api/{path}",
            json.dumps(body).encode(),
            {"Origin": origin, "Authorization": f"Bearer {key}"},
        )
        with urllib.request.urlopen(request, timeout=10) as r:
            return json.load(r)

    def state(self, origin: str, key: str) -> Any:
        request = urllib.request.Request(
            f"{origin}/api/state", headers={"Authorization": f"Bearer {key}"}
        )
        with urllib.request.urlopen(request, timeout=10) as r:
            return json.load(r)

    def stop(self, app: subprocess.Popen[str], errors: bool = False) -> str:
        """Ask the app to stop, as Ctrl+C would. Its last words."""
        app.send_signal(INTERRUPT)
        words = app.communicate(timeout=20)[0]
        self.assertEqual(app.returncode, 0, words)
        self.assertEqual("Traceback" in words, errors, words)
        return words
