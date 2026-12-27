"""A small GitHub API client on the standard library."""

import json
import os
import re
import subprocess
import time
import urllib.error
import urllib.request

API = os.environ.get("GITHUB_INBOX_API", "https://api.github.com")


class GitHubError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status  # 0 when GitHub could not be reached

    @property
    def temporary(self):
        return self.status in (0, 401, 429) or self.status >= 500


def find_token():
    """GITHUB_INBOX_TOKEN if set, else the login of the `gh` command line tool."""
    if token := os.environ.get("GITHUB_INBOX_TOKEN"):
        return token.strip()
    try:
        found = subprocess.run(["gh", "auth", "token"], capture_output=True, text=True)
    except FileNotFoundError:
        return None
    return found.stdout.strip() or None


class GitHub:
    def __init__(self, token):
        self.token = token
        self.remaining = None
        self.blocked_until = 0
        self.last_modified = None
        self.poll_every = 60

    def call(self, method, path, body=None, since_last=False):
        if time.time() < self.blocked_until:
            raise GitHubError(429, "GitHub’s hourly request limit is used up. Syncing resumes when it resets.")
        request = urllib.request.Request(
            path if path.startswith(API) else API + path,
            method=method,
            data=None if body is None else json.dumps(body).encode(),
            headers={
                "Authorization": f"Bearer {self.token}",
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
                "User-Agent": "github-inbox",
            },
        )
        if since_last and self.last_modified:
            request.add_header("If-Modified-Since", self.last_modified)
        for attempt in range(3):
            try:
                with urllib.request.urlopen(request, timeout=30) as r:
                    self._note_limit(r.headers)
                    if since_last:
                        self.last_modified = r.headers.get("Last-Modified")
                        self.poll_every = max(60, int(r.headers.get("X-Poll-Interval") or 60))
                    text = r.read()
                    return json.loads(text) if text else None
            except urllib.error.HTTPError as e:
                self._note_limit(e.headers)
                if e.code in (403, 429) and (e.headers.get("Retry-After") or e.headers.get("X-RateLimit-Remaining") == "0"):
                    wait = int(e.headers.get("Retry-After") or 0)
                    self.blocked_until = time.time() + wait if wait else int(e.headers.get("X-RateLimit-Reset") or time.time() + 60)
                    raise GitHubError(429, "GitHub’s request limit is used up. Syncing resumes when it resets.") from None
                if e.code < 500 or attempt == 2 or method != "GET":
                    try:
                        message = json.loads(e.read()).get("message", "")
                    except ValueError:
                        message = ""
                    raise GitHubError(e.code, f"GitHub answered {e.code} {message}".strip()) from None
            except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
                if attempt == 2 or method != "GET":
                    raise GitHubError(0, f"GitHub could not be reached ({getattr(e, 'reason', e)}).") from None
            time.sleep(1 + attempt)

    def _note_limit(self, headers):
        if (left := headers.get("X-RateLimit-Remaining")) and left.isdigit():
            self.remaining = int(left)

    def get(self, path):
        return self.call("GET", path)

    def changed(self):
        """Whether the inbox changed since the last time this was asked. Unchanged answers don't use up the request limit."""
        try:
            self.call("GET", "/notifications?all=true&per_page=50", since_last=True)
        except GitHubError as e:
            if e.status == 304:
                return False
            raise
        return True

    def pages(self, path, size=100, limit=20):
        out = []
        for n in range(1, limit + 1):
            got = self.get(f"{path}{'&' if '?' in path else '?'}per_page={size}&page={n}")
            out += got
            if len(got) < size:
                break
        return out

    # ---- notifications ----

    def me(self):
        user = self.get("/user")
        return {"login": user["login"], "names": [n for n in (user.get("name"), user["login"]) if n]}

    def notifications(self, since):
        """Every notification since a time, each marked done or not."""
        out = {}
        for done in (True, False):  # inbox last: a thread that moves back between the two calls counts as in the inbox
            for n in self.pages(f"/notifications?all=true&is_done={str(done).lower()}&since={since}", size=50, limit=60):
                out[n["id"]] = {**n, "done": done}
        return list(out.values())

    def thread(self, tid):
        return self.get(f"/notifications/threads/{tid}")

    def mark_read(self, tid):
        self.call("PATCH", f"/notifications/threads/{tid}")

    def mark_done(self, tid):
        self.call("DELETE", f"/notifications/threads/{tid}")

    def mute(self, tid, off):
        # Deleting the subscription would not quiet a thread in a watched repository.
        # Ignoring does, until I comment or someone mentions me.
        self.call("PUT", f"/notifications/threads/{tid}/subscription", {"ignored": off})

    def muted(self, tid):
        """True or False, or None when GitHub keeps no subscription for this thread."""
        try:
            sub = self.get(f"/notifications/threads/{tid}/subscription")
        except GitHubError as e:
            if e.status == 404:
                return None
            raise
        return sub["ignored"] or not sub["subscribed"]


def web_url(note):
    """The page a person would open for a notification."""
    repo = f"https://github.com/{note['repository']['full_name']}"
    kind, tail = note["subject"]["type"], (note["subject"].get("url") or "").rsplit("/", 1)[-1]
    if kind == "Issue" and tail.isdigit():
        return f"{repo}/issues/{tail}"
    if kind == "PullRequest" and tail.isdigit():
        return f"{repo}/pull/{tail}"
    if kind == "Commit" and re.fullmatch(r"[0-9a-f]{40}", tail):
        return f"{repo}/commit/{tail}"
    page = {"Discussion": "discussions", "Release": "releases", "CheckSuite": "actions", "WorkflowRun": "actions"}.get(kind, "")
    if "Alert" in kind:
        page = "security"
    return f"{repo}/{page}".rstrip("/")
