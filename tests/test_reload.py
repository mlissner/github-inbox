"""Restarting after a git pull, with real clones and the whole program."""

import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import venv
from collections.abc import Callable
from pathlib import Path
from typing import Any, override
from unittest import mock

from support import WINDOWS, ProgramTest

from github_inbox import checkout as checkout_module
from github_inbox.checkout import Checkout, find_checkout
from github_inbox.programs import find_program

SOURCE = Path(__file__).parents[1]
PAGE = "src/github_inbox/web/style.css"
WORKER = "src/github_inbox/worker.py"
GIT = find_program("git") or "git"
AS_SOMEONE = ["-c", "user.name=Ana", "-c", "user.email=ana@example.com"]


class Clone:
    """A clone of the app, and the repository that it pulls from."""

    def __init__(self, folder: Path) -> None:
        self.origin, self.path = folder / "origin", folder / "clone"
        shutil.copytree(
            SOURCE / "src",
            self.origin / "src",
            ignore=shutil.ignore_patterns("__pycache__"),
        )
        for name in ("pyproject.toml", "uv.lock", "README.md", "LICENSE", ".gitignore"):
            shutil.copy(SOURCE / name, self.origin)
        self.git(self.origin, "init", "--quiet")
        self.commit()
        self.git(folder, "clone", "--quiet", str(self.origin), str(self.path))

    def git(self, where: Path, *command: str) -> None:
        subprocess.run([GIT, *AS_SOMEONE, *command], cwd=where, check=True)

    def commit(self) -> None:
        self.git(self.origin, "add", "--all")
        self.git(self.origin, "commit", "--quiet", "--message", "Change")

    def publish(self, path: str, change: Callable[[str], str]) -> None:
        """Commit a change to a file where the clone pulls from."""
        file = self.origin / path
        file.write_text(change(file.read_text("utf-8")), "utf-8")
        self.commit()

    def pull(self) -> None:
        self.git(self.path, "pull", "--quiet", "--ff-only")


def add(text: str) -> Callable[[str], str]:
    return lambda old: old + text


class CheckoutTest(unittest.TestCase):
    @override
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        self.clone = Clone(Path(folder.name))
        quiet = mock.patch.object(checkout_module, "QUIET", 0)
        quiet.start()
        self.addCleanup(quiet.stop)
        self.checkout = Checkout(self.clone.path, GIT)

    def test_a_pull_is_noticed_once(self) -> None:
        self.assertFalse(self.checkout.moved())
        self.clone.publish(PAGE, add("\n/* new */\n"))
        self.clone.pull()
        self.assertTrue(self.checkout.moved())
        self.assertFalse(self.checkout.moved())

    def test_edits_and_other_files_do_not_count(self) -> None:
        with (self.clone.path / PAGE).open("a") as f:
            f.write("/* mine */")
        self.clone.git(self.clone.path, "add", "--all")
        self.assertFalse(self.checkout.moved())
        self.clone.publish("README.md", add("\nMore.\n"))
        self.clone.pull()
        self.assertFalse(self.checkout.moved())

    def test_it_waits_until_git_is_done(self) -> None:
        self.clone.publish(PAGE, add("\n/* new */\n"))
        self.clone.pull()
        lock = self.clone.path / ".git" / "index.lock"
        lock.touch()
        self.assertFalse(self.checkout.moved())
        lock.unlink()
        self.assertTrue(self.checkout.moved())

    def test_any_version_is_welcome_after_one_that_failed(self) -> None:
        self.checkout.failed = True
        self.clone.publish("README.md", add("\nMore.\n"))
        self.clone.pull()
        self.assertTrue(self.checkout.moved())

    def test_a_worktree(self) -> None:
        tree = self.clone.path.parent / "tree"
        self.clone.git(self.clone.path, "worktree", "add", "--quiet", str(tree))
        checkout = Checkout(tree, GIT)
        (tree / PAGE).write_text("/* new */")
        self.clone.git(tree, "commit", "--quiet", "--all", "--message", "Change")
        self.assertTrue(checkout.moved())
        self.assertFalse(self.checkout.moved())

    def test_only_a_clone_is_watched(self) -> None:
        package = self.clone.path / "src" / "github_inbox"
        with mock.patch.object(
            checkout_module, "__file__", str(package / "checkout.py")
        ):
            self.assertIsNotNone(find_checkout())
            with mock.patch.object(checkout_module, "find_program", return_value=None):
                self.assertIsNone(find_checkout())
        installed = self.clone.path / "lib" / "site-packages" / "github_inbox"
        with mock.patch.object(
            checkout_module, "__file__", str(installed / "checkout.py")
        ):
            self.assertIsNone(find_checkout())

    def test_packages_are_installed_where_the_app_runs(self) -> None:
        with (
            mock.patch.dict(os.environ, {"UV": "/bin/uv", "UV_LOCKED": "1"}),
            mock.patch.object(sys, "prefix", "/an/environment"),
        ):
            sync = self.checkout._sync_command()
        assert sync
        command, environment = sync
        self.assertEqual(command[:2], ["/bin/uv", "sync"])
        self.assertEqual(environment["UV_PROJECT_ENVIRONMENT"], "/an/environment")
        self.assertNotIn("UV_LOCKED", environment)

    def test_nothing_is_installed_into_the_systems_python(self) -> None:
        with (
            mock.patch.dict(os.environ, {"UV": "/bin/uv"}),
            mock.patch.object(sys, "prefix", sys.base_prefix),
        ):
            self.assertIsNone(self.checkout._sync_command())


