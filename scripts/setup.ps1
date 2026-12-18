# DeFormer Player setup for Windows (called from setup.bat).
Set-Location (Split-Path $PSScriptRoot -Parent)
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$env:PYTHONIOENCODING = 'utf-8'

function Fail($msg) {
  Write-Host ''
  Write-Host $msg -ForegroundColor Red
  Write-Host 'README の「困ったときは」も見てください。'
  Read-Host 'Enter キーで閉じます'
  exit 1
}

Write-Host ''
Write-Host '  ===== DeFormer Player セットアップ =====' -ForegroundColor Cyan
Write-Host ''

# 1. uv: the tool that installs Python and all libraries into this folder only.
if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
  $env:Path = "$env:USERPROFILE\.local\bin;$env:Path"
}
if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
  Write-Host '  uv（Python とライブラリを管理するツール）をインストールします…'
  try {
    Invoke-RestMethod https://astral.sh/uv/install.ps1 | Invoke-Expression
  } catch {
    Fail '  uv をインストールできませんでした。インターネット接続を確認してください。'
  }
  $env:Path = "$env:USERPROFILE\.local\bin;$env:Path"
  if (-not (Get-Command uv -ErrorAction SilentlyContinue)) { Fail '  uv が見つかりません。PC を再起動してから、もう一度 setup.bat を実行してください。' }
}

# 2. Python + libraries (PyTorch is large: the first time downloads a few GB).
Write-Host '  Python と必要なライブラリを準備しています。'
Write-Host '  初回は数GBのダウンロードがあるため、10〜20分かかることがあります…'
Write-Host ''
uv sync --frozen
if ($LASTEXITCODE -ne 0) { Fail '  ライブラリの準備に失敗しました。インターネット接続と空き容量（10GB程度）を確認してください。' }

# 3. Hugging Face login, model access and download (interactive).
uv run --frozen python -m backend.setup
if ($LASTEXITCODE -ne 0) { Fail '  セットアップが途中で止まりました。もう一度 setup.bat を実行すると続きから進められます。' }

Read-Host 'Enter キーで閉じます'
