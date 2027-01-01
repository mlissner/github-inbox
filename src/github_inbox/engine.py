"""Keeps the inbox and GitHub in step.

One thread syncs and sends changes, so those never overlap. Another sends replies, which
is replies.py's job, and a few others fetch thread details. Network requests are made
without holding the inbox's lock.
"""

import itertools
import queue
import threading
import time
import traceback
from dataclasses import replace
from typing import Any

from . import people, sync
from .feed import ACTIVITY_DAYS, ThreadBuilder, outline
from .github import GitHub, GitHubError, find_token
from .inbox import Entry, Inbox
from .model import Event, Move, Notification, SavedState, shift, utc_now
from .reactions import Found, Reacting
from .replies import Replies
from .store import Store
from .sync import Change

# How long an action waits before it is sent, so that Undo can stop it. The page offers
# that for 5 seconds. The rest is for a click at the last moment to get here.
UNDO_SECONDS = 5.5
FULL_SYNC_SECONDS = 300  # between full syncs while GitHub reports no changes
RETRY_SECONDS = 60
STALE_SECONDS = 300  # opening a thread fetches its details again after this long
IMAGE_SECONDS = 60  # and this long when an image in it could not be loaded
MUTE_CHECK_SECONDS = 12 * 3600
MUTE_CHECKS_PER_SYNC = 40
RESERVED_REQUESTS = 300  # per hour, left for everything else that uses this login
WORKERS = 4
STOP_SECONDS = 10  # how long closing waits for requests that are under way

LOGIN_EXPIRED = (
    "GitHub no longer accepts this login."
    " Run “gh auth login” in a terminal, then sync again."
)
SYNC_FAILED = "Something went wrong while syncing. The terminal has the details."
FEW_REQUESTS_LEFT = (
    "Most of GitHub’s hourly request limit is used, so some details will load later."
)


class UnknownRepository(Exception):
    """No thread in the inbox is from it."""


