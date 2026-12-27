"""The whole app against a stand-in GitHub: python -m unittest discover tests"""

import http.client
import json
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parent.parent / "src")]
from fake_github import ME, FakeGitHub, at, said, sample  # noqa: E402

from github_inbox import engine as engine_module  # noqa: E402
from github_inbox import github, sync  # noqa: E402
from github_inbox.cli import bring_in  # noqa: E402
from github_inbox.engine import Engine  # noqa: E402
from github_inbox.feed import now, shift  # noqa: E402
from github_inbox.server import make_server  # noqa: E402
from github_inbox.store import Store  # noqa: E402

ONE, TWO, THREE = "acme__atlas__1", "acme__atlas__2", "acme__compass__7"


class AppTest(unittest.TestCase):
    def setUp(self):
        self.gh = FakeGitHub()
        github.API = self.gh.url
        sample(self.gh)
        self.folder = tempfile.TemporaryDirectory()
        self.settle, self.undo = sync.SETTLE, engine_module.UNDO
        sync.SETTLE, engine_module.UNDO = 0, 0
        self.open()

    def tearDown(self):
        sync.SETTLE, engine_module.UNDO = self.settle, self.undo
        self.close()
        self.gh.server.shutdown()
        self.gh.server.server_close()
        self.folder.cleanup()

    def open(self):
        self.store = Store(Path(self.folder.name) / "inbox.db")
        self.app = Engine(github.GitHub("token"), self.store)
        for _ in range(2):
            threading.Thread(target=self.app.work, daemon=True).start()

    def close(self):
        self.app.stopping = True
        for _ in range(2):  # wake the workers so that they see it
            self.app.jobs.put(((9, 0), ""))
        self.store.close()

    def sync(self):
        self.app.sync()
        end = time.time() + 10
        while self.app.queued and time.time() < end:
            time.sleep(0.01)
        self.assertFalse(self.app.queued)

    def state(self, i):
        return self.app.state.get(i, {})

    # ---- reading ----

    def test_details(self):
        self.sync()
        one, two = self.app.items[ONE], self.app.items[TWO]
        self.assertEqual((one["a"], one["rel"]), ("ana-lopez", ["mentioned"]))
        self.assertEqual((one["ev"][-1]["w"], one["ev"][-1]["m"]), ("ben-okafor", True))
        self.assertEqual((two["k"], two["pend"], two["files"], two["ci"]["s"]), ("pr", 1, 3, "passing"))
        by_kind = {it.get("ty", it["k"]): it for it in self.app.items.values()}
        self.assertEqual(by_kind["release"]["ev"][0]["x"], "Faster tiles.")
        self.assertEqual(by_kind["discussion"]["t"], "Which projection next?")
        self.assertIn("unit", next(it for it in self.app.items.values() if it["k"] == "ci")["ev"][0]["x"])

    def test_unreadable_thread_still_shows(self):
        del self.gh.issues["acme/atlas/1"]
        self.sync()
        self.assertEqual((self.app.items[ONE]["t"], self.app.items[ONE]["k"]), ("Map labels overlap at low zoom", "gh"))
        self.assertNotIn("raw", self.app.items[ONE])

    def test_unchanged_threads_are_not_fetched_again(self):
        self.sync()
        self.gh.gets.clear()
        self.sync()
        self.assertFalse([p for p in self.gh.gets if p.startswith("/repos/")])

    def test_survives_a_restart(self):
        self.sync()
        self.app.act({ONE: {"s": shift(now(), days=3), "sa": now()}})
        self.app.set_rules({"def": {"comment": "off"}, "repos": {}})
        before = self.app.items
        self.close()
        self.open()
        self.assertEqual(self.app.items, before)
        self.assertTrue(self.state(ONE)["s"])
        self.assertEqual(self.app.rules["def"], {"comment": "off"})

    # ---- from here to GitHub ----

    def test_done_read_and_unsubscribe_reach_github(self):
        self.sync()
        t = now()
        self.app.act({ONE: {"d": t, "r": t}, TWO: {"r": t}, THREE: {"x": t, "r": t}})
        self.app.send()
        self.assertTrue(self.gh.notes["1"]["done"])
        self.assertEqual((self.gh.notes["2"]["unread"], self.gh.notes["2"]["done"]), (False, False))
        self.assertEqual(self.gh.subs["3"]["ignored"], True)
        count = len(self.gh.writes)
        self.sync()
        self.app.send()
        self.assertEqual(len(self.gh.writes), count, "nothing is sent twice")
        self.app.act({THREE: {"x": ""}})
        self.app.send()
        self.assertEqual(self.gh.subs["3"]["ignored"], False)

    def test_undo_sends_nothing(self):
        self.sync()
        engine_module.UNDO = 30
        before = self.state(ONE)
        self.app.act({ONE: {"d": now(), "r": now()}})
        self.app.send()
        self.app.act({ONE: {"d": before.get("d", ""), "r": before.get("r", "")}})
        self.app.send(everything=True)
        self.assertEqual(self.gh.writes, [])

    def test_done_never_buries_activity_not_shown_here(self):
        self.sync()
        self.gh.comment("1", "ana-lopez", "One more thing", shift(now(), seconds=2))
        self.app.act({ONE: {"d": shift(now(), seconds=4), "r": shift(now(), seconds=4)}})  # clicked after the comment, which wasn't on screen
        self.app.send()
        self.assertFalse(self.gh.notes["1"]["done"])
        self.assertTrue(self.app.sync_asked)
        self.sync()
        self.app.send()
        newest = self.app.items[ONE]["ev"][-1]
        self.assertEqual(newest["x"], "One more thing")
        self.assertLess(self.state(ONE)["d"], newest["at"])
        self.assertLess(self.state(ONE)["r"], newest["at"])
        self.assertFalse(self.gh.notes["1"]["done"])

    def test_outage_keeps_the_change_for_later(self):
        self.sync()
        self.app.act({ONE: {"d": now(), "r": now()}})
        self.gh.fail = 401
        with self.assertRaises(github.GitHubError):
            self.app.send()
        self.gh.fail = None
        self.app.send(everything=True)
        self.assertTrue(self.gh.notes["1"]["done"])

    def test_refusal_is_reported_and_not_repeated(self):
        self.sync()
        self.gh.refuse = {"PUT"}
        self.app.act({ONE: {"x": now()}})
        self.app.send()
        self.assertIn("refused", self.app.warn)
        self.assertEqual(sync.wanted(self.state(ONE), self.app.base[ONE]), [])
        self.assertTrue(self.state(ONE)["x"])

    # ---- from GitHub to here ----

    def test_done_and_read_on_github_arrive(self):
        self.sync()
        self.gh.notes["1"].update(done=True, unread=False)
        self.gh.notes["2"].update(unread=False, last_read_at=now())
        self.sync()
        self.assertGreaterEqual(self.state(ONE)["d"], self.app.items[ONE]["ev"][-1]["at"])
        self.assertGreaterEqual(self.state(TWO)["r"], self.app.items[TWO]["ev"][-1]["at"])
        self.app.send(everything=True)
        self.assertEqual(self.gh.writes, [])
        self.gh.comment("1", "ana-lopez", "Back again", shift(now(), seconds=1))
        self.sync()
        self.assertLess(self.state(ONE)["d"], self.app.items[ONE]["ev"][-1]["at"], "new activity brings it back")

    def test_unsubscribe_on_github_arrives(self):
        self.gh.subs["3"] = {"ignored": False, "subscribed": True}
        self.sync()
        self.assertFalse(self.state(THREE).get("x"))
        self.gh.subs["3"] = {"ignored": True, "subscribed": False}
        self.app.base[THREE]["subat"] = 0
        self.sync()
        self.assertTrue(self.state(THREE)["x"])

    def test_a_late_list_does_not_undo_a_click(self):
        self.sync()
        sync.SETTLE = 120
        self.app.act({ONE: {"d": now(), "r": now()}})
        self.app.send()
        self.gh.notes["1"].update(done=False, unread=True)  # GitHub's list has not caught up
        self.sync()
        self.assertTrue(self.state(ONE)["d"])
        self.assertEqual(len(self.gh.writes), 1)

    def test_snoozed_threads_outlive_the_window(self):
        self.sync()
        self.app.act({ONE: {"s": shift(now(), days=30), "sa": now()}})
        for i in ("1", "2"):
            self.gh.notes[i]["updated_at"] = at(days=20)
        for i in (ONE, TWO):
            self.app.notes[i]["updated_at"] = at(days=20)
        self.sync()
        self.assertIn(ONE, self.app.items)
        self.assertNotIn(TWO, self.app.items)

    def test_import(self):
        self.gh.notes["1"]["updated_at"] = at(days=25)
        self.gh.notes["2"]["updated_at"] = at(days=25)
        old = Path(self.folder.name) / "old.json"
        old.write_text(json.dumps({"threads": {ONE: {"s": shift(now(), days=9), "sa": at(days=20), "r": at(days=20)}, THREE: {"d": now(), "r": now()}},
                                   "rules": {"def": {"commits": "all"}, "repos": {"acme_atlas": {"comment": "off"}}}, "layout": {"nav": 260}}))
        bring_in(self.app, old)
        self.sync()
        self.app.send()
        self.assertIn(ONE, self.app.items)
        self.assertNotIn(TWO, self.app.items)
        self.assertEqual((self.gh.notes["1"]["done"], self.gh.notes["3"]["done"]), (False, True))
        self.assertEqual(self.app.rules["repos"]["acme_atlas"], {"comment": "off"})
        self.assertEqual(self.app.layout, {"nav": 260})

    # ---- the loop and the local server ----

    def test_loop_and_server(self):
        self.app.run()
        server = make_server(self.app, "secret", 0)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        port = server.server_port
        good = {"Cookie": "github_inbox=secret", "Origin": f"http://127.0.0.1:{port}"}

        def ask(method, path, headers=good, body=None):
            c = http.client.HTTPConnection("127.0.0.1", port, timeout=40)
            c.request(method, path, body and json.dumps(body), headers)
            r = c.getresponse()
            data = r.read()
            c.close()
            return r, data

        self.assertEqual(ask("GET", "/api/state", {})[0].status, 403)
        self.assertEqual(ask("GET", "/?key=wrong", {})[0].status, 403)
        self.assertIn("HttpOnly", ask("GET", "/?key=secret", {})[0].headers["Set-Cookie"])
        self.assertEqual(ask("GET", "/", {**good, "Host": "evil.example"})[0].status, 403)
        self.assertEqual(ask("POST", "/api/sync", {**good, "Origin": "https://evil.example"}, {})[0].status, 403)
        self.assertEqual(ask("POST", "/api/sync", {"Cookie": good["Cookie"]}, {})[0].status, 403)
        self.assertEqual(ask("GET", "/../engine.py")[0].status, 404)
        self.assertEqual(ask("GET", "/vendor/figtree.woff2")[0].status, 200)
        self.assertIn(b"GitHub inbox", ask("GET", "/")[1])

        v, items, end = 0, {}, time.time() + 15
        while time.time() < end:
            d = json.loads(ask("GET", f"/api/state?since={v}")[1])
            v = d["v"]
            items.update({it["i"]: it for it in d["items"]})
            if d["meta"]["at"] and not d["meta"]["loading"] and not d["meta"]["syncing"]: break
        self.assertEqual(len(items), 6)
        self.assertEqual(d["meta"]["me"], ME)
        self.assertEqual(ask("POST", "/api/threads", good, {ONE: {"d": 5}})[0].status, 400)
        self.assertEqual(ask("POST", "/api/threads", good, {"nope": {"d": now()}})[0].status, 400)
        self.assertEqual(ask("POST", "/api/threads", good, {ONE: {"d": now(), "r": now()}})[0].status, 200)
        end = time.time() + 10
        while not self.gh.notes["1"]["done"] and time.time() < end:
            time.sleep(0.05)
        self.assertTrue(self.gh.notes["1"]["done"])
        self.gh.timelines["acme/atlas/2"].append(said("ana-lopez", "Fresh", at()))
        self.gh.notes["2"]["updated_at"] = shift(now(), seconds=1)
        ask("POST", "/api/sync", good, {})
        end = time.time() + 10
        while self.app.items[TWO]["ev"][-1].get("x") != "Fresh" and time.time() < end:
            time.sleep(0.05)
        self.assertEqual(self.app.items[TWO]["ev"][-1]["x"], "Fresh")
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    unittest.main()
