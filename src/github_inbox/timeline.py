"""Turns GitHub's timeline of a thread into the events that the inbox shows."""

import re
from collections.abc import Callable
from typing import Any

from .images import find_images
from .model import CodeComment, Event, make_event
from .references import find_references

# Accounts that act like bots but that GitHub lists as people.
BOTS = {
    "claassistant",
    "codecov-commenter",
    "sentry-io",
    "coderabbitai",
    "copilot",
    "freelawbot",
}
MAX_TEXT, MAX_BOT_TEXT = 12_000, 2_500
MAX_CODE_COMMENTS = 20
PLANNING = {
    "milestoned",
    "demilestoned",
    "added_to_project_v2",
    "project_v2_item_status_changed",
    "sub_issue_added",
    "parent_issue_added",
    "blocked_by_added",
    "blocking_added",
}
# GitHub's record of these names the person it happened to, not someone who did
# something.
PASSIVE = {"mentioned", "subscribed", "unsubscribed", "assigned", "unassigned"}

Raw = dict[str, Any]


def login_of(user: Raw | None) -> str:
    return str((user or {}).get("login") or "ghost")


def is_bot(user: Raw | None) -> bool:
    login = login_of(user)
    return (
        (user or {}).get("type") == "Bot"
        or login.endswith("[bot]")
        or login.lower() in BOTS
    )


def tidy(text: str | None, limit: int) -> str:
    """Comment text without hidden notes and extra blank lines, cut to a limit."""
    text = re.sub(r"<!--.*?-->", "", text or "", flags=re.S).replace("\r", "")
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    return text if len(text) <= limit else text[:limit].rstrip() + " …"


def find_mentions(text: str | None, me: str, org: str) -> tuple[bool, str]:
    """Whether a text mentions me, and the first of the organization's teams that it
    mentions.

    Code and quoted lines are left out, so that quoting a mention doesn't count as
    making one.
    """
    text = re.sub(r"```.*?```|`[^`]*`|<!--.*?-->", " ", text or "", flags=re.S)
    text = "\n".join(
        line for line in text.split("\n") if not line.lstrip().startswith(">")
    )
    mine = re.search(rf"(?<![\w/.-])@{re.escape(me)}(?![\w/-])", text, re.I)
    team = re.search(rf"(?<![\w/.-])@{re.escape(org)}/([\w-]+)", text, re.I)
    return bool(mine), team.group(1) if team else ""


