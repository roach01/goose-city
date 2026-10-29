"""Owner profile settings. Private avatars never enter public collections."""
import io
import re

from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel, Field, SecretStr, field_validator
from sqlalchemy import func, select

from . import models as m, services, storage
from .auth import admin, verify_password
from .db import session
from .image_variants import make_variants
from .security_routes import throttle

router = APIRouter(prefix="/api/v1/auth")


def user_json(db, user):
    profile = db.get(m.UserProfile, user.id)
    return {"id": user.id, "username": user.username,
            "display_name": profile.display_name if profile else "",
            "avatar_url": f"/api/v1/assets/{profile.avatar_asset_id}/content?variant=thumbnail" if profile and profile.avatar_asset_id else None}


def own_profile(db, owner_id):
    profile = db.get(m.UserProfile, owner_id)
    if not profile:
        profile = m.UserProfile(user_id=owner_id)
        db.add(profile)
        db.flush()
    return profile


class ProfileInput(BaseModel):
    username: str | None = Field(default=None, min_length=2, max_length=64)
    display_name: str | None = Field(default=None, max_length=80)
    current_password: SecretStr | None = Field(default=None, max_length=1000)

    @field_validator("username")
    @classmethod
    def username_format(cls, value):
        if value is not None and not re.fullmatch(r"[\w.@-]+", value, re.UNICODE):
            raise ValueError("用户名可使用文字、数字、点、下划线和连字符")
        return value


@router.patch("/profile")
def update_profile(data: ProfileInput, request: Request):
    p = admin(request)
    with session() as db:
        services.lock(db, "user-profile:" + p.owner_id)
        user = db.scalar(select(m.User).where(m.User.id == p.owner_id).with_for_update())
        if data.username is not None and data.username != user.username:
            throttle(request, p.owner_id, "rename-account")
            if not data.current_password or not verify_password(data.current_password.get_secret_value(), user.password_hash):
                raise HTTPException(400, "修改用户名需要验证当前密码")
            services.lock(db, "username:" + data.username.casefold())
            if db.scalar(select(m.User.id).where(func.lower(m.User.username) == data.username.lower(), m.User.id != user.id)):
                raise HTTPException(409, "这个用户名已被使用")
            user.username = data.username
        profile = own_profile(db, user.id)
        if data.display_name is not None:
            profile.display_name = data.display_name.strip()
        profile.updated_at = m.now()
        db.flush()
        return user_json(db, user)


@router.post("/avatar")
def upload_avatar(request: Request, file: UploadFile = File(...)):
    p = admin(request)
    raw = file.file.read(5 * 1024**2 + 1)
    if len(raw) > 5 * 1024**2:
        raise HTTPException(413, "头像请使用 5 MiB 以内的图片")
    try:
        with Image.open(io.BytesIO(raw)) as source:
            if source.width * source.height > 20_000_000:
                raise HTTPException(413, "头像尺寸过大，请缩小后上传")
            image = ImageOps.fit(ImageOps.exif_transpose(source).convert("RGBA"), (512, 512), method=Image.Resampling.LANCZOS)
            output = io.BytesIO()
            image.save(output, "WEBP", quality=90, method=4)
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        raise HTTPException(422, "请选择有效的 PNG、JPEG、WebP 或 GIF 图片") from None
    with session() as db:
        services.lock(db, "user-profile:" + p.owner_id)
        avatar = storage.put_bytes(db, p.owner_id, output.getvalue(), "avatar.webp", "image/webp")
        make_variants(db, avatar, io.BytesIO(output.getvalue()))
        profile = own_profile(db, p.owner_id)
        profile.avatar_asset_id, profile.updated_at = avatar.id, m.now()
        return user_json(db, db.get(m.User, p.owner_id))


@router.delete("/avatar")
def remove_avatar(request: Request):
    p = admin(request)
    with session() as db:
        services.lock(db, "user-profile:" + p.owner_id)
        profile = own_profile(db, p.owner_id)
        profile.avatar_asset_id, profile.updated_at = None, m.now()
        return user_json(db, db.get(m.User, p.owner_id))
