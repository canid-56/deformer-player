"""Job queue: one GPU worker thread runs separations in FIFO order.

While a job runs, finished samples live in memory (int16 [K, N, 2]) and are
served from there; once done, stems are written as WAV files and served from
disk. Opened result folders are "done" jobs backed by files from the start.
"""
from __future__ import annotations

import gc
import json
import re
import shutil
import threading
import time
import traceback
import uuid
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import soundfile as sf
import torch

from .audio import StemFile, decode, rms_db, to_int16
from .config import (AUDIO_EXTS, CHANNELS, CKPT_DIR, ORIGINAL_NAMES, SAMPLE_RATE, STEM_LABELS, STEM_ORDER,
                     settings)
from .config import device as config_device

ORIGINAL = "mix"
# "stopped": cancelled with the finished part written to disk; can be resumed.
TERMINAL = ("done", "stopped", "error", "cancelled")
HAS_FILES = ("done", "stopped")


class Cancelled(Exception):
    pass


@dataclass
class Job:
    id: str
    filename: str
    source_path: str | None
    output_dir: str
    model: str
    stems: list[str]
    overlap: float
    status: str = "queued"
    phase: str = "waiting"
    queue_position: int | None = None
    total_samples: int = 0
    done_samples: int = 0
    elapsed_sec: float = 0.0
    error: str | None = None
    created_at: float = field(default_factory=time.time)
    stem_rms_db: dict = field(default_factory=dict)
    stem_labels: dict = field(default_factory=dict)
    has_original: bool = True
    # internal
    version: int = 0
    cancel: threading.Event = field(default_factory=threading.Event)
    keep_partial: bool = False             # on cancel: write what is finished (-> "stopped")
    prior: tuple | None = None             # resuming: (files, done_samples) of the stopped result
    pcm: np.ndarray | None = None          # running: int16 [K, N, 2]
    mix_pcm: np.ndarray | None = None      # running: int16 [N, 2]
    files: dict = field(default_factory=dict)  # done: stem id / "mix" -> StemFile

    def touch(self):
        self.version += 1

    def to_api(self) -> dict:
        return dict(
            id=self.id, filename=self.filename, source_path=self.source_path, output_dir=self.output_dir,
            model=self.model, stems=self.stems, stem_labels=self.stem_labels, has_original=self.has_original,
            overlap=self.overlap, status=self.status, phase=self.phase, queue_position=self.queue_position,
            sample_rate=SAMPLE_RATE, channels=CHANNELS, total_samples=self.total_samples,
            done_samples=self.done_samples, elapsed_sec=round(self.elapsed_sec, 2), error=self.error,
            created_at=self.created_at, stem_rms_db={k: round(v, 1) for k, v in self.stem_rms_db.items()},
        )

    # ------------------------------------------------------------ audio access
    def available(self, stem: str) -> int:
        if stem == ORIGINAL:
            return self.total_samples if self.has_original and (self.mix_pcm is not None or ORIGINAL in self.files) else 0
        return self.total_samples if self.status == "done" else self.done_samples

    def read(self, stem: str, start: int, end: int) -> np.ndarray:
        """int16 [n, 2] for [start, end) of a stem or the original (caller clamps to `available`)."""
        if stem in self.files:
            return self.files[stem].read(start, end)
        if stem == ORIGINAL and self.mix_pcm is not None:
            return self.mix_pcm[start:end]
        pcm = self.pcm
        if pcm is not None and stem in self.stems:
            return pcm[self.stems.index(stem), start:end]
        raise KeyError(stem)

    def stem_path(self, stem: str) -> Path | None:
        f = self.files.get(stem)
        return f.path if f else None


def stem_id(name: str) -> str:
    return re.sub(r"\s+", "_", name.strip()).lower()


def stem_sort_key(sid: str):
    return (STEM_ORDER.index(sid) if sid in STEM_ORDER else len(STEM_ORDER), sid)


