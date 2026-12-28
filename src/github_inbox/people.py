"""Who can be mentioned in a repository, for the suggestions while you type.

Asked for when you first type an @ in one, and then kept in memory for a day. A restart
forgets it, so that a new login's permissions count at once.
"""

import threading
import time
from typing import TypedDict

from .github import GitHub, GitHubError
from .model import Mentionable

KEEP_SECONDS = 24 * 3600


class Suggestions(TypedDict):
    """What the page receives."""

    people: list[Mentionable]


class People:
    def __init__(self, github: GitHub) -> None:
        self._github = github
        self._lock = threading.Lock()  # so that two pages don't ask for the same
        self._found: dict[str, tuple[float, list[Mentionable]]] = {}

    def of(self, repo: str) -> list[Mentionable]:
        """Raises GitHubError if GitHub gives no list and there is no older one."""
        with self._lock:
            asked_at, old = self._found.get(repo, (0.0, None))
            if old is not None and time.time() - asked_at < KEEP_SECONDS:
                return old
            try:
                found = self._fetch(repo)
            except GitHubError:
                if old is None:
                    raise
                return old
            self._found[repo] = time.time(), found
            return found

    def _fetch(self, repo: str) -> list[Mentionable]:
        people, private = self._github.mentionable_people(repo)
        try:
            teams = self._github.mentionable_teams(repo, private)
        except GitHubError as error:
            if error.temporary:
                raise
            return people  # not an organization, or its teams are closed to this login
        return people + teams
