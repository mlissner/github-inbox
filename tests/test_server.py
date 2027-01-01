"""Who can reach the local server, and what they can make it do."""

import http.client
import io
import json
import re
import socket
import tempfile
import threading
import time
import unittest
from contextlib import redirect_stderr
from email.message import Message
from pathlib import Path
from typing import override
from unittest import mock

from fake_github import FakeGitHub, sample
from support import event

from github_inbox import access as access_module
from github_inbox import github
from github_inbox.access import Access, make_ticket
from github_inbox.engine import Engine
from github_inbox.server import HEADERS, MAX_BODY, make_server
from github_inbox.store import Store

TOKEN = "gho_a-token-that-must-stay-here"


class AccessTest(unittest.TestCase):
    @override
    def setUp(self) -> None:
        self.access = Access()

    def test_a_ticket_works_once(self) -> None:
        ticket = make_ticket(self.access.secret)
        key = self.access.redeem(ticket)
        self.assertTrue(self.access.allows(f"Bearer {key}"))
        self.assertIsNone(self.access.redeem(ticket))

    def test_a_ticket_expires(self) -> None:
        ticket = make_ticket(self.access.secret)
        later = time.time() + access_module.TICKET_LIFE + 1
        with mock.patch.object(access_module.time, "time", return_value=later):
            self.assertIsNone(self.access.redeem(ticket))

    def test_other_tickets_are_refused(self) -> None:
        expires, nonce, signature = make_ticket(self.access.secret).split(".")
        for ticket in (
            "",
            ".",
            "é",
            "\ud800",
            make_ticket("another secret"),
            f"{int(expires) + 1}.{nonce}.{signature}",
            f"{expires}.{nonce[::-1]}.{signature}",
        ):
            with self.subTest(ticket=ticket):
                self.assertIsNone(self.access.redeem(ticket))

    def test_other_keys_are_refused(self) -> None:
        key = self.access.redeem(make_ticket(self.access.secret))
        for header in (None, "", "Bearer ", key, "Bearer é", f"Bearer {key}x"):
            with self.subTest(header=header):
                self.assertFalse(self.access.allows(header))

    def test_nothing_survives_a_restart(self) -> None:
        ticket = make_ticket(self.access.secret)
        key = self.access.redeem(make_ticket(self.access.secret))
        after = Access()
        self.assertIsNone(after.redeem(ticket))
        self.assertFalse(after.allows(f"Bearer {key}"))

    def test_only_the_key_survives_a_restart_after_a_pull(self) -> None:
        before = Access("a key")
        ticket = make_ticket(before.secret)
        self.assertEqual(before.redeem(ticket), "a key")
        after = Access("a key")
        self.assertTrue(after.allows("Bearer a key"))
        self.assertIsNone(after.redeem(ticket), "it was used already")


