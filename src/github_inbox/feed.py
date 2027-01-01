"""Builds the inbox's threads: a notification, plus what GitHub knows about it."""

import re
from typing import Any, Literal

from .github import GitHub, GitHubError
from .images import find_images
from .model import (
    Checks,
    Event,
    Notification,
    Pull,
    Relation,
    Thread,
    ThreadKind,
    describe_earlier,
    make_event,
    parse_time,
    shift,
)
from .references import find_references
from .timeline import Raw, Timeline, login_of, tidy

ACTIVITY_DAYS = 14  # how much activity a thread shows
MAX_EVENTS = 60
FAILED = ("failure", "timed_out", "startup_failure")
SPOKEN = ("comment", "approved", "changes_requested", "review_comment")

# What GitHub's reason for a notification says about the event behind it, and about me.
REASON_EVENTS = {
    "mention": "mention",
    "review_requested": "review_requested",
    "assign": "assigned",
    "team_mention": "team_mention",
    "security_alert": "security",
}
REASON_RELATIONS: dict[str, Relation] = {
    "author": "author",
    "assign": "assignee",
    "review_requested": "reviewer",
    "comment": "commented",
    "mention": "mentioned",
}


def outline(note: Notification, loading: bool = False) -> Thread:
    """All that the notification itself says.

    Shown until the details arrive, and for good when GitHub offers no details.
    """
    kind = REASON_EVENTS.get(note.reason, "other")
    by_person = kind in ("mention", "review_requested", "assigned", "team_mention")
    event = make_event(kind, "Someone" if by_person else "GitHub", note.updated_at)
    relation = REASON_RELATIONS.get(note.reason)
    kinds: dict[str, ThreadKind] = {
        "Issue": "issue",
        "PullRequest": "pull",
        "Release": "release",
    }
    return {
        "id": note.thread_id,
        "version": note.updated_at,
        "loading": loading,
        "repo": note.repo,
        "number": note.number,
        "kind": kinds.get(note.subject, "other"),
        "subject": re.sub(r"(?<=[a-z])(?=[A-Z])", " ", note.subject).lower(),
        "title": note.title,
        "url": note.web_url,
        "state": "",
        "author": "",
        "description": "",
        "node_id": "",
        "references": [],
        "images": [],
        "created_at": "",
        "updated_at": note.updated_at,
        "my_last_action_at": "",
        "relations": [relation] if relation else [],
        "labels": [],
        "assignees": [],
        "comment_count": 0,
        "events": [event],
        "omitted_events": 0,
        "earlier": describe_earlier([]),
        "pull": None,
    }


