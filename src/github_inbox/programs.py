"""Finds the other programs that this one uses."""

import os


def find_program(name: str) -> str | None:
    """Its full path. Windows would otherwise try the current folder first."""
    if os.name == "nt":
        name += ".exe"
    for folder in os.environ.get("PATH", "").split(os.pathsep):
        path = os.path.join(folder, name)
        if os.path.isabs(folder) and os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    return None
