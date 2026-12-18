#!/usr/bin/env bash
# Start DeFormer Player (macOS / Linux):  bash start.sh   (options: --cpu, --port 8001)
cd "$(dirname "$0")"
export PYTHONIOENCODING=utf-8
command -v uv >/dev/null 2>&1 || export PATH="$HOME/.local/bin:$PATH"
if ! command -v uv >/dev/null 2>&1 || [ ! -d .venv ]; then
  echo "  まだセットアップされていません。先に  bash setup.sh  を実行してください。"
  exit 1
fi
echo "  DeFormer Player を起動しています…（終了は Ctrl+C）"
exec uv run --frozen python -m backend --open "$@"
