"""Finds where GitHub keeps the images that a text shows.

The addresses in the text itself won't do. An image on another site would tell that site
that you read the comment, and one uploaded to GitHub needs a browser that is signed in
there. GitHub's HTML has addresses without these problems: its own copy of an image from
elsewhere, and for an uploaded one an address that works for about five minutes.
"""

from html.parser import HTMLParser
from typing import override
from urllib.parse import urlsplit

from .model import Image


def is_githubs(address: str) -> bool:
    """Whether GitHub serves it. The page's security policy allows the same hosts."""
    try:
        url = urlsplit(address)
        host = url.netloc
    except ValueError:
        return False
    ours = host == "github.com" or host.endswith(".githubusercontent.com")
    return url.scheme == "https" and ours and "@" not in host


class _Images(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.found: list[Image] = []

    @override
    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag != "img":
            return
        values = dict(attrs)
        address = values.get("src") or ""
        if not is_githubs(address):
            return
        # GitHub notes here what it made a copy of
        source = values.get("data-canonical-src") or address.split("?jwt=")[0]
        image: Image = {"source": source, "address": address}
        if all(source != other["source"] for other in self.found):
            self.found.append(image)


def find_images(html: str | None) -> list[Image]:
    """The images that GitHub shows in a text, each once."""
    images = _Images()
    images.feed(html or "")
    images.close()
    return images.found
