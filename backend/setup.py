"""First-time setup: Hugging Face login, model access check and checkpoint download.

Run:  uv run python -m backend.setup      (setup.bat / setup.sh do this for you)
"""
from __future__ import annotations

import hashlib
import shutil
import subprocess
import sys
import webbrowser
from pathlib import Path

from .config import CKPT_DIR, MODELS

REPO = "facebook/DeFormer"
REPO_URL = f"https://huggingface.co/{REPO}"
SIZES_MB = {"deformer_s": 176, "deformer_m": 582, "deformer_paper": 594, "deformer_paper_adv": 594}


def say(text: str = ""):
    print(text, flush=True)


def ask(prompt: str, default: str = "") -> str:
    try:
        ans = input(prompt).strip().lstrip("﻿").strip()   # piped input may start with a BOM
    except EOFError:
        ans = ""
    return ans or default


def pause(msg: str = "準備ができたら Enter キーを押してください…"):
    ask(f"\n{msg}")


def step(n: int, title: str):
    say(f"\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n [{n}/4] {title}\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")


def check_device():
    step(1, "パソコンの確認")
    import torch
    if torch.cuda.is_available():
        p = torch.cuda.get_device_properties(0)
        say(f"  ✔ NVIDIA GPU が見つかりました: {p.name}（{round(p.total_memory / 2**30)} GB）")
        say("    分離は GPU で行います。")
    else:
        say("  ⚠ NVIDIA GPU が見つかりませんでした。分離は CPU で行います。")
        say("    CPU での分離はとても遅く、4分の曲で数時間かかります（短い区間なら実用的です）。")
        say("    ※ 再生・ミキサー・マーカーなどは GPU がなくても普通に使えます。")


def logged_in() -> str | None:
    try:
        from huggingface_hub import whoami
        return whoami().get("name")
    except Exception:  # noqa: BLE001 - any failure means "not logged in"
        return None


def login():
    step(2, "Hugging Face へのログイン")
    say("  DeFormer のモデルは Hugging Face というサイトで配布されています（無料）。")
    name = logged_in()
    if name:
        say(f"  ✔ ログイン済みです（{name}）")
        return
    say("  1) アカウントがない場合は https://huggingface.co/join で作成してください。")
    say("  2) このあと表示される URL をブラウザで開き、表示されたコードを入力して「許可」してください。")
    pause("アカウントの用意ができたら Enter キーを押してください…")
    hf = shutil.which("hf", path=str(Path(sys.executable).parent))
    cmd = [hf, "auth", "login"] if hf else [sys.executable, "-m", "huggingface_hub.commands.huggingface_cli", "login"]
    subprocess.run(cmd)
    name = logged_in()
    if not name:
        say("\n  ✖ ログインできませんでした。もう一度 setup を実行してください。")
        sys.exit(1)
    say(f"\n  ✔ ログインしました（{name}）")


def has_access() -> bool:
    from huggingface_hub import hf_hub_download
    from huggingface_hub.errors import GatedRepoError, RepositoryNotFoundError
    try:
        hf_hub_download(REPO, "checksums.sha256", local_dir=CKPT_DIR)
        return True
    except (GatedRepoError, RepositoryNotFoundError):
        return False


def request_access():
    # The model page's access requirements (none / agree button / form / manual approval) have
    # changed over time, so check first and only then explain the possible cases.
    step(3, "モデルの利用確認")
    if has_access():
        say("  ✔ モデルを利用できます（手続きは不要です）")
        return
    say("  このアカウントでは、まだモデルをダウンロードできません。")
    say(f"  ブラウザでモデルのページ {REPO_URL} を開きます。")
    say("  ページの表示に合わせて、次のどれかをしてください:")
    say("   ・同意ボタンや申請フォームがある → 同意・送信する（非商用ライセンス CC BY-NC 4.0 です）")
    say("   ・何も表示されない → そのまま Enter（ログインしたアカウントと同じか確認してください）")
    say("   ・申請中（pending）と表示される → 承認を待ってから、もう一度 setup を実行")
    webbrowser.open(REPO_URL)
    while True:
        pause("終わったら Enter キーを押してください…")
        if has_access():
            say("  ✔ モデルを利用できるようになりました")
            return
        say("  まだ利用できないようです。申請の承認に時間がかかることがあります。")
        if ask("  もう一度確認しますか？ [Y/n]: ", "y").lower().startswith("n"):
            say("  承認されたら、もう一度 setup を実行してください。")
            sys.exit(1)


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def download():
    step(4, "モデルのダウンロード")
    say("  どのモデルをダウンロードしますか？")
    say(f"   1) DeFormer-S だけ（おすすめ・約{SIZES_MB['deformer_s']}MB。速くて品質も十分）")
    say(f"   2) DeFormer-S と DeFormer-M（M は最高品質・約{SIZES_MB['deformer_m']}MB。GPU 向け、時間は約3倍）")
    say("   3) すべて（論文版を含む4種類・約1.9GB）")
    choice = ask("  番号を入力して Enter [1]: ", "1")
    # Anything unexpected falls back to the smallest download.
    ids = {"2": ["deformer_s", "deformer_m"], "3": [m["id"] for m in MODELS]}.get(choice, ["deformer_s"])

    from huggingface_hub import hf_hub_download
    sums = {}
    for line in (CKPT_DIR / "checksums.sha256").read_text().splitlines():
        parts = line.split()
        if len(parts) == 2:
            sums[parts[1]] = parts[0]
    for mid in ids:
        name = f"{mid}.pt"
        target = CKPT_DIR / name
        if target.exists() and sha256(target) == sums.get(name):
            say(f"  ✔ {name} はダウンロード済みです")
            continue
        say(f"  ↓ {name} をダウンロードしています…")
        hf_hub_download(REPO, name, local_dir=CKPT_DIR)
        if sums.get(name) and sha256(target) != sums[name]:
            target.unlink(missing_ok=True)
            say(f"  ✖ {name} が壊れていました。もう一度 setup を実行してください。")
            sys.exit(1)
        say(f"  ✔ {name}")


def main():
    say("\n  DeFormer Player のセットアップを始めます。\n")
    CKPT_DIR.mkdir(parents=True, exist_ok=True)
    check_device()
    login()
    request_access()
    download()
    say("\n  🎉 セットアップが終わりました！")
    say("     start.bat（Mac / Linux は start.sh）をダブルクリックすると、ブラウザで DeFormer Player が開きます。\n")


if __name__ == "__main__":
    main()
