#!/usr/bin/env python3
import os
import secrets
from pathlib import Path

root = Path(__file__).resolve().parents[1]
target = root / ".env"
if not target.exists():
    values = {
        "APP_URL": "https://datacenter.lxwkm.com", "WEB_PORT": "8920", "ADMIN_USERNAME": "admin",
        "ADMIN_PASSWORD": secrets.token_urlsafe(24), "APP_SECRET": secrets.token_urlsafe(48),
        "POSTGRES_PASSWORD": secrets.token_urlsafe(32), "S3_ACCESS_KEY": "GK" + secrets.token_hex(12),
        "S3_SECRET_KEY": secrets.token_urlsafe(40), "GARAGE_RPC_SECRET": secrets.token_hex(32), "TUNNEL_TOKEN": ""
    }
    fd = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "w") as out:
        out.write("\n".join(f"{k}={v}" for k, v in values.items()) + "\n")
    local = root / ".local"
    local.mkdir(exist_ok=True)
    credentials = local / "credentials.txt"
    credentials.write_text(f"DataCenter\nhttp://127.0.0.1:8920\n账号：{values['ADMIN_USERNAME']}\n密码：{values['ADMIN_PASSWORD']}\n")
    credentials.chmod(0o600)
    print("已创建 .env；首次登录信息保存在 .local/credentials.txt")
else:
    print("沿用现有 .env")
