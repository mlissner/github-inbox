"""Finding where GitHub serves the images of a text."""

import unittest

from github_inbox.images import find_images

CAMO = "https://camo.githubusercontent.com/1a2b/3c4d"
UPLOAD = (
    "https://private-user-images.githubusercontent.com"
    "/12/34-01234567-89ab-cdef-0123-456789abcdef.png"
)


class Images(unittest.TestCase):
    def check(self, html: str | None, *found: tuple[str, str]) -> None:
        images = [(i["source"], i["address"]) for i in find_images(html)]
        self.assertEqual(images, list(found))

    def test_a_copy_of_an_image_from_elsewhere(self) -> None:
        self.check(
            f'<p><a href="https://example.com"><img src="{CAMO}" alt="a chart"'
            ' data-canonical-src="https://example.com/a.png?b=1&amp;c=2"></a></p>',
            ("https://example.com/a.png?b=1&c=2", CAMO),
        )

    def test_an_uploaded_image(self) -> None:
        signed = f"{UPLOAD}?jwt=abc.def"
        self.check(f'<img src="{signed}" width="600">', (UPLOAD, signed))

    def test_an_image_that_github_serves_as_it_is(self) -> None:
        for address in (
            "https://github.com/acme/atlas/raw/main/map.png",
            "https://raw.githubusercontent.com/acme/atlas/main/map.png",
        ):
            self.check(f'<img src="{address}" />', (address, address))

    def test_each_once(self) -> None:
        self.check(
            f'<img src="{UPLOAD}?jwt=a"><img src="{UPLOAD}?jwt=b">',
            (UPLOAD, f"{UPLOAD}?jwt=a"),
        )

    def test_other_hosts_are_left_out(self) -> None:
        for address in (
            "https://tracker.example/a.png",
            "http://github.com/a.png",
            "https://github.com.example/a.png",
            "https://evilgithubusercontent.com/a.png",
            "https://github.com@tracker.example/a.png",
            "https://me@github.com/a.png",
            "https://github.com:8443/a.png",
            "https://[/a.png",
            "//github.com/a.png",
            "/acme/atlas/a.png",
            "data:image/png;base64,AA",
            "",
        ):
            with self.subTest(address=address):
                self.check(f'<img src="{address}" data-canonical-src="{CAMO}">')

    def test_no_html(self) -> None:
        self.check(None)
        self.check("")
        self.check("<img>")
        self.check(f'<p>cut <img src="{CAMO}')
