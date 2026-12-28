"""The GitHub client: where the token goes, failures, and the request limit."""

import os
import stat
import tempfile
import time
import unittest
from collections.abc import Callable
from pathlib import Path
from typing import override
from unittest import mock

from fake_github import ME, FakeGitHub, sample

from github_inbox import github
from github_inbox.github import GitHub, GitHubError, find_token


class Requests(unittest.TestCase):
    @override
    def setUp(self) -> None:
        self.gh = FakeGitHub()
        self.addCleanup(self.gh.stop)
        self.addCleanup(setattr, github, "API", github.API)
        github.API = self.gh.url
        sample(self.gh)
        self.client = GitHub("token")
        sleep = mock.patch.object(github.time, "sleep")
        sleep.start()
        self.addCleanup(sleep.stop)

    def failure(self, call: Callable[..., object], *args: str) -> GitHubError:
        with self.assertRaises(GitHubError) as caught:
            call(*args)
        return caught.exception

    def test_who_i_am(self) -> None:
        self.assertEqual(self.client.me(), ME)
        self.assertEqual(self.client.remaining, 4000)

    def test_lists_are_read_to_the_end(self) -> None:
        for n in range(100, 220):
            self.gh.add(str(n), "acme/atlas", n, "More")
        self.gh.notes["1"]["done"] = True
        found = {
            note.id: note for note in self.client.notifications("2026-01-01T00:00:00Z")
        }
        self.assertEqual(len(found), 126)
        self.assertEqual((found["1"].done, found["2"].done), (True, False))

    def test_the_token_does_not_follow_a_redirect_to_another_site(self) -> None:
        other = FakeGitHub()
        self.addCleanup(other.stop)
        self.gh.fail, self.gh.headers = 302, {"Location": f"{other.url}/user"}
        self.assertIn("another site", str(self.failure(self.client.me)))
        self.assertEqual(other.requests, [])

    def test_a_moved_repository_is_followed(self) -> None:
        self.gh.headers = {"Location": f"{self.gh.url}/user"}
        self.gh.moved = {"/old"}
        self.assertEqual(self.client.get("/old")["login"], ME)

    def test_the_token_only_goes_to_github(self) -> None:
        for address in (
            f"{self.gh.url}.evil.example/user",
            "https://evil.example/",
            "user",
        ):
            with self.assertRaises(ValueError):
                self.client.get(address)
        for address in ("http://api.github.com", "http://127.0.0.1.evil.example"):
            with (
                mock.patch.object(github, "API", address),
                self.assertRaises(ValueError),
            ):
                GitHub("token")

    def test_reads_are_repeated_and_changes_are_not(self) -> None:
        self.gh.fail = 500
        self.assertTrue(self.failure(self.client.me).temporary)
        self.assertEqual(len(self.gh.requests), github.ATTEMPTS)
        self.gh.requests.clear()
        self.failure(self.client.mark_done, "1")
        self.assertEqual(len(self.gh.requests), 1)

    def test_a_refusal_is_final(self) -> None:
        self.gh.fail = 403
        error = self.failure(self.client.me)
        self.assertEqual(
            (error.status, error.temporary, len(self.gh.requests)), (403, False, 1)
        )

    def test_no_requests_while_the_limit_is_used_up(self) -> None:
        reset = str(int(time.time()) + 1000)
        self.gh.fail, self.gh.headers = (
            403,
            {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": reset},
        )
        self.assertEqual(self.failure(self.client.me).status, 429)
        self.gh.fail = None
        self.assertEqual(self.failure(self.client.me).status, 429)
        self.assertEqual(len(self.gh.requests), 1)

    def test_unreachable(self) -> None:
        self.gh.stop()
        error = self.failure(self.client.me)
        self.assertEqual((error.status, error.temporary), (0, True))
        self.gh = FakeGitHub()  # for the cleanup

    def test_polling(self) -> None:
        self.gh.headers = {
            "Last-Modified": "Mon, 02 Mar 2026 12:00:00 GMT",
            "X-Poll-Interval": "90",
        }
        self.assertTrue(self.client.notifications_changed())
        self.assertEqual(self.client.poll_interval, 90)
        self.gh.fail = 304
        self.assertFalse(self.client.notifications_changed())
        self.assertEqual(
            self.gh.requests[-1]["if-modified-since"], self.gh.headers["Last-Modified"]
        )

    def test_subscriptions(self) -> None:
        self.assertIsNone(self.client.is_muted("1"))
        self.client.set_muted("1", True)
        self.assertTrue(self.client.is_muted("1"))
        self.client.set_muted("1", False)
        self.assertFalse(self.client.is_muted("1"))


class Token(unittest.TestCase):
    def test_from_the_environment(self) -> None:
        with mock.patch.dict(os.environ, {"GITHUB_INBOX_TOKEN": " abc\n"}):
            self.assertEqual(find_token(), "abc")

    @unittest.skipIf(os.name == "nt", "uses a shell script as gh")
    def test_from_gh_for_github_com(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            gh = Path(folder) / "gh"
            gh.write_text('#!/bin/sh\necho "$@"\n')
            gh.chmod(gh.stat().st_mode | stat.S_IXUSR)
            with mock.patch.dict(
                os.environ, {"PATH": folder, "GITHUB_INBOX_TOKEN": ""}
            ):
                self.assertEqual(find_token(), "auth token --hostname github.com")
            # a program called gh in the current folder is not to be trusted
            with mock.patch.dict(
                os.environ, {"PATH": "." + os.pathsep, "GITHUB_INBOX_TOKEN": ""}
            ):
                here = os.getcwd()
                os.chdir(folder)
                self.addCleanup(os.chdir, here)
                self.assertIsNone(find_token())
                os.chdir(here)


if __name__ == "__main__":
    unittest.main()
