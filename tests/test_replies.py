"""Comments, closing and reopening: posted once, or kept with a reason."""

import unittest
from typing import Any
from unittest import mock

from fake_github import ME, at, said
from support import ONE, SEVEN, TWO, EngineTest

from github_inbox import engine as engine_module
from github_inbox.replies import EARLIER_VERSION, MAX_LENGTH

TEXT = "Fixed in the last release.\n\nThanks!"


class ReplyTest(EngineTest):
    def reply(self, thread_id: str) -> Any:
        return self.engine.view()["replies"].get(thread_id)

    def said(self, key: str = "acme/atlas/1") -> list[str]:
        """My comments on GitHub."""
        return [
            raw["body"]
            for raw in self.gh.timelines[key]
            if raw["event"] == "commented" and raw["actor"]["login"] == ME
        ]

    def changes(self) -> list[tuple[str, str]]:
        return [(method, path) for method, path, _ in self.gh.writes]


class Sending(ReplyTest):
    def test_a_comment(self) -> None:
        self.sync()
        self.send(ONE, TEXT)
        self.assertEqual(self.said(), [TEXT])
        self.assertIsNone(self.reply(ONE))
        shown = self.thread(ONE)["events"][-1]
        self.assertEqual((shown["actor"], shown["text"]), (ME, TEXT))
        self.assertIn(ONE, self.engine._queued, "the details are fetched again")

    def test_references_in_a_comment(self) -> None:
        self.sync()
        self.send(ONE, "Same as #12")
        references = self.thread(ONE)["events"][-1].get("references") or []
        self.assertEqual([r["text"] for r in references], ["#12"])

    def test_images_in_a_comment(self) -> None:
        self.sync()
        address = "https://github.com/acme/atlas/raw/main/map.png"
        posted = {
            "body": f"![map]({address})",
            "body_html": f'<img src="{address}">',
            "created_at": at(),
            "html_url": "https://github.com/acme/atlas/issues/1#issuecomment-1",
        }
        with mock.patch.object(self.engine.github, "comment", return_value=posted):
            self.send(ONE, posted["body"])
        images = self.thread(ONE)["events"][-1].get("images")
        self.assertEqual(images, [{"source": address, "address": address}])

    def test_closing_for_a_reason_and_reopening(self) -> None:
        self.sync()
        issue = self.gh.issues["acme/atlas/1"]
        self.send(ONE, move="not_planned")
        self.assertEqual(
            (issue["state"], issue["state_reason"]), ("closed", "not_planned")
        )
        self.assertEqual(self.thread(ONE)["state"], "not planned")
        self.assertEqual(self.thread(ONE)["events"][-1]["kind"], "closed")
        self.send(ONE, move="reopen")
        self.assertEqual((issue["state"], self.thread(ONE)["state"]), ("open", "open"))
        self.send(ONE, move="completed")
        self.assertEqual(self.gh.writes[-1][2]["state_reason"], "completed")

    def test_closing_a_pull_request(self) -> None:
        self.sync()
        self.send(TWO, move="close")
        self.assertEqual(self.gh.writes[-1][2], {"state": "closed"})
        self.assertEqual(self.thread(TWO)["state"], "closed")

    def test_the_comment_comes_before_the_closing(self) -> None:
        self.sync()
        self.send(ONE, TEXT, "completed")
        path = "/repos/acme/atlas/issues/1"
        self.assertEqual(
            self.changes(), [("POST", f"{path}/comments"), ("PATCH", path)]
        )

    def test_it_waits_for_undo(self) -> None:
        self.sync()
        with mock.patch.object(engine_module, "UNDO_SECONDS", 30):
            self.engine.send_reply(ONE, TEXT, "completed")
        self.engine.replies.send_due()
        self.assertEqual(self.reply(ONE)["stage"], "waiting")
        self.assertTrue(self.engine.replies.waiting())
        answer = self.engine.take_back_reply(ONE)
        self.assertEqual(
            answer["reply"],
            {"text": TEXT, "next": "", "move": "", "stage": "draft", "problem": ""},
        )
        self.assertFalse(self.engine.replies.waiting())
        self.engine.replies.send_due(everything=True)
        self.assertEqual(self.gh.writes, [])

    def test_undo_comes_too_late(self) -> None:
        self.sync()
        self.send(ONE, TEXT)
        answer = self.engine.take_back_reply(ONE)
        self.assertEqual((answer["reply"], answer["undone"]), (None, False))

    def test_undoing_only_a_closing_leaves_no_draft(self) -> None:
        self.sync()
        self.engine.send_reply(ONE, "", "completed")
        answer = self.engine.take_back_reply(ONE)
        self.assertEqual((answer["reply"], answer["undone"]), (None, True))

    def test_asking_twice_sends_once(self) -> None:
        self.sync()
        self.engine.send_reply(ONE, TEXT, "")
        self.engine.send_reply(ONE, TEXT, "")
        self.engine.replies.send_due()
        self.engine.replies.send_due(everything=True)
        self.assertEqual(self.said(), [TEXT])

    def test_closing_right_after_a_comment_sends_both(self) -> None:
        self.sync()
        self.engine.send_reply(ONE, TEXT, "")
        self.engine.send_reply(ONE, "", "completed")
        self.engine.send_reply(ONE, "", "not_planned")  # too much
        self.engine.replies.send_due(everything=True)
        self.assertEqual(self.said(), [TEXT])
        self.assertEqual(self.thread(ONE)["state"], "closed")

    def test_closing_ends_what_keeps_a_thread_in_the_inbox(self) -> None:
        self.sync()
        entry = self.entry(TWO)
        entry.state = engine_module.replace(
            entry.state,
            snoozed_until=at(days=1),
            snoozed_at=at(days=1),
            keep_unread=True,
        )
        self.send(TWO, move="close")
        entry = self.entry(TWO)
        self.assertEqual((entry.state.snoozed_until, entry.state.snoozed_at), ("", ""))
        self.assertFalse(entry.state.keep_unread)
        self.assertIsNone(entry.thread["pull"])

    def test_the_running_app_sends_when_it_is_time(self) -> None:
        self.sync()
        with mock.patch.object(engine_module, "UNDO_SECONDS", 0.2):
            self.engine.run()
            self.engine.send_reply(ONE, TEXT, "")
            self.eventually(self.said)
        self.engine.stop()

    def test_stopping_sends_what_waits(self) -> None:
        self.sync()
        with mock.patch.object(engine_module, "UNDO_SECONDS", 30):
            self.engine.send_reply(ONE, TEXT, "")
        self.engine.stop()
        self.assertEqual((self.said(), self.engine.replies.problems()), ([TEXT], []))

    def test_what_makes_no_sense_is_refused(self) -> None:
        self.sync()
        ids = [entry.thread["id"] for entry in self.engine.inbox.entries()]
        release = next(i for i in ids if i.endswith("#n4"))
        bad: list[tuple[str, Any, Any]] = [
            (ONE, "", ""),
            (ONE, "  \n", ""),
            (ONE, 5, ""),
            (ONE, "x" * (MAX_LENGTH + 1), ""),
            (ONE, TEXT, "merge"),
            (ONE, TEXT, "close"),
            (TWO, TEXT, "not_planned"),
            (release, TEXT, ""),
            ("nope", TEXT, ""),
        ]
        for args in bad:
            with self.subTest(args=str(args)[:60]), self.assertRaises(ValueError):
                self.engine.send_reply(*args)
        self.assertEqual(self.engine.view()["replies"], {})


