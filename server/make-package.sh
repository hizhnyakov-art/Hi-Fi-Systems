#!/bin/sh
# Собирает HiFiStation.zip: сервер + интерфейс + инструкция. Использование: server/make-package.sh [куда]
set -e
here=$(cd "$(dirname "$0")" && pwd); out=${1:-$here/../dist}; mkdir -p "$out"
tmp=$(mktemp -d); d="$tmp/HiFiStation"; mkdir -p "$d/ui"
cp "$here/server.js" "$here/start.bat" "$here/setup-node.ps1" "$here/music-folder.txt" "$here/README-RU.md" "$d/"
cp "$here/../hifi-ui/index.html" "$d/ui/"
(cd "$tmp" && zip -qr "$out/HiFiStation.zip" HiFiStation)
rm -rf "$tmp"; echo "$out/HiFiStation.zip"
