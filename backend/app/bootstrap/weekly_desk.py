"""Seed the trusted weekly desk from a source checkout once per data directory."""

import logging
import runpy
from pathlib import Path
from tempfile import TemporaryDirectory

from app.extensions.packages import ExtensionPackageStore
from app.services.ext_pages import PagePackStore

_BUILD = Path(__file__).resolve().parents[3] / "examples/weekly_desk/build.py"
_ID = "research.weekly-desk"
log = logging.getLogger(__name__)


def seed_weekly_desk(data_dir: Path) -> None:
    store = ExtensionPackageStore(data_dir)
    # Keep the decision outside the package so a later uninstall stays effective.
    marker = store.root / ".weekly-desk-seeded"
    try:
        if marker.exists() or not _BUILD.is_file():
            return
        if store.root.is_symlink():
            raise ValueError("Unexpected extension directory link")
        if (store.root / _ID).exists():
            marker.touch(exist_ok=False)
            return
        if any(p.path == "/weekly-desk" for p in PagePackStore(data_dir).list()):
            return
        with TemporaryDirectory() as temp:
            archive = Path(temp) / "weekly.zip"
            runpy.run_path(str(_BUILD))["build"](archive)
            payload = archive.read_bytes()
        preview = store.inspect(payload)
        if preview["manifest"]["id"] != _ID:
            raise ValueError("Unexpected weekly desk package ID")
        if preview["revision"] != store._revision(None):
            return
        store.install(payload, preview["digest"], preview["revision"])
        marker.touch(exist_ok=False)
        log.info("Installed weekly desk %s", preview["manifest"]["version"])
    except Exception:  # Optional extension failures must not block the host.
        log.exception("Weekly desk setup failed; continuing host startup")
