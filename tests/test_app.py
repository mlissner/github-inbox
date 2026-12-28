"""The running app: its loop, and the local server that the page talks to."""

import http.client
import json
import threading
import time
import unittest
from typing import Any

from fake_github import ME
from support import ONE, TWO, EngineTest

from github_inbox.access import Access, make_ticket
from github_inbox.model import shift, utc_now
from github_inbox.server import make_server

Answer = tuple[http.client.HTTPResponse, bytes]


class AppTest(EngineTest):
    def test_loop_and_server(self) -> None:
        self.engine.run()
        self.addCleanup(self.engine.stop)
        access = Access()
        server = make_server(self.engine, access, 0)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        port = server.server_port
        page = {
            "Authorization": f"Bearer {access.redeem(make_ticket(access.secret))}",
            "Origin": f"http://127.0.0.1:{port}",
        }

        def ask(method: str, path: str, body: object = None) -> Answer:
            c = http.client.HTTPConnection("127.0.0.1", port, timeout=40)
            c.request(method, path, None if body is None else json.dumps(body), page)
            r = c.getresponse()
            data = r.read()
            c.close()
            return r, data

        version = 0
        threads: dict[str, Any] = {}
        status: dict[str, Any] = {"synced_at": ""}
        end = time.time() + 15
        while not status["synced_at"] or status["loading"] or status["syncing"]:
            self.assertLess(time.time(), end)
            update = json.loads(ask("GET", f"/api/state?since={version}")[1])
            version, status = update["version"], update["status"]
            threads.update({thread["id"]: thread for thread in update["threads"]})
        self.assertEqual((len(threads), status["login"]), (6, ME))

        def act(seen: dict[str, Any]) -> Answer:
            body = {"action": "done", "threads": seen}
            return ask("POST", "/api/actions", body)

        self.assertEqual(act({ONE: 5})[0].status, 400)
        self.assertEqual(act({"nope": ""})[0].status, 400)
        response, answer = act({ONE: threads[ONE]["version"]})
        self.assertEqual(response.status, 200)
        self.assertTrue(json.loads(answer)["states"][ONE]["done_until"])
        self.eventually(lambda: self.gh.notes["1"]["done"])

        self.gh.comment("2", "ana-lopez", "Fresh", shift(utc_now(), seconds=1))
        ask("POST", "/api/sync", {})
        self.eventually(lambda: self.thread(TWO)["events"][-1]["text"] == "Fresh")
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    unittest.main()
