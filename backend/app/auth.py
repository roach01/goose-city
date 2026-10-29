import hashlib
import hmac
import secrets
from dataclasses import dataclass
from datetime import timedelta
from urllib.parse import urlparse
from fastapi import Request, HTTPException
from sqlalchemy import select
from .models import User, ApiKey, Session, PublicProfile, InstanceSetting, now
from .config import settings
from .db import session

MIN_PASSWORD_LENGTH = 8


def digest(value: str | bytes) -> str:
    return hashlib.sha256(value.encode() if isinstance(value, str) else value).hexdigest()


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    hashed = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()
    return f"scrypt${salt}${hashed}"


def verify_password(password: str, encoded: str) -> bool:
    try:
        _, salt, expected = encoded.split("$")
        actual = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()
        return hmac.compare_digest(expected, actual)
    except (ValueError, TypeError):
        return False


def bootstrap():
    with session() as db:
        if not db.scalar(select(User.id).limit(1)):
            if len(settings().admin_password) < MIN_PASSWORD_LENGTH or len(settings().app_secret) < 32:
                raise RuntimeError("Run scripts/up.sh to generate secure credentials first")
            db.add(User(username=settings().admin_username, password_hash=hash_password(settings().admin_password)))
            db.flush()
        identity = db.get(InstanceSetting, "primary_owner")
        owner = db.get(User, identity.value.get("owner_id")) if identity else db.scalar(select(User).where(User.username == settings().admin_username))
        if not identity and owner:
            db.add(InstanceSetting(name="primary_owner", value={"owner_id": owner.id}))
        if owner and not db.get(PublicProfile, owner.id):
            db.add(PublicProfile(owner_id=owner.id))


@dataclass
class Principal:
    owner_id: str
    client_id: str
    is_session: bool
    scopes: list[str]


def authenticate(request: Request, scope: str = "read") -> Principal:
    header = request.headers.get("authorization", "")
    with session() as db:
        if header.startswith("Bearer "):
            key = db.scalar(select(ApiKey).where(ApiKey.token_hash == digest(header[7:])))
            if not key or key.revoked_at or (key.expires_at and key.expires_at <= now()):
                raise HTTPException(401, "API Key 无效或已停用")
            if scope not in key.scopes:
                raise HTTPException(403, "此 Key 没有该权限")
            key.last_used_at = now()
            return Principal(key.owner_id, key.id, False, key.scopes)
        cookie = request.cookies.get("dc_session")
        record = db.get(Session, digest(cookie)) if cookie else None
        if not record or record.expires_at <= now():
            raise HTTPException(401, "请先登录")
        if request.method not in {"GET", "HEAD", "OPTIONS"}:
            origin = request.headers.get("origin")
            expected = urlparse(settings().app_url).netloc
            host = request.headers.get("host", "")
            if request.headers.get("x-datacenter-client") != "web" or (origin and urlparse(origin).netloc not in {expected, host}):
                raise HTTPException(403, "请求来源校验失败")
        return Principal(record.user_id, "web:" + record.user_id, True, ["read", "ingest", "manage"])


def admin(request: Request) -> Principal:
    principal = authenticate(request, "manage")
    if not principal.is_session:
        raise HTTPException(403, "请使用账号登录管理")
    return principal
