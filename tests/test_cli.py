"""Starting, finding and stopping the app."""

import contextlib
import io
import json
import os
import re
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, override
from unittest import mock

from fake_github import FakeGitHub, sample

import github_inbox
from github_inbox import cli
from github_inbox.access import Access
from github_inbox.instance import Instance

WINDOWS = sys.platform == "win32"
if sys.platform == "win32":
    NEW_GROUP = subprocess.CREATE_NEW_PROCESS_GROUP  # so that only the app is stopped
    INTERRUPT = signal.CTRL_BREAK_EVENT
else:
    NEW_GROUP, INTERRUPT = 0, signal.SIGINT


class InstanceTest(unittest.TestCase):
    @override
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.one, self.two = Instance(self.folder), Instance(self.folder)
        self.addCleanup(self.one.release)
        self.addCleanup(self.two.release)

    def test_only_one_copy_runs(self) -> None:
        self.assertTrue(self.one.claim())
        self.assertFalse(self.two.claim())
        self.one.release()
        self.assertTrue(self.two.claim())

    def test_the_second_finds_the_first(self) -> None:
        self.one.claim()
        self.assertIsNone(self.two.find(wait=0))
        self.one.announce(1234, "secret")
        self.assertEqual(self.two.find(wait=0), (1234, "secret"))
        self.one.withdraw()
        self.assertIsNone(self.two.find(wait=0))

    def test_a_half_written_file_is_not_used(self) -> None:
        (self.folder / "running.json").write_text('{"port": 12')
        self.assertIsNone(self.one.find(wait=0))

    def test_what_a_crash_left_is_cleared(self) -> None:
        self.one.announce(1234, "old")
        self.assertTrue(self.two.claim())
        self.assertIsNone(self.two.find(wait=0))

    @unittest.skipIf(WINDOWS, "Windows keeps the folder private instead")
    def test_only_this_user_can_read_the_secret(self) -> None:
        path = self.folder / "running.json"
        path.write_text("someone else's")
        path.chmod(0o666)
        self.one.announce(1234, "secret")
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)


class ProblemTest(unittest.TestCase):
    """What the person is told when the app can't start."""

    @override
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        env = {
            "GITHUB_INBOX_DATA": str(self.folder / "data"),
            "GITHUB_INBOX_TOKEN": "token",
        }
        self.set(mock.patch.dict(os.environ, env))

    def set(self, patch: Any) -> None:
        patch.start()
        self.addCleanup(patch.stop)

    def problem(self, *argv: str) -> str:
        with self.assertRaises(SystemExit) as stopped:
            cli.main(argv)
        message = stopped.exception.code
        assert isinstance(message, str)  # which Python prints, ending with status 1
        return message

    def test_gh_missing_or_signed_out(self) -> None:
        self.set(mock.patch.object(cli, "find_token", return_value=None))
        with mock.patch.object(cli.shutil, "which", return_value=None):
            self.assertIn("isn't installed", self.problem())
        with mock.patch.object(cli.shutil, "which", return_value="/bin/gh"):
            message = self.problem()
        self.assertIn("isn't signed in", message)
        self.assertIn("gh auth login", message)

    def test_port_in_use(self) -> None:
        with socket.create_server(("127.0.0.1", 0)) as other:
            port = other.getsockname()[1]
            message = self.problem("--port", str(port))
        self.assertIn(f"Port {port} can't be used", message)
        self.assertIn("--port", message)

    def test_port_numbers(self) -> None:
        for port in ("-1", "65536", "http", "²"):
            with (
                self.subTest(port=port),
                contextlib.redirect_stderr(io.StringIO()) as shown,
                self.assertRaises(SystemExit),
            ):
                cli.main([f"--port={port}"])
            self.assertIn("from 0 to 65535", shown.getvalue())

    def test_data_that_cannot_be_opened(self) -> None:
        (self.folder / "data").mkdir()
        (self.folder / "data" / "inbox.db").write_text("not a database " * 100)
        self.assertIn("inbox.db", self.problem("--port=0"))

    def test_data_folder_that_cannot_be_used(self) -> None:
        (self.folder / "data").write_text("a file")
        self.assertIn("can't be used", self.problem())


class ShowTest(unittest.TestCase):
    def show(self, **opening: Any) -> tuple[str, str]:
        shown = io.StringIO()
        with (
            mock.patch.object(cli.webbrowser, "open", **opening) as opened,
            contextlib.redirect_stdout(shown),
        ):
            cli.show(1234, Access().secret, browser=True)
        return opened.call_args[0][0], shown.getvalue()

    def test_the_link_stays_out_of_the_terminal_when_a_browser_opens(self) -> None:
        link, shown = self.show(return_value=True)
        self.assertTrue(link.startswith("http://127.0.0.1:1234/#ticket="))
        self.assertNotIn("ticket", shown)

    def test_without_a_browser_the_link_is_printed(self) -> None:
        for opening in (
            {"return_value": False},
            {"side_effect": cli.webbrowser.Error()},
        ):
            with self.subTest(opening=opening):
                link, shown = self.show(**opening)
                self.assertIn(link, shown)


