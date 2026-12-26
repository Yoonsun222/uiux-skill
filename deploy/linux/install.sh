#!/usr/bin/env bash
set -euo pipefail
umask 077
if [[ $# -ne 4 || $EUID -ne 0 ]]; then
  echo "sudo bash deploy/linux/install.sh DNS_NAME PRIVATE_IPV4 FULLCHAIN_PEM PRIVATE_KEY" >&2
  exit 2
fi
host=$1
bind=$2
cert=$(realpath "$3")
key=$(realpath "$4")
cd "$(dirname "$0")"
docker compose version >/dev/null
if [[ -n "$(docker compose ps -q team)" ]]; then
  echo "Team server is already running. Use the upgrade instructions." >&2
  exit 1
fi
[[ $host =~ ^[A-Za-z0-9.-]+$ && $bind =~ ^[0-9.]+$ && -s $cert && -s $key ]] || exit 2
if [[ -e runtime/config/team.json ]]; then
  echo "Configuration already exists. Use the restart or upgrade instructions." >&2
  exit 1
fi
docker compose build team
install -d -m 0700 runtime
install -d -m 0700 -o 10001 -g 10001 runtime/data runtime/config
install -m 0400 -o 10001 -g 10001 "$cert" runtime/config/fullchain.pem
install -m 0400 -o 10001 -g 10001 "$key" runtime/config/private.key
cat > runtime/config/team.json <<EOF
{"host":"$host","bind":"$bind","port":8443,"cert":"/config/fullchain.pem","key":"/config/private.key","db":"/data/deepflow.sqlite3"}
EOF
chown 10001:10001 runtime/config/team.json
docker compose run --rm --no-deps team python launch.py init
docker compose up -d --no-build --wait --wait-timeout 100 team
docker compose exec -T team python launch.py status
