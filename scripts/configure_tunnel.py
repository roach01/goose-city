#!/usr/bin/env python3
"""Provision the requested dedicated hostname with the official cloudflared CLI.

Keeps origin credentials local; does not change other tunnels or overwrite DNS.
"""
import argparse
import json
import re
import shutil
import subprocess
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("--hostname", default="datacenter.lxwkm.com")
parser.add_argument("--name", default="datacenter")
parser.add_argument("--cert", type=Path, default=Path.home() / ".cloudflared/cert.pem")
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
directory = root / ".local/cloudflared"
directory.mkdir(parents=True, exist_ok=True)
directory.chmod(0o700)
if not args.cert.is_file():
    raise SystemExit("未找到 Cloudflare 登录证书；请先使用官方 cloudflared tunnel login")
base = ["docker", "run", "--rm", "--user", "0:0", "-v", f"{args.cert.resolve()}:/etc/cloudflared/cert.pem:ro",
        "-v", f"{directory}:/home/nonroot/.cloudflared", "cloudflare/cloudflared:2026.9.3", "tunnel", "--origincert", "/etc/cloudflared/cert.pem"]


def call(*arguments):
    result = subprocess.run(base + list(arguments), capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError((result.stderr or result.stdout)[-2000:])
    return result.stdout


tunnels = json.loads(call("list", "--output", "json"))
matching = [t for t in tunnels if t["name"] == args.name and not t.get("deleted_at", "").startswith("202")]
if matching:
    identifier = matching[0]["id"]
else:
    output = call("create", args.name)
    match = re.search(r"Created tunnel .*? with id ([0-9a-f-]{36})", output)
    if not match:
        # A create with an uncertain response is recovered by listing, never by
        # creating another name or deleting an existing resource.
        refreshed = json.loads(call("list", "--output", "json"))
        found = [t for t in refreshed if t["name"] == args.name]
        if not found:
            raise SystemExit("Tunnel 创建结果待核对")
        identifier = found[0]["id"]
    else:
        identifier = match[1]
credentials = directory / f"{identifier}.json"
target = directory / "credentials.json"
if credentials.exists():
    shutil.copyfile(credentials, target)
elif not target.exists():
    call("token", "--cred-file", "/home/nonroot/.cloudflared/credentials.json", identifier)
target.chmod(0o600)
if json.loads(target.read_text()).get("TunnelID") != identifier:
    raise SystemExit("运行凭据与专用 Tunnel 不匹配")
# Without --overwrite-dns the CLI refuses to replace a conflicting hostname.
call("route", "dns", identifier, args.hostname)
config = f"""tunnel: {identifier}
credentials-file: /run/secrets/tunnel_credentials
protocol: http2
ingress:
  - hostname: {args.hostname}
    service: http://web:8080
  - service: http_status:404
"""
(directory / "config.yml").write_text(config)
(directory / "config.yml").chmod(0o600)
env_path = root / ".env"
lines = env_path.read_text().splitlines()
lines = [line for line in lines if not line.startswith(("TUNNEL_ID=", "COMPOSE_PROFILES="))]
env_path.write_text("\n".join(lines) + f"\nTUNNEL_ID={identifier}\nCOMPOSE_PROFILES=tunnel-local\n")
env_path.chmod(0o600)
print(json.dumps({"hostname": args.hostname, "tunnel_id": identifier, "configured": True, "started": False}))
