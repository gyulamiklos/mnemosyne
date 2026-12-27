"""Which project a request is about, where that is not the one open in this app.

The desktop app has one open project and never sets anything here. The hub answers with the same
handlers from its live tree or from somebody's draft, so it says for each call which project is
meant: `hub/allowlist.py` is the only place that calls `use`.
"""

from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path
from typing import Callable, Iterator


class OpenProject:
    """What a handler needs to know of a project besides its database."""

    id: str
    folder: Path
    documents: Path

    def image_file(self, stored: str) -> Path:
        """The file of a photo; `stored` is what `images.path` says."""
        raise NotImplementedError

    def kept(self, source: Path, name: str, make: Callable[[], bytes]) -> bytes:
        """A smaller picture made from `source`, kept if the project keeps such things."""
        return make()

    def write_text(self, text: str, ending: str) -> str:
        """Keep the text of a document; the answer is its `stored_name`."""
        raise NotImplementedError

    def remove_file(self, stored: str) -> None:
        """A document has let go of this file."""
        raise NotImplementedError


_current: ContextVar[OpenProject | None] = ContextVar("open_project", default=None)


def current() -> OpenProject | None:
    return _current.get()


@contextmanager
def use(project: OpenProject) -> Iterator[None]:
    token = _current.set(project)
    try:
        yield
    finally:
        _current.reset(token)


def image_file(stored: str) -> Path:
    project = current()
    return project.image_file(stored) if project else Path(stored)


def kept(source: Path, name: str, make: Callable[[], bytes]) -> bytes:
    project = current()
    return project.kept(source, name, make) if project else make()


def write_text(path: Path, text: str) -> str:
    """Write a text document and give its `stored_name`, which is another one after each change
    where a project never changes a stored file."""
    if project := current():
        return project.write_text(text, path.suffix)
    path.write_text(text, encoding="utf-8")
    return path.name


def remove_file(path: Path) -> None:
    if project := current():
        project.remove_file(path.name)
    else:
        path.unlink(missing_ok=True)
        from . import doc_preview       # here, because the hub imports this module for less
        doc_preview.forget(path)
