"""Comments, closing and reopening: the changes that other people see.

They are sent more carefully than Done and the like. A comment that is posted twice, or
hours late, can't be taken back, so nothing here is repeated without the person asking:
what couldn't be sent becomes a draft again and says why.

GitHub can also post a comment and fail to say so, for example when the connection
drops. Each attempt is therefore written down before it starts, and the next one first
looks for the comment on GitHub. See docs/how-it-works.md.
"""

import time
import traceback
from collections.abc import Callable
from dataclasses import replace
from typing import Any, get_args

from .feed import state_of
from .github import GitHub, GitHubError
from .images import find_images
from .inbox import Entry, Inbox
from .model import Event, Move, Reply, Thread, make_event, shift
from .references import find_references
from .timeline import MAX_TEXT, tidy

MAX_LENGTH = 65_536  # characters that GitHub takes in a comment
CLOCK_SLACK = 5  # seconds that GitHub's own clocks may differ
MOVES: dict[str, tuple[Move, ...]] = {
    "issue": ("", "completed", "not_planned", "reopen"),
    "pull": ("", "close", "reopen"),
}
EARLIER_VERSION = (
    "An earlier version of this comment did reach GitHub."
    " Send this one too if you still want to."
)


class Unsent(Exception):
    """Nothing was sent, for a reason that isn't an error."""


class Unconfirmed(Exception):
    """GitHub was asked, but whether it did it isn't known."""


