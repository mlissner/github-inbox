"""The data that the program keeps and hands to the page.

Times are ISO strings in UTC, like 2026-12-27T21:00:00Z, so they compare as text. An
empty string means "not set".
"""

import re
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any, Literal, NotRequired, TypedDict

ThreadKind = Literal["issue", "pull", "run", "release", "other"]
Relation = Literal[
    "author", "assignee", "reviewer", "reviewed", "commented", "mentioned"
]
Action = Literal[
    "done", "read", "unread", "snooze", "return", "unsubscribe", "subscribe"
]

# What a reply does besides commenting. Issues close for a reason, pull requests don't.
Move = Literal["", "completed", "not_planned", "close", "reopen"]


def iso(moment: datetime) -> str:
    return moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_time(text: str) -> datetime:
    return datetime.fromisoformat(text.replace("Z", "+00:00"))


def utc_now() -> str:
    return iso(datetime.now(UTC))


def shift(text: str, **delta: float) -> str:
    return iso(parse_time(text) + timedelta(**delta))


class Reference(TypedDict):
    """An issue, pull request or commit that GitHub found in a text."""

    text: str  # as GitHub shows it: #12, acme/atlas#12, or 7 characters of a hash
    url: str


class Image(TypedDict):
    """An image in a text, and where GitHub serves it."""

    source: str  # what the text shows, though an uploaded one has another address there
    address: str  # for an uploaded one, it works for a few minutes only


# What GitHub allows as a reaction, in its own order and by its own names.
ReactionContent = Literal[
    "THUMBS_UP",
    "THUMBS_DOWN",
    "LAUGH",
    "HOORAY",
    "CONFUSED",
    "HEART",
    "ROCKET",
    "EYES",
]


class ReactionGroup(TypedDict):
    """Everyone who reacted with one emoji."""

    content: ReactionContent
    count: int
    mine: bool  # whether you are one of them
    people: list[str]  # the first of the others


class Reactions(TypedDict):
    """The reactions to one text."""

    allowed: bool  # whether you may react, which a locked conversation can prevent
    groups: list[ReactionGroup]  # only emoji that someone used


class CodeComment(TypedDict):
    path: str
    line: int | None
    text: str
    # Not in what was saved before the app had these, here and below.
    node_id: NotRequired[str]  # GitHub's name for it, to ask for its reactions
    references: NotRequired[list[Reference]]
    images: NotRequired[list[Image]]
    url: str
    diff: str


class Event(TypedDict):
    """Something that happened in a thread."""

    kind: str
    actor: str
    at: str
    text: str
    node_id: NotRequired[str]  # empty if there is no text that can have reactions
    references: NotRequired[list[Reference]]
    images: NotRequired[list[Image]]
    url: str
    bot: bool
    mentions_me: bool
    team: str  # the team that was mentioned or asked to review
    team_review: bool
    code_comments: list[CodeComment]
    code_comment_count: int
    commit_count: int
    context: (
        bool  # an older comment, there to give context and never a reason to notify
    )


class Earlier(TypedDict):
    """The older comments and reviews that a thread leaves out.

    They are saved apart from the thread, and the page asks for them when you want them.
    """

    count: int
    bots: int  # how many of them are by bots
    last_at: str  # when the newest was written: they belong before anything later


class Checks(TypedDict):
    state: Literal["passing", "failing", "running"]
    failed: list[str]


class Pull(TypedDict):
    """What only pull requests have."""

    review_requested: bool
    reviewers: list[str]
    conflicts: bool
    additions: int
    deletions: int
    files: int
    checks: Checks | None


class Thread(TypedDict):
    """One row of the inbox: an issue, a pull request, or anything else."""

    id: str
    # The notification time these details cover. Actions name it to say what was seen.
    version: str
    loading: bool  # only the title and reason are known so far
    repo: str
    number: int | None
    kind: ThreadKind
    subject: str
    title: str
    url: str
    state: str
    author: str
    description: str
    node_id: NotRequired[str]  # of the issue or pull request, for its reactions
    references: NotRequired[list[Reference]]  # in the description
    images: NotRequired[list[Image]]  # in the description
    created_at: str
    updated_at: str
    my_last_action_at: str
    relations: list[Relation]
    labels: list[str]
    assignees: list[str]
    comment_count: int
    events: list[Event]
    omitted_events: int  # other recent events that are left out, only counted
    earlier: Earlier
    pull: Pull | None


class State(TypedDict):
    """What the page needs to know about where a thread belongs."""

    done_until: str
    read_until: str
    snoozed_until: str
    snoozed_at: str
    returned_at: str
    unsubscribed_at: str
    keep_unread: bool


