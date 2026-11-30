#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p dist/pilot-windows-amd64
export GOOS=windows GOARCH=amd64 CGO_ENABLED=0
go build -trimpath -ldflags="-s -w -X main.version=${BLUECAT_VERSION:-0.3.0}" \
  -o dist/pilot-windows-amd64/bluecat-terminal.exe .
go build -trimpath -tags pilotsetup -ldflags="-s -w -X main.version=${BLUECAT_VERSION:-0.3.0}" \
  -o dist/BlueCat-Terminal-Setup-x64.exe .
cp Install-Pilot.ps1 Uninstall-Pilot.ps1 config.example.json PILOT.md dist/pilot-windows-amd64/
cd dist/pilot-windows-amd64
tar -a -cf ../bluecat-windows-terminal-pilot-x64.zip \
  bluecat-terminal.exe Install-Pilot.ps1 Uninstall-Pilot.ps1 config.example.json PILOT.md
cd ..
shasum -a 256 bluecat-windows-terminal-pilot-x64.zip > bluecat-windows-terminal-pilot-x64.zip.sha256
shasum -a 256 BlueCat-Terminal-Setup-x64.exe > BlueCat-Terminal-Setup-x64.exe.sha256
