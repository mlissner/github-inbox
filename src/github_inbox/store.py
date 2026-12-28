"""Everything the app keeps, in one SQLite file: small JSON documents by kind and id."""

import json
import os
import sqlite3
import sys
import threading
from pathlib import Path


def data_dir():
    if custom := os.environ.get("GITHUB_INBOX_DATA"):
        path = Path(custom)
    elif sys.platform == "win32":
        path = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData/Local") / "github-inbox"
    elif sys.platform == "darwin":
        path = Path.home() / "Library/Application Support/github-inbox"
    else:
        path = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share") / "github-inbox"
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    return path


class Store:
    def __init__(self, path):
        self.lock = threading.Lock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        try:
            self.db.execute("PRAGMA journal_mode=WAL")
            self.db.execute("CREATE TABLE IF NOT EXISTS docs (kind TEXT, id TEXT, data TEXT NOT NULL, PRIMARY KEY (kind, id))")
            self.db.commit()
        except sqlite3.Error:
            self.db.close()  # Windows keeps an open file locked
            raise
        if os.name == "posix":
            os.chmod(path, 0o600)

    def all(self, kind):
        with self.lock:
            return {i: json.loads(d) for i, d in self.db.execute("SELECT id, data FROM docs WHERE kind = ?", (kind,))}

    def write(self, *docs):
        """Save (kind, id, data) documents together. data None deletes."""
        with self.lock, self.db:
            for kind, i, data in docs:
                if data is None:
                    self.db.execute("DELETE FROM docs WHERE kind = ? AND id = ?", (kind, i))
                else:
                    self.db.execute("INSERT OR REPLACE INTO docs VALUES (?, ?, ?)", (kind, i, json.dumps(data)))

    def close(self):
        with self.lock:
            self.db.close()
