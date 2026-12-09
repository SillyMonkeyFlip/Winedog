#!/bin/sh
# Builds "WineDog Panel.exe" with Mono's C# compiler (apt install mono-mcs), from the panel folder's files.
# The exe runs on Windows with .NET Framework 4 (built into Windows 10 and 11).
set -e
cd "$(dirname "$0")/.."
mcs -nologo -target:winexe -platform:anycpu -optimize+ -out:"launcher/WineDog Panel.exe" \
  -win32icon:../favicon.ico \
  -resource:WineDogPanel.ps1,panel/WineDogPanel.ps1 \
  -resource:app/index.html,panel/app/index.html \
  -resource:app/app.js,panel/app/app.js \
  -resource:app/app.css,panel/app/app.css \
  launcher/WineDogPanel.cs
echo "Built panel/launcher/WineDog Panel.exe"
