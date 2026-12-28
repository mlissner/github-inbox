"""Everything the app keeps, in one SQLite file: JSON documents by kind and id."""

import json
import os
import sqlite3
import sys
import threading
from pathlib import Path
from typing import Any

# Raise this when saved documents change shape. Older files are then started afresh.
FORMAT = 1


def data_dir() -> Path:
    """Where this app keeps its data. Created if needed, and private to its owner."""
    home = Path.home()
    if custom := os.environ.get("GITHUB_INBOX_DATA"):
        folder = Path(custom)
    elif sys.platform == "win32":
        folder = (
            Path(os.environ.get("LOCALAPPDATA") or home / "AppData/Local")
            / "github-inbox"
        )
    elif sys.platform == "darwin":
        folder = home / "Library/Application Support/github-inbox"
    else:
        folder = (
            Path(os.environ.get("XDG_DATA_HOME") or home / ".local/share")
            / "github-inbox"
        )
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    if os.name == "posix":
        folder.chmod(0o700)  # it may have existed already
    return folder


class Store:
    def __init__(self, path: Path) -> None:
        if os.name == "posix":
            # SQLite gives its side files the mode of the main one, so set that before
            # it starts.
            os.close(os.open(path, os.O_CREAT | os.O_RDWR, 0o600))
            path.chmod(0o600)
        self._lock = threading.Lock()
        self._db = sqlite3.connect(path, check_same_thread=False)
        try:
            self._prepare()
        except sqlite3.Error:
            self._db.close()  # Windows can't move or delete a file that is open
            raise

    def _prepare(self) -> None:
        self._db.execute("PRAGMA journal_mode = WAL")
        with self._db:
            if self._db.execute("PRAGMA user_version").fetchone()[0] != FORMAT:
                self._db.execute("DROP TABLE IF EXISTS docs")
                self._db.execute(f"PRAGMA user_version = {FORMAT}")
            self._db.execute(
                "CREATE TABLE IF NOT EXISTS docs"
                " (kind TEXT, id TEXT, data TEXT NOT NULL, PRIMARY KEY (kind, id))"
            )

    def all(self, kind: str) -> dict[str, Any]:
        with self._lock:
            rows = self._db.execute(
                "SELECT id, data FROM docs WHERE kind = ?", (kind,)
            ).fetchall()
        return {doc_id: json.loads(data) for doc_id, data in rows}

    def get(self, kind: str, doc_id: str) -> Any:
        """One document, or None."""
        with self._lock:
            row = self._db.execute(
                "SELECT data FROM docs WHERE kind = ? AND id = ?", (kind, doc_id)
            ).fetchone()
        return json.loads(row[0]) if row else None

    def write(self, *docs: tuple[str, str, Any]) -> None:
        """Save (kind, id, data) documents, all or none. Data None deletes."""
        with self._lock, self._db:
            for kind, doc_id, data in docs:
                if data is None:
                    self._db.execute(
                        "DELETE FROM docs WHERE kind = ? AND id = ?", (kind, doc_id)
                    )
                else:
                    text = json.dumps(data, allow_nan=False)
                    self._db.execute(
                        "INSERT OR REPLACE INTO docs VALUES (?, ?, ?)",
                        (kind, doc_id, text),
                    )

    def close(self) -> None:
        with self._lock:
            self._db.close()
