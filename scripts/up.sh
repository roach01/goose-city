#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
python3 scripts/init_env.py
if python3 -c "from pathlib import Path; import sys; v=dict(l.split('=',1) for l in Path('.env').read_text().splitlines() if '=' in l and not l.startswith('#')); sys.exit(0 if v.get('TUNNEL_TOKEN') else 1)"; then
    docker compose --profile tunnel up -d --build
else
    docker compose up -d --build
fi
printf '\nDataCenter: http://127.0.0.1:8920\n'
