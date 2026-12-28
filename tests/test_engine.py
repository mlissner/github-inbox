"""The engine against a stand-in GitHub: what reaches GitHub, and what comes back."""

import unittest
from operator import itemgetter
from typing import Any
from unittest import mock

from fake_github import at, said
from support import NOON, ONE, SEVEN, TWO, EngineTest, event

from github_inbox import engine as engine_module
from github_inbox.github import GitHubError
from github_inbox.model import shift, utc_now


class ToGitHub(EngineTest):
    def test_done_read_and_unsubscribe(self) -> None:
        self.sync()
        self.act("done", ONE)
        self.act("read", TWO)
        self.act("unsubscribe", SEVEN)
        self.engine.send_changes()
        self.assertTrue(self.gh.notes["1"]["done"])
        self.assertEqual(
            (self.gh.notes["2"]["unread"], self.gh.notes["2"]["done"]), (False, False)
        )
        self.assertTrue(self.gh.subs["3"]["ignored"])
        self.act("subscribe", SEVEN)
        self.engine.send_changes()
        self.assertFalse(self.gh.subs["3"]["ignored"])

    def test_nothing_is_sent_twice(self) -> None:
        self.sync()
        self.act("done", ONE)
        self.engine.send_changes()
        writes = len(self.gh.writes)
        self.sync()
        self.engine.send_changes()
        self.assertEqual(len(self.gh.writes), writes)

    def test_syncing_alone_changes_nothing_on_github(self) -> None:
        self.sync()
        self.engine.send_changes(everything=True)
        self.assertEqual(self.gh.writes, [])

    def test_undo_in_time_sends_nothing(self) -> None:
        self.sync()
        with mock.patch.object(engine_module, "UNDO_SECONDS", 30):
            token = self.act("done", ONE)["undo"]
            self.engine.send_changes()
            states = self.engine.undo(token)["states"]
        self.assertEqual(states[ONE]["done_until"], "")
        self.engine.send_changes(everything=True)
        self.assertEqual(self.gh.writes, [])

    def test_a_late_undo_keeps_the_thread_in_this_inbox(self) -> None:
        self.sync()
        token = self.act("done", ONE)["undo"]
        self.engine.send_changes()
        states = self.engine.undo(token)["states"]
        self.assertTrue(states[ONE]["returned_at"])
        self.sync()
        self.assertTrue(self.state(ONE)["returned_at"])

    def test_closing_sends_what_waits(self) -> None:
        self.sync()
        with mock.patch.object(engine_module, "UNDO_SECONDS", 30):
            self.act("done", ONE)
        self.engine.stop()
        self.assertTrue(self.gh.notes["1"]["done"])

    def test_an_outage_delays_a_change(self) -> None:
        self.sync()
        self.act("done", ONE)
        self.gh.fail = 401
        with self.assertRaises(GitHubError):
            self.engine.send_changes()
        self.gh.fail = None
        self.engine.send_changes()
        self.assertFalse(self.gh.notes["1"]["done"], "not at once")
        self.engine.send_changes(everything=True)
        self.assertTrue(self.gh.notes["1"]["done"])

    def test_a_refused_change_is_reported_once(self) -> None:
        self.sync()
        self.gh.refuse = {"PUT"}
        self.act("unsubscribe", ONE)
        self.engine.send_changes()
        self.assertIn("refused", self.engine.view()["status"]["warning"])
        self.assertTrue(self.state(ONE)["unsubscribed_at"])
        requests = len(self.gh.requests)
        self.engine.send_changes(everything=True)
        self.assertEqual(len(self.gh.requests), requests)


class NothingUnseenIsHidden(EngineTest):
    """Done and read reach only what was on screen."""

    def new_comment(self) -> None:
        self.gh.comment(
            "1", "ana-lopez", "Wait, one more thing", shift(utc_now(), seconds=5)
        )

    def assert_still_open(self) -> None:
        self.engine.send_changes(everything=True)
        self.assertEqual([w for w in self.gh.writes if w[0] in ("DELETE", "PATCH")], [])
        self.sync()
        self.engine.send_changes(everything=True)
        self.assertFalse(self.gh.notes["1"]["done"])
        self.assertTrue(self.gh.notes["1"]["unread"])
        newest = self.thread(ONE)["events"][-1]
        self.assertEqual(newest["text"], "Wait, one more thing")
        self.assertLess(self.state(ONE)["done_until"], newest["at"])
        self.assertLess(self.state(ONE)["read_until"], newest["at"])

    def test_a_comment_since_the_last_sync(self) -> None:
        self.sync()
        self.new_comment()
        self.act("done", ONE)
        self.assert_still_open()

    def test_a_comment_whose_details_have_not_arrived(self) -> None:
        self.sync()
        self.new_comment()
        self.sync(details=False)
        self.act("done", ONE)
        self.assert_still_open()

    def test_a_comment_that_arrived_after_the_page_was_drawn(self) -> None:
        self.sync()
        drawn = self.thread(ONE)["version"]
        self.new_comment()
        self.sync()
        self.engine.act("done", {ONE: drawn})
        self.assert_still_open()

    def test_a_comment_that_opening_the_thread_revealed_is_covered(self) -> None:
        self.sync()
        self.new_comment()
        self.fetch(ONE)
        self.act("done", ONE)
        self.engine.send_changes()
        self.sync()
        self.engine.send_changes()
        self.assertTrue(self.gh.notes["1"]["done"])


