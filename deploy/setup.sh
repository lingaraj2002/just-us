#!/usr/bin/env bash
# For a fresh Ubuntu 24.04 VM. Run as the ubuntu user from the project root.
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# > 1 )); then echo 'Usage: bash deploy/setup.sh [backup.sqlite]' >&2; exit 1; fi
if [[ -n ${1:-} && ! -s $1 ]]; then echo 'Backup missing or empty.' >&2; exit 1; fi

if ! command -v docker >/dev/null; then
  . /etc/os-release
  if [[ $ID != ubuntu || $VERSION_ID != 24.04 ]]; then
    echo 'Install Docker Engine with Compose v2 before using this host.' >&2
    exit 1
  fi
  echo 'Installing Docker Engine and Compose from the official Ubuntu repository for Docker.'
  sudo apt-get update
  sudo apt-get install -y ca-certificates curl openssl
  sudo install -m 0755 -d /etc/apt/keyrings
  sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  sudo chmod a+r /etc/apt/keyrings/docker.asc
  printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu %s stable\n' \
    "$(dpkg --print-architecture)" "$VERSION_CODENAME" | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
  sudo apt-get update
  sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  sudo systemctl enable --now docker
fi
sudo docker compose version
umask 077
if [[ ! -f .env ]]; then
  read -rp 'Your hostname (example.duckdns.org, without https://): ' host
  if [[ ! $host =~ ^([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$ ]]; then
    echo 'Use a lowercase DNS hostname.' >&2
    exit 1
  fi
  read -rsp 'Four digits for Mr (red): ' red
  echo
  read -rsp 'Four digits for Mrs (blue): ' blue
  echo
  if [[ ! $red =~ ^[0-9]{4}$ || ! $blue =~ ^[0-9]{4}$ || $red == "$blue" ]]; then
    echo 'Choose two different four-digit passcodes.' >&2
    exit 1
  fi
  key=$(openssl rand -hex 32)
  (set -C; printf 'JUST_US_HOST=%s\nRED_HEART_PASSCODE=%s\nBLUE_HEART_PASSCODE=%s\nJUST_US_LINK_KEY=%s\n' \
    "$host" "$red" "$blue" "$key" > .env)
  unset red blue
fi
chmod 600 .env
host=$(sed -n 's/^JUST_US_HOST=//p' .env)
key=$(sed -n 's/^JUST_US_LINK_KEY=//p' .env)
if [[ ! $host =~ ^([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$ || ! $key =~ ^[a-f0-9]{64}$ ]]; then
  echo 'Invalid hostname or link key in .env.' >&2
  exit 1
fi
sudo docker compose build --pull app
if [[ -n ${1:-} ]]; then
  sudo docker compose run --rm --no-deps -T app node data.mjs restore < "$1"
fi
sudo docker compose up -d --no-build --wait --wait-timeout 150

echo 'Waiting for HTTPS…'
for attempt in {1..30}; do
  if curl -fs --max-time 5 --resolve "$host:443:127.0.0.1" "https://$host/" >/dev/null; then
    echo 'Save this private link on both phones. Keep the part after #.'
    printf 'https://%s/#%s\n' "$host" "$key"
    exit 0
  fi
  sleep 3
done
echo 'Check DNS, ports 80 and 443, and sudo docker compose logs --tail=40 caddy. Run setup again without a backup.' >&2
exit 1
