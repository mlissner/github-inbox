"""A stand-in for GitHub's API with made-up people and repositories."""

import itertools
import json
import re
import threading
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, get_args, override
from urllib.parse import parse_qs, urlsplit

from github_inbox.model import ReactionContent

Raw = dict[str, Any]

ME = "sam-reader"
NODE_IDS = itertools.count(1)


def at(**ago: float) -> str:
    return (datetime.now(UTC) - timedelta(**ago)).strftime("%Y-%m-%dT%H:%M:%SZ")


def user(login: str) -> Raw:
    return {
        "login": login,
        "type": "Bot" if login.endswith("[bot]") else "User",
        "avatar_url": f"https://avatars.githubusercontent.com/{login}?v=4",
    }


class FakeGitHub:
    def __init__(self) -> None:
        self.notes: dict[str, Raw] = {}
        self.issues: dict[str, Raw] = {}
        self.timelines: dict[str, list[Raw]] = {}
        self.subs: dict[str, dict[str, bool]] = {}  # subscriptions
        self.writes: list[tuple[str, str, Any]] = []  # requests that change something
        self.moved: set[str] = set()  # paths that redirect to the Location header
        self.fail: int | None = None  # answer every request with this status
        self.headers: dict[str, str] = {}  # sent with every answer
        self.requests: list[dict[str, str]] = []  # the headers of every request
        self.refuse: set[str] = set()  # methods to refuse
        self.unconfirmed: set[str] = set()  # methods to obey, but answer with an error
        self.lost: set[str] = set()  # methods to answer with an error, and do nothing
        self.gets: list[str] = []
        self.people: dict[str, str] = {}  # names by login, for every repository
        self.teams: dict[str, dict[str, str]] = {}  # names by slug, by path
        self.asked_for_people = 0
        # Who reacted, by the node_id of a text and then by emoji, oldest first.
        self.reactions: dict[str, dict[str, list[str]]] = {}
        self.asked_for_reactions: list[list[str]] = []  # the node_ids of each request
        self.locked: set[str] = set()  # node_ids where you may not react
        self.gone: set[str] = set()  # node_ids of what was deleted
        fake = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            @override
            def log_message(self, format: str, *args: Any) -> None:
                pass

            def handle_any(self) -> None:
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                url = urlsplit(self.path)
                headers = {k.lower(): v for k, v in self.headers.items()}
                fake.requests.append(headers)
                status, out = fake.answer(
                    self.command,
                    url.path,
                    parse_qs(url.query),
                    json.loads(body) if body else None,
                )
                if self.command in fake.unconfirmed:
                    status, out = 502, {"message": "Bad Gateway"}
                if "full" not in headers.get("accept", ""):
                    out = without_html(out)
                data = b"" if status in (204, 205, 304) else json.dumps(out).encode()
                self.send_response(status)
                self.send_header("Content-Length", str(len(data)))
                for name, value in {
                    "X-RateLimit-Remaining": "4000",
                    **fake.headers,
                }.items():
                    self.send_header(name, value)
                self.end_headers()
                self.wfile.write(data)

            do_GET = do_PATCH = do_DELETE = do_PUT = do_POST = handle_any

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        serve = partial(self.server.serve_forever, poll_interval=0.02)
        threading.Thread(target=serve, daemon=True).start()

    def add(
        self,
        tid: str,
        repo: str,
        number: int,
        title: str,
        reason: str = "mention",
        updated: str | None = None,
        kind: str = "Issue",
        author: str = "ana-lopez",
        timeline: Sequence[Raw] = (),
        unread: bool = True,
        body: Any = "",
        **issue: Any,
    ) -> None:
        path = (
            f"/repos/{repo}/{'pulls' if kind == 'PullRequest' else 'issues'}/{number}"
        )
        updated = updated or at(minutes=5)
        page = "pull" if kind == "PullRequest" else "issues"
        self.notes[tid] = {
            "id": tid,
            "reason": reason,
            "unread": unread,
            "done": False,
            "updated_at": updated,
            "last_read_at": None,
            "subject": {"type": kind, "title": title, "url": self.url + path},
            "repository": {"full_name": repo},
        }
        self.issues[f"{repo}/{number}"] = {
            "number": number,
            "node_id": f"I_{number}",
            "title": title,
            "state": "open",
            "user": user(author),
            "created_at": at(days=3),
            "updated_at": updated,
            "body": body,
            "body_html": rendered(body),
            "html_url": f"https://github.com/{repo}/{page}/{number}",
            "labels": [],
            "assignees": [],
            "comments": len(timeline),
            **({"pull_request": {"merged_at": None}} if kind == "PullRequest" else {}),
            **issue,
        }
        self.timelines[f"{repo}/{number}"] = list(timeline)

    def comment(self, tid: str, who: str, text: str, when: str | None = None) -> None:
        """Someone comments: the timeline grows and the thread returns to the inbox."""
        n = self.notes[tid]
        number = n["subject"]["url"].rsplit("/", 1)[-1]
        when = when or at()
        self.timelines[f"{n['repository']['full_name']}/{number}"].append(
            said(who, text, when)
        )
        n.update(updated_at=when, unread=True, done=False)

    def stop(self) -> None:
        self.server.shutdown()
        self.server.server_close()

    def answer(
        self, method: str, path: str, query: dict[str, list[str]], body: Any
    ) -> tuple[int, Any]:
        if path in self.moved:
            return 301, {}
        if self.fail or method in self.refuse:
            return self.fail or 403, {"message": "refused"}
        if method in self.lost:
            return 502, {"message": "Bad Gateway"}
        if path == "/graphql":
            return 200, self.graphql(body["query"], body["variables"])
        if method != "GET":
            self.writes.append((method, path, body))
        else:
            self.gets.append(path)
        parts = path.strip("/").split("/")
        if parts[-1] == "teams":
            if path not in self.teams:
                return 404, {"message": "Not Found"}
            teams = self.teams[path].items()
            return 200, [{"slug": slug, "name": name} for slug, name in teams]
        if path == "/user":
            return 200, {"login": ME, "name": "Sam Reader"}
        if path == "/notifications":
            page, size = (
                int(query.get("page", ["1"])[0]),
                int(query.get("per_page", ["50"])[0]),
            )
            found = [
                n
                for n in self.notes.values()
                if n["updated_at"] >= query.get("since", [""])[0]
            ]
            if "is_done" in query:
                found = [
                    n for n in found if n["done"] == (query["is_done"][0] == "true")
                ]
            return 200, [{k: v for k, v in n.items() if k != "done"} for n in found][
                (page - 1) * size : page * size
            ]
        if parts[0] == "notifications":
            note = self.notes.get(parts[2])
            if not note:
                return 404, {"message": "Not Found"}
            if parts[-1] == "subscription":
                if method == "PUT":
                    self.subs[parts[2]] = {
                        "ignored": body["ignored"],
                        "subscribed": not body["ignored"],
                    }
                return (
                    (200, self.subs[parts[2]])
                    if parts[2] in self.subs
                    else (404, {"message": "Not Found"})
                )
            if method == "PATCH":
                note.update(unread=False, last_read_at=at())
                return 205, None
            if method == "DELETE":
                note.update(unread=False, done=True)
                return 204, None
            return 200, note
        if parts[0] == "repos":
            repo, rest = "/".join(parts[1:3]), parts[3:]
            if rest[0] == "commits" and rest[-1] == "check-runs":
                return 200, {
                    "check_runs": [
                        {
                            "name": "tests",
                            "status": "completed",
                            "conclusion": "success",
                        }
                    ]
                }
            if rest[:2] == ["actions", "runs"]:
                if rest[-1] == "jobs":
                    return 200, {
                        "jobs": [
                            {
                                "name": "unit",
                                "conclusion": "failure",
                                "steps": [
                                    {"name": "Run tests", "conclusion": "failure"}
                                ],
                            }
                        ]
                    }
                return 200, {
                    "workflow_runs": [
                        {
                            "id": 9,
                            "name": "CI",
                            "conclusion": "failure",
                            "head_branch": "main",
                            "updated_at": at(minutes=30),
                            "display_title": "Add maps",
                            "html_url": f"https://github.com/{repo}/actions/runs/9",
                        }
                    ]
                }
            if rest[0] == "releases":
                return 200, {
                    "body": "Faster tiles. See #12.",
                    "body_html": rendered("Faster tiles. See #12."),
                    "html_url": f"https://github.com/{repo}/releases/tag/v2",
                    "author": user("ana-lopez"),
                }
            issue = self.issues.get(f"{repo}/{rest[1]}")
            if not issue:
                return 404, {"message": "Not Found"}
            if rest[-1] == "timeline":
                return 200, self.timelines[f"{repo}/{rest[1]}"] if query.get(
                    "page", ["1"]
                ) == ["1"] else []
            if rest[0] == "issues" and rest[-1] == "comments":
                return self.comments(f"{repo}/{rest[1]}", method, query, body)
            if rest[-1] == "comments":
                return 200, []
            if rest[0] == "pulls":
                return 200, {
                    "additions": 10,
                    "deletions": 2,
                    "changed_files": 3,
                    "requested_reviewers": [user(ME)],
                    "mergeable_state": "clean",
                    "head": {"sha": "f" * 40},
                }
            if method == "PATCH":
                return self.set_state(f"{repo}/{rest[1]}", body)
            return 200, issue
        return 404, {"message": "Not Found"}

    def graphql(self, query: str, variables: Raw) -> Raw:
        if "mentionableUsers" in query:
            return self.mentionable(variables)
        if "ids" in variables:
            ids = variables["ids"]
            self.asked_for_reactions.append(ids)
            return {"data": {"nodes": [self.reactable(i) for i in ids]}}
        change = "addReaction" if "addReaction(" in query else "removeReaction"
        node_id, content = variables["id"], variables["content"]
        self.writes.append((change, node_id, content))
        if node_id in self.gone | self.locked:
            problem = {"type": "FORBIDDEN", "message": "It is locked or gone."}
            return {"data": {change: None}, "errors": [problem]}
        who = self.reactions.setdefault(node_id, {}).setdefault(content, [])
        if change == "addReaction" and ME not in who:
            who.append(ME)
        if change == "removeReaction" and ME in who:
            who.remove(ME)
        return {"data": {change: {"subject": self.reactable(node_id)}}}

    def reactable(self, node_id: str) -> Raw | None:
        """Every emoji is there, also those that nobody used, as on GitHub."""
        if node_id in self.gone:
            return None
        found = self.reactions.get(node_id, {})
        groups = [
            {
                "content": content,
                "viewerHasReacted": ME in found.get(content, []),
                "reactors": {
                    "totalCount": len(found.get(content, [])),
                    "nodes": [{"login": w} for w in found.get(content, [])[:20]],
                },
            }
            for content in get_args(ReactionContent)
        ]
        return {"viewerCanReact": node_id not in self.locked, "reactionGroups": groups}

    def mentionable(self, variables: Raw) -> Raw:
        """GraphQL's answer to who can be mentioned in a repository."""
        self.asked_for_people += 1
        repo = f"{variables['owner']}/{variables['name']}"
        notes = self.notes.values()
        if all(note["repository"]["full_name"] != repo for note in notes):
            problem = {"type": "NOT_FOUND", "message": "Could not resolve it."}
            return {"data": {"repository": None}, "errors": [problem]}
        start = int(variables["after"] or 0)
        end = start + 100
        nodes = [
            {
                "login": login,
                "name": name or None,
                "avatarUrl": user(login)["avatar_url"],
            }
            for login, name in list(self.people.items())[start:end]
        ]
        more = end < len(self.people)
        users = {
            "nodes": nodes,
            "pageInfo": {"hasNextPage": more, "endCursor": str(end)},
        }
        private = f"/repos/{repo}/teams" in self.teams
        return {
            "data": {"repository": {"isPrivate": private, "mentionableUsers": users}}
        }

    def comments(
        self, key: str, method: str, query: dict[str, list[str]], body: Any
    ) -> tuple[int, Any]:
        timeline = self.timelines[key]
        if method == "POST":
            timeline.append(said(ME, body["body"], at()))
            return 201, api_comment(timeline[-1])
        found = [
            api_comment(raw)
            for raw in timeline
            if raw["event"] == "commented"
            and raw["created_at"] >= query.get("since", [""])[0]
        ]
        return 200, found if query.get("page", ["1"]) == ["1"] else []

    def set_state(self, key: str, body: Any) -> tuple[int, Any]:
        issue, state = self.issues[key], body["state"]
        if state == "open" and (issue.get("pull_request") or {}).get("merged_at"):
            problem = {"message": "state cannot be changed. It was merged."}
            return 422, {"message": "Validation Failed", "errors": [problem]}
        if state != issue["state"]:
            closed = state == "closed"
            issue.update(
                state=state,
                state_reason=body.get("state_reason"),
                closed_at=at() if closed else None,
                updated_at=at(),
            )
            event = "closed" if closed else "reopened"
            self.timelines[key].append(
                {"event": event, "actor": user(ME), "created_at": at()}
            )
        return 200, issue


