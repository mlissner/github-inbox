"""The tab's icon with a count on it."""

import unittest
import xml.etree.ElementTree as ET

from github_inbox.badge import DIGITS, MOST, NARROW_NINE, PLUS, icons, with_count
from github_inbox.server import web_files

PLAIN = web_files()["/icon.svg"][0].decode()
SVG = "{http://www.w3.org/2000/svg}"


def glyphs(icon: str) -> list[str]:
    """What is drawn on the badge, from left to right."""
    badge = ET.fromstring(icon).findall(f"{SVG}g/{SVG}path")
    return [path.attrib["d"] for path in badge]


class BadgeTest(unittest.TestCase):
    def test_the_icon_shows_the_count(self) -> None:
        self.assertEqual(glyphs(PLAIN), [])
        for count in (1, 9, 10, 47, MOST):
            with self.subTest(count=count):
                digits = [DIGITS[int(digit)] for digit in str(count)]
                self.assertEqual(glyphs(with_count(PLAIN, count)), digits)

    def test_a_large_count_says_that_there_are_more(self) -> None:
        for count in (MOST + 1, 5000):
            with self.subTest(count=count):
                drawn = glyphs(with_count(PLAIN, count))
                self.assertEqual(drawn, [NARROW_NINE, NARROW_NINE, PLUS])

    def test_the_badge_stays_inside_the_icon(self) -> None:
        for name, icon in icons(PLAIN).items():
            with self.subTest(name=name):
                badge = ET.fromstring(icon).find(f"{SVG}g/{SVG}rect")
                assert badge is not None
                left, width = int(badge.attrib["x"]), int(badge.attrib["width"])
                self.assertGreaterEqual(left, 0)
                self.assertEqual(left + width, 16)

    def test_the_server_has_an_icon_for_each_count(self) -> None:
        pages = web_files()
        for count in range(1, MOST + 2):
            body, kind = pages[f"/icon-{count}.svg"]
            self.assertEqual(kind, "image/svg+xml")
            self.assertEqual(body.decode(), with_count(PLAIN, count))


if __name__ == "__main__":
    unittest.main()
