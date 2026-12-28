"""Starts the app, or opens the copy that is already running."""

import argparse
import io
import sys
import time
from collections.abc import Sequence
from importlib import metadata

from .access import make_key
from .app import SENDING, App, Problem, say, show, stop_signals
from .checkout import find_checkout
from .instance import Instance
from .reloader import Reloader
from .server import listen
from .store import data_dir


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
        "--no-reload",
        action="store_true",
        help="don't restart after a git pull, when running from a git clone",
    )
    args.add_argument(
        "--version", action="version", version=f"github-inbox {version()}"
    )
    return args.parse_args(argv)


def run(instance: Instance, args: argparse.Namespace) -> int:
    """Run the app until it is asked to stop. The exit status."""
    try:
        listener = listen(args.port)
    except OSError as e:
        raise Problem(
            f"Port {args.port} can't be used: {e.strerror}. Choose another with --port."
        ) from e
    with listener:
        checkout = None if args.no_reload else find_checkout()
        if checkout:
            return Reloader(checkout, listener, make_key(), not args.no_browser).run()
        app = App(data_dir(), instance, listener)
        asked, let_go = stop_signals()
        app.run()
        app.show(not args.no_browser)
        say("Press Ctrl+C to stop.")
        while not asked:
            time.sleep(0.2)
        let_go()
        say(SENDING)
        app.stop()
    return 0


def start(args: argparse.Namespace) -> int:
    try:
        instance = Instance(data_dir())
        first = instance.claim()
    except OSError as e:
        raise Problem(f"The folder for the inbox's data can't be used: {e}") from None
    if first:
        try:
            return run(instance, args)
        finally:
            instance.withdraw()
            instance.release()
    found = instance.find()
    if not found:
        raise Problem("GitHub inbox is just starting or stopping. Try again shortly.")
    say("GitHub inbox is already running.")
    port, secret = found
    show(port, secret, not args.no_browser)
    return 0


def main(argv: Sequence[str] | None = None) -> None:
    plain_errors()
    try:
        sys.exit(start(parse(argv)))
    except Problem as e:
        sys.exit(str(e))


def plain_errors() -> None:
    for stream in (sys.stdout, sys.stderr):
        if isinstance(stream, io.TextIOWrapper):
            # Older Windows terminals can't print every character.
            stream.reconfigure(errors="replace")
