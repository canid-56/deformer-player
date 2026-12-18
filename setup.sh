#!/usr/bin/env bash
# DeFormer Player setup (macOS / Linux):  bash setup.sh
set -e
cd "$(dirname "$0")"
export PYTHONIOENCODING=utf-8

echo
echo "  ===== DeFormer Player セットアップ ====="
echo

if ! command -v uv >/dev/null 2>&1; then
  export PATH="$HOME/.local/bin:$PATH"
fi
if ! command -v uv >/dev/null 2>&1; then
  echo "  uv（Python とライブラリを管理するツール）をインストールします…"
  curl -LsSf https://astral.sh/uv/install.sh | sh
  export PATH="$HOME/.local/bin:$PATH"
fi

echo "  Python と必要なライブラリを準備しています（初回は数GBのダウンロードがあります）…"
uv sync --frozen
uv run --frozen python -m backend.setup
