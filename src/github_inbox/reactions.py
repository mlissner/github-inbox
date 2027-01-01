"""Emoji reactions: who reacted to the texts of a thread, and your own.

They aren't saved. A reaction doesn't notify anyone or change the thread's version, so a
saved copy would be out of date without a sign of it. The page asks for them when you
open a thread. Your own go to GitHub at once: nobody is notified of them either, and a
second click takes one back.
"""

from collections.abc import Iterator
from typing import TypedDict

from .github import GitHub
from .inbox import Inbox
from .model import Event, Reactions, Thread


class Found(TypedDict):
    """What the page receives: reactions by the node_id of what they are on."""

    reactions: dict[str, Reactions]


class UnknownText(ValueError):
    """It isn't in this thread, as far as the app knows."""


def texts_of(thread: Thread, earlier: list[Event]) -> Iterator[str]:
    """The node_id of everything in a thread that can have reactions."""
    yield thread.get("node_id", "")
    for event in [*thread["events"], *earlier]:
        yield event.get("node_id", "")
        for comment in event["code_comments"]:
            yield comment.get("node_id", "")


class Reacting:
    def __init__(self, github: GitHub, inbox: Inbox) -> None:
        self._github, self._inbox = github, inbox

    def to(self, thread_id: str, node_ids: list[str]) -> Found:
        """The reactions to some of a thread's texts, without those that are gone."""
        known = self._known(thread_id)
        asked = [i for i in dict.fromkeys(node_ids) if i in known]
        if not asked:
            return {"reactions": {}}
        return {"reactions": self._github.reactions(asked, self._inbox.login)}

    def react(self, thread_id: str, node_id: str, content: str, on: bool) -> Found:
        """Add or take back a reaction of yours. Doing it twice changes nothing."""
        if node_id not in self._known(thread_id):
            raise UnknownText("no such text in this thread")
        now = self._github.react(node_id, content, on, self._inbox.login)
        return {"reactions": {node_id: now}}

    def _known(self, thread_id: str) -> set[str]:
        """The page can only ask about what is in the inbox."""
        entry = self._inbox.entry(thread_id)
        if not entry:
            return set()
        return set(texts_of(entry.thread, self._inbox.earlier(thread_id))) - {""}
