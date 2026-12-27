"""The rules that decide what changes here and what GitHub is told."""

import unittest
from dataclasses import replace
from typing import Any

from support import NOON, event, notification

from github_inbox import sync
from github_inbox.feed import outline
from github_inbox.model import Action, Known, SavedState, Thread

LATER, LATEST = "2026-03-02T13:00:00Z", "2026-03-02T14:00:00Z"
CLOCK = 1_000_000.0


def thread(version: str = NOON, *times: str) -> Thread:
    return {**outline(notification(version)), "events": [event(at) for at in times]}


def known(**changes: Any) -> Known:
    return replace(Known("1", version=NOON, unread=True, done=False), **changes)


def act(
    state: SavedState,
    action: Action,
    on: Thread | None = None,
    seen: str | None = None,
    until: str = "",
) -> SavedState:
    on = on or thread()
    return sync.apply_action(state, action, on, seen or on["version"], LATEST, until)


class Actions(unittest.TestCase):
    def test_done_covers_what_was_on_screen(self) -> None:
        state = act(SavedState(), "done", thread(NOON, LATER))
        self.assertEqual((state.done_at, state.done_version), (LATER, NOON))
        self.assertEqual(sync.changes_to_send(state, known()), ["done"])

    def test_done_on_an_outdated_page_covers_only_what_it_showed(self) -> None:
        state = act(SavedState(), "done", thread(LATER, LATER), seen=NOON)
        self.assertEqual((state.done_at, state.done_version), (NOON, NOON))
        self.assertEqual(sync.changes_to_send(state, known(version=LATER)), [])

    def test_read_and_unread(self) -> None:
        state = act(SavedState(), "read")
        self.assertEqual(sync.changes_to_send(state, known()), ["read"])
        state = act(state, "unread")
        self.assertTrue(state.keep_unread)
        self.assertEqual(sync.changes_to_send(state, known()), [])

    def test_snooze_is_only_read_on_github(self) -> None:
        state = act(SavedState(), "snooze", until=LATEST)
        self.assertEqual((state.snoozed_until, state.snoozed_at), (LATEST, NOON))
        self.assertEqual(sync.changes_to_send(state, known()), ["read"])

    def test_unsubscribe_and_back(self) -> None:
        state = act(SavedState(), "unsubscribe")
        self.assertIn("mute", sync.changes_to_send(state, known()))
        state = act(state, "subscribe")
        self.assertIn("unmute", sync.changes_to_send(state, known(muted=True)))
        self.assertNotIn("unmute", sync.changes_to_send(state, known()))

    def test_moving_back_to_the_inbox_cancels_an_unsent_done(self) -> None:
        state = act(act(SavedState(), "done"), "return")
        self.assertTrue(state.returned_at and state.keep_unread)
        self.assertEqual(sync.changes_to_send(state, known()), [])

    def test_done_after_a_snooze_ends_it(self) -> None:
        state = sync.bring_back(act(SavedState(), "snooze", until=LATER), LATER)
        self.assertEqual((state.snoozed_until, state.returned_at), ("", LATER))
        self.assertEqual(act(state, "done").returned_at, "")

    def test_a_refused_change_is_not_repeated(self) -> None:
        state = act(SavedState(), "done")
        self.assertEqual(sync.changes_to_send(state, known(refused=("done",))), [])


