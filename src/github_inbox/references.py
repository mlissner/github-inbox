"""Finds the issues, pull requests and commits that a text refers to.

The text alone doesn't show whether #12 or 1a2b3c4 is one: only GitHub knows what exists
and what you may see. It says so in the HTML that it can send along with a text. That
HTML is only read for these links. It is neither kept nor shown.
"""

from html.parser import HTMLParser
from typing import override

from .model import Reference

# GitHub removes classes from what people write, so these are only on its own links.
KINDS = {"issue-link", "commit-link"}


class _Links(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.found: list[Reference] = []
        self._url = ""  # of the link that is being read
        self._text = ""

    @override
    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag != "a":
            return
        values = dict(attrs)
        url = values.get("href") or ""
        ours = KINDS & set((values.get("class") or "").split())
        self._url = url if ours and url.startswith("https://github.com/") else ""
        self._text = ""

    @override
    def handle_data(self, data: str) -> None:
        if self._url:
            self._text += data

    @override
    def handle_endtag(self, tag: str) -> None:
        if tag != "a" or not self._url:
            return
        reference: Reference = {"text": self._text, "url": self._url}
        if self._text and reference not in self.found:
            self.found.append(reference)
        self._url = ""


def find_references(html: str | None) -> list[Reference]:
    """What GitHub made into links by itself, each once, as GitHub shows it."""
    links = _Links()
    links.feed(html or "")
    links.close()
    return links.found
