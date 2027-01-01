"""The local web server. It listens on this computer only.

Every request must name this server as its host, which stops a website from reaching it
by pointing its own name at this computer (DNS rebinding), and must not come from
another site's page. The page's own files are public code, so anyone on this computer
may load them. Everything under /api/, except signing in, needs the key from access.py.
"""

import contextlib
import hashlib
import json
import os
import re
import socket
import sys
import threading
import time
import traceback
from collections.abc import Callable
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.resources import files
from importlib.resources.abc import Traversable
from typing import Any, override
from urllib.parse import SplitResult, parse_qs, urlsplit

from .access import Access
from .engine import Engine, UnknownRepository
from .github import GitHubError

HOST = "127.0.0.1"
MAX_BODY = 2_000_000  # bytes
LONG_POLL = 25  # seconds a request for changes waits for one
QUEUE = 64  # connections that may wait while the app restarts itself
FINISH = 2  # seconds that stopping waits for answers under way
LINGER = 1  # second to take in what was still being sent, before hanging up
IDLE = 60  # seconds before a silent connection is closed
JSON = "application/json"
TYPES = {
    ".css": "text/css",
    ".html": "text/html",
    ".js": "text/javascript",
    ".svg": "image/svg+xml",
    ".txt": "text/plain",
    ".woff2": "font/woff2",
}
POLICY = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    # GitHub's own hosts, avatars included; images.py keeps to the same ones
    "img-src 'self' https://github.com https://*.githubusercontent.com",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    # text can become HTML only by way of DOMPurify
    "require-trusted-types-for 'script'",
    "trusted-types dompurify",
]
HEADERS = {
    "Content-Security-Policy": "; ".join(POLICY),
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
}

Page = tuple[bytes, str]  # what to send, and its type