class FromGitHub(EngineTest):
    def test_done_and_read(self) -> None:
        self.sync()
        self.gh.notes["1"].update(done=True, unread=False)
        self.gh.notes["2"].update(unread=False, last_read_at=utc_now())
        self.sync()
        last = self.thread(ONE)["events"][-1]["at"]
        self.assertGreaterEqual(self.state(ONE)["done_until"], last)
        self.assertGreaterEqual(
            self.state(TWO)["read_until"], self.thread(TWO)["events"][-1]["at"]
        )

    def test_unsubscribed(self) -> None:
        self.gh.subs["3"] = {"ignored": False, "subscribed": True}
        self.sync()
        self.gh.subs["3"] = {"ignored": True, "subscribed": False}
        self.sync()
        self.assertFalse(self.state(SEVEN)["unsubscribed_at"], "asked a moment ago")
        with mock.patch.object(engine_module, "MUTE_CHECK_SECONDS", -1):
            self.sync()
        self.assertTrue(self.state(SEVEN)["unsubscribed_at"])

    def test_details_are_fetched_once(self) -> None:
        self.sync()
        self.gh.gets.clear()
        self.sync()
        self.assertFalse([path for path in self.gh.gets if path.startswith("/repos/")])

    def test_done_threads_wait_for_their_details(self) -> None:
        self.gh.notes["1"].update(done=True, unread=False)
        self.sync()
        self.assertTrue(self.thread(ONE)["loading"])
        self.engine.refresh(ONE)
        self.assertIn(ONE, self.engine._queued)
        self.fetch(ONE)
        self.assertFalse(self.thread(ONE)["loading"])
        self.engine.refresh(ONE)
        self.assertNotIn(ONE, self.engine._queued)

    def test_an_image_whose_address_expired_fetches_the_thread_once(self) -> None:
        self.sync()
        self.engine.refresh(ONE, images=True)
        self.assertNotIn(ONE, self.engine._queued, "it was fetched just now")
        self.entry(ONE).fetched -= 120
        self.engine.refresh(ONE)
        self.assertNotIn(ONE, self.engine._queued, "its texts are recent enough")
        self.engine.refresh(ONE, images=True)
        place = self.engine._queued[ONE]
        self.engine.refresh(ONE, images=True)  # a second image in it
        self.assertEqual(self.engine._queued[ONE], place)
        self.fetch(ONE)
        self.engine.refresh(ONE, images=True)
        self.assertNotIn(ONE, self.engine._queued)

    def test_an_answer_that_makes_no_sense(self) -> None:
        del self.gh.issues["acme/atlas/1"]["title"]
        with mock.patch("traceback.print_exc"):
            self.sync()
        self.assertEqual(self.thread(ONE)["title"], "Map labels overlap at low zoom")
        self.assertFalse(self.thread(ONE)["loading"])

    def test_earlier_comments_cost_no_request(self) -> None:
        self.gh.timelines["acme/atlas/1"] = [
            said("ana-lopez", "first", at(days=40)),
            said("ana-lopez", "context", at(days=30)),
            said("ben-okafor", "new", at(minutes=5)),
        ]
        self.sync()
        self.restart()
        requests = len(self.gh.requests)
        found = self.engine.earlier(ONE)["events"]
        self.assertEqual([e["text"] for e in found], ["first"])
        self.assertEqual(self.thread(ONE)["earlier"]["count"], 1)
        self.assertEqual(len(self.gh.requests), requests)

        self.gh.timelines["acme/atlas/1"].clear()  # they were deleted on GitHub
        self.fetch(ONE)
        self.assertEqual(self.engine.earlier(ONE), {"events": []})

    def test_earlier_comments_go_with_their_thread(self) -> None:
        self.sync()
        self.engine.inbox.save_details(ONE, self.thread(ONE), [event(NOON)])
        self.engine.inbox.remove(ONE)
        self.assertEqual(self.store.all("earlier"), {})

    def test_threads_saved_before_there_were_earlier_comments(self) -> None:
        self.sync()
        raw = self.store.get("thread", ONE)
        del raw["thread"]["earlier"]
        self.store.write(("thread", ONE, raw))
        self.restart()
        self.assertEqual(self.thread(ONE)["earlier"]["count"], 0)

    def test_few_requests_left(self) -> None:
        self.engine.sync()
        self.engine.github.remaining = 10
        with self.assertRaises(GitHubError):
            self.engine.fetch_thread(ONE, asked_for=False)
        self.engine.fetch_thread(ONE)

    def test_signing_in_again(self) -> None:
        self.gh.fail = 401
        with self.assertRaises(GitHubError) as caught:
            self.sync()
        with mock.patch.object(engine_module, "find_token", return_value="token"):
            self.engine._report(caught.exception)
        self.assertIn("gh auth login", self.engine.view()["status"]["warning"])
        with mock.patch.object(engine_module, "find_token", return_value="new"):
            self.engine._report(caught.exception)
        self.assertEqual(self.engine.github.token, "new")


