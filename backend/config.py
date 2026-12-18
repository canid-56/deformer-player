"""Paths, persistent settings, model catalogue and stem names."""
from __future__ import annotations

import json
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CKPT_DIR = ROOT / "checkpoints"
CACHE_DIR = ROOT / ".cache"
SETTINGS_FILE = ROOT / "settings.json"
FRONTEND_DIST = ROOT / "frontend" / "dist"

SAMPLE_RATE = 44100
CHANNELS = 2

# speed: processing time / song length, 12 stems, overlap 0.25.
#   gpu: measured on an RTX 4060 Laptop (8 GB).
#   cpu: DeFormer-S measured on a Core i7-13620H; the others scaled from their GPU ratio (rough).
# quality: paper / README cSDR "All" on the 12-stem benchmark.
MODELS = [
    dict(id="deformer_s", label="DeFormer-S", params="46.0M", gpu_speed=2.2, cpu_speed=115, quality=7.36,
         recommended=True),
    dict(id="deformer_m", label="DeFormer-M", params="152.5M", gpu_speed=6.5, cpu_speed=340, quality=7.88,
         recommended=False),
    dict(id="deformer_paper_adv", label="DeFormer 論文版 + 敵対的FT", params="155.8M", gpu_speed=2.3,
         cpu_speed=120, quality=6.96, recommended=False),
    dict(id="deformer_paper", label="DeFormer 論文版", params="155.8M", gpu_speed=2.3, cpu_speed=120,
         quality=6.56, recommended=False),
]

STEM_LABELS = {
    "drums": "ドラム", "bass": "ベース", "vocals": "ボーカル", "piano": "ピアノ",
    "ac_guitar": "アコースティックギター", "e_guitar": "エレキギター", "wind": "管楽器",
    "pitched_perc": "音程打楽器", "keys": "キーボード/シンセ", "sitar": "シタール",
    "sfx": "効果音", "strings": "弦楽器",
    # common names from other separators (Demucs, Spleeter, UVR, ...)
    "other": "その他", "guitar": "ギター", "instrumental": "インスト", "accompaniment": "伴奏",
    "vocal": "ボーカル", "drum": "ドラム", "synth": "シンセ",
}
STEM_ORDER = list(STEM_LABELS)
ORIGINAL_NAMES = {"mix", "original", "mixture", "input", "原曲"}

AUDIO_EXTS = {".wav", ".flac", ".mp3", ".m4a", ".aac", ".ogg", ".opus", ".aif", ".aiff", ".wma",
              ".alac", ".dsf", ".dff", ".wv", ".ape", ".mka", ".webm"}


def device() -> str:
    """Torch device for separation: DEFORMER_PLAYER_DEVICE (cuda / cpu / mps) or auto (CUDA when available)."""
    import os
    import torch
    wanted = os.environ.get("DEFORMER_PLAYER_DEVICE", "auto").strip().lower()
    if wanted in ("cpu", "mps"):
        return wanted
    if wanted == "cuda" or torch.cuda.is_available():
        return "cuda" if torch.cuda.is_available() else "cpu"
    return "cpu"


def model_info():
    """API `Model` list: `speed` is the estimate for the device in use."""
    key = "cpu_speed" if device() == "cpu" else "gpu_speed"
    out = []
    for m in MODELS:
        info = {k: v for k, v in m.items() if k not in ("gpu_speed", "cpu_speed")}
        out.append(dict(info, speed=m[key], available=(CKPT_DIR / f"{m['id']}.pt").exists()))
    return out


class Settings:
    """input_dir / output_dir, persisted to settings.json."""

    def __init__(self):
        self._lock = threading.Lock()
        # Defaults: the user's Music folder for songs, and a DeFormerPlayer folder inside it for results.
        music = Path.home() / "Music"
        base = music if music.is_dir() else Path.home()
        self.data = {"input_dir": str(base), "output_dir": str(base / "DeFormerPlayer")}
        if SETTINGS_FILE.exists():
            try:
                self.data.update(json.loads(SETTINGS_FILE.read_text(encoding="utf-8")))
            except (OSError, ValueError):
                pass
        for key in ("input_dir", "output_dir"):
            Path(self.data[key]).mkdir(parents=True, exist_ok=True)

    @property
    def input_dir(self) -> Path:
        return Path(self.data["input_dir"])

    @property
    def output_dir(self) -> Path:
        return Path(self.data["output_dir"])

    def update(self, patch: dict) -> dict:
        with self._lock:
            for key in ("input_dir", "output_dir"):
                if key in patch and patch[key]:
                    p = Path(patch[key]).expanduser()
                    if not p.is_dir():
                        raise ValueError(f"フォルダが見つかりません: {p}")
                    self.data[key] = str(p.resolve())
            SETTINGS_FILE.write_text(json.dumps(self.data, ensure_ascii=False, indent=2), encoding="utf-8")
            return dict(self.data)


settings = Settings()
