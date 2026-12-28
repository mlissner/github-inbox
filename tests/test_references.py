"""Finding the issues, pull requests and commits that GitHub links."""

import unittest

from github_inbox.references import find_references

ATLAS = "https://github.com/acme/atlas"
HASH = "1a2b3c4" + "0" * 33


class References(unittest.TestCase):
    def check(self, html: str | None, *found: tuple[str, str]) -> None:
        references = [(r["text"], r["url"]) for r in find_references(html)]
        self.assertEqual(references, list(found))

    def test_issues_and_commits(self) -> None:
        self.check(
            f'<p>See <a class="issue-link js-issue-link" href="{ATLAS}/pull/2">#2</a>'
            f' and <a class="commit-link" href="{ATLAS}/commit/{HASH}">ben/atlas@'
            f"<tt>1a2b3c4</tt></a>.</p>",
            ("#2", f"{ATLAS}/pull/2"),
            ("ben/atlas@1a2b3c4", f"{ATLAS}/commit/{HASH}"),
        )

    def test_each_once(self) -> None:
        link = f'<a class="issue-link" href="{ATLAS}/issues/2">#2</a>'
        self.check(link * 3, ("#2", f"{ATLAS}/issues/2"))

    def test_other_links_are_not_references(self) -> None:
        self.check(
            f'<a href="{ATLAS}/issues/2">#2</a> <a class="user-mention"'
            f' href="https://github.com/ben">@ben</a> <a class="issue-link">#3</a>'
            f' <a class="issue-link" href="https://github.com.example/4">#4</a>'
            f' <a class="issue-link" href="javascript:alert(5)">#5</a>'
        )

    def test_no_html(self) -> None:
        self.check(None)
        self.check("")
        self.check('<p>cut <a class="issue-link" href="https://github.com/a/b/issues/1')