class ThreadBuilder:
    """Fetches the details of threads.

    `avatars` collects people's pictures. `earlier` has the comments and reviews that
    the last thread leaves out.
    """

    def __init__(self, github: GitHub, me: str) -> None:
        self.github, self.me = github, me
        self.avatars: dict[str, str] = {}
        self.earlier: list[Event] = []

    def build(self, note: Notification, since: str = "") -> Thread:
        """The full thread. `since` widens the window of activity for threads snoozed
        long ago.

        Raises GitHubError if trying again later may help. Otherwise an unreadable
        thread is reduced to its outline.
        """
        self.earlier = []
        try:
            if note.number is not None:
                return self._conversation(note, since)
            if note.subject == "CheckSuite":
                return self._failed_run(note)
            if note.subject in ("Release", "Commit") and note.api_url:
                return self._release_or_commit(note)
        except GitHubError as error:
            if error.temporary:
                raise
        return outline(note)

    def _see(self, user: Raw | None) -> str:
        if user and user.get("avatar_url"):
            self.avatars[login_of(user)] = user["avatar_url"]
        return login_of(user)

    # ---- issues and pull requests ----

    def _conversation(self, note: Notification, since: str) -> Thread:
        path = f"/repos/{note.repo}/issues/{note.number}"
        issue = self.github.get(path, html=True)
        is_pull = "pull_request" in issue
        pull_path = f"/repos/{note.repo}/pulls/{note.number}"
        code_comments: list[Raw] = []
        if is_pull:
            code_comments = self.github.get_all(f"{pull_path}/comments", html=True)
        timeline = Timeline(self.me, note.repo.split("/")[0], self._see)
        history = self.github.get_all(f"{path}/timeline", html=True)
        timeline.read(issue, history, code_comments)

        events, state = timeline.events, state_of(issue)
        window = shift(min(note.updated_at, issue["updated_at"]), days=-ACTIVITY_DAYS)
        recent = select_events(
            events, min(since or window, window), state in ("open", "draft")
        )
        shown, omitted = recent[-MAX_EVENTS:], recent[:-MAX_EVENTS]
        earlier = earlier_comments(events, shown)
        assignees = [self._see(user) for user in issue.get("assignees") or []]
        thread = outline(note)
        thread.update(
            {
                "kind": "pull" if is_pull else "issue",
                "title": issue["title"],
                "url": issue["html_url"],
                "state": state,
                "author": self._see(issue["user"]),
                "description": tidy(issue.get("body"), 8000),
                "node_id": issue.get("node_id") or "",
                "references": find_references(issue.get("body_html")),
                "images": find_images(issue.get("body_html")),
                "created_at": issue["created_at"],
                "updated_at": issue["updated_at"],
                "my_last_action_at": timeline.my_last_action_at,
                "labels": [label["name"] for label in issue.get("labels", [])],
                "assignees": assignees,
                "comment_count": issue.get("comments", 0),
                "events": shown,
                "omitted_events": sum(e["kind"] not in SPOKEN for e in omitted),
                "earlier": describe_earlier(earlier),
            }
        )
        thread["relations"] = relations_to(self.me, thread, events)
        if is_pull and state in ("open", "draft") and thread["relations"]:
            self._add_pull_details(thread, pull_path)
        self.earlier = earlier
        return thread

    def _add_pull_details(self, thread: Thread, path: str) -> None:
        """Size, reviewers and checks, for the pull requests that I have a part in."""
        raw = self.github.get(path)
        reviewers = [self._see(user) for user in raw["requested_reviewers"]]
        pull: Pull = {
            "review_requested": self.me in reviewers,
            "reviewers": reviewers,
            "conflicts": raw.get("mergeable_state") == "dirty",
            "additions": raw["additions"],
            "deletions": raw["deletions"],
            "files": raw["changed_files"],
            "checks": None,
        }
        thread["pull"] = pull
        commit = f"/repos/{thread['repo']}/commits/{raw['head']['sha']}"
        try:
            found = self.github.get(f"{commit}/check-runs?per_page=100")
        except GitHubError as error:
            if error.temporary:
                raise
            return  # a repository can keep its checks private
        pull["checks"] = summarize_checks(found["check_runs"])

    # ---- everything else ----

    def _failed_run(self, note: Notification) -> Thread:
        """Look for the run: GitHub only names its workflow and branch, in the title."""
        thread = outline(note)
        earliest = shift(note.updated_at, days=-1)
        path = f"/repos/{note.repo}/actions/runs?per_page=50&created=%3E%3D{earliest}"
        run = find_failed_run(self.github.get(path)["workflow_runs"], note)
        if not run:
            return thread
        jobs = self.github.get(
            f"/repos/{note.repo}/actions/runs/{run['id']}/jobs?per_page=50"
        )
        title = (run.get("display_title") or "")[:140]
        text = f"Run for “{title}”.\n\n{failed_jobs(jobs['jobs'])}"
        event = make_event(
            "run_failed", "GitHub Actions", note.updated_at, text, run["html_url"]
        )
        thread.update(
            {
                "kind": "run",
                "state": "failed",
                "url": run["html_url"],
                "relations": ["author"],
                "events": [event],
            }
        )
        return thread

    def _release_or_commit(self, note: Notification) -> Thread:
        raw, thread = self.github.get(note.api_url, html=True), outline(note)
        text = raw.get("body") or (raw.get("commit") or {}).get("message")
        event = thread["events"][0]
        event["text"], event["url"] = tidy(text, 8000), raw.get("html_url", "")
        event["references"] = find_references(raw.get("body_html"))
        event["images"] = find_images(raw.get("body_html"))
        if raw.get("author") and event["kind"] == "other":
            event["actor"] = thread["author"] = self._see(raw["author"])
        thread["url"] = raw.get("html_url") or thread["url"]
        return thread


