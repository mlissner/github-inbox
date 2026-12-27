"""Serves the page for the browser tests: the app's real server and engine, with made-up threads and no GitHub.

Reads JSON lines on standard input. The first gives the starting data; later ones are changes that "arrive from GitHub".
"""

import json
import sys
import tempfile
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[2] / "src"))
from github_inbox.access import Access, make_ticket  # noqa: E402
from github_inbox.engine import Engine  # noqa: E402
from github_inbox.feed import now  # noqa: E402
from github_inbox.server import make_server  # noqa: E402
from github_inbox.store import Store  # noqa: E402


def say(**line):
    print(json.dumps(line), flush=True)


def main():
    start = json.loads(sys.stdin.readline())
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        store = Store(Path(folder) / "inbox.db")
        store.write(
            ("config", "me", {"login": start["me"], "names": [start["me"]]}),
            ("config", "synced", now()),
            *[("item", it["i"], {"item": it, "note": {}, "built": [it["u"], time.time()]}) for it in start["items"]],
            *[("state", i, s) for i, s in start.get("threads", {}).items()],
        )
        engine = Engine(None, store)  # never started, so it asks GitHub nothing
        access = Access()
        server = make_server(engine, access, 0)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        say(address=f"{server.origin}/#ticket={make_ticket(access.secret)}")
        for line in sys.stdin:
            change = json.loads(line)
            with engine.cv:
                for it in change.get("items", []):
                    engine.items[it["i"]] = it
                for i in change.get("gone", []):
                    del engine.items[i]
                if "warn" in change:
                    engine.warn = change["warn"]
                engine.touch(*[("item", it["i"]) for it in change.get("items", [])], *[("item", i) for i in change.get("gone", [])])
            say(threads=engine.state, rules=engine.rules, layout=engine.layout, sync_asked=engine.sync_asked)
        store.close()


if __name__ == "__main__":
    main()
