"""The app itself, when reloader.py runs it so that it can be replaced.

Its standard input brings orders, each a line of JSON. The first says how to start. When
the input ends, the app stops, so it can't outlive the reloader.
"""

import io
import json
import signal
import socket
import sys
import threading
import time
from collections.abc import Sequence
from typing import Any

from .app import SENDING, App, Problem, say
from .checkout import CHECK, PROTOCOL
from .cli import plain_errors
from .instance import Instance
from .server import web_files
from .store import data_dir

LEAVE_WITHIN = 30  # seconds that a restart may wait for changes that can be undone


def catch_signals() -> list[int]:
    """Leave the terminal's signals to the reloader, which gets them too."""
    asked: list[int] = []
    for name in ("SIGINT", "SIGHUP", "SIGBREAK"):
        number = getattr(signal, name, None)
        if number is not None:
            signal.signal(number, signal.SIG_IGN)
    signal.signal(signal.SIGTERM, lambda number, _: asked.append(number))
    return asked


def run(asked: list[int]) -> None:
    # Unbuffered, because Python can't exit while a thread waits inside a buffer.
    orders = io.FileIO(0, closefd=False)
    start: dict[str, Any] = json.loads(orders.readline())
    folder = data_dir()
    listener = socket.socket(
        socket.AF_INET, socket.SOCK_STREAM, 0, fileno=start["listener"]
    )
    app = App(folder, Instance(folder), listener, start["key"])
    leave_by: list[float] = []

    def obey() -> None:
        for line in orders:
            order: dict[str, Any] = json.loads(line)
            if "notice" in order:
                app.engine.inbox.set_status(notice=order["notice"])
            if "leave" in order:
                leave_by.append(time.monotonic() + LEAVE_WITHIN)
        asked.append(0)

    app.run()
    threading.Thread(target=obey, daemon=True).start()
    if start["commit"]:
        say(f"GitHub inbox now runs {start['commit']}.")
    else:
        app.show(start["browser"])
        say("Press Ctrl+C to stop. After a git pull, it restarts by itself.")
    while not asked and not (
        leave_by and (not app.engine.waiting() or time.monotonic() > leave_by[0])
    ):
        time.sleep(0.1)
    if asked:
        say(SENDING)
    app.stop()


def main(argv: Sequence[str]) -> None:
    plain_errors()
    if argv[0] != PROTOCOL:
        sys.exit(
            "This version changes how the app restarts, so it needs a full restart:"
            " press Ctrl+C, then run github-inbox again."
        )
    if CHECK in argv:
        web_files()  # and everything above was imported
        return
    asked = catch_signals()
    try:
        run(asked)
    except (Problem, OSError) as e:
        sys.exit(str(e))


if __name__ == "__main__":
    main(sys.argv[1:])
