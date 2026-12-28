"""Saving to disk."""

import os
import stat
import tempfile
import unittest
from pathlib import Path
from typing import override
from unittest import mock

from github_inbox.store import Store, data_dir


class StoreTest(unittest.TestCase):
    @override
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.path = self.folder / "inbox.db"

    def open(self) -> Store:
        store = Store(self.path)
        self.addCleanup(store.close)
        return store

    def test_documents_come_back(self) -> None:
        store = self.open()
        store.write(
            ("thread", "a", {"n": 1}), ("thread", "b", {"n": 2}), ("config", "a", "é")
        )
        store.write(("thread", "b", None), ("thread", "a", {"n": 3}))
        store.close()
        again = self.open()
        self.assertEqual(again.all("thread"), {"a": {"n": 3}})
        self.assertEqual(again.all("config"), {"a": "é"})
        self.assertEqual(again.get("thread", "a"), {"n": 3})
        self.assertIsNone(again.get("thread", "b"))

    def test_writes_are_all_or_nothing(self) -> None:
        store = self.open()
        with self.assertRaises(ValueError):
            store.write(("thread", "a", 1), ("thread", "b", float("nan")))
        self.assertEqual(store.all("thread"), {})

    def test_files_from_another_format_start_afresh(self) -> None:
        store = self.open()
        store.write(("thread", "a", 1))
        store._db.execute("PRAGMA user_version = 99")
        store.close()
        self.assertEqual(self.open().all("thread"), {})

    @unittest.skipIf(os.name == "nt", "Windows keeps the user's folders private itself")
    def test_only_the_owner_can_read_it(self) -> None:
        self.folder.chmod(0o755)
        self.path.touch(mode=0o644)
        with mock.patch.dict(os.environ, {"GITHUB_INBOX_DATA": str(self.folder)}):
            self.assertEqual(data_dir(), self.folder)
        self.open().write(("thread", "a", 1))
        modes = {p.name: stat.S_IMODE(p.stat().st_mode) for p in self.folder.iterdir()}
        self.assertEqual(set(modes.values()), {0o600}, modes)
        self.assertGreater(len(modes), 1, "SQLite's side files are there too")
        self.assertEqual(stat.S_IMODE(self.folder.stat().st_mode), 0o700)


if __name__ == "__main__":
    unittest.main()
