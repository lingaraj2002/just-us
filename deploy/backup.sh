#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir -p backups
file="backups/just-us-$(date -u +%Y%m%d-%H%M%S).sqlite"
set -C
sudo docker compose exec -T app node data.mjs backup > "$file.part"
test -s "$file.part"
mv -n "$file.part" "$file"
echo "Saved $file. Keep a private copy outside the VM."