class Replies:
    """Drafts, and sending them. `changed_there` hears which threads changed."""

    def __init__(
        self, github: GitHub, inbox: Inbox, changed_there: Callable[[str], None]
    ) -> None:
        self.github, self.inbox = github, inbox
        self._changed_there = changed_there
        self._due: dict[str, float] = {}  # thread id: when to send its reply
        for thread_id, reply in list(inbox.replies.items()):
            if reply.stage != "draft":  # the app stopped too early
                self._back_to_draft(thread_id, self._interrupted(thread_id, reply))

    # ---- what the page asks for ----

    def save_draft(self, thread_id: str, text: str, is_next: bool = False) -> None:
        """Keep a text to go on with later. Without text, the draft is deleted.

        `is_next`: it was written after the reply was sent, so it doesn't replace that
        one. This holds even if the reply has come back since, as the page may not know.
        """
        with self.inbox.changed:
            self._check(thread_id, text)
            reply = self.inbox.replies.get(thread_id, Reply())
            if is_next:
                new = replace(reply, next=text)
            elif reply.stage != "draft":
                return
            else:
                new = replace(reply, text=text, next="") if text else Reply()
            if new != reply:
                self.inbox.save_reply(thread_id, None if new == Reply() else new)

    def send_at(self, at: float, thread_id: str, text: str, move: Move) -> None:
        with self.inbox.changed:
            thread = self._check(thread_id, text)
            if move not in get_args(Move) or move not in MOVES[thread["kind"]]:
                raise ValueError("unknown move")
            text = text if text.strip() else ""
            if not text and not move:
                raise ValueError("nothing to send")
            reply = self.inbox.replies.get(thread_id, Reply())
            if reply.stage == "waiting" and move and not (reply.move or text):
                text = reply.text  # a comment, and then the button to close
            elif reply.stage != "draft":
                return  # asked twice
            else:
                reply = replace(reply, next="", problem="")
            reply = replace(reply, text=text, move=move, stage="waiting")
            self._due[thread_id] = at
            self.inbox.save_reply(thread_id, reply)

    def take_back(self, thread_id: str) -> bool:
        """Make a reply a draft again, unless it is too late for that."""
        with self.inbox.changed:
            reply = self.inbox.replies.get(thread_id)
            if not reply or reply.stage != "waiting":
                return False
            self._due.pop(thread_id, None)
            self._back_to_draft(thread_id)
            return True

    def _check(self, thread_id: str, text: str) -> Thread:
        entry = self.inbox.entry(thread_id)
        if (
            not entry
            or entry.thread["number"] is None
            or entry.thread["kind"] not in MOVES
        ):
            raise ValueError("no such issue or pull request")
        if not isinstance(text, str) or len(text) > MAX_LENGTH:
            raise ValueError("the text is too long")
        return entry.thread

    # ---- sending ----

    def run(self) -> None:
        """Send each reply when it is due, until the inbox is closed."""
        while not self.inbox.closed:
            self.send_due()
            with self.inbox.changed:
                wait = min(self._due.values(), default=None)
                if not self.inbox.closed:
                    self.inbox.changed.wait(
                        None if wait is None else max(0, wait - time.time())
                    )

    def waiting(self) -> bool:
        """Whether a reply is waiting or on its way, so that stopping would cut in."""
        with self.inbox.changed:
            replies = self.inbox.replies.values()
            return any(reply.stage != "draft" for reply in replies)

    def send_due(self, everything: bool = False) -> None:
        with self.inbox.changed:
            now = time.time()
            due = [i for i, at in self._due.items() if everything or at <= now]
        for thread_id in due:
            self._send(thread_id)

    def _send(self, thread_id: str) -> None:
        with self.inbox.changed:
            entry, reply = (
                self.inbox.entry(thread_id),
                self.inbox.replies.get(thread_id),
            )
            if self._due.pop(thread_id, None) is None or not entry or not reply:
                return  # taken back a moment ago
            reply = replace(reply, stage="sending")
            self.inbox.save_reply(thread_id, reply)
        commented = False
        try:
            if reply.text:
                self._comment(entry, reply)
                commented = True
            if reply.move:
                self._move(entry, reply.move)
            with self.inbox.changed:
                left = Reply(next=self.inbox.replies[thread_id].next)
                self.inbox.save_reply(thread_id, left if left.next else None)
        except Exception as error:
            if not isinstance(error, GitHubError | Unsent | Unconfirmed):
                traceback.print_exc()
            unknown = bool(self.inbox.replies[thread_id].tried_at)
            problem = _explain(error, entry.thread, reply, commented, unknown)
            self._back_to_draft(thread_id, problem)
        with self.inbox.changed:
            self._changed_there(thread_id)

    def _comment(self, entry: Entry, reply: Reply) -> None:
        thread_id, comment = entry.thread["id"], None
        if reply.tried_at:
            comment = self._find(entry, reply)
            if comment and reply.text.split() != reply.tried_text.split():
                self._save(thread_id, tried_text="", tried_at="")
                raise Unsent(EARLIER_VERSION)
        if not comment:
            comment = self._post(entry, reply.text)
        text = tidy(comment.get("body"), MAX_TEXT)
        at, url = comment["created_at"], comment["html_url"]
        event = make_event("comment", self.inbox.login, at, text, url)
        event["node_id"] = comment.get("node_id") or ""
        event["references"] = find_references(comment.get("body_html"))
        event["images"] = find_images(comment.get("body_html"))
        with self.inbox.changed:
            # Before anything else can fail: what was posted must not be sent again.
            self._save(thread_id, text="", tried_text="", tried_at="")
            self._show(entry, event)

    def _post(self, entry: Entry, text: str) -> Any:
        repo, number = _address(entry)
        # This also finds out whether GitHub can be reached, while failing is harmless.
        at = shift(self.github.time_at(repo, number), seconds=-CLOCK_SLACK)
        reply = self._save(entry.thread["id"], tried_text=text, tried_at=at)
        try:
            return self.github.comment(repo, number, text)
        except GitHubError as error:
            if not error.unanswered:
                self._save(entry.thread["id"], tried_text="", tried_at="")
                raise
            try:
                comment = self._find(entry, reply)
            except GitHubError:
                comment = None
            if not comment:
                raise Unconfirmed from error
            return comment

    def _find(self, entry: Entry, reply: Reply) -> Any | None:
        repo, number = _address(entry)
        return self.github.find_comment(
            repo, number, self.inbox.login, reply.tried_text, reply.tried_at
        )

    def _move(self, entry: Entry, move: Move) -> None:
        """Close or reopen. Doing this twice changes nothing on GitHub."""
        repo, number = _address(entry)
        state = "open" if move == "reopen" else "closed"
        reason = move if move in ("completed", "not_planned") else ""
        try:
            issue = self.github.set_state(repo, number, state, reason)
        except GitHubError as error:
            if error.unanswered:
                raise Unconfirmed from error
            raise
        kind = "reopened" if move == "reopen" else "closed"
        at = issue.get("closed_at") or issue["updated_at"]
        event = make_event(kind, self.inbox.login, at, url=issue["html_url"])
        with self.inbox.changed:
            self._save(entry.thread["id"], move="")
            entry.thread["state"] = state_of(issue)
            if move != "reopen":
                # It is dealt with: no snooze or review request keeps it in the inbox.
                entry.thread["pull"] = None
                entry.state = replace(
                    entry.state,
                    snoozed_until="",
                    snoozed_at="",
                    returned_at="",
                    keep_unread=False,
                )
            self._show(entry, event)

    def _show(self, entry: Entry, event: Event) -> None:
        """Add what was done to the thread, until its details are fetched again."""
        thread = entry.thread
        thread["events"] = [*thread["events"], event]
        thread["my_last_action_at"] = max(thread["my_last_action_at"], event["at"])
        self.inbox.save(thread["id"])

    # ---- keeping ----

    def _save(self, thread_id: str, **changes: Any) -> Reply:
        with self.inbox.changed:
            reply = replace(self.inbox.replies[thread_id], **changes)
            self.inbox.save_reply(thread_id, reply)
            return reply

    def _back_to_draft(self, thread_id: str, problem: str = "") -> None:
        with self.inbox.changed:
            reply = self._save(thread_id, stage="draft", move="", problem=problem)
            if not (reply.text or reply.next or problem):
                self.inbox.save_reply(thread_id, None)

    # ---- in words ----

    def problems(self) -> list[str]:
        """The replies that didn't arrive, for the terminal when the app stops."""
        found: list[str] = []
        for thread_id, reply in self.inbox.replies.items():
            entry = self.inbox.entry(thread_id)
            problem = reply.problem
            if reply.stage != "draft":
                problem = self._interrupted(thread_id, reply)
            if entry and problem:
                found.append(f"“{entry.thread['title'][:60]}”: {problem}")
        return found

    def _interrupted(self, thread_id: str, reply: Reply) -> str:
        entry = self.inbox.entry(thread_id)
        thing = _thing(entry.thread) if entry else "thread"
        if reply.stage == "sending" and (reply.tried_at or not reply.text):
            return _unconfirmed(thing, reply.move, bool(reply.text))
        why = "The app stopped before this was sent."
        return f"{_missed(thing, reply.move, bool(reply.text))} {why}"


