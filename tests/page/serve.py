"""Serves the page for its browser tests: the app's real server and engine, with
made-up threads and no GitHub.

Reads JSON lines on standard input. The first gives the starting data. Each later one
is news that "arrives from GitHub", and is answered with what the server has saved.
"""

import json
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, cast

sys.path.insert(0, str(Path(__file__).parents[2] / "src"))
from github_inbox.access import Access, make_ticket
from github_inbox.engine import Engine
from github_inbox.github import GitHub
from github_inbox.inbox import Entry
from github_inbox.model import Notification, SavedState, Thread, utc_now
from github_inbox.server import make_server
from github_inbox.store import Store

type Line = dict[str, Any]


def answer(line: Line) -> None:
    print(json.dumps(line), flush=True)


def entry(thread: Thread, state: SavedState) -> Entry:
    note = Notification(
        id=thread["id"],
        repo=thread["repo"],
        subject=thread["subject"],
        title=thread["title"],
        api_url="",
        reason="subscribed",
        updated_at=thread["version"],
        last_read_at="",
        unread=True,
        done=False,
    )
    return Entry(note, thread, state, fetched=time.time())


def fill(engine: Engine, start: Line) -> None:
    """Save the starting data as a sync would have."""
    threads = cast(list[Thread], start["threads"])
    states: dict[str, Line] = start["states"]
    for thread in threads:
        engine.inbox.add(entry(thread, SavedState(**states.get(thread["id"], {}))))
    engine.inbox.save(*(thread["id"] for thread in threads))
    engine.inbox.save_config(login=start["login"], synced_at=utc_now())


def arrive(engine: Engine, news: Line) -> None:
    inbox = engine.inbox
    for thread in cast(list[Thread], news.get("threads", [])):
        old = inbox.entry(thread["id"])
        inbox.add(entry(thread, old.state if old else SavedState()))
        inbox.save(thread["id"])
    if removed := cast(list[str], news.get("removed", [])):
        inbox.remove(*removed)
    if "warning" in news:
        inbox.set_status(warning=news["warning"])


def main() -> None:
    start: Line = json.loads(sys.stdin.readline())
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        store = Store(Path(folder) / "inbox.db")
        # the engine is never started, so it asks GitHub nothing
        engine = Engine(GitHub("no token"), store)
        fill(engine, start)
        access = Access()
        server = make_server(engine, access, 0)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        answer({"address": f"{server.origin}/#ticket={make_ticket(access.secret)}"})
        for line in sys.stdin:
            arrive(engine, json.loads(line))
            answer({**engine.view(), "sync_asked": engine._sync_asked})
        store.close()


if __name__ == "__main__":
    main()