class Keeping(EngineTest):
    def test_snoozes_come_back_when_due(self) -> None:
        self.sync()
        self.act("snooze", ONE, until=shift(utc_now(), days=1))
        self.act("snooze", TWO, until=shift(utc_now(), seconds=-1))
        self.engine.wake_snoozed()
        self.assertTrue(self.state(ONE)["snoozed_until"])
        two = self.state(TWO)
        self.assertEqual(two["snoozed_until"], "")
        self.assertTrue(two["returned_at"] and two["keep_unread"])

    def test_old_threads_go_unless_snoozed(self) -> None:
        self.sync()
        self.act("snooze", ONE, until=shift(utc_now(), days=30))
        for note_id, thread_id in (("1", ONE), ("2", TWO)):
            old = at(days=20)
            self.gh.notes[note_id]["updated_at"] = old
            entry = self.entry(thread_id)
            entry.note = engine_module.replace(entry.note, updated_at=old)
        self.sync()
        view = self.engine.view()
        self.assertIn(ONE, view["states"])
        self.assertNotIn(TWO, view["states"])

    def test_everything_survives_a_restart(self) -> None:
        self.sync()
        self.act("snooze", ONE, until=shift(utc_now(), days=3))
        self.engine.set_rules({"repos": {"acme/atlas": {"comment": "off"}}})
        before = self.engine.view()
        self.restart()
        after = self.engine.view()
        for view in (before, after):
            view["threads"].sort(key=itemgetter("id"))
        for part in ("threads", "states", "rules", "avatars"):
            self.assertEqual(after[part], before[part], part)
        self.assertEqual(after["status"]["login"], before["status"]["login"])


class Page(EngineTest):
    def test_only_what_changed(self) -> None:
        self.sync()
        version = self.engine.view()["version"]
        self.assertEqual(self.engine.view(version)["threads"], [])
        self.act("read", ONE)
        update = self.engine.view(version)
        self.assertEqual((update["full"], list(update["states"])), (False, [ONE]))
        self.engine.inbox.remove(ONE)
        self.assertEqual(self.engine.view(version)["removed"], [ONE])

    def test_a_version_from_before_a_restart_is_unknown(self) -> None:
        with mock.patch("time.time", return_value=1e9):  # however fast the restart is
            self.restart()
            version = self.engine.view()["version"]
            self.restart()
            self.assertTrue(self.engine.view(version)["full"])

    def test_input_is_checked_before_anything_changes(self) -> None:
        self.sync()
        version, before = self.thread(ONE)["version"], self.engine.view()
        bad: list[tuple[str, Any, str]] = [
            ("explode", {ONE: version}, ""),
            ("done", {ONE: version, "nope": version}, ""),
            ("done", {ONE: "9999"}, ""),
            ("done", {ONE: None}, ""),
            ("snooze", {ONE: version}, "someday"),
        ]
        for args in bad:
            with self.assertRaises(ValueError, msg=args):
                self.engine.act(*args)
        with self.assertRaises(ValueError):
            self.engine.undo(99)
        with self.assertRaises(ValueError):
            self.engine.set_rules(
                {"defaults": {"comment": "off"}, "repos": {"a/b": {"x": "loud"}}}
            )
        sizes: list[Any] = [float("nan"), float("inf"), -1, "2", True]
        for size in sizes:
            with self.assertRaises(ValueError, msg=size):
                self.engine.set_layout({"sidebar": size})
        after = self.engine.view()
        self.assertEqual(after, before)


if __name__ == "__main__":
    unittest.main()
