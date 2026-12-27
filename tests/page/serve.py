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
from typing import Any

sys.path.insert(0, str(Path(__file__).parents[2] / "src"))
from github_inbox.access import Access, make_ticket
from github_inbox.engine import Engine
from github_inbox.feed import now
from github_inbox.github import GitHub
from github_inbox.server import make_server
from github_inbox.store import Store

type Line = dict[str, Any]


def answer(**line: object) -> None:
    print(json.dumps(line), flush=True)


def fill(store: Store, start: Line) -> None:
    """Save the starting data as an earlier run of the app would have."""
    me: str = start["me"]
    items: list[Line] = start["items"]
    marks: dict[str, Line] = start["threads"]
    store.write(
        ("config", "me", {"login": me, "names": [me]}),
        ("config", "synced", now()),
        *(
            ("item", i["i"], {"item": i, "note": {}, "built": [i["u"], time.time()]})
            for i in items
        ),
        *(("state", i, mark) for i, mark in marks.items()),
    )


def arrive(engine: Engine, news: Line) -> None:
    items: list[Line] = news.get("items", [])
    gone: list[str] = news.get("gone", [])
    with engine.cv:
        for item in items:
            engine.items[item["i"]] = item
        for i in gone:
            del engine.items[i]
        engine.warn = news.get("warn", engine.warn)
        if news:
            engine.touch(*(("item", i) for i in [*(it["i"] for it in items), *gone]))


def main() -> None:
    start: Line = json.loads(sys.stdin.readline())
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        store = Store(Path(folder) / "inbox.db")
        fill(store, start)
        # the engine is never started, so it asks GitHub nothing
        engine = Engine(GitHub("no token"), store)
        access = Access()
        server = make_server(engine, access, 0)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        answer(address=f"{server.origin}/#ticket={make_ticket(access.secret)}")
        for line in sys.stdin:
            arrive(engine, json.loads(line))
            answer(
                threads=engine.state,
                rules=engine.rules,
                layout=engine.layout,
                sync_asked=engine.sync_asked,
            )
        store.close()


if __name__ == "__main__":
    main()
