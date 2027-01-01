"""Reactions: who reacted to what, and adding and taking back your own."""

from typing import Any

from fake_github import ME, at, user
from support import ONE, SEVEN, TWO, EngineTest

from github_inbox.github import MAX_TEXTS, GitHubError
from github_inbox.model import Reactions
from github_inbox.timeline import Timeline

ISSUE = "I_1"


class ReactionsTest(EngineTest):
    def comment_id(self, thread_id: str = ONE) -> str:
        event = next(e for e in self.thread(thread_id)["events"] if e["text"])
        return event.get("node_id", "")

    def on(self, node_id: str, thread_id: str = ONE) -> Reactions:
        return self.engine.reactions(thread_id, [node_id])["reactions"][node_id]

    def test_who_reacted(self) -> None:
        self.sync()
        comment = self.comment_id()
        self.gh.reactions = {
            ISSUE: {"HEART": ["ana-lopez"]},
            comment: {"EYES": ["ben-okafor"], "THUMBS_UP": ["ana-lopez", ME]},
        }
        found = self.engine.reactions(ONE, [ISSUE, comment])["reactions"]
        self.assertEqual(
            found[ISSUE]["groups"],
            [{"content": "HEART", "count": 1, "mine": False, "people": ["ana-lopez"]}],
        )
        self.assertEqual(
            found[comment]["groups"],
            [
                {
                    "content": "THUMBS_UP",
                    "count": 2,
                    "mine": True,
                    "people": ["ana-lopez"],
                },
                {
                    "content": "EYES",
                    "count": 1,
                    "mine": False,
                    "people": ["ben-okafor"],
                },
            ],
            "emoji that nobody used are left out",
        )
        self.assertEqual(len(self.gh.asked_for_reactions), 1, "one request for both")

    def test_the_count_includes_people_who_are_not_named(self) -> None:
        self.sync()
        self.gh.reactions = {ISSUE: {"HEART": [f"p{n}" for n in range(30)]}}
        [hearts] = self.on(ISSUE)["groups"]
        self.assertEqual((hearts["count"], len(hearts["people"])), (30, 20))

    def test_many_texts_take_a_few_requests(self) -> None:
        ids = [f"IC_x{n}" for n in range(MAX_TEXTS + 5)]
        self.gh.gone = {ids[0]}
        self.gh.reactions = {ids[-1]: {"ROCKET": [ME]}}
        found = self.engine.github.reactions(ids, ME)
        self.assertEqual([len(i) for i in self.gh.asked_for_reactions], [MAX_TEXTS, 5])
        self.assertNotIn(ids[0], found, "a deleted comment doesn't spoil the rest")
        self.assertEqual(found[ids[-1]]["groups"][0]["content"], "ROCKET")

    def test_react_and_take_it_back(self) -> None:
        self.sync()
        for _ in range(2):  # the second time changes nothing
            now = self.engine.react(ONE, ISSUE, "HOORAY", True)["reactions"][ISSUE]
            self.assertEqual(
                now["groups"],
                [{"content": "HOORAY", "count": 1, "mine": True, "people": []}],
            )
        now = self.engine.react(ONE, ISSUE, "HOORAY", False)["reactions"][ISSUE]
        self.assertEqual(now["groups"], [])
        self.assertEqual(self.gh.reactions[ISSUE]["HOORAY"], [])

    def test_a_refusal_says_why(self) -> None:
        self.sync()
        self.gh.locked = {ISSUE}
        self.assertFalse(self.on(ISSUE)["allowed"])
        with self.assertRaisesRegex(GitHubError, "locked or gone"):
            self.engine.react(ONE, ISSUE, "HEART", True)

    def test_only_texts_of_the_thread_and_known_emoji(self) -> None:
        self.sync()
        other = self.comment_id(SEVEN)
        self.assertEqual(self.engine.reactions(ONE, [other, ""]), {"reactions": {}})
        self.assertEqual(self.engine.reactions("gone#1", [ISSUE]), {"reactions": {}})
        self.assertEqual(self.gh.asked_for_reactions, [], "GitHub isn't asked")
        for node_id, content in ((other, "HEART"), ("", "HEART"), (ISSUE, "PIZZA")):
            with self.subTest(text=node_id), self.assertRaises(ValueError):
                self.engine.react(ONE, node_id, content, True)
        self.assertEqual(self.gh.writes, [])

    def test_earlier_comments_have_them_too(self) -> None:
        for days in (40, 30, 20):
            self.gh.comment("1", "ana-lopez", f"{days} days ago", at(days=days))
        self.gh.comment("1", "ana-lopez", "Now")
        self.sync()
        old = self.engine.earlier(ONE)["events"][0].get("node_id", "")
        self.gh.reactions = {old: {"EYES": [ME]}}
        self.assertTrue(self.on(old)["groups"][0]["mine"])

    def test_a_comment_sent_from_here_can_be_reacted_to_at_once(self) -> None:
        self.sync()
        self.send(ONE, "Looks good.")
        sent = self.thread(ONE)["events"][-1]
        self.assertEqual(sent["text"], "Looks good.")
        self.assertEqual(
            self.on(sent.get("node_id", "")), {"allowed": True, "groups": []}
        )

    def test_reviews_and_code_comments(self) -> None:
        review = {
            "event": "reviewed",
            "id": 5,
            "node_id": "PRR_5",
            "user": user("ana-lopez"),
            "submitted_at": at(hours=1),
            "state": "commented",
            "body": "Two things.",
        }
        code: dict[str, Any] = {
            "node_id": "PRRC_6",
            "pull_request_review_id": 5,
            "path": "a.py",
            "body": "Why?",
            "html_url": "",
            "user": user("ana-lopez"),
            "created_at": at(hours=1),
        }
        timeline = Timeline(ME, "acme")
        issue = {"user": user(ME), "created_at": at(days=1), "body": ""}
        timeline.read(issue, [review], [code])
        event = timeline.events[-1]
        self.assertEqual(event.get("node_id"), "PRR_5")
        self.assertEqual(event["code_comments"][0].get("node_id"), "PRRC_6")

    def test_a_pull_request_has_them(self) -> None:
        self.sync()
        self.gh.reactions = {"I_2": {"ROCKET": ["ben-okafor"]}}
        self.assertEqual(self.on("I_2", TWO)["groups"][0]["people"], ["ben-okafor"])