def scan_stem_folder(folder: Path) -> tuple[dict[str, Path], Path | None]:
    """{stem id: file} and the original file (if any) for a folder of separated stems."""
    stems: dict[str, Path] = {}
    original = None
    for p in sorted(folder.iterdir()):
        if not p.is_file() or p.suffix.lower() not in AUDIO_EXTS or p.name.startswith("."):
            continue
        sid = stem_id(p.stem)
        if sid in ORIGINAL_NAMES:
            original = original or p
        elif sid not in stems:
            stems[sid] = p
    return stems, original


def looks_like_stem_folder(folder: Path) -> bool:
    try:
        stems, _ = scan_stem_folder(folder)
    except OSError:
        return False
    known = [s for s in stems if s in STEM_LABELS]
    return len(stems) >= 2 and (len(known) >= 2 or (folder / "meta.json").exists())


class JobManager:
    def __init__(self):
        self.jobs: dict[str, Job] = {}
        self.queue: deque[str] = deque()
        self.cond = threading.Condition()
        self._model_name: str | None = None
        self._model = None
        self._reserved: set[str] = set()
        threading.Thread(target=self._worker, name="separation-worker", daemon=True).start()

    # ------------------------------------------------------------ queue
    def create(self, source: Path, model: str, stems: list[str], overlap: float, filename: str | None = None) -> Job:
        if not (CKPT_DIR / f"{model}.pt").exists():
            raise ValueError(f"モデルのチェックポイントがありません: {model}")
        if not source.is_file():
            raise ValueError(f"ファイルが見つかりません: {source}")
        known = [s for s in STEM_ORDER[:12] if s in stems]
        if not known:
            raise ValueError("ステムを1つ以上選んでください")
        out = self._reserve_output_dir(source.stem)
        job = Job(id=uuid.uuid4().hex[:12], filename=filename or source.name, source_path=str(source),
                  output_dir=str(out), model=model, stems=known, overlap=float(overlap),
                  stem_labels={s: STEM_LABELS[s] for s in known})
        with self.cond:
            self.jobs[job.id] = job
            self.queue.append(job.id)
            self._update_positions()
            self.cond.notify()
        return job

    def _reserve_output_dir(self, name: str) -> Path:
        base = settings.output_dir
        safe = re.sub(r'[<>:"/\\|?*]', "_", name).strip() or "result"
        for n in range(1, 1000):
            cand = base / (safe if n == 1 else f"{safe} ({n})")
            if not cand.exists() and str(cand) not in self._reserved:
                self._reserved.add(str(cand))
                return cand
        raise RuntimeError("書き出し先のフォルダ名を決められません")

    def _update_positions(self):
        for i, jid in enumerate(self.queue):
            j = self.jobs[jid]
            if j.queue_position != i:
                j.queue_position = i
                j.touch()

    def cancel(self, job_id: str, keep: bool = False):
        """Stop a job. keep=True writes the finished part (status "stopped", resumable);
        keep=False discards this song's result files (status "cancelled")."""
        with self.cond:
            job = self.jobs.get(job_id)
            if not job:
                raise KeyError(job_id)
            if job.status == "queued":
                self.queue.remove(job_id)
                self._update_positions()
                if keep and job.done_samples > 0 and job.files:   # a queued resume: back to stopped
                    job.status, job.phase, job.queue_position = "stopped", "finished", None
                    job.touch()
                else:
                    self._discard(job)
            elif job.status == "running":
                job.keep_partial = keep
                job.cancel.set()
            elif job.status == "stopped" and not keep:
                self._discard(job)

    def resume(self, job_id: str) -> Job:
        with self.cond:
            job = self.jobs.get(job_id)
            if not job:
                raise KeyError(job_id)
            if job.status != "stopped":
                raise ValueError("途中で止めた分離だけ再開できます")
            if not job.source_path or not Path(job.source_path).is_file():
                raise ValueError(f"元の曲が見つかりません: {job.source_path}")
            if not (CKPT_DIR / f"{job.model}.pt").exists():
                raise ValueError(f"モデルのチェックポイントがありません: {job.model}")
            job.status, job.phase, job.error = "queued", "waiting", None
            job.cancel.clear()
            job.keep_partial = False
            job.created_at = job.created_at or time.time()
            self.queue.append(job.id)
            self._update_positions()
            job.touch()
            self.cond.notify()
            return job

    def _discard(self, job: Job):
        """Mark cancelled and delete the files this app wrote for the job (exports are kept)."""
        job.status, job.phase, job.queue_position = "cancelled", "finished", None
        job.pcm = job.mix_pcm = None
        job.files = {}
        self._reserved.discard(job.output_dir)
        out = Path(job.output_dir)
        if out.is_dir():
            for name in [f"{s}.wav" for s in job.stems] + ["mix.wav", "meta.json"]:
                (out / name).unlink(missing_ok=True)
            try:
                out.rmdir()  # only if nothing else (e.g. exports) is left
            except OSError:
                pass
        job.touch()

    def list(self) -> list[Job]:
        return sorted(self.jobs.values(), key=lambda j: j.created_at, reverse=True)

    def active_for(self, path: str) -> Job | None:
        for j in self.list():
            if j.source_path == path and j.status in ("queued", "running"):
                return j
        return None

    # ------------------------------------------------------------ results
    def open_folder(self, folder: Path) -> Job:
        folder = folder.resolve()
        for j in self.jobs.values():
            if j.status in HAS_FILES + ("queued", "running") and Path(j.output_dir) == folder:
                return j
        if not folder.is_dir():
            raise ValueError(f"フォルダが見つかりません: {folder}")
        stem_files, original = scan_stem_folder(folder)
        if not stem_files:
            raise ValueError("このフォルダには音声ファイルがありません")
        meta = {}
        if (folder / "meta.json").exists():
            try:
                meta = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
            except ValueError:
                meta = {}
        ids = sorted(stem_files, key=stem_sort_key)
        files = {s: StemFile(stem_files[s]) for s in ids}
        if original:
            files[ORIGINAL] = StemFile(original)
        partial = bool(meta.get("partial"))
        total = int(meta.get("total_samples") or max(f.frames for f in files.values()))
        done = int(meta.get("done_samples") or total) if partial else total
        rms = meta.get("stem_rms_db") or {s: files[s].window_rms_db() for s in ids}
        job = Job(id=uuid.uuid4().hex[:12], filename=meta.get("source", folder.name),
                  source_path=meta.get("source_path"), output_dir=str(folder),
                  model=meta.get("model", "external"), stems=ids, overlap=meta.get("overlap", 0.0),
                  status="stopped" if partial else "done", phase="finished", total_samples=total, done_samples=done,
                  elapsed_sec=meta.get("elapsed_sec", 0.0), created_at=meta.get("created_at", folder.stat().st_mtime),
                  stem_rms_db=rms, stem_labels={s: STEM_LABELS.get(s, stem_files[s].stem) for s in ids},
                  has_original=original is not None, files=files)
        self.jobs[job.id] = job
        return job

    # ------------------------------------------------------------ worker
    def _worker(self):
        while True:
            with self.cond:
                while not self.queue:
                    self.cond.wait()
                job = self.jobs[self.queue.popleft()]
                job.status, job.phase, job.queue_position = "running", "loading_model", None
                job.touch()
                self._update_positions()
            try:
                self._run(job)
            except Cancelled:
                if job.keep_partial and job.done_samples > 0 and (job.pcm is not None or job.files):
                    if job.pcm is not None:
                        self._write_result(job, partial=True)
                    # else: stopped before the resume switched to memory; the files on disk still hold it
                    job.status, job.phase = "stopped", "finished"
                    job.pcm = job.mix_pcm = None
                    job.prior = None
                    self._reserved.discard(job.output_dir)
                    job.touch()
                else:
                    self._discard(job)
            except torch.OutOfMemoryError:
                self._fail(job, "GPUメモリが不足しました。ほかのGPUを使うアプリを閉じるか、DeFormer-S を使ってください。")
            except Exception as e:  # noqa: BLE001 - report anything to the UI
                traceback.print_exc()
                self._fail(job, str(e) or type(e).__name__)
            finally:
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()

    def _fail(self, job: Job, msg: str):
        self._reserved.discard(job.output_dir)
        if job.prior:
            # A failed resume falls back to the earlier partial result on disk.
            job.files, job.done_samples = job.prior
            job.prior = None
            job.pcm = job.mix_pcm = None
            job.status, job.phase, job.error = "stopped", "finished", msg
        else:
            job.pcm = job.mix_pcm = None
            job.status, job.phase, job.error = "error", "finished", msg
            out = Path(job.output_dir)
            if out.exists() and not (out / "meta.json").exists():
                shutil.rmtree(out, ignore_errors=True)
        job.touch()

    def _get_model(self, name: str):
        from deformer import load_model
        if self._model_name != name:
            self._model = None
            gc.collect()
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
            self._model = load_model(str(CKPT_DIR / f"{name}.pt"), device=config_device())
            self._model_name = name
        return self._model

    def _check(self, job: Job):
        if job.cancel.is_set():
            raise Cancelled()

    def _run(self, job: Job):
        from lowmem import LowMemSeparator

        model = self._get_model(job.model)
        self._check(job)
        job.phase = "decoding"
        job.touch()
        wav = decode(job.source_path)                       # float32 [N, 2]
        n = len(wav)
        if n == 0:
            raise RuntimeError("音声が空です")
        start = 0
        pcm = np.zeros((len(job.stems), n, CHANNELS), dtype=np.int16)
        if job.done_samples > 0 and job.files:
            # Resume: reload the finished part, then serve from memory while continuing.
            if job.total_samples and job.total_samples != n:
                raise RuntimeError("元の曲が前回と変わっているため再開できません")
            start = job.done_samples
            for i, s in enumerate(job.stems):
                pcm[i, :start] = job.files[s].read(0, start)
            job.prior = (job.files, job.done_samples)
        job.pcm = pcm
        job.mix_pcm = to_int16(wav)
        job.files = {}
        job.total_samples = n
        job.phase = "separating"
        job.touch()
        self._check(job)

        sep = LowMemSeparator(model, overlap=job.overlap, group=1)
        names = sep.select(job.stems)
        assert names == job.stems, (names, job.stems)
        best = np.array([10 ** (job.stem_rms_db.get(s, -200) / 20) for s in names]) if start else np.zeros(len(names))
        t0 = time.time() - job.elapsed_sec
        done = start
        for _, chunk in sep.iter_tensor(torch.from_numpy(wav.T.copy()), start_sample=start):   # [K, C, m]
            self._check(job)
            m = chunk.shape[-1]
            block = chunk.clamp(-1, 1).numpy()
            job.pcm[:, done:done + m] = to_int16(block.transpose(0, 2, 1))
            best = np.maximum(best, np.sqrt(np.mean(block.astype(np.float64) ** 2, axis=(1, 2))))
            done += m
            job.done_samples = done
            job.elapsed_sec = time.time() - t0
            job.stem_rms_db = {s: rms_db(best[i]) for i, s in enumerate(names)}
            job.touch()

        job.phase = "writing"
        job.touch()
        self._write_result(job)
        job.status, job.phase = "done", "finished"
        job.pcm = job.mix_pcm = None
        job.prior = None
        self._reserved.discard(job.output_dir)
        job.touch()

    def _write_result(self, job: Job, partial: bool = False):
        """Write stems (only the finished part when `partial`), the original and meta.json."""
        out = Path(job.output_dir)
        out.mkdir(parents=True, exist_ok=True)
        end = job.done_samples if partial else job.total_samples
        files = {}
        for i, s in enumerate(job.stems):
            p = out / f"{s}.wav"
            sf.write(str(p), job.pcm[i, :end], SAMPLE_RATE, subtype="PCM_16")
            files[s] = StemFile(p)
        p = out / "mix.wav"
        if not p.exists() or StemFile(p).frames != job.total_samples:
            sf.write(str(p), job.mix_pcm, SAMPLE_RATE, subtype="PCM_16")
        files[ORIGINAL] = StemFile(p)
        meta = dict(source=job.filename, source_path=job.source_path, model=job.model, stems=job.stems,
                    overlap=job.overlap, duration=job.total_samples / SAMPLE_RATE, created_at=time.time(),
                    elapsed_sec=round(job.elapsed_sec, 2), stem_rms_db=job.stem_rms_db, sample_rate=SAMPLE_RATE,
                    partial=partial, done_samples=end, total_samples=job.total_samples)
        (out / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
        job.files = files


manager = JobManager()