# ---- the decisions, apart from any request ----


def state_of(issue: Raw) -> str:
    if (issue.get("pull_request") or {}).get("merged_at"):
        return "merged"
    if issue["state"] == "closed":
        return "not planned" if issue.get("state_reason") == "not_planned" else "closed"
    return "draft" if issue.get("draft") else "open"


def select_events(events: list[Event], since: str, is_open: bool) -> list[Event]:
    """The recent events, and the older ones that they need to make sense."""
    recent = [event for event in events if event["at"] >= since]
    if is_open:  # a request or an assignment still stands, however old it is
        for kind in ("review_requested", "assigned"):
            latest = next((e for e in reversed(events) if e["kind"] == kind), None)
            if latest and latest not in recent:
                recent.insert(0, latest)
    spoken = [e for e in events if e["kind"] in SPOKEN and e not in recent]
    context: list[Event] = [{**event, "context": True} for event in spoken[-1:]]
    return context + sorted(recent, key=lambda e: e["at"])


def earlier_comments(events: list[Event], shown: list[Event]) -> list[Event]:
    """Everything that was said and isn't shown, oldest first."""
    seen: list[Event] = [{**event, "context": False} for event in shown]
    return [e for e in events if e["kind"] in SPOKEN and e not in seen]


def relations_to(me: str, thread: Thread, events: list[Event]) -> list[Relation]:
    mine = {event["kind"] for event in events if event["actor"] == me}
    checks: list[tuple[Relation, bool]] = [
        ("author", thread["author"] == me),
        ("assignee", me in thread["assignees"]),
        ("reviewer", any(e["kind"] == "review_requested" for e in events)),
        ("reviewed", bool(mine & {"approved", "changes_requested", "review_comment"})),
        ("commented", "comment" in mine),
        ("mentioned", any(e["mentions_me"] and e["actor"] != me for e in events)),
    ]
    return [relation for relation, holds in checks if holds]


def summarize_checks(runs: list[Raw]) -> Checks | None:
    if not runs:
        return None
    failed = [run["name"] for run in runs if run["conclusion"] in FAILED]
    running = any(run["status"] != "completed" for run in runs)
    state: Literal["passing", "failing", "running"]
    state = "failing" if failed else "running" if running else "passing"
    return {"state": state, "failed": failed}


def find_failed_run(runs: list[Raw], note: Notification) -> Raw | None:
    """The failed run nearest in time whose workflow and branch are in the title."""

    def distance(run: Raw) -> float:
        gap = parse_time(run["updated_at"]) - parse_time(note.updated_at)
        return abs(gap.total_seconds())

    def fits(run: Raw) -> Any:
        name, branch = run.get("name"), run.get("head_branch")
        named = name and branch and note.title.startswith(name) and branch in note.title
        return named and run["conclusion"] in FAILED

    return min(filter(fits, runs), key=distance, default=None)


def failed_jobs(jobs: list[Raw]) -> str:
    lines = []
    for job in jobs:
        if job["conclusion"] in FAILED:
            steps = [
                s["name"]
                for s in job.get("steps") or []
                if s["conclusion"] == "failure"
            ]
            where = f" at “{steps[0]}”" if steps else ""
            lines.append(f"- **{job['name']}** failed{where}")
    return "\n".join(lines[:10])
