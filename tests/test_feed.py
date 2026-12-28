"""Building threads from notifications."""

import unittest
from typing import Any, override

from fake_github import ME, FakeGitHub, Raw, at, rendered, said, sample, user
from support import event, notification

from github_inbox import feed, github
from github_inbox.github import GitHub, GitHubError
from github_inbox.model import Notification, Thread

TWELVE = [{"text": "#12", "url": "https://github.com/acme/atlas/issues/12"}]


class Building(unittest.TestCase):
    @override
    def setUp(self) -> None:
        self.gh = FakeGitHub()
        self.addCleanup(self.gh.stop)
        self.addCleanup(setattr, github, "API", github.API)
        github.API = self.gh.url
        sample(self.gh)
        self.builder = feed.ThreadBuilder(GitHub("token"), ME)

    def build(self, note_id: str) -> Thread:
        return self.builder.build(Notification.from_api(self.gh.notes[note_id]))

    def test_issue(self) -> None:
        thread = self.build("1")
        self.assertEqual(
            (thread["kind"], thread["state"], thread["author"]),
            ("issue", "open", "ana-lopez"),
        )
        self.assertEqual(thread["relations"], ["mentioned"])
        self.assertEqual(thread["events"][-1]["actor"], "ben-okafor")
        self.assertTrue(thread["events"][-1]["mentions_me"])
        self.assertIsNone(thread["pull"])
        self.assertIn("ben-okafor", self.builder.avatars)

    def test_references(self) -> None:
        self.gh.issues["acme/atlas/1"].update(body_html=rendered("Like #12"))
        self.gh.timelines["acme/atlas/1"] = [said("ben-okafor", "#12?", at(hours=1))]
        thread, requests = self.build("1"), len(self.gh.requests)
        self.assertEqual(thread.get("references"), TWELVE)
        self.assertEqual(thread["events"][-1].get("references"), TWELVE)
        self.assertEqual(requests, 2, "they need no request of their own")

    def test_images(self) -> None:
        address = "https://camo.githubusercontent.com/1/2"
        html = f'<img src="{address}" data-canonical-src="https://example.com/a.png">'
        image = {"source": "https://example.com/a.png", "address": address}
        comment = {**said("ben-okafor", "Look", at(hours=1)), "body_html": html}
        self.gh.issues["acme/atlas/1"].update(body_html=html)
        self.gh.timelines["acme/atlas/1"] = [comment]
        thread, requests = self.build("1"), len(self.gh.requests)
        self.assertEqual(thread.get("images"), [image])
        self.assertEqual(thread["events"][-1].get("images"), [image])
        self.assertEqual(requests, 2, "they need no request of their own")

    def test_pull_request(self) -> None:
        thread = self.build("2")
        self.assertEqual(thread["relations"], ["reviewer"])
        self.assertEqual(
            thread["pull"],
            {
                "review_requested": True,
                "reviewers": [ME],
                "conflicts": False,
                "additions": 10,
                "deletions": 2,
                "files": 3,
                "checks": {"state": "passing", "failed": []},
            },
        )

    def test_failed_run(self) -> None:
        thread = self.build("5")
        self.assertEqual((thread["kind"], thread["state"]), ("run", "failed"))
        self.assertIn("**unit** failed at “Run tests”", thread["events"][0]["text"])

    def test_release_and_discussion(self) -> None:
        release, discussion = self.build("4"), self.build("6")
        self.assertEqual(
            (release["events"][0]["actor"], release["events"][0]["text"]),
            ("ana-lopez", "Faster tiles. See #12."),
        )
        self.assertEqual(release["events"][0].get("references"), TWELVE)
        self.assertEqual(
            (discussion["kind"], discussion["subject"]), ("other", "discussion")
        )
        self.assertEqual(
            discussion["url"], "https://github.com/acme/compass/discussions"
        )

    def test_an_unreadable_thread_keeps_its_outline(self) -> None:
        del self.gh.issues["acme/atlas/1"]
        thread = self.build("1")
        self.assertEqual(
            (thread["title"], thread["loading"]),
            ("Map labels overlap at low zoom", False),
        )
        self.assertEqual(thread["events"][0]["kind"], "mention")

    def test_an_outage_is_reported(self) -> None:
        self.gh.fail = 401
        with self.assertRaises(GitHubError):
            self.build("1")

    def test_long_threads_are_cut(self) -> None:
        self.gh.timelines["acme/atlas/1"] = [
            said("ana-lopez", str(n), at(hours=90 - n)) for n in range(70)
        ]
        thread = self.build("1")
        self.assertEqual(len(thread["events"]), feed.MAX_EVENTS)
        self.assertEqual(
            (thread["events"][-1]["text"], thread["omitted_events"]), ("69", 0)
        )
        self.assertEqual(
            [event["text"] for event in self.builder.earlier],
            [str(n) for n in range(11)],
        )
        self.assertEqual(
            thread["earlier"],
            {"count": 11, "bots": 0, "last_at": self.builder.earlier[-1]["at"]},
        )

    def test_comments_in_the_middle_are_counted(self) -> None:
        label = {
            "event": "labeled",
            "actor": user("ana-lopez"),
            "created_at": at(days=38),
            "label": {"name": "bug"},
        }
        self.gh.timelines["acme/atlas/1"] = [
            said("ana-lopez", "first", at(days=40)),
            said("deploy[bot]", "second", at(days=39)),
            label,
            said("ana-lopez", "context", at(days=30)),
            said("ben-okafor", "new", at(minutes=5)),
        ]
        thread = self.build("1")
        texts = [e["text"] for e in thread["events"] if e["kind"] == "comment"]
        self.assertEqual(texts, ["context", "new"])
        earlier = self.builder.earlier
        self.assertEqual([e["text"] for e in earlier], ["first", "second"])
        self.assertEqual(
            thread["earlier"],
            {"count": 2, "bots": 1, "last_at": earlier[-1]["at"]},
        )
        # the next thread has none of its own
        self.assertEqual(self.build("3")["earlier"]["count"], 0)
        self.assertEqual(self.builder.earlier, [])

    def test_other_events_that_are_cut_are_counted_apart(self) -> None:
        def label(n: int) -> Raw:
            return {
                "event": "labeled",
                "actor": user("ana-lopez"),
                "created_at": at(hours=90 - n),
                "label": {"name": str(n)},
            }

        self.gh.timelines["acme/atlas/1"] = [
            said("ana-lopez", "Hello", at(hours=91)),
            *(label(n) for n in range(63)),
        ]
        thread = self.build("1")
        self.assertEqual((thread["omitted_events"], thread["earlier"]["count"]), (4, 1))


