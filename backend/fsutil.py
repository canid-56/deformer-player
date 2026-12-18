"""Folder listing, result folders, native folder dialog and Explorer."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .audio import probe
from .config import AUDIO_EXTS, settings
from .jobs import looks_like_stem_folder, manager, scan_stem_folder

_pool = ThreadPoolExecutor(max_workers=8)


def _result_index() -> dict[str, dict]:
    """source_path -> newest result (folder, partial), from meta.json files in output_dir."""
    index: dict[str, dict] = {}
    for r in list_results():
        src = r.get("source_path")
        if src and (src not in index or r["created_at"] > index[src]["created_at"]):
            index[src] = r
    return index


def list_dir(path: Path) -> dict:
    path = path.resolve()
    if not path.is_dir():
        raise ValueError(f"フォルダが見つかりません: {path}")
    dirs, files = [], []
    for p in path.iterdir():
        if p.name.startswith(".") or p.name.startswith("$"):
            continue
        try:
            if p.is_dir():
                dirs.append(p)
            elif p.suffix.lower() in AUDIO_EXTS:
                files.append(p)
        except OSError:
            continue
    dirs.sort(key=lambda p: p.name.lower())
    files.sort(key=lambda p: p.name.lower())
    probes = list(_pool.map(probe, files))
    openable = list(_pool.map(looks_like_stem_folder, dirs))
    results = _result_index()
    entries = []
    for d, ok in zip(dirs, openable):
        entries.append(dict(name=d.name, path=str(d), type="dir", size=None, duration=None, format=None,
                            job=None, result_dir=None, result_partial=False, openable=ok))
    for f, (duration, fmt) in zip(files, probes):
        job = manager.active_for(str(f))
        entries.append(dict(
            name=f.name, path=str(f), type="audio", size=f.stat().st_size, duration=duration, format=fmt,
            job=dict(id=job.id, status=job.status,
                     progress=job.done_samples / job.total_samples if job.total_samples else 0.0,
                     queue_position=job.queue_position) if job else None,
            result_dir=results[str(f)]["path"] if str(f) in results else None,
            result_partial=results[str(f)]["partial"] if str(f) in results else False,
            openable=False))
    parent = str(path.parent) if path.parent != path else None
    return dict(path=str(path), parent=parent, entries=entries)


def list_results() -> list[dict]:
    out = settings.output_dir
    results = []
    if not out.is_dir():
        return results
    for d in out.iterdir():
        if not d.is_dir() or d.name.startswith((".", "_")):
            continue
        meta_file = d / "meta.json"
        if meta_file.exists():
            try:
                m = json.loads(meta_file.read_text(encoding="utf-8"))
            except ValueError:
                continue
            total = m.get("total_samples") or 0
            results.append(dict(path=str(d), name=d.name, source=m.get("source", d.name),
                                source_path=m.get("source_path"), model=m.get("model", "?"),
                                stems=m.get("stems", []), duration=m.get("duration", 0.0),
                                created_at=m.get("created_at", d.stat().st_mtime),
                                partial=bool(m.get("partial")),
                                progress=(m.get("done_samples", total) / total) if total else 1.0))
        elif looks_like_stem_folder(d):
            stems, _ = scan_stem_folder(d)
            results.append(dict(path=str(d), name=d.name, source=d.name, source_path=None, model="external",
                                stems=list(stems), duration=0.0, created_at=d.stat().st_mtime,
                                partial=False, progress=1.0))
    results.sort(key=lambda r: r["created_at"], reverse=True)
    return results


_PICK_SCRIPT = r"""
import sys, tkinter as tk
from tkinter import filedialog
root = tk.Tk()
root.withdraw()
root.attributes("-topmost", True)
root.update()
path = filedialog.askdirectory(parent=root, initialdir=sys.argv[1] or None, title=sys.argv[2], mustexist=True)
sys.stdout.write(path or "")
"""


def pick_dir(initial: str | None, title: str | None) -> str | None:
    """Show the OS folder dialog (in a child process so Tk never runs in the server thread)."""
    env = dict(os.environ, PYTHONIOENCODING="utf-8")
    flags = {"creationflags": subprocess.CREATE_NO_WINDOW} if sys.platform == "win32" else {}
    r = subprocess.run([sys.executable, "-c", _PICK_SCRIPT, initial or "", title or "フォルダを選択"],
                       capture_output=True, env=env, timeout=3600, **flags)
    path = r.stdout.decode("utf-8").strip()
    return os.path.normpath(path) if path else None


def reveal(path: Path):
    """Open Explorer on a folder, or with a file selected."""
    if not path.exists():
        raise ValueError(f"見つかりません: {path}")
    if sys.platform == "win32":
        if path.is_file():
            subprocess.Popen(["explorer", f"/select,{path}"])
        else:
            subprocess.Popen(["explorer", str(path)])
    elif sys.platform == "darwin":
        subprocess.Popen(["open", "-R", str(path)] if path.is_file() else ["open", str(path)])
    else:
        subprocess.Popen(["xdg-open", str(path if path.is_dir() else path.parent)])
