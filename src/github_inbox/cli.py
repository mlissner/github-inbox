"""Starts the app and opens it in the browser."""

import argparse
import contextlib
import io
import json
import shutil
import signal
import sqlite3
import sys
import threading
import webbrowser
from collections.abc import Callable, Sequence
from importlib import metadata
from pathlib import Path

from .access import TICKET_LIFE, Access, make_ticket
from .engine import STATE_KEYS, Engine
from .github import GitHub, find_token
from .instance import Instance
from .server import HOST, Server, make_server
from .store import Store, data_dir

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


class Problem(Exception):
    """Something the person can fix. The message says how."""


def say(text: str) -> None:
    # Once the terminal is closed this fails, which must not stop the last changes from
    # being sent.
    with contextlib.suppress(OSError):
        print(text, flush=True)


def port_number(text: str) -> int:
    if not text.isdecimal() or int(text) > 65535:
        raise argparse.ArgumentTypeError("must be from 0 to 65535 (0 finds a free one)")
    return int(text)


def version() -> str:
    try:
        return metadata.version("github-inbox")
    except metadata.PackageNotFoundError:
        return "(not installed)"


def parse(argv: Sequence[str] | None) -> argparse.Namespace:
    args = argparse.ArgumentParser(
        prog="github-inbox", description="A local inbox for your GitHub notifications."
    )
    args.add_argument(
        "--port",
        type=port_number,
        default=8417,
        help="port on this computer (default: 8417)",
    )
    args.add_argument(
        "--no-browser",
        action="store_true",
        help="print a link and don't open the browser",
    )
    args.add_argument(
        "--import",
        dest="bring",
        metavar="FILE",
        help="bring in state exported from another inbox",
    )
    args.add_argument(
        "--version", action="version", version=f"github-inbox {version()}"
    )
    return args.parse_args(argv)


def bring_in(engine: Engine, path: str | Path) -> None:
    """Take over snoozes, unsubscribes, rules and layout from an earlier inbox."""
    with open(path, encoding="utf-8") as f:
        old = json.load(f)
    threads = {
        i: {k: v for k, v in s.items() if type(v) is STATE_KEYS.get(k)}
        for i, s in old.get("threads", {}).items()
        if i not in engine.state
    }
    engine.set_rules(old.get("rules", {}))
    engine.set_layout(old.get("layout", {}))
    engine.state.update(threads)
    engine.look_back = 60
    engine.store.write(*[("state", i, s) for i, s in threads.items()])
    say(f"Brought in {len(threads)} threads and your rules.")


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


def build(
    folder: Path, access: Access, args: argparse.Namespace
) -> tuple[Engine, Server]:
    """The engine and its server, ready to run."""
    token = find_token()
    if not token:
        raise Problem((SIGNED_OUT if shutil.which("gh") else NO_GH) + OR_TOKEN)
    database = folder / "inbox.db"
    with contextlib.ExitStack() as undo:
        try:
            store = Store(database)
            undo.callback(store.close)
            engine = Engine(GitHub(token), store)
        except sqlite3.Error as e:
            raise Problem(
                f"The inbox's data in {database} can't be opened: {e}."
            ) from e
        try:
            server = undo.enter_context(make_server(engine, access, args.port))
        except OSError as e:
            raise Problem(
                f"Port {args.port} can't be used: {e.strerror}. "
                "Choose another with --port."
            ) from e
        if args.bring:
            try:
                bring_in(engine, args.bring)
            except OSError as e:
                raise Problem(f"{args.bring} can't be read: {e.strerror}.") from e
            except (ValueError, TypeError, AttributeError, KeyError) as e:
                raise Problem(f"{args.bring} isn't an inbox export.") from e
        undo.pop_all()  # all is well: leave them open
    return engine, server


def stop_signals() -> tuple[threading.Event, Callable[[], None]]:
    """An event set by a request to stop, and what makes the next request final."""
    stop = threading.Event()
    caught: list[int] = []
    # Closing the terminal sends SIGHUP. SIGBREAK is Ctrl+Break on Windows.
    for name in ("SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"):
        number = getattr(signal, name, None)
        # nohup has SIGHUP ignored, and so has a script SIGINT in the background.
        if number is not None and signal.getsignal(number) != signal.SIG_IGN:
            signal.signal(number, lambda *_: stop.set())
            caught.append(number)

    def let_go() -> None:
        for number in caught:
            signal.signal(number, signal.SIG_DFL)

    return stop, let_go


def run(folder: Path, instance: Instance, args: argparse.Namespace) -> None:
    access = Access()
    engine, server = build(folder, access, args)
    stop, let_go = stop_signals()
    # In a thread, because some browsers don't return until they are closed.
    threading.Thread(target=server.serve_forever, daemon=True).start()
    engine.run()
    instance.announce(server.server_port, access.secret)
    show(server.server_port, access.secret, not args.no_browser)
    say("Press Ctrl+C to stop.")
    while not stop.wait(0.5):  # Windows can't interrupt a wait that has no end
        pass
    let_go()
    instance.withdraw()
    server.stop()
    say(
        "\nSending your last changes to GitHub. "
        "Press Ctrl+C again to leave without waiting."
    )
    try:
        engine.stop()
    except Exception as e:
        say(f"Some changes were not sent, and will be next time: {e}")
    server.server_close()


def start(args: argparse.Namespace) -> None:
    try:
        folder = data_dir()
        instance = Instance(folder)
        first = instance.claim()
    except OSError as e:
        raise Problem(f"The folder for the inbox's data can't be used: {e}") from None
    if first:
        try:
            return run(folder, instance, args)
        finally:
            instance.withdraw()
            instance.release()
    if args.bring:
        raise Problem("GitHub inbox is running. Stop it first, then import.")
    found = instance.find()
    if not found:
        raise Problem("GitHub inbox is just starting or stopping. Try again shortly.")
    say("GitHub inbox is already running.")
    port, secret = found
    show(port, secret, not args.no_browser)


def main(argv: Sequence[str] | None = None) -> None:
    for stream in (sys.stdout, sys.stderr):
        if isinstance(stream, io.TextIOWrapper):
            # Older Windows terminals can't print every character.
            stream.reconfigure(errors="replace")
    try:
        start(parse(argv))
    except Problem as e:
        sys.exit(str(e))
