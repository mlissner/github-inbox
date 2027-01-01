"""A small client for the parts of GitHub's API that the inbox uses."""

import http.client
import json
import os
import subprocess
import time
import urllib.error
import urllib.request
from email.message import Message
from email.utils import parsedate_to_datetime
from typing import Any, get_args, override
from urllib.parse import urlsplit

from .model import (
    Mentionable,
    Notification,
    ReactionContent,
    ReactionGroup,
    Reactions,
    iso,
    utc_now,
)
from .programs import find_program

API = os.environ.get("GITHUB_INBOX_API", "https://api.github.com")
ATTEMPTS = 3
# Adds "body_html" to each "body": the text as GitHub shows it.
WITH_HTML = {"Accept": "application/vnd.github.full+json"}
MAX_PEOPLE_PAGES = 5  # of 100 people, for the suggestions in one repository
PEOPLE = """
query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    isPrivate
    mentionableUsers(first: 100, after: $after) {
      nodes { login name avatarUrl(size: 64) }
      pageInfo { hasNextPage endCursor }
    }
  }
}
"""
MAX_TEXTS = 50  # whose reactions one request asks for
REACTIONS = """
fragment reactions on Reactable {
  viewerCanReact
  reactionGroups {
    content
    viewerHasReacted
    reactors(first: 20) {
      totalCount
      nodes { ... on Actor { login } }
    }
  }
}
"""
FIND_REACTIONS = "query($ids: [ID!]!) { nodes(ids: $ids) { ...reactions } }" + REACTIONS
REACT = (
    """
mutation($id: ID!, $content: ReactionContent!) {
  %s(input: {subjectId: $id, content: $content}) { subject { ...reactions } }
}
"""
    + REACTIONS
)


class GitHubError(Exception):
    """A request that failed. Status 0 means that GitHub could not be reached."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status

    @property
    def temporary(self) -> bool:
        """Whether the same request may work later."""
        return self.unanswered or self.status in (401, 429)

    @property
    def unanswered(self) -> bool:
        """Whether GitHub may have done what was asked, although it didn't say so."""
        return self.status == 0 or self.status >= 500