class ServerTest(unittest.TestCase):
    @classmethod
    @override
    def setUpClass(cls) -> None:
        gh = FakeGitHub()
        cls.addClassCleanup(gh.server.server_close)
        cls.addClassCleanup(gh.server.shutdown)
        sample(gh)
        api = mock.patch.object(github, "API", gh.url)
        api.start()
        cls.addClassCleanup(api.stop)

    @override
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        store = Store(Path(folder.name) / "inbox.db")
        self.addCleanup(store.close)
        self.engine = Engine(github.GitHub(TOKEN), store)
        self.engine.sync()

        self.access = Access()
        self.server = make_server(self.engine, self.access, 0)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        threading.Thread(
            target=self.server.serve_forever, args=(0.01,), daemon=True
        ).start()
        self.port = self.server.server_port
        self.origin = f"http://127.0.0.1:{self.port}"
        key = self.access.redeem(make_ticket(self.access.secret))
        self.page = {"Origin": self.origin, "Authorization": f"Bearer {key}"}

    def ask(
        self,
        method: str,
        path: str,
        headers: dict[str, str] | None = None,
        body: str | bytes | None = None,
    ) -> tuple[int, Message, bytes]:
        """Status, headers and body. The headers are the signed-in page's by default."""
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            c.request(method, path, body, self.page if headers is None else headers)
            r = c.getresponse()
            return r.status, r.headers, r.read()
        finally:
            c.close()

    def status(
        self,
        method: str,
        path: str,
        headers: dict[str, str] | None = None,
        body: str | bytes | None = None,
    ) -> int:
        return self.ask(method, path, headers, body)[0]

    def raw(self, text: str) -> str:
        """Everything that is answered to these bytes, until the server hangs up."""
        with socket.create_connection(("127.0.0.1", self.port), timeout=10) as s:
            s.sendall(text.replace("\n", "\r\n").encode())
            return b"".join(iter(lambda: s.recv(65536), b"")).decode()

    # ---- who gets in ----

    def test_listens_on_this_computer_only(self) -> None:
        self.assertEqual(self.server.socket.getsockname()[0], "127.0.0.1")

    def test_the_api_needs_the_key(self) -> None:
        strangers: list[dict[str, str]] = [
            {},
            {"Authorization": "Bearer wrong"},
            {"Cookie": self.page["Authorization"]},
        ]
        for stranger in strangers:
            headers = {"Origin": self.origin, **stranger}
            with self.subTest(headers=stranger):
                self.assertEqual(self.status("GET", "/api/state", headers), 403)
                self.assertEqual(
                    self.status("GET", "/api/earlier?id=acme/atlas%231", headers), 403
                )
                for path in (
                    "actions",
                    "undo",
                    "draft",
                    "reply",
                    "unsend",
                    "rules",
                    "layout",
                    "sync",
                    "refresh",
                    "nope",
                ):
                    self.assertEqual(
                        self.status("POST", f"/api/{path}", headers, "{}"), 403
                    )

    def test_earlier_comments(self) -> None:
        thread_id = "acme/atlas#1"
        entry = self.engine.inbox.entry(thread_id)
        assert entry
        events = [event("2026-01-01T00:00:00Z", text="Hello")]
        self.engine.inbox.save_details(thread_id, entry.thread, events)
        for query, expected in (
            ("?id=acme%2Fatlas%231", events),
            ("?id=acme%2Fatlas%2399", events[:0]),
            ("", events[:0]),
        ):
            with self.subTest(query=query):
                status, _, body = self.ask("GET", f"/api/earlier{query}")
                self.assertEqual(
                    (status, json.loads(body)), (200, {"events": expected})
                )

    def test_signing_in(self) -> None:
        origin = {"Origin": self.origin}
        body = json.dumps({"ticket": make_ticket(self.access.secret)})
        status, headers, answer = self.ask("POST", "/api/session", origin, body)
        self.assertEqual(status, 200)
        self.assertNotIn("Set-Cookie", headers)  # other ports would be sent it
        signed_in = {"Authorization": f"Bearer {json.loads(answer)['key']}"}
        self.assertEqual(self.status("GET", "/api/state", signed_in), 200)

        self.assertEqual(self.status("POST", "/api/session", origin, body), 403)
        for bad in ('{"ticket": "wrong"}', '{"ticket": 5}', "{}"):
            with self.subTest(body=bad):
                self.assertEqual(self.status("POST", "/api/session", origin, bad), 403)

    def test_who_can_be_mentioned(self) -> None:
        for query, expected in (
            ("?repo=acme%2Fatlas", 200),
            ("?repo=acme%2Fsecret", 404),  # not in the inbox, so GitHub isn't asked
            ("?repo=..%2F..%2Fuser", 404),
            ("", 404),
        ):
            with self.subTest(query=query):
                self.assertEqual(self.status("GET", f"/api/people{query}"), expected)
        path, stranger = "/api/people?repo=acme/atlas", {"Origin": self.origin}
        self.assertEqual(self.status("GET", path, stranger), 403)
        failure = github.GitHubError(0, "GitHub could not be reached.")
        with mock.patch.object(self.engine, "people", side_effect=failure):
            status, _, body = self.ask("GET", path)
        self.assertEqual(status, 502)
        self.assertIn("could not be reached", json.loads(body)["error"])

    def test_reactions(self) -> None:
        self.engine.fetch_thread("acme/atlas#1")
        issue = {"id": "acme/atlas#1", "text": "I_1", "content": "HEART", "on": True}
        for path, body, expected in (
            ("reactions", {"id": "acme/atlas#1", "texts": ["I_1"]}, 200),
            ("reactions", {"id": "acme/atlas#1", "texts": [["I_1"]]}, 400),
            ("reactions", {"id": "acme/atlas#1"}, 400),
            ("react", issue, 200),
            ("react", {**issue, "on": False}, 200),
            ("react", {**issue, "content": "PIZZA"}, 400),
            ("react", {**issue, "text": "I_999"}, 400),
        ):
            with self.subTest(path=path, body=body):
                status = self.status("POST", f"/api/{path}", body=json.dumps(body))
                self.assertEqual(status, expected)
        stranger = {"Origin": self.origin}
        self.assertEqual(self.status("POST", "/api/react", stranger, "{}"), 403)
        refusal = github.GitHubError(403, "GitHub refused: it is locked")
        with mock.patch.object(self.engine, "react", side_effect=refusal):
            status, _, answer = self.ask("POST", "/api/react", body=json.dumps(issue))
        self.assertEqual(status, 502)
        self.assertIn("it is locked", json.loads(answer)["error"])

    def test_other_host_names_are_refused(self) -> None:
        """A website can point its own name here, but the browser still sends it."""
        for host in (
            "evil.example",
            f"evil.example:{self.port}",
            f"localhost:{self.port}",
            f"127.0.0.1:{self.port}.evil.example",
            "127.0.0.1",
            "",
        ):
            headers = {**self.page, "Host": host}
            with self.subTest(host=host):
                self.assertEqual(self.status("GET", "/", headers), 403)
                self.assertEqual(self.status("GET", "/api/state", headers), 403)
                self.assertEqual(self.status("POST", "/api/sync", headers, "{}"), 403)
        self.assertIn(" 403 ", self.raw("GET / HTTP/1.0\n\n"))

    def test_other_sites_are_refused(self) -> None:
        for origin in (
            "https://evil.example",
            "null",
            f"http://localhost:{self.port}",
            f"http://127.0.0.1:{self.port + 1}",
        ):
            headers = {**self.page, "Origin": origin}
            with self.subTest(origin=origin):
                self.assertEqual(self.status("GET", "/api/state", headers), 403)
                self.assertEqual(self.status("POST", "/api/sync", headers, "{}"), 403)
        del headers["Origin"]
        self.assertEqual(self.status("POST", "/api/sync", headers, "{}"), 403)

    def test_a_browser_gets_no_leave_for_other_sites(self) -> None:
        """Another site may only send the key's header if the server says so."""
        status, headers, _ = self.ask("OPTIONS", "/api/state")
        self.assertEqual(status, 501)
        for path in ("/", "/api/state"):
            headers = self.ask("GET", path)[1]
            self.assertFalse([h for h in headers if h.startswith("Access-Control")])

    # ---- what comes back ----

    def test_the_token_never_reaches_the_page(self) -> None:
        answers = [self.ask("GET", path) for path in [*self.server.pages, "/api/state"]]
        answers += [
            self.ask("POST", f"/api/{path}", body='{"id": {}}')
            for path in (
                "actions",
                "undo",
                "draft",
                "reply",
                "unsend",
                "rules",
                "layout",
                "sync",
                "refresh",
                "nope",
            )
        ]
        self.engine.github.token = "expired"
        with mock.patch.object(self.engine, "view", side_effect=OSError(TOKEN)):
            with redirect_stderr(io.StringIO()):
                answers.append(self.ask("GET", "/api/state"))
            self.assertEqual(answers[-1][0], 500)
        for _, headers, body in answers:
            self.assertNotIn(TOKEN, str(headers))
            self.assertNotIn(TOKEN.encode(), body)

    def test_the_page_does_not_carry_the_key(self) -> None:
        """Anyone on this computer can load it."""
        secrets = [self.page["Authorization"].split()[1], self.access.secret]
        for path in self.server.pages:
            body = self.ask("GET", path, {})[2]
            self.assertFalse([s for s in secrets if s.encode() in body], path)

    def test_every_answer_has_the_protective_headers(self) -> None:
        stranger: dict[str, str] = {}
        for method, path, headers in (
            ("GET", "/", stranger),
            ("GET", "/api/state", self.page),
            ("GET", "/api/state", stranger),
            ("GET", "/nope", stranger),
            ("POST", "/api/sync", self.page),
        ):
            with self.subTest(path=path):
                got = self.ask(method, path, headers, "{}" if method == "POST" else "")
                self.assertEqual({n: got[1][n] for n in HEADERS}, HEADERS)
        policy = HEADERS["Content-Security-Policy"]
        self.assertIn("default-src 'none'", policy)
        self.assertIn("script-src 'self';", policy)
        self.assertIn("frame-ancestors 'none'", policy)

    # ---- paths ----

    def test_the_page_has_all_its_files(self) -> None:
        status, headers, body = self.ask("GET", "/", {})
        self.assertEqual((status, headers.get_content_type()), (200, "text/html"))
        links = re.findall(r'(?:src|href)="([^"]+)"', body.decode())
        self.assertTrue(links)
        for link in links:
            with self.subTest(link=link):
                self.assertEqual(self.status("GET", "/" + link.lstrip("/"), {}), 200)
        script = next(p for p in self.server.pages if p.endswith(".js"))
        kind = self.ask("GET", script, {})[1].get_content_type()
        self.assertEqual(kind, "text/javascript")

    def test_no_other_file_can_be_read(self) -> None:
        for path in (
            "/../server.py",
            "/vendor/../../server.py",
            "/%2e%2e/server.py",
            "/..%5cserver.py",
            "//etc/passwd",
            "/vendor",
            "/vendor/",
            "/inbox.db",
            "/running.json",
        ):
            with self.subTest(path=path):
                self.assertEqual(self.status("GET", path), 404)
        head = f"GET http://[bad/ HTTP/1.1\nHost: 127.0.0.1:{self.port}\n"
        self.assertIn(" 400 ", self.raw(head + "Connection: close\n\n"))

    # ---- bodies ----

    def test_bodies_that_make_no_sense(self) -> None:
        for body in (
            b"{",
            b"[]",
            b"5",
            b"null",
            b"\xff",
            b'{"sidebar": NaN}',
            b"[" * 99999,
        ):
            with self.subTest(body=body[:20]):
                self.assertEqual(self.status("POST", "/api/layout", body=body), 400)
        nonsense: list[tuple[str, dict[str, object]]] = [
            ("actions", {"action": "done", "threads": {"nope": "2026"}}),
            ("actions", {"action": "done", "threads": 5}),
            ("undo", {"undo": 5}),
            ("draft", {"id": "nope", "text": "Hello"}),
            ("reply", {"id": "nope", "text": "Hello", "move": ""}),
            ("unsend", {}),
            ("rules", {"defaults": {"comment": "loud"}}),
            ("refresh", {}),
        ]
        for path, body in nonsense:
            with self.subTest(path=path, body=body):
                status, _, answer = self.ask(
                    "POST", f"/api/{path}", body=json.dumps(body)
                )
                self.assertEqual(status, 400)
                self.assertIn("not understood", json.loads(answer)["error"])

    def test_no_body_counts_as_empty(self) -> None:
        self.assertEqual(self.status("POST", "/api/sync", body=""), 200)
        self.assertTrue(self.engine._sync_asked)

    def test_body_lengths(self) -> None:
        head = f"POST /api/sync HTTP/1.1\nHost: 127.0.0.1:{self.port}\n" + "".join(
            f"{k}: {v}\n" for k, v in self.page.items()
        )
        for length, status in (
            ("", 411),
            ("Content-Length: -1\n", 411),
            ("Content-Length: x\n", 411),
            ("Content-Length: ²\n", 411),
            ("Transfer-Encoding: chunked\n", 411),
            (f"Content-Length: {MAX_BODY + 1}\n", 413),
        ):
            with self.subTest(length=length):
                more = "" if length else "Connection: close\n"
                self.assertIn(f" {status} ", self.raw(f"{head}{length}{more}\n"))

    def test_a_refused_body_is_not_taken_for_a_request(self) -> None:
        inner = f"GET / HTTP/1.1\nHost: 127.0.0.1:{self.port}\n\n"
        for method in ("GET", "POST"):
            with self.subTest(method=method):
                size = len(inner.replace("\n", "\r\n"))
                answer = self.raw(
                    f"{method} /nope HTTP/1.1\nHost: 127.0.0.1:{self.port}\n"
                    f"Content-Length: {size}\n\n{inner}"
                )
                self.assertEqual(answer.count("HTTP/1.1 "), 1)

    def test_a_refused_body_can_still_be_sent(self) -> None:
        """Otherwise the connection is reset, and Windows can lose the answer."""
        with socket.create_connection(("127.0.0.1", self.port), timeout=10) as c:
            head = f"POST /api/sync HTTP/1.1\r\nHost: 127.0.0.1:{self.port}\r\n"
            head += f"Origin: {self.origin}\r\nContent-Length: 3\r\n\r\n"
            c.sendall(head.encode())
            for _ in range(3):  # after a reset, the next one fails
                time.sleep(0.1)
                c.sendall(b"x")
            self.assertIn(b" 403 ", c.recv(65536))

    def test_odd_versions_get_everything(self) -> None:
        for since in ("", "-1", "x", "²", "9" * 5000):
            with self.subTest(since=since[:9]):
                path = "/api/state?since=" + since.replace("²", "%C2%B2")
                status, _, body = self.ask("GET", path)
                self.assertEqual(status, 200)
                self.assertTrue(json.loads(body)["full"])

    # ---- trouble ----

    def test_a_bug_is_reported_in_the_terminal_not_the_page(self) -> None:
        terminal = io.StringIO()
        with (
            redirect_stderr(terminal),
            mock.patch.object(self.engine, "sync_now", side_effect=OSError("private")),
        ):
            status, _, body = self.ask("POST", "/api/sync", body="{}")
        self.assertEqual(status, 500)
        self.assertNotIn(b"private", body)
        self.assertIn("private", terminal.getvalue())

    def test_stopping_ends_open_connections(self) -> None:
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        self.addCleanup(c.close)
        c.request("GET", "/api/state", headers=self.page)
        c.getresponse().read()
        self.server.stop()
        c.request("GET", "/api/state", headers=self.page)
        r = c.getresponse()
        self.assertEqual((r.status, r.headers["Connection"]), (503, "close"))

    def test_stopping_waits_for_answers_under_way(self) -> None:
        with socket.create_connection(("127.0.0.1", self.port), timeout=10) as c:
            c.sendall(b"GET / HTTP/1.1\r\n")
            time.sleep(0.2)
            self.server.stop()
            waiting = threading.Thread(target=self.server.finish_answers)
            waiting.start()
            c.sendall(f"Host: 127.0.0.1:{self.port}\r\n\r\n".encode())
            self.assertIn(b" 503 ", c.recv(100))
            waiting.join(1)
            self.assertFalse(waiting.is_alive())

    def test_two_servers_cannot_share_a_port(self) -> None:
        with self.assertRaises(OSError):
            make_server(self.engine, self.access, self.port)


if __name__ == "__main__":
    unittest.main()
