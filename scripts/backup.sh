#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
stamp=$(date -u +%Y%m%dT%H%M%SZ)
destination="${1:-.local/backups}/$stamp"
mkdir -p "$destination"
chmod 700 "$destination"
resume() { docker compose start storage api worker >/dev/null; }
trap resume EXIT INT TERM
docker compose stop api worker storage >/dev/null
docker compose exec -T postgres pg_dump -U datacenter -d datacenter -Fc > "$destination/database.dump"
docker compose cp storage:/var/lib/garage "$destination/garage" >/dev/null
cp .env "$destination/environment.env"
for private_file in .local/middleware-api.env .local/credentials.txt .local/grok-bot.env .local/grok-bot-init.md .local/grok-bot-key.json; do
    if [ -f "$private_file" ]; then
        cp "$private_file" "$destination/$(basename "$private_file")"
        chmod 600 "$destination/$(basename "$private_file")"
    fi
done
if [ -d .local/cloudflared ]; then
    cp -R .local/cloudflared "$destination/cloudflared"
    chmod 700 "$destination/cloudflared"
    find "$destination/cloudflared" -type f -exec chmod 600 {} \;
fi
chmod 600 "$destination/environment.env" "$destination/database.dump"
python3 - "$destination" <<'PY'
import hashlib, json, sys
from pathlib import Path
base=Path(sys.argv[1])
manifest={str(p.relative_to(base)):hashlib.file_digest(p.open('rb'),'sha256').hexdigest() for p in base.rglob('*') if p.is_file()}
(base/'sha256.json').write_text(json.dumps(manifest,indent=2))
print(f'Backup saved: {base}')
PY
