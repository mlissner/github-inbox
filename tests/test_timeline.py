"""Reading GitHub's timeline of an issue or pull request."""

import unittest
from collections.abc import Iterable
from typing import Any

from fake_github import ME, Raw, rendered, said, user

from github_inbox.timeline import Timeline, find_mentions, tidy


def day(number: int) -> str:
    return f"2026-03-{number:02}T09:00:00Z"


def happened(name: str, on: int, who: str = "ana-lopez", **more: Any) -> Raw:
    return {"event": name, "actor": user(who), "created_at": day(on), **more}


def commit(on: int, message: str, author: str = "Ana") -> Raw:
    signature = {"name": author, "date": day(on)}
    return {
        "event": "committed",
        "author": signature,
        "committer": signature,
        "message": message,
    }


def code(review: int, text: str, line: int = 3) -> Raw:
    return {
        "pull_request_review_id": review,
        "path": "map.py",
        "line": line,
        "body": text,
        "body_html": rendered(text),
        "html_url": "https://github.com/acme/atlas/pull/1#r1",
        "user": user("ana-lopez"),
        "created_at": day(5),
        "diff_hunk": "@@ -1 +1 @@\n a\n b\n c\n+d",
    }


def read(
    *timeline: Raw,
    comments: Iterable[Raw] = (),
    body: Any = "",
    author: str = "ana-lopez",
    pull: bool = False,
) -> Timeline:
    issue = {"user": user(author), "created_at": day(1), "body": body}
    if pull:
        issue["pull_request"] = {}
    result = Timeline(ME, "acme")
    result.read(issue, list(timeline), list(comments))
    return result


class Mentions(unittest.TestCase):
    def check(self, text: str | None, mine: bool = False, team: str = "") -> None:
        self.assertEqual(find_mentions(text, ME, "acme"), (mine, team), text)

    def test_mentions(self) -> None:
        self.check(f"@{ME} please look", mine=True)
        self.check(f"cc @{ME.upper()}.", mine=True)
        self.check("@acme/maps can you?", team="maps")
        self.check(f"@{ME}-two, @{ME}/x and mail@{ME}")
        self.check(None)

    def test_quotes_and_code_do_not_count(self) -> None:
        self.check(f"> @{ME} please look\n\nDone.")
        self.check(f"Use `@{ME}`\n```\n@{ME}\n```\n<!-- @{ME} -->")


class Tidy(unittest.TestCase):
    def test_tidy(self) -> None:
        self.assertEqual(tidy("a\r\n<!-- hidden -->\n\n\n\nb ", 50), "a\n\nb")
        self.assertEqual(tidy("word " * 10, 9), "word word …")
        self.assertEqual(tidy(None, 9), "")