class Decisions(unittest.TestCase):
    def test_state(self) -> None:
        def state(**issue: Any) -> str:
            return feed.state_of({"state": "open", **issue})

        self.assertEqual(state(), "open")
        self.assertEqual(state(draft=True), "draft")
        self.assertEqual(
            state(state="closed", state_reason="not_planned"), "not planned"
        )
        self.assertEqual(
            state(state="closed", pull_request={"merged_at": None}), "closed"
        )
        self.assertEqual(
            state(state="closed", pull_request={"merged_at": "2026"}), "merged"
        )

    def test_old_requests_stay_while_open(self) -> None:
        events = [event("1", "review_requested"), event("2"), event("3"), event("5")]
        chosen = feed.select_events(events, "4", is_open=True)
        self.assertEqual(
            [(e["at"], e["context"]) for e in chosen],
            [("3", True), ("1", False), ("5", False)],
        )
        chosen = feed.select_events(events, "4", is_open=False)
        self.assertEqual([e["at"] for e in chosen], ["3", "5"])

    def test_checks(self) -> None:
        def run(conclusion: str | None, status: str = "completed") -> Raw:
            return {"name": "tests", "conclusion": conclusion, "status": status}

        cases: list[tuple[list[Raw], str, list[str]]] = [
            ([run("success")], "passing", []),
            ([run(None, "queued")], "running", []),
            ([run(None, "queued"), run("failure")], "failing", ["tests"]),
        ]
        for runs, state, failed in cases:
            expected = {"state": state, "failed": failed}
            self.assertEqual(feed.summarize_checks(runs), expected)
        self.assertIsNone(feed.summarize_checks([]))

    def test_the_nearest_matching_run_is_chosen(self) -> None:
        def run(
            name: str, branch: str, hour: int, conclusion: str | None = "failure"
        ) -> Raw:
            return {
                "name": name,
                "head_branch": branch,
                "conclusion": conclusion,
                "updated_at": f"2026-03-02T{hour:02}:00:00Z",
            }

        note = notification(title="CI workflow run failed for main branch")
        near = run("CI", "main", 11)
        others = [
            run("CI", "main", 8),
            run("Docs", "main", 12),
            run("CI", "dev", 12),
            run("CI", "main", 12, "success"),
        ]
        self.assertEqual(feed.find_failed_run([*others, near], note), near)
        self.assertIsNone(feed.find_failed_run(others[1:], note))


class Links(unittest.TestCase):
    def test_web_addresses(self) -> None:
        def url(subject: str, tail: str) -> str:
            return notification(
                subject=subject,
                api_url=f"https://api.github.com/repos/acme/atlas/{tail}",
            ).web_url

        root = "https://github.com/acme/atlas"
        self.assertEqual(url("Issue", "issues/4"), f"{root}/issues/4")
        self.assertEqual(url("PullRequest", "pulls/4"), f"{root}/pull/4")
        for length in (40, 64):
            self.assertEqual(
                url("Commit", "commits/" + "a" * length),
                f"{root}/commit/{'a' * length}",
            )
        self.assertEqual(url("Release", "releases/4"), f"{root}/releases")
        self.assertEqual(
            url("RepositoryDependabotAlertsThread", ""), f"{root}/security"
        )
        self.assertEqual(url("SomethingNew", ""), root)


if __name__ == "__main__":
    unittest.main()
