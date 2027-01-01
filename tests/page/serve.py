"""Serves the page for its browser tests: the app's real server and engine, with
made-up threads and a stand-in for GitHub that only takes replies.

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

sys.path.insert(0, str(Path(__file__).parents[1]))
sys.path.insert(0, str(Path(__file__).parents[2] / "src"))
from fake_github import FakeGitHub

from github_inbox import github
from github_inbox.access import Access, make_ticket
from github_inbox.engine import Engine
from github_inbox.github import GitHub
from github_inbox.inbox import Entry
from github_inbox.model import Event, Notification, SavedState, Thread, utc_now
from github_inbox.server import make_server, mark_build, web_files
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
    save_earlier(engine, start)
    engine.inbox.save_config(login=start["login"], synced_at=utc_now())


def save_earlier(engine: Engine, line: Line) -> None:
    for thread_id, events in cast(
        dict[str, list[Event]], line.get("earlier", {})
    ).items():
        thread = engine.inbox.entry(thread_id)
        assert thread
        engine.inbox.save_details(thread_id, thread.thread, events)


def add_to_github(fake: FakeGitHub, thread: Thread) -> None:
    if (number := thread["number"]) is not None:
        kind = "PullRequest" if thread["kind"] == "pull" else "Issue"
        fake.add(thread["id"], thread["repo"], number, thread["title"], kind=kind)


def set_reactions(fake: FakeGitHub, line: Line) -> None:
    fake.reactions = line.get("reactions", fake.reactions)
    fake.locked = set(line.get("locked", fake.locked))


def arrive(engine: Engine, fake: FakeGitHub, news: Line) -> None:
    inbox = engine.inbox
    fake.refuse = set(news.get("refuse", []))
    if news.get("send"):  # the time to undo is over
        engine.replies.send_due(everything=True)
    for thread in cast(list[Thread], news.get("threads", [])):
        old = inbox.entry(thread["id"])
        inbox.add(entry(thread, old.state if old else SavedState()))
        inbox.save(thread["id"])
    save_earlier(engine, news)
    if removed := cast(list[str], news.get("removed", [])):
        inbox.remove(*removed)
    inbox.set_status(
        warning=news.get("warning", inbox.warning),
        notice=news.get("notice", inbox.notice),
    )


def main() -> None:
    start: Line = json.loads(sys.stdin.readline())
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        store = Store(Path(folder) / "inbox.db")
        fake = FakeGitHub()
        github.API = fake.url
        # the engine is never started, so it does nothing by itself
        engine = Engine(GitHub("no token"), store)
        fill(engine, start)
        set_reactions(fake, start)
        for thread in cast(list[Thread], start["threads"]):
            add_to_github(fake, thread)
        access = Access()
        server = make_server(engine, access, 0)
        threading.Thread(target=server.serve_forever, daemon=True).start()

        def link() -> str:
            return f"{server.origin}/#ticket={make_ticket(access.secret)}"

        answer({"address": link()})
        for line in sys.stdin:
            news: Line = json.loads(line)
            set_reactions(fake, news)
            fake.people = news.get("people", fake.people)
            fake.teams = news.get("teams", fake.teams)
            if "build" in news:  # as after a git pull
                pages = web_files()
                newer = b"/* newer */" + pages["/style.css"][0]
                pages["/style.css"] = newer, "text/css"
                server.build = mark_build(pages)
                server.pages = pages
                engine.inbox.touch()
            arrive(engine, fake, news)
            sent = [[method, body] for method, _, body in fake.writes]
            answer(
                {
                    **engine.view(),
                    "sync_asked": engine._sync_asked,
                    "sent": sent,
                    "asked_for_reactions": fake.asked_for_reactions,
                    "asked_for_people": fake.asked_for_people,
                    "address": link(),
                }
            )
        store.close()


if __name__ == "__main__":
    main()
