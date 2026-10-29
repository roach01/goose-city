"""Account changes and offline, single-use account recovery."""
import hmac
import math
import secrets
from datetime import timedelta

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field, SecretStr
from sqlalchemy import delete, select, text

from .auth import MIN_PASSWORD_LENGTH, admin, digest, hash_password, verify_password
from .db import session
from .models import AuthThrottle, RecoveryKey, Session, User, now

router = APIRouter(prefix="/api/v1/auth")


def throttle(request: Request, account: str, action: str, limit: int = 10):
    # Durable across API restarts. Never store usernames, addresses or secrets in
    # the limiter. A short window also bounds lockout after repeated failures.
    address = request.client.host if request.client else "local"
    key = digest(f"{action}:{address}:{account.casefold()}")
    blocked = False
    retry = 900
    with session() as db:
        db.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"), {"key": key})
        row = db.get(AuthThrottle, key)
        moment = now()
        if not row:
            row = AuthThrottle(key=key, attempts=0, started_at=moment)
            db.add(row)
        if row.started_at + timedelta(minutes=15) <= moment:
            row.attempts, row.started_at = 0, moment
        blocked = row.attempts >= limit
        retry = max(1, math.ceil((row.started_at + timedelta(minutes=15) - moment).total_seconds()))
        row.attempts += 1
        # Remove expired buckets so anonymous recovery attempts cannot grow the
        # table indefinitely between restarts.
        db.execute(delete(AuthThrottle).where(AuthThrottle.started_at < moment - timedelta(days=1)))
    if blocked:
        raise HTTPException(429, "尝试过于频繁，请稍后再试", headers={"Retry-After": str(retry)})


class CurrentPassword(BaseModel):
    current_password: SecretStr = Field(min_length=1, max_length=1000)


class ChangePassword(CurrentPassword):
    new_password: SecretStr = Field(min_length=MIN_PASSWORD_LENGTH, max_length=256)


class ResetPassword(BaseModel):
    username: str = Field(min_length=1, max_length=100)
    recovery_key: SecretStr = Field(min_length=1, max_length=200)
    new_password: SecretStr = Field(min_length=MIN_PASSWORD_LENGTH, max_length=256)


@router.get("/security")
def security_state(request: Request):
    p = admin(request)
    with session() as db:
        key = db.get(RecoveryKey, p.owner_id)
        return {"has_recovery_key": bool(key and not key.used_at),
                "recovery_key_created_at": key.created_at if key and not key.used_at else None}


@router.post("/change-password")
def change_password(data: ChangePassword, request: Request, response: Response):
    p = admin(request)
    throttle(request, p.owner_id, "change-password")
    with session() as db:
        user = db.scalar(select(User).where(User.id == p.owner_id).with_for_update())
        if not verify_password(data.current_password.get_secret_value(), user.password_hash):
            raise HTTPException(400, "当前密码不正确")
        if verify_password(data.new_password.get_secret_value(), user.password_hash):
            raise HTTPException(422, "新密码需要与当前密码不同")
        user.password_hash = hash_password(data.new_password.get_secret_value())
        db.execute(delete(Session).where(Session.user_id == user.id))
    response.delete_cookie("dc_session", path="/")
    return {"ok": True}


@router.post("/recovery-key")
def create_recovery_key(data: CurrentPassword, request: Request):
    p = admin(request)
    throttle(request, p.owner_id, "recovery-key")
    with session() as db:
        user = db.scalar(select(User).where(User.id == p.owner_id).with_for_update())
        if not verify_password(data.current_password.get_secret_value(), user.password_hash):
            raise HTTPException(400, "当前密码不正确")
        token = "dc_recover_" + secrets.token_urlsafe(32)
        key = db.get(RecoveryKey, user.id)
        if key:
            key.token_hash, key.created_at, key.used_at = digest(token), now(), None
        else:
            db.add(RecoveryKey(owner_id=user.id, token_hash=digest(token)))
        return {"recovery_key": token}


@router.post("/reset-password")
def reset_password(data: ResetPassword, request: Request, response: Response):
    throttle(request, data.username, "reset-password")
    # Also limit username spraying; this is a personal server, not a mail queue.
    throttle(request, "*", "reset-address", limit=30)
    supplied = digest(data.recovery_key.get_secret_value().strip())
    with session() as db:
        user = db.scalar(select(User).where(User.username == data.username).with_for_update())
        key = db.get(RecoveryKey, user.id) if user else None
        expected = key.token_hash if key and not key.used_at else "0" * 64
        if not hmac.compare_digest(supplied, expected) or not user or not key or key.used_at:
            raise HTTPException(400, "账号或恢复密钥不正确，或密钥已使用")
        user.password_hash = hash_password(data.new_password.get_secret_value())
        key.used_at = now()
        db.execute(delete(Session).where(Session.user_id == user.id))
    response.delete_cookie("dc_session", path="/")
    return {"ok": True}
