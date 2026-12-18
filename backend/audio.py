"""Audio decoding / probing (ffmpeg) and stem-file access."""
from __future__ import annotations

import functools
import hashlib
import re
import shutil
import subprocess
import sys
import threading
from pathlib import Path

import numpy as np
import soundfile as sf

from .config import CACHE_DIR, CHANNELS, SAMPLE_RATE

_probe_cache: dict = {}
_probe_lock = threading.Lock()
# No console window flashing up for every ffmpeg call on Windows.
_NO_WINDOW = {"creationflags": subprocess.CREATE_NO_WINDOW} if sys.platform == "win32" else {}


@functools.cache
def ffmpeg() -> str:
    """ffmpeg on PATH if installed, otherwise the binary bundled with imageio-ffmpeg."""
    found = shutil.which("ffmpeg")
    if found:
        return found
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def decode(path: str | Path) -> np.ndarray:
    """Any format ffmpeg reads -> float32 [samples, 2] at 44.1 kHz."""
    cmd = [ffmpeg(), "-v", "error", "-i", str(path), "-vn", "-ac", str(CHANNELS), "-ar", str(SAMPLE_RATE),
           "-f", "f32le", "pipe:1"]
    r = subprocess.run(cmd, capture_output=True, **_NO_WINDOW)
    if r.returncode != 0:
        raise RuntimeError(f"音声を読み込めません: {r.stderr.decode(errors='replace').strip()[-300:]}")
    return np.frombuffer(r.stdout, dtype=np.float32).reshape(-1, CHANNELS).copy()


def probe(path: Path) -> tuple[float | None, str | None]:
    """(duration seconds, short format string), cached by path + mtime + size."""
    try:
        st = path.stat()
    except OSError:
        return None, None
    key = (str(path), st.st_mtime_ns, st.st_size)
    with _probe_lock:
        if key in _probe_cache:
            return _probe_cache[key]
    result: tuple[float | None, str | None] = (None, None)
    try:
        result = _probe_ffmpeg(path)
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    with _probe_lock:
        _probe_cache[key] = result
    return result


_DURATION = re.compile(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)")
_AUDIO = re.compile(r"Stream #\S+.*?Audio:\s*([^,\s]+)[^,]*,\s*(\d+)\s*Hz[^,]*,[^,]*,\s*([^,\s(]+)(?:\s*\((\d+)\s*bit\))?"
                    r"(?:,\s*(\d+)\s*kb/s)?")
_LOSSLESS = {"flac", "alac", "wavpack", "ape", "tta"}


def _probe_ffmpeg(path: Path) -> tuple[float | None, str | None]:
    """Duration and a short format string ("FLAC 48k/24", "MP3 320k") from `ffmpeg -i` output."""
    r = subprocess.run([ffmpeg(), "-hide_banner", "-i", str(path)], capture_output=True, timeout=15, **_NO_WINDOW)
    text = r.stderr.decode("utf-8", errors="replace")
    m = _DURATION.search(text)
    duration = int(m[1]) * 3600 + int(m[2]) * 60 + float(m[3]) if m else None
    a = _AUDIO.search(text)
    if not a:
        return duration, None
    codec, sr, sample_fmt, bits, kbps = a.groups()
    khz = int(sr) // 1000
    if codec.startswith("pcm_"):
        depth = bits or re.sub(r"\D", "", codec.split("_")[1]) or "?"
        return duration, f"WAV {khz}k/{depth}"
    if codec in _LOSSLESS:
        depth = bits or {"s16": "16", "s16p": "16", "s32": "24", "s32p": "24"}.get(sample_fmt, "")
        return duration, f"{codec.upper()} {khz}k/{depth}" if depth else f"{codec.upper()} {khz}k"
    if not kbps:
        b = re.search(r"bitrate:\s*(\d+)\s*kb/s", text)
        kbps = b[1] if b else None
    return duration, f"{codec.upper()} {kbps}k" if kbps else codec.upper()


def to_int16(x: np.ndarray) -> np.ndarray:
    return (np.clip(x, -1.0, 1.0) * 32767.0).round().astype(np.int16)


class StemFile:
    """Random access to a stem (or original) file as 44.1 kHz stereo int16.

    Files already at 44.1 kHz that libsndfile reads are used in place; anything
    else is converted once into .cache/ (keyed by path + mtime + size).
    """

    def __init__(self, path: Path):
        self.source = path
        self.path = self._playable(path)
        with sf.SoundFile(str(self.path)) as f:
            self.frames = f.frames
            self.channels = f.channels

    @staticmethod
    def _playable(path: Path) -> Path:
        try:
            info = sf.info(str(path))
            if info.samplerate == SAMPLE_RATE and info.channels in (1, 2):
                return path
        except (RuntimeError, sf.LibsndfileError):
            pass
        st = path.stat()
        digest = hashlib.sha1(f"{path}|{st.st_mtime_ns}|{st.st_size}".encode()).hexdigest()[:16]
        out = CACHE_DIR / "converted" / f"{digest}.wav"
        if not out.exists():
            out.parent.mkdir(parents=True, exist_ok=True)
            tmp = out.with_suffix(".tmp.wav")
            r = subprocess.run([ffmpeg(), "-y", "-v", "error", "-i", str(path), "-vn", "-ac", str(CHANNELS),
                                "-ar", str(SAMPLE_RATE), "-c:a", "pcm_s16le", str(tmp)], capture_output=True,
                               **_NO_WINDOW)
            if r.returncode != 0:
                raise RuntimeError(f"変換できません: {path.name}")
            tmp.replace(out)
        return out

    def read(self, start: int, end: int) -> np.ndarray:
        """int16 [n, 2] for [start, end); zero-padded past the end of the file."""
        n = max(0, end - start)
        out = np.zeros((n, CHANNELS), dtype=np.int16)
        if start < self.frames and n:
            with sf.SoundFile(str(self.path)) as f:
                f.seek(start)
                data = f.read(min(n, self.frames - start), dtype="int16", always_2d=True)
            if data.shape[1] == 1:
                data = np.repeat(data, CHANNELS, axis=1)
            out[: len(data)] = data[:, :CHANNELS]
        return out

    def read_float(self) -> np.ndarray:
        data, _ = sf.read(str(self.path), dtype="float32", always_2d=True)
        return np.repeat(data, CHANNELS, axis=1) if data.shape[1] == 1 else data[:, :CHANNELS]

    def window_rms_db(self, window: int = 4 * SAMPLE_RATE) -> float:
        """Loudest per-window RMS (dBFS), matching Job.stem_rms_db."""
        best = 0.0
        with sf.SoundFile(str(self.path)) as f:
            for block in f.blocks(blocksize=window, dtype="float32", always_2d=True):
                best = max(best, float(np.sqrt(np.mean(block.astype(np.float64) ** 2))))
        return rms_db(best)


def rms_db(rms: float) -> float:
    return float(20 * np.log10(max(rms, 1e-9)))