class ReplyView(TypedDict):
    """What the page needs to know about a reply."""

    text: str
    next: str
    move: Move
    stage: Literal["draft", "waiting", "sending"]
    problem: str


class Mentionable(TypedDict):
    """A person or team that a comment can mention."""

    handle: str  # what follows the @: a login, or organization/team
    name: str
    avatar: str
    team: bool


class Rules(TypedDict):
    defaults: dict[str, str]
    repos: dict[str, dict[str, str]]


def make_event(kind: str, actor: str, at: str, text: str = "", url: str = "") -> Event:
    return {
        "kind": kind,
        "actor": actor,
        "at": at,
        "text": text,
        "node_id": "",
        "references": [],
        "images": [],
        "url": url,
        "bot": False,
        "mentions_me": False,
        "team": "",
        "team_review": False,
        "code_comments": [],
        "code_comment_count": 0,
        "commit_count": 0,
        "context": False,
    }


def describe_earlier(events: list[Event]) -> Earlier:
    return {
        "count": len(events),
        "bots": sum(event["bot"] for event in events),
        "last_at": max((event["at"] for event in events), default=""),
    }


def latest_event_at(thread: Thread) -> str:
    return max((event["at"] for event in thread["events"]), default="")


@dataclass(frozen=True)
class Notification:
    """One entry of GitHub's notification list."""

    id: str
    repo: str
    subject: str  # GitHub's type for it, such as "PullRequest"
    title: str
    api_url: str
    reason: str
    updated_at: str
    last_read_at: str
    unread: bool
    done: bool

    @classmethod
    def from_api(cls, raw: dict[str, Any], done: bool = False) -> "Notification":
        return cls(
            id=raw["id"],
            repo=raw["repository"]["full_name"],
            subject=raw["subject"]["type"],
            title=raw["subject"]["title"],
            api_url=raw["subject"].get("url") or "",
            reason=raw["reason"],
            updated_at=raw["updated_at"],
            last_read_at=raw.get("last_read_at") or "",
            unread=raw["unread"],
            done=done,
        )

    @property
    def number(self) -> int | None:
        tail = self.api_url.rsplit("/", 1)[-1]
        return (
            int(tail)
            if self.subject in ("Issue", "PullRequest") and tail.isdigit()
            else None
        )

    @property
    def thread_id(self) -> str:
        """Issues and pull requests go by number, the rest by notification."""
        tail = f"n{self.id}" if self.number is None else str(self.number)
        return f"{self.repo}#{tail}"

    @property
    def web_url(self) -> str:
        """The page a person would open."""
        repo, tail = f"https://github.com/{self.repo}", self.api_url.rsplit("/", 1)[-1]
        if self.number is not None:
            section = "issues" if self.subject == "Issue" else "pull"
            return f"{repo}/{section}/{self.number}"
        if self.subject == "Commit" and re.fullmatch(
            r"[0-9a-f]{40}|[0-9a-f]{64}", tail
        ):
            return f"{repo}/commit/{tail}"
        if "Alert" in self.subject:
            return f"{repo}/security"
        page = {
            "Discussion": "/discussions",
            "Release": "/releases",
            "CheckSuite": "/actions",
            "WorkflowRun": "/actions",
        }
        return repo + page.get(self.subject, "")


@dataclass(frozen=True)
class SavedState:
    """What the person did with a thread.

    Done and read each keep two times: the event time they reach, which decides what the
    page shows, and the notification version they reach, which decides what GitHub is
    told. Both come from what was on screen, so neither depends on this computer's
    clock.
    """

    done_at: str = ""
    done_version: str = ""
    read_at: str = ""
    read_version: str = ""
    snoozed_until: str = ""
    snoozed_at: str = ""
    returned_at: str = ""
    unsubscribed_at: str = ""
    keep_unread: bool = False


@dataclass(frozen=True)
class Known:
    """What GitHub was last known to say about a notification."""

    notification_id: str
    version: str
    unread: bool
    done: bool
    muted: bool | None = None  # None while GitHub keeps no subscription for the thread
    mute_checked: float = 0
    sent: float = 0  # when the last change was sent
    refused: tuple[str, ...] = field(default=())  # changes GitHub turned down


@dataclass(frozen=True)
class Reply:
    """What the person is saying in a thread, from the first letter until GitHub has it.

    It goes from draft to waiting (for Undo) to sending. Then it is deleted, or a draft
    again with the problem.
    """

    text: str = ""
    next: str = ""  # written while `text` was on its way, and not sent with it
    move: Move = ""
    stage: Literal["draft", "waiting", "sending"] = "draft"
    problem: str = ""  # why the last attempt failed
    # A comment that GitHub was asked to post but hasn't confirmed, and GitHub's time
    # just before that. It may be there, so look before sending anything again.
    tried_text: str = ""
    tried_at: str = ""
