#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p dist/pilot-windows-amd64
presentmon_source="${BLUECAT_PRESENTMON_DIR:-}"
if [[ -n "$presentmon_source" ]]; then
  cp "$presentmon_source/PresentMon-2.3.1-x64.exe" dist/pilot-windows-amd64/PresentMon.exe
  cp "$presentmon_source/LICENSE.txt" dist/pilot-windows-amd64/PresentMon-LICENSE.txt
fi
if [[ ! -s dist/pilot-windows-amd64/PresentMon.exe ]]; then
  curl -fL --retry 2 --max-time 60 \
    https://github.com/GameTechDev/PresentMon/releases/download/v2.3.1/PresentMon-2.3.1-x64.exe \
    -o dist/pilot-windows-amd64/PresentMon.exe
fi
if [[ ! -s dist/pilot-windows-amd64/PresentMon-LICENSE.txt ]]; then
  curl -fL --retry 2 --max-time 60 https://raw.githubusercontent.com/GameTechDev/PresentMon/v2.3.1/LICENSE.txt \
    -o dist/pilot-windows-amd64/PresentMon-LICENSE.txt
fi
(cd dist/pilot-windows-amd64 && printf '%s\n' '364e5d98d4d134bd54dd25c22ed2ca2f4883f8bc3ed6502bee0c151e3436d30c  PresentMon.exe' | shasum -a 256 -c)
export GOOS=windows GOARCH=amd64 CGO_ENABLED=0
go build -trimpath -ldflags="-s -w -X main.version=${BLUECAT_VERSION:-0.5.4}" \
  -o dist/pilot-windows-amd64/bluecat-terminal.exe .
go build -trimpath -tags pilotsetup -ldflags="-s -w -X main.version=${BLUECAT_VERSION:-0.5.4}" \
  -o dist/BlueCat-Terminal-Setup-x64.exe .
go build -trimpath -tags pilotlogs -ldflags="-s -w" \
  -o dist/BlueCat-Terminal-LocalLogs-x64.exe .
go build -trimpath -tags pilotprobe -ldflags="-s -w" \
  -o dist/BlueCat-Terminal-Enable-PublicProbe-x64.exe .
cp Install-Pilot.ps1 Uninstall-Pilot.ps1 config.example.json PILOT.md dist/pilot-windows-amd64/
cd dist/pilot-windows-amd64
tar -a -cf ../bluecat-windows-terminal-pilot-x64.zip \
  bluecat-terminal.exe Install-Pilot.ps1 Uninstall-Pilot.ps1 config.example.json PILOT.md PresentMon.exe PresentMon-LICENSE.txt
cd ..
shasum -a 256 bluecat-windows-terminal-pilot-x64.zip > bluecat-windows-terminal-pilot-x64.zip.sha256
shasum -a 256 BlueCat-Terminal-Setup-x64.exe > BlueCat-Terminal-Setup-x64.exe.sha256
shasum -a 256 BlueCat-Terminal-LocalLogs-x64.exe > BlueCat-Terminal-LocalLogs-x64.exe.sha256
shasum -a 256 BlueCat-Terminal-Enable-PublicProbe-x64.exe > BlueCat-Terminal-Enable-PublicProbe-x64.exe.sha256
