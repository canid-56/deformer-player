@echo off
rem Start DeFormer Player (Windows). Double-click this file. Options: start.bat --cpu
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start.ps1" %*
