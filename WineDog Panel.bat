@echo off
rem Opens the WineDog Panel app (games, game categories, tabs). See panel\WineDogPanel.ps1.
start "" powershell -NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File "%~dp0panel\WineDogPanel.ps1"
