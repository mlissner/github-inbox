"""The inbox itself: its threads, what was done with them, rules and layout.

Every change is saved at once and gets a version number, so the page can ask for what is
new. All methods are safe to call from any thread.
"""

import itertools
import math
import secrets
import threading
import time
from collections import OrderedDict
from dataclasses import asdict, dataclass, replace
from typing import Any, cast, get_args

from . import sync
from .model import (
    Action,
    Event,
    Known,
    Notification,
    Reply,
    ReplyView,
    Rules,
    SavedState,
    State,
    Thread,
    describe_earlier,
    parse_time,
    utc_now,
)
from .store import Store

LEVELS = ("", "all", "inv", "mine", "off")  # "" follows the default
LAYOUT = ("sidebar", "details")
MAX_UNDO = 50


@dataclass
class Entry:
    """All that is kept about one thread."""

    note: Notification
    thread: Thread
    state: SavedState
    known: Known | None = None
    fetched: float = 0  # when the details were last fetched; 0 for an outline

    @property
    def held(self) -> bool:
        """Kept however old it gets: snoozed, or back and not dealt with."""
        return bool(self.state.snoozed_until or self.state.returned_at)

    def to_json(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_json(cls, raw: dict[str, Any]) -> "Entry":
        known: dict[str, Any] | None = raw["known"]
        if known:
            known["refused"] = tuple(known["refused"])  # JSON has only lists
        # Not there in threads that an older version of the app saved.
        raw["thread"].setdefault("earlier", describe_earlier([]))
        return cls(
            note=Notification(**raw["note"]),
            thread=raw["thread"],
            state=SavedState(**raw["state"]),
            known=Known(**known) if known else None,
            fetched=raw["fetched"],
        )


@dataclass(frozen=True)
class Undo:
    state: SavedState
    was_done_on_github: bool


class Inbox:
    def __init__(self, store: Store) -> None:
        self.changed = threading.Condition(threading.RLock())
        self._store = store
        self._entries = {
            i: Entry.from_json(raw) for i, raw in store.all("thread").items()
        }
        self.replies = {i: Reply(**raw) for i, raw in store.all("reply").items()}
        config: dict[str, Any] = store.all("config")
        self.rules: Rules = config.get("rules", {"defaults": {}, "repos": {}})
        self.layout: dict[str, float] = config.get("layout") or {}
        self.avatars: dict[str, str] = config.get("avatars") or {}
        self.login: str = config.get("login") or ""
        self.synced_at: str = config.get("synced_at") or ""
        self.warning = ""
        self.notice = ""  # about the app itself, not about GitHub
        self.syncing = False
        self.loading = 0
        self.closed = False
        # Versions start at a random number, so one from before a restart is recognized
        # as unknown. Below 2**52, a page's JavaScript can still count exactly.
        self._first_version = self._version = secrets.randbelow(2**52)
        self._changed_in: dict[str, int] = {}
        self._undo: OrderedDict[int, dict[str, Undo]] = OrderedDict()
        self._undo_tokens = itertools.count(1)

    # ---- for the page ----

    def view(self, since: int = 0, wait: float = 0) -> dict[str, Any]:
        """What changed after a version, waiting for something to change if nothing has.

        Everything, if the version is unknown.
        """
        with self.changed:
            full = not self._first_version <= since <= self._version
            if full:
                ids = list(self._entries)
            else:
                self.changed.wait_for(
                    lambda: self._version > since or self.closed, wait
                )
                ids = [i for i, version in self._changed_in.items() if version > since]
            present = [i for i in ids if i in self._entries]
            repos = {entry.thread["repo"] for entry in self._entries.values()}
            return {
                "version": self._version,
                "full": full,
                "threads": [self._entries[i].thread for i in present],
                "removed": [i for i in ids if i not in self._entries],
                "states": self._describe(present),
                "replies": {i: _describe_reply(r) for i, r in self.replies.items()},
                "rules": self.rules,
                "layout": self.layout,
                "avatars": self.avatars,
                "status": {
                    "login": self.login,
                    "synced_at": self.synced_at,
                    "syncing": self.syncing,
                    "loading": self.loading,
                    "warning": self.warning,
                    "notice": self.notice,
                    "repos": sorted(repos | set(self.rules["repos"]), key=str.lower),
                },
            }

    def _describe(self, ids: list[str]) -> dict[str, State]:
        entries = {i: self._entries[i] for i in ids}
        return {
            i: sync.describe(e.state, e.known, e.thread) for i, e in entries.items()
        }

    def act(self, action: str, seen: dict[str, str], until: str = "") -> dict[str, Any]:
        """Apply an action to threads, given as {id: the version that was on screen}."""
        if action not in get_args(Action):
            raise ValueError("unknown action")
        if action == "snooze":
            until = _checked_time(until)
        with self.changed:
            for thread_id, version in seen.items():
                entry = self._entries.get(thread_id)
                if (
                    not entry
                    or not isinstance(version, str)
                    or version > entry.thread["version"]
                ):
                    raise ValueError("unknown thread or version")
            before = {}
            for thread_id, version in seen.items():
                entry = self._entries[thread_id]
                done_there = bool(entry.known and entry.known.done)
                before[thread_id] = Undo(entry.state, done_there)
                entry.state = sync.apply_action(
                    entry.state,
                    cast(Action, action),
                    entry.thread,
                    version,
                    utc_now(),
                    until,
                )
                entry.known = _allow_retry(entry.known)
            token = next(self._undo_tokens)
            self._undo[token] = before
            while len(self._undo) > MAX_UNDO:
                self._undo.popitem(last=False)
            self.save(*seen)
            return {"undo": token, "states": self._describe(list(seen))}

    def undo(self, token: int) -> dict[str, Any]:
        with self.changed:
            before = self._undo.pop(token, None)
            if before is None:
                raise ValueError("this can no longer be undone")
            present = [i for i in before if i in self._entries]
            for thread_id in present:
                entry, old = self._entries[thread_id], before[thread_id]
                entry.state = old.state
                if entry.known and entry.known.done and not old.was_done_on_github:
                    # Already sent, and GitHub can't take it back: keep it in the inbox
                    # here.
                    entry.state = sync.bring_back(old.state, utc_now())
            self.save(*present)
            return {"states": self._describe(present)}

    def reply(self, thread_id: str) -> dict[str, Any]:
        """The reply to a thread, and the version it is from.

        With the version, the page can tell an older answer from a newer one.
        """
        with self.changed:
            reply = self.replies.get(thread_id)
            return {
                "version": self._version,
                "reply": _describe_reply(reply) if reply else None,
            }

    def earlier(self, thread_id: str) -> list[Event]:
        """The comments and reviews that a thread leaves out, oldest first."""
        return self._store.get("earlier", thread_id) or []

    def set_rules(self, patch: dict[str, Any]) -> None:
        """Merge {"defaults": {kind: level}, "repos": {repo: {kind: level}}} in."""
        defaults, repos = patch.get("defaults", {}), patch.get("repos", {})
        for levels in [defaults, *repos.values()]:
            if not all(
                isinstance(kind, str) and level in LEVELS
                for kind, level in levels.items()
            ):
                raise ValueError("unknown rule")
        with self.changed:
            self.rules["defaults"].update(defaults)
            for repo, levels in repos.items():
                self.rules["repos"].setdefault(repo, {}).update(levels)
            self._store.write(("config", "rules", self.rules))
            self.touch()

    def set_layout(self, patch: dict[str, float]) -> None:
        for name, size in patch.items():
            number = isinstance(size, int | float) and not isinstance(size, bool)
            if name not in LAYOUT or not number or not math.isfinite(size) or size < 0:
                raise ValueError("unknown layout")
        with self.changed:
            self.layout.update(patch)
            self._store.write(("config", "layout", self.layout))
            self.touch()

    # ---- for the engine ----

    def entry(self, thread_id: str) -> Entry | None:
        return self._entries.get(thread_id)

    def entries(self) -> list[Entry]:
        with self.changed:
            return list(self._entries.values())

    def add(self, entry: Entry) -> None:
        self._entries[entry.thread["id"]] = entry

    def remove(self, *thread_ids: str) -> None:
        with self.changed:
            for thread_id in thread_ids:
                self._entries.pop(thread_id, None)
            self._store.write(
                *[(kind, i, None) for i in thread_ids for kind in ("thread", "earlier")]
            )
            self.touch(*thread_ids)

    def save(self, *thread_ids: str) -> None:
        with self.changed:
            docs = [("thread", i, self._entries[i].to_json()) for i in thread_ids]
            self._store.write(*docs)
            self.touch(*thread_ids)

    def save_details(
        self, thread_id: str, thread: Thread, earlier: list[Event]
    ) -> None:
        """Save a thread as it was just fetched, with the comments that it leaves out.

        Those stay on disk until the page asks for them, so that they don't weigh on
        every start and every update of the page.
        """
        with self.changed:
            entry = self._entries[thread_id]
            entry.thread, entry.fetched = thread, time.time()
            self._store.write(
                ("thread", thread_id, entry.to_json()),
                ("earlier", thread_id, earlier or None),
            )
            self.touch(thread_id)

    def save_reply(self, thread_id: str, reply: Reply | None) -> None:
        with self.changed:
            if reply:
                self.replies[thread_id] = reply
            else:
                self.replies.pop(thread_id, None)
            self._store.write(("reply", thread_id, asdict(reply) if reply else None))
            self.touch()

    def save_config(self, **values: Any) -> None:
        with self.changed:
            for name, value in values.items():
                setattr(self, name, value)
            self._store.write(
                *[("config", name, value) for name, value in values.items()]
            )
            self.touch()

    def touch(self, *thread_ids: str) -> None:
        """Give the page something to fetch: these threads, or just the status."""
        with self.changed:
            self._version += 1
            for thread_id in thread_ids:
                self._changed_in[thread_id] = self._version
            self.changed.notify_all()

    def set_status(self, **values: Any) -> None:
        with self.changed:
            if any(getattr(self, name) != value for name, value in values.items()):
                for name, value in values.items():
                    setattr(self, name, value)
                self.touch()


def _describe_reply(reply: Reply) -> ReplyView:
    return {
        "text": reply.text,
        "next": reply.next,
        "move": reply.move,
        "stage": reply.stage,
        "problem": reply.problem,
    }


def _allow_retry(known: Known | None) -> Known | None:
    """A new click deserves a new attempt at what GitHub refused before."""
    return replace(known, refused=()) if known else None


def _checked_time(text: str) -> str:
    try:
        parse_time(text)
    except (ValueError, TypeError, AttributeError):
        raise ValueError("unknown time") from None
    return text
