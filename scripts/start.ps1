# Start DeFormer Player on Windows (called from start.bat). Extra arguments, e.g. --cpu, are passed through.
Set-Location (Split-Path $PSScriptRoot -Parent)
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$env:PYTHONIOENCODING = 'utf-8'

if (-not (Get-Command uv -ErrorAction SilentlyContinue)) { $env:Path = "$env:USERPROFILE\.local\bin;$env:Path" }
if (-not (Get-Command uv -ErrorAction SilentlyContinue) -or -not (Test-Path '.venv')) {
  Write-Host ''
  Write-Host '  まだセットアップされていません。先に setup.bat をダブルクリックしてください。' -ForegroundColor Yellow
  Read-Host 'Enter キーで閉じます'
  exit 1
}

Write-Host ''
Write-Host '  DeFormer Player を起動しています…（少しするとブラウザが開きます）' -ForegroundColor Cyan
Write-Host '  終了するときは、このウィンドウを閉じてください。'
uv run --frozen python -m backend --open @args
if ($LASTEXITCODE -ne 0) {
  Write-Host ''
  Write-Host '  起動できませんでした。上のメッセージと README の「困ったときは」を確認してください。' -ForegroundColor Red
  Read-Host 'Enter キーで閉じます'
}