class Timeline:
    """Collects the events of one thread. `events` holds them, oldest first."""

    def __init__(
        self, me: str, org: str, see: Callable[[Raw | None], str] = login_of
    ) -> None:
        self.me, self.org = me, org
        self.my_last_action_at = ""
        self._see = see  # called with every person who appears; returns their login
        self._events: list[Event] = []

    @property
    def events(self) -> list[Event]:
        events = sorted((e for e in self._events if e["at"]), key=lambda e: e["at"])
        if any(
            e["kind"] == "merged" for e in events
        ):  # GitHub also reports a merge as "closed"
            events = [e for e in events if e["kind"] != "closed"]
        return join_pushes(events)

    def read(self, issue: Raw, timeline: list[Raw], code_comments: list[Raw]) -> None:
        kind = "opened_pull" if "pull_request" in issue else "opened_issue"
        opened = self._add(kind, issue["user"], issue["created_at"])
        self._note_mentions(opened, [issue.get("body")])

        by_review: dict[int | None, list[Raw]] = {}
        for comment in code_comments:
            by_review.setdefault(comment.get("pull_request_review_id"), []).append(
                comment
            )
        for raw in timeline:
            if raw["event"] == "reviewed":
                self._review(raw, by_review.pop(raw["id"], []))
            else:
                self._read_one(raw, issue)
        for (
            comments
        ) in by_review.values():  # replies whose review the timeline left out
            last = comments[-1]
            event = self._add("review_comment", last["user"], last["created_at"])
            event["url"] = last["html_url"]
            self._attach_code(event, comments)

    # ---- one kind of event each ----

    def _read_one(self, raw: Raw, issue: Raw) -> None:
        name, who, at = (
            raw["event"],
            raw.get("actor") or raw.get("user"),
            raw.get("created_at", ""),
        )
        if name == "commented":
            event = self._add("comment", who, at, raw.get("body"), raw["html_url"])
            event["node_id"] = raw.get("node_id") or ""
            event["references"] = find_references(raw.get("body_html"))
            event["images"] = find_images(raw.get("body_html"))
            self._note_mentions(event, [raw.get("body")])
        elif name == "review_requested":
            self._review_request(raw, who, at)
        elif name == "assigned" and login_of(raw.get("assignee")) == self.me:
            self._add("assigned", raw.get("assigner") or who, at)
        elif name == "committed":
            self._commit(raw, issue)
        elif name in ("merged", "closed", "reopened"):
            self._add(name, who, at)
        elif name == "ready_for_review":
            self._add("ready", who, at)
        elif name == "renamed":
            change = raw["rename"]
            self._add("renamed", who, at, f"{change['from']} → {change['to']}")
        elif name in ("labeled", "unlabeled"):
            verb = "Added" if name == "labeled" else "Removed"
            self._add("labeled", who, at, f"{verb} {raw['label']['name']}")
        elif name == "cross-referenced":
            self._cross_reference(raw, who, at)
        elif name in PLANNING:
            self._add("planning", who, at)
        elif name not in PASSIVE and login_of(who) == self.me:
            self._i_acted(at)  # not worth showing, but it means I have seen the thread

    def _review(self, raw: Raw, comments: list[Raw]) -> None:
        at = raw.get("submitted_at")
        if not at:
            return  # a review I started and haven't sent
        verdicts = {"approved": "approved", "changes_requested": "changes_requested"}
        kind = verdicts.get(raw["state"].lower(), "review_comment")
        event = self._add(
            kind, raw.get("user"), at, raw.get("body"), raw.get("html_url", "")
        )
        event["node_id"] = raw.get("node_id") or ""
        event["references"] = find_references(raw.get("body_html"))
        event["images"] = find_images(raw.get("body_html"))
        self._attach_code(event, comments, [raw.get("body")])

    def _review_request(self, raw: Raw, who: Raw | None, at: str) -> None:
        if login_of(raw.get("requested_reviewer")) == self.me:
            self._add("review_requested", raw.get("review_requester") or who, at)
        elif team := raw.get("requested_team"):
            event = self._add("team_mention", who, at)
            event["team"], event["team_review"] = (
                team.get("slug") or team.get("name") or "",
                True,
            )

    def _commit(self, raw: Raw, issue: Raw) -> None:
        """A commit gives only a git name, which can't be matched to an account."""
        committer = raw.get("committer") or {}
        name = (
            (raw.get("author") or {}).get("name") or committer.get("name") or "Someone"
        )
        subject = (raw.get("message") or "").split("\n")[0][:120]
        at = committer.get("date") or issue["created_at"]
        event = make_event("commits", name, at, subject, raw.get("html_url", ""))
        event["commit_count"] = 1
        self._events.append(event)

    def _cross_reference(self, raw: Raw, who: Raw | None, at: str) -> None:
        source = (raw.get("source") or {}).get("issue")
        if source:
            repo = source.get("repository", {}).get("full_name", "").split("/")[-1]
            text = f"{repo}#{source['number']} {source['title']}"
            self._add("cross_reference", who, at, text, source.get("html_url", ""))

    # ---- shared ----

    def _add(
        self, kind: str, who: Raw | None, at: str, text: str | None = "", url: str = ""
    ) -> Event:
        bot = is_bot(who)
        event = make_event(kind, self._see(who), at, tidy(text, _limit(bot)), url)
        event["bot"] = bot
        self._events.append(event)
        if event["actor"] == self.me:
            self._i_acted(at)
        return event

    def _i_acted(self, at: str) -> None:
        self.my_last_action_at = max(self.my_last_action_at, at)

    def _note_mentions(self, event: Event, texts: list[str | None]) -> None:
        for text in texts:
            mine, team = find_mentions(text, self.me, self.org)
            event["mentions_me"] = event["mentions_me"] or mine
            event["team"] = event["team"] or team

    def _attach_code(
        self, event: Event, comments: list[Raw], texts: list[str | None] | None = None
    ) -> None:
        self._note_mentions(event, [*(texts or []), *(c.get("body") for c in comments)])
        limit = _limit(event["bot"])
        event["code_comment_count"] = len(comments)
        event["code_comments"] = [
            code_comment(c, limit) for c in comments[:MAX_CODE_COMMENTS]
        ]


def _limit(bot: bool) -> int:
    return MAX_BOT_TEXT if bot else MAX_TEXT


def code_comment(raw: Raw, limit: int) -> CodeComment:
    return {
        "path": raw["path"],
        "line": raw.get("line") or raw.get("original_line"),
        "text": tidy(raw.get("body"), limit),
        "node_id": raw.get("node_id") or "",
        "references": find_references(raw.get("body_html")),
        "images": find_images(raw.get("body_html")),
        "url": raw["html_url"],
        "diff": "\n".join((raw.get("diff_hunk") or "").split("\n")[-4:])[-500:],
    }


def join_pushes(events: list[Event]) -> list[Event]:
    """Commits in a row by one person become one event, with the last few subjects."""
    joined: list[Event] = []
    for event in events:
        last = joined[-1] if joined else None
        same_push = last and event["kind"] == last["kind"] == "commits"
        if last and same_push and last["actor"] == event["actor"]:
            subjects = [*last["text"].split("\n"), event["text"]][-5:]
            last["at"], last["url"] = event["at"], event["url"]
            last["text"] = "\n".join(subjects)
            last["commit_count"] += 1
        else:
            joined.append(event.copy())
    return joined
