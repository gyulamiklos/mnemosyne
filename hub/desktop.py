"""The desktop app's handlers and schema, loaded for the hub. The only module here that
imports the handlers of `backend`, and only when `load` is called.

Importing `backend.main` opens a project at once. On the hub that is an empty one in a folder of
its own, and it is sealed right after: whatever still asks for it raises an error.
"""

import os
import sys
from pathlib import Path
from types import ModuleType

FOLDER = "desktop"


def load(data_dir: Path) -> ModuleType:
    """`backend.main`. In a process that has the desktop app open already (the tests) that app
    is left alone; `check_sealed` keeps such a process from serving anybody."""
    if "backend.project_manager" not in sys.modules:
        folder = data_dir.resolve() / FOLDER
        folder.mkdir(exist_ok=True)
        os.environ["MNEMOSYNE_APP_DIR"] = str(folder)     # read once, while it is imported
        from backend import project_manager
        project_manager.project_manager.seal()
    from backend import main
    return main


def check_sealed() -> None:
    from backend import project_manager
    if type(project_manager.project_manager) is not project_manager.SealedProjectManager:
        raise RuntimeError("the desktop app's own project is open in this process")