def _address(entry: Entry) -> tuple[str, int]:
    number = entry.thread["number"]
    assert number is not None  # checked before the reply was accepted
    return entry.thread["repo"], number


def _thing(thread: Thread) -> str:
    return "pull request" if thread["kind"] == "pull" else "issue"


def _explain(
    error: Exception, thread: Thread, reply: Reply, commented: bool, unknown: bool
) -> str:
    """What to tell the person. `unknown`: whether a comment may be there already."""
    if isinstance(error, Unsent):
        return str(error)
    thing, comment_left = _thing(thread), bool(reply.text) and not commented
    if isinstance(error, GitHubError) and not unknown:
        problem = f"{_missed(thing, reply.move, comment_left)} {_why(error, thread)}"
    else:
        problem = _unconfirmed(thing, reply.move, comment_left)
    return f"Your comment was posted. {problem}" if commented else problem


def _why(error: GitHubError, thread: Thread) -> str:
    match error.status:
        case 401:
            return (
                "GitHub no longer accepts this login. Run “gh auth login” in a"
                " terminal, wait a minute, then try again."
            )
        case 403 | 404:
            return f"You may not have permission for this in {thread['repo']}. {error}"
        case 429:
            return "GitHub’s request limit is used up, so try again later."
        case _:
            return str(error)


def _missed(thing: str, move: Move, with_comment: bool) -> str:
    done = "reopened" if move == "reopen" else "closed"
    if not with_comment:
        return f"The {thing} wasn’t {done}."
    also = f", and the {thing} wasn’t {done}" if move else ""
    return f"Your comment wasn’t posted{also}."


def _unconfirmed(thing: str, move: Move, with_comment: bool) -> str:
    if with_comment:
        return (
            "GitHub didn’t confirm your comment, so it may have been posted anyway."
            " If you send it again, the app looks for it first."
        )
    done = "reopened" if move == "reopen" else "closed"
    return (
        f"GitHub didn’t confirm that the {thing} was {done}. You can safely try again."
    )