class _SameHostRedirects(urllib.request.HTTPRedirectHandler):
    """urllib sends the token along wherever a redirect points, so stay on the API."""

    @override
    def redirect_request(
        self,
        req: urllib.request.Request,
        fp: Any,
        code: int,
        msg: str,
        headers: http.client.HTTPMessage,
        newurl: str,
    ) -> urllib.request.Request | None:
        if not newurl.startswith(API + "/"):
            raise GitHubError(502, "GitHub redirected a request to another site.")
        if req.get_method() != "GET":
            # urllib would send a GET instead, and its answer would look like success.
            raise GitHubError(code, "GitHub says that this has moved.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def find_token() -> str | None:
    """GITHUB_INBOX_TOKEN if it is set, otherwise the login of the `gh` tool."""
    if token := os.environ.get("GITHUB_INBOX_TOKEN", "").strip():
        return token
    gh = find_program("gh")
    if not gh:
        return None
    # Without the host, gh could answer with the token of an enterprise server.
    command = [gh, "auth", "token", "--hostname", "github.com"]
    try:
        result = subprocess.run(command, capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return result.stdout.strip() or None


def _check_api(address: str) -> None:
    """The token goes to this address, so it must be encrypted or on this computer."""
    url = urlsplit(address)
    if url.scheme != "https" and url.hostname not in ("127.0.0.1", "localhost"):
        raise ValueError("GITHUB_INBOX_API must start with https://")


def _message(answer: Any) -> str:
    """What GitHub says went wrong. The reason can be in a list beside the message."""
    if not isinstance(answer, dict):
        return ""
    errors = answer.get("errors")
    reasons = [
        str(error["message"])
        for error in (errors if isinstance(errors, list) else [])
        if isinstance(error, dict) and error.get("message")
    ]
    message = str(answer.get("message") or "")
    return ": ".join([message, *reasons] if message else reasons)


class GitHub:
    def __init__(self, token: str) -> None:
        _check_api(API)
        self.token = token
        self.remaining: int | None = None  # requests left this hour
        self.poll_interval = 60  # seconds GitHub asks to wait between polls
        self._blocked_until = 0.0
        self._last_modified = ""
        self._opener = urllib.request.build_opener(_SameHostRedirects)

    # ---- requests ----

    def get(self, path: str, html: bool = False) -> Any:
        return self._request("GET", path, headers=WITH_HTML if html else None)[0]

    def get_all(
        self,
        path: str,
        page_size: int = 100,
        max_pages: int = 20,
        html: bool = False,
    ) -> list[Any]:
        """Every page of a list."""
        found: list[Any] = []
        separator = "&" if "?" in path else "?"
        for page in range(1, max_pages + 1):
            query = f"per_page={page_size}&page={page}"
            batch = self.get(f"{path}{separator}{query}", html)
            found += batch
            if len(batch) < page_size:
                break
        return found

    def _request(
        self,
        method: str,
        path: str,
        body: Any = None,
        headers: dict[str, str] | None = None,
    ) -> tuple[Any, Message]:
        """Send a request. Only reads are repeated after a failure."""
        if time.time() < self._blocked_until:
            raise GitHubError(
                429, "GitHub’s request limit is used up. Syncing resumes by itself."
            )
        if not path.startswith("/") and not path.startswith(API + "/"):
            raise ValueError(f"not a GitHub API address: {path}")
        request = urllib.request.Request(
            path if path.startswith(API + "/") else API + path,
            method=method,
            data=None if body is None else json.dumps(body).encode(),
            headers={
                "Authorization": f"Bearer {self.token}",
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
                "User-Agent": "github-inbox",
                **(headers or {}),
            },
        )
        attempts = ATTEMPTS if method == "GET" else 1
        for attempt in range(1, attempts + 1):
            try:
                with self._opener.open(request, timeout=30) as response:
                    self._note_limit(response.headers)
                    text = response.read()
                    return (json.loads(text) if text else None), response.headers
            except urllib.error.HTTPError as error:
                failure = self._failure(error)
            except (OSError, http.client.HTTPException) as error:
                reason = getattr(error, "reason", error)
                failure = GitHubError(0, f"GitHub could not be reached ({reason}).")
            except ValueError:
                failure = GitHubError(502, "GitHub’s answer could not be read.")
            if attempt == attempts or not failure.unanswered:
                raise failure
            time.sleep(attempt)
        raise AssertionError("unreachable")

    def _note_limit(self, headers: Message) -> None:
        if headers.get("X-RateLimit-Resource", "core") != "core":
            return  # GraphQL has a limit of its own
        left = headers.get("X-RateLimit-Remaining", "")
        if left.isdigit():
            self.remaining = int(left)

    def _failure(self, error: urllib.error.HTTPError) -> GitHubError:
        self._note_limit(error.headers)
        try:
            message = _message(json.loads(error.read()))
        except (OSError, http.client.HTTPException, ValueError):
            message = ""
        retry_after = error.headers.get("Retry-After", "")
        used_up = error.headers.get("X-RateLimit-Remaining") == "0"
        limited = retry_after or used_up or "rate limit" in message.lower()
        if error.code in (403, 429) and limited:
            reset = error.headers.get("X-RateLimit-Reset", "")
            if retry_after.isdigit():
                self._blocked_until = time.time() + int(retry_after)
            elif used_up and reset.isdigit():
                self._blocked_until = float(reset)
            else:
                self._blocked_until = time.time() + 60
            text = "GitHub’s request limit is used up. Syncing resumes by itself."
            return GitHubError(429, text)
        return GitHubError(
            error.code, f"GitHub answered {error.code}: {message or error.reason}"
        )

    # ---- reading notifications ----

    def me(self) -> str:
        return str(self.get("/user")["login"])

    def notifications(self, since: str) -> list[Notification]:
        """Everything since a time, in the inbox or done.

        The inbox is read last. A thread that moves between the two requests then counts
        as being in the inbox, where it can't be missed.
        """
        found: dict[str, Notification] = {}
        for done in (True, False):
            path = f"/notifications?all=true&is_done={str(done).lower()}&since={since}"
            for raw in self.get_all(path, page_size=50, max_pages=60):
                found[raw["id"]] = Notification.from_api(raw, done)
        return list(found.values())

    def notifications_changed(self) -> bool:
        """Whether anything changed since the last call. A "no" is free of charge."""
        headers = (
            {"If-Modified-Since": self._last_modified} if self._last_modified else {}
        )
        try:
            _, answer = self._request(
                "GET", "/notifications?all=true&per_page=50", headers=headers
            )
        except GitHubError as error:
            if error.status == 304:
                return False
            raise
        self._last_modified = answer.get("Last-Modified", "")
        interval = answer.get("X-Poll-Interval", "")
        self.poll_interval = max(60, int(interval)) if interval.isdigit() else 60
        return True

    def notification_version(self, notification_id: str) -> str:
        return str(self.get(f"/notifications/threads/{notification_id}")["updated_at"])

    def is_muted(self, notification_id: str) -> bool | None:
        """None when GitHub keeps no subscription for this thread."""
        try:
            found = self.get(f"/notifications/threads/{notification_id}/subscription")
        except GitHubError as error:
            if error.status == 404:
                return None
            raise
        return bool(found["ignored"] or not found["subscribed"])

    # ---- reading who can be mentioned ----

    def mentionable_people(self, repo: str) -> tuple[list[Mentionable], bool]:
        """The people GitHub would suggest, and whether the repository is private.

        Only GraphQL has this list, and it has names, which REST gives one by one. In a
        repository with very many people, this is only the first of them.
        """
        owner, name = repo.split("/")
        found: list[Mentionable] = []
        private, after = False, None
        for _ in range(MAX_PEOPLE_PAGES):
            variables = {"owner": owner, "name": name, "after": after}
            repository = self._graphql(PEOPLE, variables, "repository")
            private, people = repository["isPrivate"], repository["mentionableUsers"]
            found += [
                {
                    "handle": user["login"],
                    "name": user["name"] or "",
                    "avatar": user["avatarUrl"],
                    "team": False,
                }
                for user in people["nodes"]
                if user
            ]
            after = people["pageInfo"]["endCursor"]
            if not people["pageInfo"]["hasNextPage"]:
                break
        return found, private

    def mentionable_teams(self, repo: str, private: bool) -> list[Mentionable]:
        """The organization's teams that you can see.

        In a private repository, only those with access to it, as GitHub notifies no
        others.
        """
        owner = repo.split("/")[0]
        path = f"/repos/{repo}/teams" if private else f"/orgs/{owner}/teams"
        return [
            {
                "handle": f"{owner}/{team['slug']}",
                "name": team["name"],
                "avatar": "",
                "team": True,
            }
            for team in self.get_all(path)
        ]

    # ---- reactions: only GraphQL has them for reviews, and for many texts at once ----

    def reactions(self, node_ids: list[str], me: str) -> dict[str, Reactions]:
        """The reactions to these texts. One that is gone is left out."""
        found: dict[str, Reactions] = {}
        for start in range(0, len(node_ids), MAX_TEXTS):
            ids = node_ids[start : start + MAX_TEXTS]
            # In the order of the ids, with null for what is gone.
            nodes = self._graphql(FIND_REACTIONS, {"ids": ids}, "nodes")
            for node_id, node in zip(ids, nodes, strict=True):
                if node:
                    found[node_id] = _reactions(node, me)
        return found

    def react(self, node_id: str, content: str, on: bool, me: str) -> Reactions:
        """Add or take back a reaction. The answer has everyone's."""
        if content not in get_args(ReactionContent):
            raise ValueError("unknown reaction")
        change = "addReaction" if on else "removeReaction"
        variables = {"id": node_id, "content": content}
        subject = self._graphql(REACT % change, variables, change)["subject"]
        if not subject:
            raise GitHubError(502, "GitHub didn’t confirm the reaction.")
        return _reactions(subject, me)

    def _graphql(self, query: str, variables: dict[str, Any], field: str) -> Any:
        """One field of the answer. GraphQL reports errors with status 200."""
        body = {"query": query, "variables": variables}
        answer = self._request("POST", "/graphql", body)[0]
        found = (answer.get("data") or {}).get(field)
        if not found:
            reason = _message(answer) or "it gave no answer"
            raise GitHubError(403, f"GitHub refused: {reason}")
        return found

    # ---- changing notifications ----

    def mark_read(self, notification_id: str) -> None:
        self._request("PATCH", f"/notifications/threads/{notification_id}")

    def mark_done(self, notification_id: str) -> None:
        self._request("DELETE", f"/notifications/threads/{notification_id}")

    def set_muted(self, notification_id: str, muted: bool) -> None:
        """Deleting the subscription would not quiet a thread in a watched repository.

        Ignoring it does, until I comment or someone mentions me.
        """
        path = f"/notifications/threads/{notification_id}/subscription"
        self._request("PUT", path, {"ignored": muted})

    # ---- changing issues and pull requests: other people see these ----

    def time_at(self, repo: str, number: int) -> str:
        """The time on GitHub's clock, from a look at an issue or pull request."""
        _, headers = self._request("GET", _issue(repo, number))
        try:
            return iso(parsedate_to_datetime(headers.get("Date", "")))
        except ValueError:
            return utc_now()

    def comment(self, repo: str, number: int, text: str) -> Any:
        path = f"{_issue(repo, number)}/comments"
        return self._request("POST", path, {"body": text}, WITH_HTML)[0]

    def find_comment(
        self, repo: str, number: int, author: str, text: str, since: str
    ) -> Any | None:
        """A comment that someone made after a time, if it is there."""
        path = f"{_issue(repo, number)}/comments?since={since}"
        for comment in self.get_all(path, html=True):
            by = (comment.get("user") or {}).get("login", "")
            if (
                by.lower() == author.lower()
                and comment["created_at"] >= since  # GitHub goes by the last edit
                and (comment.get("body") or "").split() == text.split()
            ):
                return comment
        return None

    def set_state(self, repo: str, number: int, state: str, reason: str = "") -> Any:
        """Close or reopen. `reason` is for issues, which close for one."""
        body = {"state": state, **({"state_reason": reason} if reason else {})}
        return self._request("PATCH", _issue(repo, number), body)[0]


def _reactions(subject: Any, me: str) -> Reactions:
    groups: list[ReactionGroup] = []
    for group in subject.get("reactionGroups") or []:
        reactors = group["reactors"]
        if not reactors["totalCount"] or group["content"] not in get_args(
            ReactionContent
        ):
            continue
        logins = [who["login"] for who in reactors["nodes"] if who and "login" in who]
        groups.append(
            {
                "content": group["content"],
                "count": reactors["totalCount"],
                "mine": group["viewerHasReacted"],
                "people": [who for who in logins if who.lower() != me.lower()],
            }
        )
    return {"allowed": subject["viewerCanReact"], "groups": groups}


def _issue(repo: str, number: int) -> str:
    """Pull requests have this address too."""
    return f"/repos/{repo}/issues/{number}"
