"""Starts the app and opens it in the browser."""

import argparse
import json
import secrets
import signal
import sys
import urllib.request
import webbrowser

from .engine import Engine
from .github import GitHub, find_token
from .server import HOST, make_server
from .store import Store, data_dir

NO_LOGIN = """GitHub inbox uses the login of GitHub's command line tool, and there isn't one yet.

  1. Install it from https://cli.github.com
  2. Run: gh auth login
  3. Start github-inbox again

Or set GITHUB_INBOX_TOKEN to a classic personal access token with the "repo" scope."""


def session_key(folder):
    path = folder / "key"
    if not path.exists():
        path.touch(mode=0o600)
        path.write_text(secrets.token_urlsafe(32))
    return path.read_text().strip()


def running(port):
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(f"http://{HOST}:{port}/api/hello", timeout=2) as r:
            return json.load(r).get("app") == "github-inbox"
    except (OSError, ValueError):
        return False


def bring_in(engine, path):
    """Take over snoozes, unsubscribes, rules and layout exported from an earlier inbox."""
    with open(path, encoding="utf-8") as f:
        old = json.load(f)
    threads = {i: s for i, s in old.get("threads", {}).items() if i not in engine.state}
    engine.state.update(threads)
    engine.look_back = 60
    engine.store.write(*[("state", i, s) for i, s in threads.items()])
    engine.set_rules(old.get("rules", {}))
    engine.set_layout(old.get("layout", {}))
    print(f"Brought in {len(threads)} threads and your rules.")


def main():
    args = argparse.ArgumentParser(prog="github-inbox", description="A local inbox for your GitHub notifications.")
    args.add_argument("--port", type=int, default=8417, help="port on this computer (default: 8417)")
    args.add_argument("--no-browser", action="store_true", help="print the address and don't open the browser")
    args.add_argument("--import", dest="bring", metavar="FILE", help="bring in state exported from another inbox")
    args = args.parse_args()

    folder = data_dir()
    key = session_key(folder)
    address = f"http://{HOST}:{args.port}/?key={key}"

    def show():
        print(f"GitHub inbox is at {address}" if args.no_browser else f"GitHub inbox is open in your browser, at http://{HOST}:{args.port}", flush=True)
        if not args.no_browser:
            webbrowser.open(address)

    if running(args.port):
        if args.bring:
            sys.exit("GitHub inbox is running. Stop it first, then import.")
        return show()
    token = find_token()
    if not token:
        sys.exit(NO_LOGIN)
    engine = Engine(GitHub(token), Store(folder / "inbox.db"))
    if args.bring:
        bring_in(engine, args.bring)
    try:
        server = make_server(engine, key, args.port)
    except OSError:
        sys.exit(f"Port {args.port} is used by another program. Choose another with --port.")
    engine.run()
    show()
    print("Press Ctrl+C to stop.", flush=True)
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nSending your last changes to GitHub.")
        try:
            engine.stop()
        except Exception as e:
            print(f"Some changes were not sent, and will be next time: {e}")