class Refused(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


def load_pages(folder: Traversable, path: str = "/") -> dict[str, Page]:
    """Every file of the page by its address, so that no request touches the disk."""
    pages: dict[str, Page] = {}
    for f in folder.iterdir():
        if f.is_dir():
            pages |= load_pages(f, f"{path}{f.name}/")
        elif kind := TYPES.get(os.path.splitext(f.name)[1]):
            pages[path + f.name] = f.read_bytes(), kind
    if path == "/":
        pages["/"] = pages["/index.html"]
    return pages


def mark_build(pages: dict[str, Page]) -> str:
    """Name this version of the page, and write the name into it.

    A page that is open while the app restarts sees by this that it is out of date.
    """
    build = hashlib.sha256(repr(sorted(pages.items())).encode()).hexdigest()[:16]
    for path in ("/", "/index.html"):
        body, kind = pages[path]
        blank = b'name="build" content="'
        pages[path] = body.replace(blank, blank + build.encode()), kind
    return build


def _json(data: object) -> bytes:
    return json.dumps(data).encode()


def _no_constant(name: str) -> None:
    raise ValueError(f"{name} is not JSON")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version, sys_version = "github-inbox", ""
    timeout = IDLE

    @property
    def app(self) -> "Server":
        assert isinstance(self.server, Server)
        return self.server

    @override
    def log_message(self, format: str, *args: object) -> None:
        pass

    # A new connection counts as a request under way until it is answered or closed.
    counted = True
    unread = False  # whether the request may have a body that nobody read

    @override
    def finish(self) -> None:
        if self.counted:
            self.app.count(-1)
        if self.unread:
            self.take_in_the_rest()
        super().finish()

    def take_in_the_rest(self) -> None:
        """Hanging up on a body that is unread can lose the answer to it.

        The system then resets the connection, and the browser reports that in place of
        an answer that it hasn't read yet.
        """
        end = time.monotonic() + LINGER
        with contextlib.suppress(OSError):
            self.connection.shutdown(socket.SHUT_WR)
            self.connection.settimeout(LINGER)
            while time.monotonic() < end and self.rfile.read1(65536):
                pass

    def do_GET(self) -> None:
        self.answer(self.get)

    def do_POST(self) -> None:
        self.answer(self.post)

    def answer(self, route: Callable[[SplitResult], Page]) -> None:
        if not self.counted:
            self.counted = True
            self.app.count(1)
        self.reply(route)
        self.counted = False
        self.app.count(-1)

    def reply(self, route: Callable[[SplitResult], Page]) -> None:
        self.unread = any(
            name in self.headers for name in ("Content-Length", "Transfer-Encoding")
        )
        status, kind = 200, JSON
        try:
            self.check_source()
            try:
                url = urlsplit(self.path)
            except ValueError:
                raise Refused(400, "This address makes no sense.") from None
            body, kind = route(url)
        except Refused as e:
            status, body = e.status, _json({"error": str(e)})
        except (ConnectionError, TimeoutError):
            raise  # the browser is gone
        except Exception:
            traceback.print_exc()
            message = "Something went wrong. The terminal has the details."
            status, body = 500, _json({"error": message})
        self.send_response(status)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        for name, value in HEADERS.items():
            self.send_header(name, value)
        if self.unread or self.app.closing:
            # The rest of an unread body would be taken for the next request.
            self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(body)

    # ---- who is asking ----

    def check_source(self) -> None:
        if self.app.closing:
            raise Refused(503, "GitHub inbox is stopping.")
        if self.headers.get("Host") not in self.app.hosts:
            raise Refused(403, f"Open GitHub inbox at {self.app.origin} instead.")
        origin = self.headers.get("Origin")
        if origin is None and self.command == "GET":
            return  # browsers leave it out when a page fetches from its own server
        if origin != self.app.origin:
            raise Refused(403, "Only GitHub inbox's own page can do this.")

    def check_key(self) -> None:
        if not self.app.access.allows(self.headers.get("Authorization")):
            raise Refused(403, "Not signed in. Run github-inbox in your terminal.")

    # ---- what they ask ----

    def get(self, url: SplitResult) -> Page:
        if url.path.startswith("/api/"):
            self.check_key()
            if url.path == "/api/people":
                return self.people(parse_qs(url.query).get("repo", [""])[0])
            if url.path == "/api/state":
                since = parse_qs(url.query).get("since", [""])[0]
                known = int(since) if re.fullmatch(r"[0-9]{1,18}", since) else 0
                view = self.app.engine.view(known, wait=LONG_POLL)
                return _json({**view, "build": self.app.build}), JSON
            if url.path == "/api/earlier":
                thread_id = parse_qs(url.query).get("id", [""])[0]
                return _json(self.app.engine.earlier(thread_id)), JSON
        elif page := self.app.pages.get(url.path):
            return page
        raise Refused(404, "There is nothing here.")

    def people(self, repo: str) -> Page:
        try:
            return _json(self.app.engine.people(repo)), JSON
        except UnknownRepository:
            raise Refused(404, "This repository isn't in the inbox.") from None
        except GitHubError as e:
            raise Refused(502, str(e)) from None

    def post(self, url: SplitResult) -> Page:
        if url.path == "/api/session":
            return self.sign_in(self.read_body(limit=1000))
        self.check_key()
        engine = self.app.engine
        routes: dict[str, Callable[[dict[str, Any]], object]] = {
            "/api/actions": lambda body: engine.act(
                body["action"], body["threads"], body.get("until", "")
            ),
            "/api/undo": lambda body: engine.undo(body["undo"]),
            "/api/draft": lambda body: engine.save_draft(
                body["id"], body["text"], body.get("next") is True
            ),
            "/api/reply": lambda body: engine.send_reply(
                body["id"], body["text"], body["move"]
            ),
            "/api/reactions": lambda body: engine.reactions(body["id"], body["texts"]),
            "/api/react": lambda body: engine.react(
                body["id"], body["text"], body["content"], body["on"] is True
            ),
            "/api/unsend": lambda body: engine.take_back_reply(body["id"]),
            "/api/rules": engine.set_rules,
            "/api/layout": engine.set_layout,
            "/api/sync": lambda body: engine.sync_now(),
            "/api/refresh": lambda body: engine.refresh(
                body["id"], body.get("images") is True
            ),
        }
        if url.path not in routes:
            raise Refused(404, "There is nothing here.")
        body = self.read_body()
        try:
            answer = routes[url.path](body)
        except (ValueError, KeyError, TypeError, AttributeError) as e:
            raise Refused(400, f"That change was not understood ({e}).") from None
        except GitHubError as e:
            raise Refused(502, str(e)) from None
        return _json(answer or {}), JSON

    def sign_in(self, body: dict[str, Any]) -> Page:
        ticket = body.get("ticket")
        key = self.app.access.redeem(ticket) if isinstance(ticket, str) else None
        if not key:
            raise Refused(403, "This link was used already or is too old.")
        return _json({"key": key}), JSON

    def read_body(self, limit: int = MAX_BODY) -> dict[str, Any]:
        """The JSON object that was sent."""
        size = self.headers.get("Content-Length") or ""
        chunked = "Transfer-Encoding" in self.headers
        if chunked or not re.fullmatch(r"[0-9]{1,18}", size):
            raise Refused(411, "The request must say how long it is.")
        if int(size) > limit:
            raise Refused(413, "The request is too large.")
        data = self.rfile.read(int(size))
        self.unread = False
        try:
            body = json.loads(data or b"{}", parse_constant=_no_constant)
        except (ValueError, RecursionError):
            body = None
        if not isinstance(body, dict):
            raise Refused(400, "The request must be a JSON object.")
        return body


def listen(port: int) -> socket.socket:
    """Take the port, for a Server to answer on. 0 takes a free one."""
    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        if exclusive := getattr(socket, "SO_EXCLUSIVEADDRUSE", None):
            # Windows: no other program can take over the port.
            listener.setsockopt(socket.SOL_SOCKET, exclusive, 1)
        else:
            # Lets the app start again at once.
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        listener.bind((HOST, port))
        listener.listen(QUEUE)
    except OSError:
        listener.close()
        raise
    return listener


def web_files() -> dict[str, Page]:
    return load_pages(files("github_inbox") / "web")


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, engine: Engine, access: Access, listener: socket.socket) -> None:
        self.engine, self.access, self.closing = engine, access, False
        self.pages = web_files()
        self.build = mark_build(self.pages)
        super().__init__((HOST, 0), Handler, bind_and_activate=False)
        self._under_way = 0
        self._counting = threading.Condition()
        self.socket.close()  # it made one of its own
        self.socket = listener
        self.server_name, self.server_port = HOST, listener.getsockname()[1]
        self.hosts = {f"{HOST}:{self.server_port}"}
        self.origin = f"http://{HOST}:{self.server_port}"
        if self.server_port == 80:  # browsers leave it out
            self.hosts.add(HOST)
            self.origin = f"http://{HOST}"

    @override
    def handle_error(self, request: Any, client_address: Any) -> None:
        # A closed tab drops its connection. That is no error.
        if not isinstance(sys.exception(), ConnectionError | TimeoutError):
            super().handle_error(request, client_address)

    def count(self, more: int) -> None:
        with self._counting:
            self._under_way += more
            self._counting.notify_all()

    @override
    def process_request(self, request: Any, client_address: Any) -> None:
        self.count(1)
        super().process_request(request, client_address)

    def finish_answers(self) -> None:
        """Wait a moment for the requests that are under way, after stop()."""
        with self._counting:
            self._counting.wait_for(lambda: self._under_way <= 0, FINISH)

    def stop(self) -> None:
        """Take no more requests, not even on open connections.

        Waits for serve_forever to end, so it must be running in another thread.
        """
        self.closing = True
        self.shutdown()


def make_server(engine: Engine, access: Access, port: int) -> Server:
    """A server on a port of its own."""
    return Server(engine, access, listen(port))
