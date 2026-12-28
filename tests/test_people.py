"""Who can be mentioned: people with their names, teams, and few requests."""

from unittest import mock

from fake_github import ME
from support import EngineTest

from github_inbox import people as people_module
from github_inbox.engine import UnknownRepository
from github_inbox.github import MAX_PEOPLE_PAGES, GitHubError

ATLAS, COMPASS = "acme/atlas", "acme/compass"


class PeopleTest(EngineTest):
    def handles(self, repo: str = ATLAS) -> list[str]:
        return [who["handle"] for who in self.engine.people(repo)["people"]]

    def test_people_and_teams(self) -> None:
        self.sync(details=False)
        self.gh.people = {"ana-lopez": "Ana López", "ben-okafor": ""}
        self.gh.teams = {"/orgs/acme/teams": {"maps": "Map makers"}}
        ana, ben, maps = self.engine.people(ATLAS)["people"]
        self.assertEqual((ana["handle"], ana["name"]), ("ana-lopez", "Ana López"))
        self.assertTrue(ana["avatar"].startswith("https://avatars."))
        self.assertEqual((ben["handle"], ben["name"]), ("ben-okafor", ""))
        self.assertEqual(
            maps,
            {"handle": "acme/maps", "name": "Map makers", "avatar": "", "team": True},
        )
        self.assertEqual(self.gh.writes, [], "asking changes nothing")

    def test_a_private_repository_has_only_the_teams_with_access(self) -> None:
        self.sync(details=False)
        self.gh.teams = {
            "/orgs/acme/teams": {"maps": "", "sales": ""},
            f"/repos/{ATLAS}/teams": {"maps": ""},
        }
        self.assertEqual(self.handles(), ["acme/maps"])

    def test_teams_that_may_not_be_seen_are_left_out(self) -> None:
        self.sync(details=False)
        self.gh.people = {ME: ""}
        self.assertEqual(self.handles(), [ME])

    def test_long_lists_are_read_up_to_a_limit(self) -> None:
        self.sync(details=False)
        self.gh.people = {f"p{n}": "" for n in range(250)}
        self.assertEqual(len(self.handles()), 250)
        self.assertEqual(self.gh.asked_for_people, 3)
        self.gh.people = {f"p{n}": "" for n in range(900)}
        self.assertEqual(len(self.handles(COMPASS)), 100 * MAX_PEOPLE_PAGES)

    def test_a_repository_is_asked_about_once_a_day(self) -> None:
        self.sync(details=False)
        self.gh.people = {"ana-lopez": ""}
        self.handles()
        self.gh.people = {"ben-okafor": ""}
        self.assertEqual(self.handles(), ["ana-lopez"])
        self.assertEqual(self.gh.asked_for_people, 1)
        with mock.patch.object(people_module, "KEEP_SECONDS", 0):
            self.assertEqual(self.handles(), ["ben-okafor"])
            self.gh.fail = 500
            self.assertEqual(self.handles(), ["ben-okafor"], "old is better than none")

    def test_a_failure_is_not_remembered(self) -> None:
        self.sync(details=False)
        self.gh.people = {"ana-lopez": ""}
        self.gh.fail = 500
        with self.assertRaises(GitHubError):
            self.handles()
        self.gh.fail = None
        self.assertEqual(self.handles(), ["ana-lopez"])

    def test_errors_that_graphql_reports_with_status_200(self) -> None:
        with self.assertRaisesRegex(GitHubError, "refused: Could not resolve it"):
            self.engine.github.mentionable_people("acme/gone")

    def test_only_repositories_in_the_inbox(self) -> None:
        self.sync(details=False)
        with self.assertRaises(UnknownRepository):
            self.engine.people("acme/secret")
        self.assertEqual(self.gh.asked_for_people, 0)

    def test_its_limit_is_not_taken_for_the_one_of_other_requests(self) -> None:
        self.sync(details=False)
        self.gh.headers = {
            "X-RateLimit-Resource": "graphql",
            "X-RateLimit-Remaining": "7",
        }
        self.engine.github.mentionable_people(ATLAS)
        self.assertEqual(self.engine.github.remaining, 4000)