class Failing(ReplyTest):
    """Nothing is lost, nothing is repeated unasked, and the page says why."""

    def assert_kept(self, *words: str) -> None:
        reply = self.reply(ONE)
        self.assertEqual((reply["text"], reply["stage"]), (TEXT, "draft"))
        for word in words:
            self.assertIn(word, reply["problem"])
        writes = len(self.gh.writes)
        self.engine.replies.send_due(everything=True)
        self.assertEqual(len(self.gh.writes), writes, "not again by itself")

    def test_no_permission(self) -> None:
        self.sync()
        self.gh.refuse = {"POST"}
        self.send(ONE, TEXT)
        self.assert_kept("wasn’t posted", "permission", "acme/atlas", "refused")
        self.gh.refuse = set()
        self.send(ONE, TEXT)
        self.assertEqual((self.said(), self.reply(ONE)), ([TEXT], None))

    def test_no_connection(self) -> None:
        self.sync()
        with mock.patch("time.sleep"):
            self.gh.fail = 503
            self.send(ONE, TEXT, "completed")
        self.assert_kept("wasn’t posted, and the issue wasn’t closed")
        self.assertNotIn("confirm", self.reply(ONE)["problem"])

    def test_an_old_login(self) -> None:
        self.sync()
        self.gh.fail = 401
        self.send(ONE, TEXT)
        self.assert_kept("gh auth login")

    def test_posted_without_an_answer(self) -> None:
        """GitHub posted it but didn't say so: look, and don't post it again."""
        self.sync()
        self.gh.unconfirmed = {"POST"}
        self.send(ONE, TEXT, "completed")
        self.assertEqual((self.said(), self.reply(ONE)), ([TEXT], None))
        self.assertEqual(self.gh.issues["acme/atlas/1"]["state"], "closed")

    def test_posted_without_an_answer_and_then_offline(self) -> None:
        self.sync()
        self.gh.unconfirmed = {"POST"}
        with mock.patch.object(
            self.engine.github, "find_comment", side_effect=self.offline
        ):
            self.send(ONE, TEXT)
        self.assert_kept("may have been posted")
        self.gh.fail = 401  # now it can't even look
        self.send(ONE, TEXT)
        self.assert_kept("may have been posted")
        self.gh.fail = None
        self.restart()  # it is remembered
        self.send(ONE, TEXT)
        self.assertEqual((self.said(), self.reply(ONE)), ([TEXT], None))

    @staticmethod
    def offline(*args: object) -> None:
        raise engine_module.GitHubError(0, "GitHub could not be reached.")

    def test_an_edited_text_after_an_earlier_one_arrived(self) -> None:
        self.sync()
        self.gh.unconfirmed = {"POST"}
        with mock.patch.object(
            self.engine.github, "find_comment", side_effect=self.offline
        ):
            self.send(ONE, TEXT)
        self.gh.unconfirmed = set()
        self.send(ONE, "Something else")
        self.assertEqual(self.reply(ONE)["problem"], EARLIER_VERSION)
        self.assertEqual(self.said(), [TEXT])
        self.send(ONE, "Something else")
        self.assertEqual(self.said(), [TEXT, "Something else"])

    def test_lost_on_the_way(self) -> None:
        self.sync()
        self.gh.lost = {"POST"}
        self.send(ONE, TEXT)
        self.assert_kept("may have been posted")
        self.gh.lost = set()
        self.send(ONE, TEXT)
        self.assertEqual(self.said(), [TEXT])

    def test_the_same_words_as_an_old_comment_are_still_posted(self) -> None:
        self.gh.timelines["acme/atlas/1"].append(said(ME, TEXT, at(minutes=5)))
        self.sync()
        self.gh.lost = {"POST"}
        self.send(ONE, TEXT)
        self.gh.lost = set()
        self.assert_kept("may have been posted")
        self.send(ONE, TEXT)
        self.assertEqual(self.said(), [TEXT, TEXT])

    def test_commented_but_not_closed(self) -> None:
        self.sync()
        self.gh.refuse = {"PATCH"}
        self.send(ONE, TEXT, "completed")
        reply = self.reply(ONE)
        self.assertEqual(reply["text"], "")
        self.assertIn("Your comment was posted. The issue wasn’t", reply["problem"])
        self.gh.refuse = set()
        self.send(ONE, move="completed")
        self.assertEqual((self.said(), self.reply(ONE)), ([TEXT], None))

    def test_a_merged_pull_request_stays_so(self) -> None:
        merged = {"merged_at": at(hours=1)}
        self.gh.issues["acme/atlas/2"].update(state="closed", pull_request=merged)
        self.sync()
        self.send(TWO, move="reopen")
        problem = self.reply(TWO)["problem"]
        self.assertIn("The pull request wasn’t reopened.", problem)
        self.assertIn("It was merged", problem)

    def test_closing_without_an_answer(self) -> None:
        self.sync()
        self.gh.unconfirmed = {"PATCH"}
        self.send(ONE, move="completed")
        self.assertIn("didn’t confirm", self.reply(ONE)["problem"])

    def test_an_answer_that_makes_no_sense(self) -> None:
        self.sync()
        with (
            mock.patch("traceback.print_exc"),
            mock.patch.object(self.engine.github, "comment", return_value={}),
        ):
            self.send(ONE, TEXT)
        self.assert_kept("may have been posted")

    def test_a_moved_repository_is_not_taken_for_success(self) -> None:
        """Following a redirect would turn the POST into a GET that succeeds."""
        self.sync()
        path = "/repos/acme/atlas/issues/1/comments"
        self.gh.moved = {path}
        self.gh.headers = {"Location": self.gh.url + path}
        self.send(ONE, TEXT)
        self.assert_kept("wasn’t posted", "moved")