class StopSignalsTest(unittest.TestCase):
    def test_a_first_request_is_noted_and_a_second_is_final(self) -> None:
        for name in ("SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"):
            if number := getattr(signal, name, None):
                self.addCleanup(signal.signal, number, signal.getsignal(number))
        asked, let_go = cli.stop_signals()
        # A plain list, not an Event: the handler may interrupt any code, so it must
        # not wait for a lock that the interrupted code holds.
        self.assertIs(type(asked), list)
        signal.raise_signal(signal.SIGINT)
        self.assertEqual(asked, [signal.SIGINT])
        let_go()
        self.assertEqual(signal.getsignal(signal.SIGINT), signal.SIG_DFL)


class RunTest(unittest.TestCase):
    """The whole program, as its own process."""

    @override
    def setUp(self) -> None:
        gh = FakeGitHub()
        self.addCleanup(gh.server.server_close)
        self.addCleanup(gh.server.shutdown)
        sample(gh)
        self.gh = gh
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.env = {
            **os.environ,
            "GITHUB_INBOX_API": gh.url,
            "GITHUB_INBOX_DATA": folder.name,
            "GITHUB_INBOX_TOKEN": "token",
            "PYTHONPATH": str(Path(github_inbox.__file__).parent.parent),
        }

    def start(self) -> tuple[subprocess.Popen[str], str]:
        """Start the app on a free port. The process and the printed link."""
        app = subprocess.Popen(
            [sys.executable, "-m", "github_inbox", "--port=0", "--no-browser"],
            env=self.env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            creationflags=NEW_GROUP,
        )
        assert app.stdout
        self.addCleanup(app.stdout.close)
        self.addCleanup(app.wait)
        self.addCleanup(app.kill)
        for line in app.stdout:
            if "#ticket=" in line:
                return app, line.strip()
        self.fail("the app ended without printing a link")

    def sign_in(self, link: str) -> tuple[str, str]:
        """What the page does with a link: the server's address and the key."""
        origin, ticket = link.split("/#ticket=")
        return origin, self.post(origin, "session", {"ticket": ticket})["key"]

    def post(self, origin: str, path: str, body: object, key: str = "") -> Any:
        request = urllib.request.Request(
            f"{origin}/api/{path}",
            json.dumps(body).encode(),
            {"Origin": origin, "Authorization": f"Bearer {key}"},
        )
        with urllib.request.urlopen(request, timeout=10) as r:
            return json.load(r)

    def state(self, origin: str, key: str) -> Any:
        request = urllib.request.Request(
            f"{origin}/api/state", headers={"Authorization": f"Bearer {key}"}
        )
        with urllib.request.urlopen(request, timeout=10) as r:
            return json.load(r)

    def stop(self, app: subprocess.Popen[str]) -> str:
        """Ask the app to stop, as Ctrl+C would. Its last words."""
        app.send_signal(INTERRUPT)
        words = app.communicate(timeout=20)[0]
        self.assertEqual(app.returncode, 0, words)
        self.assertNotIn("Traceback", words)
        return words

    def test_start_use_and_stop(self) -> None:
        app, link = self.start()
        origin, key = self.sign_in(link)
        with self.assertRaises(urllib.error.HTTPError):
            self.sign_in(link)  # it works once

        end = time.monotonic() + 15
        while not (threads := self.state(origin, key)["threads"]):
            self.assertLess(time.monotonic(), end, "nothing was synced")
            time.sleep(0.05)
        one = next(t for t in threads if t["title"].startswith("Map labels"))
        body = {"action": "done", "threads": {one["id"]: one["version"]}}
        self.post(origin, "actions", body, key)
        self.assertFalse(self.gh.notes["1"]["done"])  # still waiting for Undo
        self.gh.refuse = {"POST"}
        reply = {"id": one["id"], "text": "Thanks!", "move": ""}
        self.post(origin, "reply", reply, key)
        self.assertIn("Your comment wasn’t posted", self.stop(app))
        self.assertTrue(self.gh.notes["1"]["done"], "sent when it stopped")
        self.assertFalse((self.folder / "running.json").exists())

    def test_starting_again_opens_the_running_copy(self) -> None:
        app, first = self.start()
        again = subprocess.run(
            [sys.executable, "-m", "github_inbox", "--no-browser"],
            env=self.env,
            capture_output=True,
            text=True,
            timeout=20,
        )
        self.assertEqual(again.returncode, 0, again.stderr)
        self.assertIn("already running", again.stdout)
        found = re.search(r"\S+#ticket=\S+", again.stdout)
        assert found
        second = found[0]
        self.assertNotEqual(first, second)
        self.assertEqual(*[link.split("#")[0] for link in (first, second)])
        origin, key = self.sign_in(second)
        self.assertTrue(self.state(origin, key)["full"])
        self.stop(app)

    def test_starting_after_a_crash(self) -> None:
        app, _ = self.start()
        app.kill()
        app.wait()
        self.assertTrue((self.folder / "running.json").exists())
        app, link = self.start()
        self.sign_in(link)
        self.stop(app)

    if sys.platform != "win32":  # Windows ends a program without asking

        def test_the_system_can_stop_it(self) -> None:
            for number in (signal.SIGTERM, signal.SIGHUP):
                with self.subTest(signal=number.name):
                    app, _ = self.start()
                    app.send_signal(number)
                    app.communicate(timeout=20)
                    self.assertEqual(app.returncode, 0)


if __name__ == "__main__":
    unittest.main()
