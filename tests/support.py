"""What several test files share."""

import tempfile
import time
import unittest
from pathlib import Path

from fake_github import FakeGitHub, sample

from github_inbox import engine as engine_module
from github_inbox import github, sync
from github_inbox.engine import Engine
from github_inbox.model import Notification, make_event
from github_inbox.store import Store

NOON = "2026-03-02T12:00:00Z"
ONE, TWO, SEVEN = "acme/atlas#1", "acme/atlas#2", "acme/compass#7"


def notification(updated_at=NOON, **changes):
    values = {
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


def event(at, kind="comment", actor="ana-lopez", **changes):
    return {**make_event(kind, actor, at), **changes}


class EngineTest(unittest.TestCase):
    """An engine on a stand-in GitHub. Tests drive it step by step, with no waiting."""

    def setUp(self):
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

    def patch(self, module, name, value):
        old = getattr(module, name)
        self.addCleanup(setattr, module, name, old)
        setattr(module, name, value)

    def start(self):
        self.store = Store(self.path)
        self.engine = Engine(github.GitHub("token"), self.store)

    def restart(self):
        self.store.close()
        self.start()

    def sync(self, details=True):
        """One sync, then the details that it asked for."""
        self.engine.sync()
        while details and self.engine._queued:
            self.fetch(next(iter(self.engine._queued)))

    def fetch(self, thread_id):
        self.engine._queued.pop(thread_id, None)
        self.engine.fetch_thread(thread_id)

    def thread(self, thread_id):
        return self.engine.inbox.entry(thread_id).thread

    def state(self, thread_id):
        return self.engine.view()["states"][thread_id]

    def act(self, action, *thread_ids, until=""):
        seen = {i: self.thread(i)["version"] for i in thread_ids}
        return self.engine.act(action, seen, until)

    def eventually(self, check, seconds=10):
        end = time.time() + seconds
        while not check():
            self.assertLess(time.time(), end, "this never happened")
            time.sleep(0.02)