class Keeping(ReplyTest):
    def test_drafts_survive_a_restart(self) -> None:
        self.sync()
        self.engine.save_draft(ONE, "Half a thou")
        self.restart()
        self.assertEqual(self.reply(ONE)["text"], "Half a thou")
        self.engine.save_draft(ONE, "")
        self.restart()
        self.assertIsNone(self.reply(ONE))

    def test_a_draft_does_not_change_what_is_being_sent(self) -> None:
        self.sync()
        self.engine.send_reply(ONE, TEXT, "")
        self.engine.save_draft(ONE, "")
        self.engine.replies.send_due()
        self.assertEqual(self.said(), [TEXT])

    def test_what_you_write_next_waits_for_you(self) -> None:
        self.sync()
        self.engine.send_reply(ONE, TEXT, "")
        self.engine.save_draft(ONE, "And", is_next=True)
        self.engine.replies.send_due(everything=True)
        self.assertEqual(self.said(), [TEXT])
        reply = self.reply(ONE)
        self.assertEqual((reply["text"], reply["next"]), ("", "And"))
        self.engine.save_draft(ONE, "And more", is_next=True)
        self.restart()
        self.assertEqual(self.reply(ONE)["next"], "And more")
        self.engine.save_draft(ONE, "", is_next=True)
        self.assertIsNone(self.reply(ONE))

    def test_a_failure_keeps_both_texts(self) -> None:
        self.sync()
        self.gh.refuse = {"POST"}
        self.engine.send_reply(ONE, TEXT, "")
        self.engine.save_draft(ONE, "And", is_next=True)
        self.engine.replies.send_due(everything=True)
        reply = self.reply(ONE)
        self.assertEqual((reply["text"], reply["next"]), (TEXT, "And"))
        # the page shows them as one, and sends or saves that
        self.engine.save_draft(ONE, f"{TEXT}\n\nAnd")
        reply = self.reply(ONE)
        self.assertEqual((reply["text"], reply["next"]), (f"{TEXT}\n\nAnd", ""))

    def test_editing_keeps_the_warning(self) -> None:
        self.sync()
        self.gh.lost = {"POST"}
        self.send(ONE, TEXT)
        self.engine.save_draft(ONE, TEXT + " More.")
        self.assertIn("may have been posted", self.reply(ONE)["problem"])

    def test_the_app_stopped_before_sending(self) -> None:
        """Hours later it could be out of place, so it isn't sent by itself."""
        self.sync()
        self.engine.send_reply(ONE, TEXT, "")
        self.engine.send_reply(SEVEN, "", "completed")
        self.assertEqual(len(self.engine.replies.problems()), 2)
        self.restart()
        self.engine.replies.send_due(everything=True)
        self.assertEqual(self.gh.writes, [])
        self.assertEqual(self.reply(ONE)["text"], TEXT)
        self.assertIn("stopped before", self.reply(ONE)["problem"])
        self.assertIn("The issue wasn’t closed.", self.reply(SEVEN)["problem"])

    def test_the_app_stopped_while_sending(self) -> None:
        self.sync()
        with (
            mock.patch.object(self.engine.github, "comment", side_effect=SystemExit),
            self.assertRaises(SystemExit),
        ):
            self.send(ONE, TEXT)
        self.restart()
        self.assertIn("may have been posted", self.reply(ONE)["problem"])

    def test_a_thread_with_a_draft_is_kept_however_old(self) -> None:
        self.sync()
        self.engine.save_draft(ONE, "Later")
        old = at(days=20)
        for note_id, thread_id in (("1", ONE), ("2", TWO)):
            self.gh.notes[note_id]["updated_at"] = old
            entry = self.entry(thread_id)
            entry.note = engine_module.replace(entry.note, updated_at=old)
        self.sync()
        self.assertIsNotNone(self.engine.inbox.entry(ONE))
        self.assertIsNone(self.engine.inbox.entry(TWO))


if __name__ == "__main__":
    unittest.main()