class ReloadTest(ProgramTest):
    @override
    def setUp(self) -> None:
        super().setUp()
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        self.clone = Clone(Path(folder.name))
        # Its own environment, because a pull may install packages.
        own = Path(folder.name) / "venv"
        venv.create(own, symlinks=not WINDOWS)
        self.python = str(own / ("Scripts/python.exe" if WINDOWS else "bin/python"))
        self.env["PYTHONPATH"] = str(self.clone.path / "src")
        self.app, link = self.start()
        self.origin, self.key = self.sign_in(link)

    def wait_for(self, check: Callable[[Any], object], what: str) -> Any:
        end = time.monotonic() + 40
        while True:
            try:
                state = self.state(self.origin, self.key)
                if check(state):
                    return state
            except urllib.error.HTTPError as e:
                self.assertEqual(e.code, 503)  # stopping, and nothing else
            self.assertLess(time.monotonic(), end, what)
            time.sleep(0.1)

    def test_a_pull_restarts_the_app_and_loses_nothing(self) -> None:
        before = self.wait_for(lambda state: len(state["threads"]) == 6, "synced")
        one = next(t for t in before["threads"] if t["title"].startswith("Map labels"))
        self.clone.publish(PAGE, add("\n/* new */\n"))
        self.clone.pull()
        body = {"action": "done", "threads": {one["id"]: one["version"]}}
        answer = self.post(self.origin, "actions", body, self.key)
        # the same address and key still work
        after = self.wait_for(lambda s: s["build"] != before["build"], "restarted")
        self.assertTrue(after["states"][one["id"]]["done_until"])
        self.assertEqual(
            after["states"][one["id"]], answer["states"][one["id"]], "kept as it was"
        )
        self.assertTrue(self.gh.notes["1"]["done"])
        sent = [method for method, *_ in self.gh.writes if method == "DELETE"]
        self.assertEqual(len(sent), 1, "sent once")
        words = self.stop(self.app)
        self.assertIn("now runs", words)
        self.assertNotIn("in your browser", words)

    def test_a_version_that_cannot_load_is_not_used(self) -> None:
        before = self.state(self.origin, self.key)
        self.clone.publish(WORKER, add("\ndef (\n"))
        self.clone.pull()
        state = self.wait_for(lambda s: s["status"]["notice"], "told the page")
        self.assertIn("still running", state["status"]["notice"])
        self.assertEqual(state["build"], before["build"])
        self.clone.publish(WORKER, lambda old: old.replace("def (", ""))
        self.clone.pull()
        self.wait_for(lambda s: not s["status"]["notice"], "the next one works")
        self.assertIn("SyntaxError", self.stop(self.app, errors=True))

    def test_a_version_that_stops_is_replaced_by_the_next(self) -> None:
        self.clone.publish(
            WORKER,
            lambda old: old.replace("    app.run()\n", "    sys.exit('Oh no')\n"),
        )
        self.clone.pull()
        assert self.app.stdout
        for line in self.app.stdout:
            if "The new version stopped" in line:
                break
        self.clone.publish(
            WORKER, lambda old: old.replace("sys.exit('Oh no')", "app.run()")
        )
        self.clone.pull()
        self.state(self.origin, self.key)
        self.stop(self.app)

    def test_a_version_that_needs_a_full_restart_says_so(self) -> None:
        self.clone.publish(
            "src/github_inbox/checkout.py",
            lambda old: old.replace('PROTOCOL = "1"', 'PROTOCOL = "next"'),
        )
        self.clone.pull()
        self.wait_for(lambda s: s["status"]["notice"], "told the page")
        self.assertIn("full restart", self.stop(self.app))

    def test_the_app_does_not_outlive_its_reloader(self) -> None:
        self.app.kill()
        self.app.wait()
        end = time.monotonic() + 20
        with self.assertRaises(OSError):  # no more answers
            while time.monotonic() < end:
                try:
                    self.state(self.origin, self.key)
                except urllib.error.HTTPError:  # it is stopping
                    time.sleep(0.05)


if __name__ == "__main__":
    unittest.main()