class FromGitHub(unittest.TestCase):
    def merge(
        self,
        state: SavedState,
        before: Known | None,
        *args: str,
        now: float = CLOCK,
        **changes: Any,
    ) -> tuple[SavedState, Known]:
        return sync.merge(state, before, notification(*args, **changes), now)

    def test_a_new_notification_changes_nothing_here(self) -> None:
        state, after = self.merge(SavedState(), None)
        self.assertEqual(state, SavedState())
        self.assertEqual((after.version, after.unread, after.done), (NOON, True, False))

    def test_done_on_github(self) -> None:
        state, after = self.merge(SavedState(), known(), done=True, unread=False)
        self.assertEqual((state.done_at, after.done), (NOON, True))
        self.assertEqual(sync.changes_to_send(state, after), [])

    def test_moved_back_to_the_inbox_on_github(self) -> None:
        done = SavedState(done_at=NOON, done_version=NOON)
        state, after = self.merge(done, known(done=True, unread=False), unread=False)
        self.assertEqual((state.done_at, after.done), ("", False))
        self.assertEqual(sync.changes_to_send(state, after), [])

    def test_read_and_unread_on_github(self) -> None:
        state, after = self.merge(SavedState(), known(), unread=False)
        self.assertEqual(state.read_at, NOON)
        state, _ = self.merge(state, after)
        self.assertEqual((state.read_at, state.keep_unread), ("", True))

    def test_new_activity_reopens_a_done_thread(self) -> None:
        done = SavedState(done_at=NOON, done_version=NOON)
        state, after = self.merge(done, known(done=True, unread=False), LATER)
        self.assertEqual(sync.changes_to_send(state, after), [])
        shown = sync.describe(state, after, thread(LATER, NOON, LATER))
        self.assertLess(shown["done_until"], LATER)

    def test_a_snooze_survives_done_on_github(self) -> None:
        snoozed = act(SavedState(), "snooze", until=LATEST)
        state, _ = self.merge(snoozed, known(), done=True, unread=False)
        self.assertEqual(state.snoozed_until, LATEST)

    def test_lists_that_lag_are_ignored(self) -> None:
        done = act(SavedState(), "done")
        sent = sync.after_sending(known(), "done", CLOCK)
        lagging = self.merge(done, sent, now=CLOCK + sync.SETTLE_SECONDS - 1)
        self.assertEqual(lagging, (done, sent))
        state, _ = self.merge(done, sent, now=CLOCK + sync.SETTLE_SECONDS)
        self.assertEqual(state.done_at, "", "by then, GitHub's answer is current")
        old = self.merge(done, known(version=LATER))
        self.assertEqual(old, (done, known(version=LATER)))

    def test_unsubscribed_on_github(self) -> None:
        state, after = sync.merge_muted(SavedState(), known(muted=False), True, CLOCK)
        self.assertEqual((state.unsubscribed_at, after.muted), (NOON, True))
        state, after = sync.merge_muted(state, after, False, CLOCK)
        self.assertEqual((state.unsubscribed_at, after.muted), ("", False))

    def test_no_subscription(self) -> None:
        state, _ = sync.merge_muted(SavedState(), known(), None, CLOCK)
        self.assertEqual(state.unsubscribed_at, "", "watching the repository, no more")
        state, _ = sync.merge_muted(SavedState(), known(muted=False), None, CLOCK)
        self.assertEqual(state.unsubscribed_at, NOON, "there was one: it was removed")

    def test_unsubscribing_here_wins_over_an_old_answer(self) -> None:
        state = act(SavedState(), "unsubscribe")
        merged, after = sync.merge_muted(state, known(muted=False), False, CLOCK)
        self.assertEqual(merged, state)
        self.assertIn("mute", sync.changes_to_send(merged, after))


class Description(unittest.TestCase):
    def test_done_on_github_covers_activity_it_did_not_notify_about(self) -> None:
        state = SavedState(done_at=NOON, read_at=NOON)
        finished = known(done=True, unread=False)
        shown = sync.describe(state, finished, thread(NOON, NOON, LATER))
        self.assertEqual((shown["done_until"], shown["read_until"]), (LATER, LATER))

    def test_but_not_details_newer_than_its_answer(self) -> None:
        finished = known(done=True, unread=False)
        state = SavedState(done_at=NOON)
        shown = sync.describe(state, finished, thread(LATER, LATER))
        self.assertEqual(shown["done_until"], NOON)


if __name__ == "__main__":
    unittest.main()
