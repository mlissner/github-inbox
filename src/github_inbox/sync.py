"""The rules that keep the inbox and GitHub in step. Pure functions: no network, no
clock.

Three things are compared: what the person did here (SavedState), what GitHub was last
known to say (Known), and what GitHub says now (Notification). Where GitHub's answer
differs from what was known, the change was made there and is applied here. Where the
saved state goes further than what was known, the change was made here and is sent
there.

A notification's `updated_at` serves as its version. Doing something with a thread
records the version that was on screen, so newer activity is never covered by it. See
docs/how-it-works.md.
"""

from dataclasses import replace
from typing import Literal

from .model import (
    Action,
    Known,
    Notification,
    SavedState,
    State,
    Thread,
    latest_event_at,
)

Change = Literal["done", "read", "mute", "unmute"]

SETTLE_SECONDS = (
    120  # GitHub's lists can lag this long behind a change that was just sent
)


# ---- what the person does ----


def apply_action(
    state: SavedState,
    action: Action,
    thread: Thread,
    seen_version: str,
    now: str,
    until: str = "",
) -> SavedState:
    """The state after an action on a thread that was on screen at `seen_version`."""
    seen_at = seen_version
    if thread["version"] == seen_version:
        seen_at = max(seen_version, latest_event_at(thread))
    read = replace(
        state,
        read_at=max(state.read_at, seen_at),
        read_version=max(state.read_version, seen_version),
        keep_unread=False,
    )
    match action:
        case "read":
            return read
        case "unread":
            return replace(state, keep_unread=True)
        case "done":
            return replace(
                read,
                done_at=max(state.done_at, seen_at),
                done_version=max(state.done_version, seen_version),
                snoozed_until="",
                snoozed_at="",
                returned_at="",
            )
        case "snooze":
            return replace(
                read,
                snoozed_until=until,
                snoozed_at=seen_at,
                returned_at="",
                unsubscribed_at="",
            )
        case "unsubscribe":
            return replace(
                read,
                unsubscribed_at=seen_at,
                snoozed_until="",
                snoozed_at="",
                returned_at="",
            )
        case "return":
            return bring_back(state, now)
        case "subscribe":
            return replace(state, unsubscribed_at="")


def bring_back(state: SavedState, at: str) -> SavedState:
    """Into the inbox again, unread: because a snooze is over, or by hand."""
    return replace(
        state, snoozed_until="", snoozed_at="", returned_at=at, keep_unread=True
    )


# ---- what GitHub says ----


def merge(
    state: SavedState, known: Known | None, note: Notification, now: float
) -> tuple[SavedState, Known]:
    """Fold one entry of GitHub's list into the state."""
    if known and note.updated_at < known.version:
        return state, known  # an answer older than what we already have
    same_version = known is not None and note.updated_at == known.version
    if known and same_version and now - known.sent < SETTLE_SECONDS:
        return state, known  # the list may not show what was just sent
    was_done = bool(known and same_version and known.done)
    was_unread = not known or not same_version or known.unread

    if note.done and not was_done:
        state = replace(
            state,
            done_at=max(state.done_at, note.updated_at),
            done_version=max(state.done_version, note.updated_at),
            returned_at="",
        )
    elif was_done and not note.done:  # moved back to the inbox on GitHub
        state = replace(state, done_at="", done_version="")

    if was_unread and not note.unread:
        state = replace(
            state,
            read_at=max(state.read_at, note.last_read_at or note.updated_at),
            read_version=max(state.read_version, note.updated_at),
            keep_unread=False,
        )
    elif note.unread and not was_unread:
        state = replace(state, read_at="", read_version="", keep_unread=True)

    if known and same_version:
        return state, replace(known, unread=note.unread, done=note.done)
    return state, Known(
        notification_id=note.id,
        version=note.updated_at,
        unread=note.unread,
        done=note.done,
        muted=known.muted if known else None,
    )


def merge_muted(
    state: SavedState, known: Known, muted: bool | None, now: float
) -> tuple[SavedState, Known]:
    """Fold in what GitHub says about the subscription of a thread."""
    known = replace(known, mute_checked=now)
    if muted is None and known.muted is False:
        muted = True  # there was a subscription, and now there is none
    if muted is None or muted == known.muted or now - known.sent < SETTLE_SECONDS:
        return state, known
    if muted and not state.unsubscribed_at:
        state = replace(state, unsubscribed_at=known.version)
    elif not muted and known.muted:
        state = replace(state, unsubscribed_at="")
    return state, replace(known, muted=muted)


# ---- what GitHub should be told ----


def changes_to_send(state: SavedState, known: Known) -> list[Change]:
    changes: list[Change] = []
    in_inbox = state.snoozed_until or state.returned_at
    if not known.done:
        if state.done_version >= known.version and not in_inbox:
            changes.append("done")
        elif (
            known.unread
            and state.read_version >= known.version
            and not state.keep_unread
        ):
            changes.append("read")
    if state.unsubscribed_at and not known.muted:
        changes.append("mute")
    elif not state.unsubscribed_at and known.muted:
        changes.append("unmute")
    return [change for change in changes if change not in known.refused]


def after_sending(known: Known, change: Change, now: float) -> Known:
    match change:
        case "done":
            return replace(known, done=True, unread=False, sent=now)
        case "read":
            return replace(known, unread=False, sent=now)
        case "mute" | "unmute":
            return replace(known, muted=change == "mute", sent=now)


# ---- what the page is told ----


def describe(state: SavedState, known: Known | None, thread: Thread) -> State:
    """The state as the page needs it.

    Once GitHub calls a thread done or read, that covers everything in it, including
    activity that GitHub didn't find worth a notification.
    """
    done_until, read_until = state.done_at, state.read_at
    if known and thread["version"] <= known.version:
        latest = latest_event_at(thread)
        if known.done:
            done_until = max(done_until, latest)
        if not known.unread:
            read_until = max(read_until, latest)
    return {
        "done_until": done_until,
        "read_until": read_until,
        "snoozed_until": state.snoozed_until,
        "snoozed_at": state.snoozed_at,
        "returned_at": state.returned_at,
        "unsubscribed_at": state.unsubscribed_at,
        "keep_unread": state.keep_unread,
    }