def without_html(answer: Any) -> Any:
    """GitHub renders texts only when asked to."""
    if isinstance(answer, list):
        return [without_html(one) for one in answer]
    if isinstance(answer, dict):
        return {k: v for k, v in answer.items() if k != "body_html"}
    return answer


def rendered(text: Any) -> str:
    """A text as GitHub renders it, here with only its links to issues."""
    link = (
        r'<a class="issue-link" href="https://github.com/acme/atlas/issues/\1">#\1</a>'
    )
    return re.sub(r"#(\d+)", link, str(text or ""))


def api_comment(raw: Raw) -> Raw:
    """A comment as its own endpoint has it, from the one in a timeline."""
    return {**{k: v for k, v in raw.items() if k != "event"}, "user": raw["actor"]}


def said(who: str, text: str, when: str) -> Raw:
    return {
        "event": "commented",
        "node_id": f"IC_{next(NODE_IDS)}",
        "actor": user(who),
        "created_at": when,
        "body": text,
        "body_html": rendered(text),
        "html_url": "https://github.com/acme/atlas/issues/1#issuecomment-1",
    }


def sample(gh: "FakeGitHub") -> None:
    """A small inbox with one of each kind."""
    gh.add(
        "1",
        "acme/atlas",
        1,
        "Map labels overlap at low zoom",
        timeline=[
            said(
                "ben-okafor",
                f"@{ME} could you check this on your screen?",
                at(minutes=10),
            )
        ],
        body="Labels collide below zoom 4.",
    )
    gh.add(
        "2",
        "acme/atlas",
        2,
        "Cache tiles on disk",
        "review_requested",
        kind="PullRequest",
        author="ben-okafor",
        body="Keeps tiles between runs.",
        timeline=[
            {
                "event": "review_requested",
                "actor": user("ben-okafor"),
                "review_requester": user("ben-okafor"),
                "requested_reviewer": user(ME),
                "created_at": at(hours=2),
            }
        ],
        updated=at(hours=2),
    )
    gh.add(
        "3",
        "acme/compass",
        7,
        "Compass drifts near the poles",
        "author",
        author=ME,
        updated=at(days=1),
        timeline=[
            said(
                "ana-lopez",
                "I can reproduce it.\n\n- one\n- two"
                " <script>alert(1)</script><img src=x onerror=alert(2)>",
                at(days=1),
            )
        ],
    )
    gh.notes["4"] = {
        "id": "4",
        "reason": "subscribed",
        "unread": True,
        "done": False,
        "updated_at": at(hours=5),
        "last_read_at": None,
        "subject": {
            "type": "Release",
            "title": "v2.0",
            "url": gh.url + "/repos/acme/atlas/releases/5",
        },
        "repository": {"full_name": "acme/atlas"},
    }
    gh.notes["5"] = {
        "id": "5",
        "reason": "ci_activity",
        "unread": True,
        "done": False,
        "updated_at": at(minutes=30),
        "last_read_at": None,
        "subject": {
            "type": "CheckSuite",
            "title": "CI workflow run failed for main branch",
            "url": None,
        },
        "repository": {"full_name": "acme/atlas"},
    }
    gh.notes["6"] = {
        "id": "6",
        "reason": "subscribed",
        "unread": False,
        "done": False,
        "updated_at": at(hours=9),
        "last_read_at": at(hours=8),
        "subject": {
            "type": "Discussion",
            "title": "Which projection next?",
            "url": None,
        },
        "repository": {"full_name": "acme/compass"},
    }