class Engine:
    def __init__(self, github: GitHub, store: Store) -> None:
        self.github = github
        self.inbox = Inbox(store)
        self.replies = Replies(github, self.inbox, self._changed_there)
        self._people = people.People(github)
        self._reacting = Reacting(github, self.inbox)
        self._send_at: dict[str, float] = {}  # thread id: when to send its changes
        self._sync_asked = False
        self._stopping = False
        self._jobs: queue.PriorityQueue[tuple[tuple[int, float], str]] = (
            queue.PriorityQueue()
        )
        self._queued: dict[
            str, tuple[int, float]
        ] = {}  # thread id: its place in the queue
        self._places = itertools.count()
        self._threads: list[threading.Thread] = []

    # ---- what the page asks for ----

    def view(self, since: int = 0, wait: float = 0) -> dict[str, Any]:
        return self.inbox.view(since, wait)

    def act(
        self, action: str, threads: dict[str, str], until: str = ""
    ) -> dict[str, Any]:
        with self.inbox.changed:
            answer = self.inbox.act(action, threads, until)
            self._send_later(threads)
            return answer

    def undo(self, token: int) -> dict[str, Any]:
        with self.inbox.changed:
            answer = self.inbox.undo(token)
            self._send_later(answer["states"])
            return answer

    def save_draft(
        self, thread_id: str, text: str, is_next: bool = False
    ) -> dict[str, Any]:
        self.replies.save_draft(thread_id, text, is_next)
        return self.inbox.reply(thread_id)

    def send_reply(self, thread_id: str, text: str, move: Move) -> dict[str, Any]:
        self.replies.send_at(time.time() + UNDO_SECONDS, thread_id, text, move)
        return self.inbox.reply(thread_id)

    def take_back_reply(self, thread_id: str) -> dict[str, Any]:
        undone = self.replies.take_back(thread_id)
        return {**self.inbox.reply(thread_id), "undone": undone}

    def people(self, repo: str) -> people.Suggestions:
        """Who can be mentioned in one of the inbox's repositories."""
        if all(entry.thread["repo"] != repo for entry in self.inbox.entries()):
            raise UnknownRepository(repo)
        return {"people": self._people.of(repo)}

    def reactions(self, thread_id: str, node_ids: list[str]) -> Found:
        """Who reacted to some of a thread's texts. This asks GitHub."""
        return self._reacting.to(thread_id, node_ids)

    def react(self, thread_id: str, node_id: str, content: str, on: bool) -> Found:
        """Add or take back a reaction on GitHub, and get what is there now."""
        return self._reacting.react(thread_id, node_id, content, on)

    def set_rules(self, patch: dict[str, Any]) -> None:
        self.inbox.set_rules(patch)

    def set_layout(self, patch: dict[str, float]) -> None:
        self.inbox.set_layout(patch)

    def sync_now(self) -> None:
        with self.inbox.changed:
            self._sync_asked = True
            self.inbox.changed.notify_all()

    def refresh(self, thread_id: str, images: bool = False) -> None:
        """A thread was opened: fetch its details again if they may be out of date.

        Or, with `images`, the address of an image in it no longer works. The details
        have new addresses, for all of its images.
        """
        with self.inbox.changed:
            entry = self.inbox.entry(thread_id)
            if not entry or self._queued.get(thread_id, (1, 0))[0] == 0:
                return  # it is gone, or being fetched already
            if time.time() - entry.fetched > (
                IMAGE_SECONDS if images else STALE_SECONDS
            ):
                self._enqueue(thread_id, first=True)

    def earlier(self, thread_id: str) -> dict[str, list[Event]]:
        """The comments that a thread leaves out. They are here: no request is made."""
        return {"events": self.inbox.earlier(thread_id)}

    def waiting(self) -> bool:
        """Whether a change is still to be sent, so that Undo could stop it."""
        with self.inbox.changed:
            return bool(self._send_at) or self.replies.waiting()

    # ---- running ----

    def run(self) -> None:
        workers = [self._fetch_details] * WORKERS
        for target in [self._loop, self.replies.run, *workers]:
            thread = threading.Thread(target=target, daemon=True)
            self._threads.append(thread)
            thread.start()

    def stop(self) -> None:
        """Stop, after sending what still waits. Raises GitHubError if that fails."""
        with self.inbox.changed:
            self._stopping = self.inbox.closed = True
            self.inbox.changed.notify_all()
        for _ in range(WORKERS):
            self._jobs.put(
                ((-1, 0), "")
            )  # wakes a worker that waits for something to do
        deadline = time.time() + STOP_SECONDS
        for thread in self._threads:
            thread.join(max(0, deadline - time.time()))
        self.replies.send_due(everything=True)
        self.send_changes(everything=True)

    def _loop(self) -> None:
        next_full = next_poll = 0.0
        while not self._stopping:
            try:
                self.wake_snoozed()
                self.send_changes()
                now = time.time()
                asked, self._sync_asked = self._sync_asked, False
                due = asked or now >= next_full
                if due or (now >= next_poll and self.github.notifications_changed()):
                    next_full = (
                        now + FULL_SYNC_SECONDS
                    )  # even if it fails, not to flood GitHub
                    self.sync()
            except GitHubError as error:
                self._report(error)
            except Exception:
                traceback.print_exc()
                self.inbox.set_status(warning=SYNC_FAILED)
            if time.time() >= next_poll:
                next_poll = time.time() + self.github.poll_interval
            self._rest(min(next_poll, next_full))

    def _rest(self, until: float) -> None:
        """Wait for the next thing to do, or for the page to ask for something."""
        with self.inbox.changed:
            while not self._stopping and not self._sync_asked:
                wait = min([until, *self._send_at.values()]) - time.time()
                if wait <= 0:
                    return
                self.inbox.changed.wait(wait)

    def _report(self, error: GitHubError) -> None:
        if error.status != 401:
            self.inbox.set_status(warning=str(error))
            return
        token = find_token()
        if (
            token and token != self.github.token
        ):  # signed in again since the app started
            self.github.token = token
            self.sync_now()
        else:
            self.inbox.set_status(warning=LOGIN_EXPIRED)

    # ---- from GitHub ----

    def sync(self) -> None:
        """Read GitHub's list of notifications and fold it into the inbox."""
        self.inbox.set_status(syncing=True)
        try:
            if not self.inbox.login:
                self.inbox.save_config(login=self.github.me())
            since = shift(utc_now(), days=-ACTIVITY_DAYS)
            notes = self.github.notifications(since)
            with self.inbox.changed:
                for note in notes:
                    self._merge(note)
                self._remove_old({note.thread_id for note in notes}, since)
            self._check_mutes()
            self.inbox.save_config(synced_at=utc_now())
            self.inbox.set_status(warning="")
        finally:
            self.inbox.set_status(syncing=False)

    def _merge(self, note: Notification) -> None:
        entry = self.inbox.entry(note.thread_id)
        if not entry:
            entry = Entry(note, outline(note, loading=True), SavedState())
            self.inbox.add(entry)
            is_new = True
        else:
            is_new = False
        old = (entry.note, entry.state, entry.known)
        entry.state, entry.known = sync.merge(
            entry.state, entry.known, note, time.time()
        )
        entry.note = note
        if entry.thread["loading"] and entry.thread["version"] < note.updated_at:
            entry.thread = outline(note, loading=True)
        # Done threads get their details only when opened, which saves most of the
        # requests.
        if not note.done and (
            not entry.fetched or entry.thread["version"] < note.updated_at
        ):
            self._enqueue(note.thread_id)
        if is_new or old != (entry.note, entry.state, entry.known):
            self.inbox.save(note.thread_id)
        self._send_if_needed(note.thread_id)

    def _remove_old(self, listed: set[str], since: str) -> None:
        gone = [
            entry.thread["id"]
            for entry in self.inbox.entries()
            if entry.thread["id"] not in listed
            and not entry.held
            and entry.thread["id"] not in self.inbox.replies
            and entry.note.updated_at < since
        ]
        if gone:
            self.inbox.remove(*gone)

    def _check_mutes(self) -> None:
        """GitHub's list doesn't tell whether I unsubscribed there, so ask, in turns."""
        due = [
            entry
            for entry in self.inbox.entries()
            if entry.known
            and time.time() - entry.known.mute_checked > MUTE_CHECK_SECONDS
            and (not entry.known.done or entry.state.unsubscribed_at)
        ]
        due.sort(key=lambda entry: entry.note.updated_at, reverse=True)
        for entry in due[:MUTE_CHECKS_PER_SYNC]:
            try:
                muted = self.github.is_muted(entry.note.id)
            except GitHubError as error:
                if error.temporary:
                    raise
                muted = None
            with self.inbox.changed:
                thread_id = entry.thread["id"]
                if entry.known and self.inbox.entry(thread_id) is entry:
                    merged = sync.merge_muted(
                        entry.state, entry.known, muted, time.time()
                    )
                    entry.state, entry.known = merged
                    self.inbox.save(thread_id)
                    self._send_if_needed(thread_id)

    def wake_snoozed(self) -> None:
        now = utc_now()
        with self.inbox.changed:
            for entry in self.inbox.entries():
                if entry.state.snoozed_until and entry.state.snoozed_until <= now:
                    entry.state = sync.bring_back(
                        entry.state, entry.state.snoozed_until
                    )
                    self.inbox.save(entry.thread["id"])

    # ---- to GitHub ----

    def _send_later(self, thread_ids: Any) -> None:
        for thread_id in thread_ids:
            self._send_at[thread_id] = time.time() + UNDO_SECONDS
        self.inbox.changed.notify_all()

    def _send_if_needed(self, thread_id: str) -> None:
        entry = self.inbox.entry(thread_id)
        if entry and entry.known and sync.changes_to_send(entry.state, entry.known):
            self._send_at.setdefault(thread_id, time.time())

    def send_changes(self, everything: bool = False) -> None:
        """Send the changes whose time to undo them has passed."""
        with self.inbox.changed:
            now = time.time()
            due = [i for i, at in self._send_at.items() if everything or at <= now]
        for thread_id in due:
            with self.inbox.changed:
                self._send_at.pop(thread_id, None)
                entry = self.inbox.entry(thread_id)
                if not entry or not entry.known:
                    continue
                changes = sync.changes_to_send(entry.state, entry.known)
            for change in changes:
                self._send(entry, change)

    def _send(self, entry: Entry, change: Change) -> None:
        assert entry.known
        thread_id, note_id, version = (
            entry.thread["id"],
            entry.note.id,
            entry.known.version,
        )
        try:
            if (
                change in ("done", "read")
                and self.github.notification_version(note_id) > version
            ):
                self.sync_now()  # activity that hasn't been shown here: don't hide it
                return
            match change:
                case "done":
                    self.github.mark_done(note_id)
                case "read":
                    self.github.mark_read(note_id)
                case "mute" | "unmute":
                    self.github.set_muted(note_id, change == "mute")
        except GitHubError as error:
            if error.temporary:
                with self.inbox.changed:
                    self._send_at.setdefault(thread_id, time.time() + RETRY_SECONDS)
                raise
            title = entry.thread["title"][:60]
            text = (
                f"GitHub refused a change to “{title}”. It was only made here. {error}"
            )
            self.inbox.set_status(warning=text)
            with self.inbox.changed:
                entry.known = replace(
                    entry.known, refused=(*entry.known.refused, change)
                )
                self.inbox.save(thread_id)
            return
        with self.inbox.changed:
            entry.known = sync.after_sending(entry.known, change, time.time())
            self.inbox.save(thread_id)

    # ---- details ----

    def _enqueue(self, thread_id: str, first: bool = False) -> None:
        if thread_id in self._queued and not first:
            return
        number = next(self._places)
        place = (0, -number) if first else (1, number)
        self._queued[thread_id] = place
        self._jobs.put((place, thread_id))
        self.inbox.set_status(loading=len(self._queued))

    def _changed_there(self, thread_id: str) -> None:
        with self.inbox.changed:
            self._enqueue(thread_id, first=True)

    def _fetch_details(self) -> None:
        while not self._stopping:
            place, thread_id = self._jobs.get()
            with self.inbox.changed:
                if self._queued.get(thread_id) != place:
                    continue  # it was moved to the front, and done there
            try:
                self.fetch_thread(thread_id, asked_for=place[0] == 0)
            except GitHubError as error:
                self._report(error)  # the next sync tries again
            except Exception:
                traceback.print_exc()
            with self.inbox.changed:
                if self._queued.get(thread_id) == place:
                    del self._queued[thread_id]
                self.inbox.set_status(loading=len(self._queued))

    def fetch_thread(self, thread_id: str, asked_for: bool = True) -> None:
        entry = self.inbox.entry(thread_id)
        if not entry:
            return
        remaining = self.github.remaining
        if not asked_for and remaining is not None and remaining < RESERVED_REQUESTS:
            raise GitHubError(429, FEW_REQUESTS_LEFT)
        # Ask for the version first: the details then hold everything up to it, or more.
        note = replace(entry.note, updated_at=self._current_version(entry.note))
        builder = ThreadBuilder(self.github, self.inbox.login)
        snoozed_at = entry.state.snoozed_at
        since = shift(snoozed_at, days=-ACTIVITY_DAYS) if snoozed_at else ""
        earlier: list[Event] = []
        try:
            thread = builder.build(note, since)
            earlier = builder.earlier
        except GitHubError:
            raise
        except Exception:  # an answer we can't read must not hide the notification
            traceback.print_exc()
            thread = outline(note)
        with self.inbox.changed:
            if self.inbox.entry(thread_id) is not entry:
                return
            new_faces = {
                login: url
                for login, url in builder.avatars.items()
                if self.inbox.avatars.get(login) != url
            }
            if new_faces:
                self.inbox.save_config(avatars={**self.inbox.avatars, **new_faces})
            self.inbox.save_details(thread_id, thread, earlier)

    def _current_version(self, note: Notification) -> str:
        try:
            return max(note.updated_at, self.github.notification_version(note.id))
        except GitHubError as error:
            if error.temporary:
                raise
            return note.updated_at