class Events(unittest.TestCase):
    def kinds(self, timeline: Timeline) -> list[str]:
        return [event["kind"] for event in timeline.events]

    def test_opening_can_mention_me(self) -> None:
        opened = read(body=f"@{ME} look", pull=True).events[0]
        self.assertEqual((opened["kind"], opened["mentions_me"]), ("opened_pull", True))

    def test_a_merge_is_not_also_a_close(self) -> None:
        self.assertEqual(
            self.kinds(read(happened("merged", 3), happened("closed", 3))),
            ["opened_issue", "merged"],
        )

    def test_commits_in_a_row_are_one_push(self) -> None:
        pushes = read(
            commit(2, "One\n\nBody"),
            commit(3, "Two"),
            said("ben-okafor", "Hm", day(4)),
            commit(5, "Three"),
            commit(6, "Four", author="Ben"),
        ).events
        pushes = [e for e in pushes if e["kind"] == "commits"]
        self.assertEqual([e["commit_count"] for e in pushes], [2, 1, 1])
        self.assertEqual((pushes[0]["text"], pushes[0]["at"]), ("One\nTwo", day(3)))

    def test_a_review_carries_its_code_comments(self) -> None:
        review = {
            "event": "reviewed",
            "id": 9,
            "state": "changes_requested",
            "body": "",
            "user": user("ben-okafor"),
            "submitted_at": day(5),
            "html_url": "https://github.com/r",
        }
        event = read(
            review, comments=[code(9, f"@{ME} why?"), code(9, "And this")]
        ).events[-1]
        self.assertEqual(
            (event["kind"], event["code_comment_count"]), ("changes_requested", 2)
        )
        self.assertTrue(event["mentions_me"])
        self.assertEqual(event["code_comments"][0]["diff"], " a\n b\n c\n+d")

    def test_references_in_reviews_and_code_comments(self) -> None:
        review = {
            "event": "reviewed",
            "id": 9,
            "state": "approved",
            "body": "After #2",
            "body_html": rendered("After #2"),
            "user": user("ben-okafor"),
            "submitted_at": day(5),
        }
        event = read(review, comments=[code(9, "As in #3")]).events[-1]
        found = [event.get("references"), event["code_comments"][0].get("references")]
        texts = [[r["text"] for r in references or []] for references in found]
        self.assertEqual(texts, [["#2"], ["#3"]])

    def test_images_in_reviews_and_code_comments(self) -> None:
        address = "https://github.com/acme/atlas/raw/main/map.png"
        html = f'<img src="{address}">'
        review = {
            "event": "reviewed",
            "id": 9,
            "state": "approved",
            "body": "Look",
            "body_html": html,
            "user": user("ben-okafor"),
            "submitted_at": day(5),
        }
        note = {**code(9, "Here"), "body_html": html}
        event = read(review, comments=[note]).events[-1]
        image = {"source": address, "address": address}
        self.assertEqual(event.get("images"), [image])
        self.assertEqual(event["code_comments"][0].get("images"), [image])

    def test_replies_without_their_review_still_show(self) -> None:
        event = read(comments=[code(8, "Reply")]).events[-1]
        self.assertEqual(
            (event["kind"], event["actor"]), ("review_comment", "ana-lopez")
        )

    def test_an_unsent_review_does_not_show(self) -> None:
        self.assertEqual(
            self.kinds(read({"event": "reviewed", "id": 9, "state": "PENDING"})),
            ["opened_issue"],
        )

    def test_requests_and_assignments_only_when_they_are_mine(self) -> None:
        timeline = read(
            happened("review_requested", 2, requested_reviewer=user(ME)),
            happened("review_requested", 3, requested_reviewer=user("ben-okafor")),
            happened("review_requested", 4, requested_team={"slug": "maps"}),
            happened("assigned", 5, assignee=user(ME)),
            happened("assigned", 6, assignee=user("ben-okafor")),
        )
        self.assertEqual(
            self.kinds(timeline),
            ["opened_issue", "review_requested", "team_mention", "assigned"],
        )
        self.assertEqual(
            (timeline.events[2]["team"], timeline.events[2]["team_review"]),
            ("maps", True),
        )

    def test_my_last_action(self) -> None:
        self.assertEqual(read(said(ME, "Mine", day(3))).my_last_action_at, day(3))
        self.assertEqual(read(happened("pinned", 4, who=ME)).my_last_action_at, day(4))
        # being mentioned or subscribed is recorded under my name, but I did nothing
        self.assertEqual(read(happened("mentioned", 4, who=ME)).my_last_action_at, "")

    def test_bots(self) -> None:
        events = read(said("deploy[bot]", "x" * 9000, day(2))).events
        self.assertTrue(events[-1]["bot"])
        self.assertLess(len(events[-1]["text"]), 3000)

    def test_deleted_accounts(self) -> None:
        raw = {**said("x", "Hello", day(2)), "actor": None}
        self.assertEqual(read(raw).events[-1]["actor"], "ghost")

    def test_other_changes(self) -> None:
        self.assertEqual(
            [
                (e["kind"], e["text"])
                for e in read(
                    happened("renamed", 2, rename={"from": "A", "to": "B"}),
                    happened("unlabeled", 3, label={"name": "bug"}),
                    happened("milestoned", 4),
                    happened(
                        "cross-referenced",
                        5,
                        source={
                            "issue": {
                                "number": 4,
                                "title": "T",
                                "repository": {"full_name": "acme/globe"},
                            }
                        },
                    ),
                    happened("ready_for_review", 6),
                    happened("subscribed", 7),
                ).events[1:]
            ],
            [
                ("renamed", "A → B"),
                ("labeled", "Removed bug"),
                ("planning", ""),
                ("cross_reference", "globe#4 T"),
                ("ready", ""),
            ],
        )


if __name__ == "__main__":
    unittest.main()
