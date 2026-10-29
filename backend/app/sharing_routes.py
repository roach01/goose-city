"""Explicit, revocable public snapshots; the private archive stays private."""
import json
import math
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from . import models as m, services
from .auth import admin, digest
from .config import settings
from .db import session
from .streaming import asset_response

router = APIRouter(prefix="/api/v1")
RASTER_TYPES = {"image/jpeg", "image/png", "image/gif", "image/webp", "image/avif", "image/bmp"}


def public_url(value):
    if not isinstance(value, str):
        return None
    try:
        parsed = urlsplit(value)
        return value if parsed.scheme in {"https", "http"} and parsed.hostname and not parsed.username and not parsed.password else None
    except ValueError:
        return None


def media_number(value):
    return value if isinstance(value, (float, int)) and not isinstance(value, bool) and math.isfinite(value) and value >= 0 else None


def snapshot_for(db, item):
    revision = db.get(m.Revision, item.current_revision_id) if item.current_revision_id else None
    links = db.execute(select(m.ItemAsset, m.Asset).join(m.Asset, m.ItemAsset.asset_id == m.Asset.id)
                       .where(m.ItemAsset.item_id == item.id).order_by(m.ItemAsset.position, m.ItemAsset.asset_id)).all()
    assets = {}
    for ref, asset in links:
        if asset.owner_id == item.owner_id and (asset.mime_type in RASTER_TYPES or asset.mime_type == "application/pdf" or asset.mime_type.startswith(("video/", "audio/"))):
            assets.setdefault(asset.id, (ref.role, asset))
    cover = db.get(m.Asset, item.cover_asset_id) if item.cover_asset_id else None
    if cover and cover.owner_id == item.owner_id and cover.mime_type in RASTER_TYPES:
        assets.setdefault(cover.id, ("cover", cover))
    preview = cover if cover and cover.id in assets else next((asset for _, asset in assets.values() if asset.preview_key), None)
    media = next((asset for _, asset in assets.values() if asset.mime_type.startswith(("video/", "audio/"))), None)
    transcript = []
    if revision:
        source = revision.structured.get("transcript", [])
        for row in source if isinstance(source, list) else []:
            if isinstance(row, dict) and isinstance(row.get("text"), str) and media_number(row.get("start")) is not None:
                transcript.append({"start": row["start"], "end": media_number(row.get("end")), "text": row["text"]})
    # Whitelist each field. No notes, captures, parser metadata, raw ingestion,
    # internal object paths, historical revisions or account identifiers.
    result = {"title": item.title, "kind": item.kind, "platform": item.platform, "author": item.author,
              "source_url": public_url(item.source_url), "summary": item.summary, "tags": item.tags,
              "published_at": item.published_at.isoformat() if item.published_at else None,
              "published_precision": item.published_precision,
              "markdown": revision.markdown if revision else "", "text": revision.plain_text if revision else "",
              "transcript": transcript,
              "duration": media_number(media.meta.get("duration")) if media else None,
              "cover_asset_id": preview.id if preview else None,
              "cover_variant": "preview" if preview and preview.preview_key else "original",
              "assets": [{"id": a.id, "filename": a.filename, "mime_type": a.mime_type, "size": a.size, "role": role,
                          "has_preview": bool(a.preview_key), "has_playback": bool(a.playback_key)} for role, a in assets.values()]}
    if revision and revision.structured.get("x_thread"):
        from .threads import public_thread
        result["x_thread"] = public_thread(revision.structured["x_thread"], set(assets))
    fingerprint = digest(json.dumps(result, sort_keys=True, ensure_ascii=False))
    result["_search"] = "\n".join([item.title, item.author, item.summary, " ".join(item.tags), result["markdown"], result["text"], " ".join(r["text"] for r in transcript)]).casefold()
    return result, list(assets), fingerprint


def ensure_profile(db, owner_id):
    services.lock(db, "public-profile:" + owner_id)
    profile = db.get(m.PublicProfile, owner_id)
    if not profile:
        profile = m.PublicProfile(owner_id=owner_id)
        db.add(profile)
        db.flush()
    return profile


def profile_json(profile):
    return {"slug": profile.slug, "title": profile.title, "enabled": profile.enabled,
            "url": f"{settings().app_url.rstrip('/')}/public/{profile.slug}"}


def state_json(db, item, publication):
    enabled = bool(publication and publication.enabled and not item.deleted_at)
    return {"enabled": enabled, "listed": publication.listed if publication else True,
            "url": f"{settings().app_url.rstrip('/')}/s/{publication.token}" if enabled else None,
            "published_at": publication.published_at if enabled else None,
            "has_updates": bool(enabled and snapshot_for(db, item)[2] != publication.snapshot_hash)}


class PublicationInput(BaseModel):
    enabled: bool
    listed: bool | None = None
    refresh: bool = False


@router.get("/items/{identifier}/publication")
def publication_state(identifier: str, request: Request):
    p = admin(request)
    with session() as db:
        item = services.own(db, m.Item, identifier, p.owner_id)
        return state_json(db, item, db.get(m.Publication, item.id))


@router.put("/items/{identifier}/publication")
def publish(identifier: str, data: PublicationInput, request: Request):
    p = admin(request)
    with session() as db:
        services.lock(db, "publication:" + identifier)
        item = services.own(db, m.Item, identifier, p.owner_id)
        if item.deleted_at:
            raise HTTPException(422, "请先从回收站还原资料")
        publication = db.get(m.Publication, item.id)
        if not publication:
            publication = m.Publication(item_id=item.id, owner_id=p.owner_id, enabled=False)
            db.add(publication)
            db.flush()
        if data.enabled and (not publication.enabled or data.refresh):
            publication.snapshot, publication.allowed_assets, publication.snapshot_hash = snapshot_for(db, item)
            publication.published_at = m.now()
        publication.enabled = data.enabled
        if data.listed is not None:
            publication.listed = data.listed
        if not data.enabled:
            publication.snapshot, publication.allowed_assets, publication.snapshot_hash = {}, [], ""
        ensure_profile(db, p.owner_id)
        db.flush()
        return state_json(db, item, publication)


class ProfileInput(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=100)
    enabled: bool | None = None


@router.get("/settings/public-profile")
def profile_settings(request: Request):
    p = admin(request)
    with session() as db:
        return profile_json(ensure_profile(db, p.owner_id))


@router.patch("/settings/public-profile")
def update_profile(data: ProfileInput, request: Request):
    p = admin(request)
    with session() as db:
        profile = ensure_profile(db, p.owner_id)
        if data.title is not None:
            if not data.title.strip():
                raise HTTPException(422, "请输入收藏页名称")
            profile.title = data.title.strip()
        if data.enabled is not None:
            profile.enabled = data.enabled
        return profile_json(profile)


def active_publication(db, token):
    publication = db.scalar(select(m.Publication).join(m.Item, m.Item.id == m.Publication.item_id)
                            .where(m.Publication.token == token, m.Publication.enabled.is_(True), m.Item.deleted_at.is_(None)))
    if not publication:
        raise HTTPException(404, "分享不存在或已关闭")
    return publication


def published_json(publication, detail=True):
    s = publication.snapshot
    prefix = f"/api/v1/public/shares/{publication.token}/assets/"
    # The search document and internal snapshot bookkeeping are never serialized.
    result = {key: s.get(key) for key in ("title", "kind", "platform", "author", "source_url", "summary", "tags", "published_at", "published_precision", "duration")}
    result.update({"id": publication.token, "shared_at": publication.published_at,
                   "cover_url": f"{prefix}{s['cover_asset_id']}/content?variant={s['cover_variant']}" if s.get("cover_asset_id") else None})
    if detail:
        result.update({key: s.get(key) for key in ("markdown", "text", "transcript", "x_thread")})
        result["assets"] = [{**asset, "url": f"{prefix}{asset['id']}/content"} for asset in s.get("assets", [])]
    return result


@router.get("/public/shares/{token}")
def get_share(token: str):
    with session() as db:
        publication = active_publication(db, token)
        profile = db.get(m.PublicProfile, publication.owner_id)
        result = published_json(publication)
        result["collection"] = {"slug": profile.slug, "title": profile.title} if profile and profile.enabled and publication.listed else None
        return result


@router.get("/public/shares/{token}/assets/{asset_id}/content")
@router.head("/public/shares/{token}/assets/{asset_id}/content", include_in_schema=False)
def public_asset(token: str, asset_id: str, request: Request, variant: str = "original", download: bool = False):
    with session() as db:
        publication = active_publication(db, token)
        if asset_id not in publication.allowed_assets:
            raise HTTPException(404, "文件未公开")
        asset = db.get(m.Asset, asset_id)
        if not asset or asset.owner_id != publication.owner_id:
            raise HTTPException(404, "文件未公开")
        return asset_response(asset, request, variant, download, db=db)


def get_profile(db, slug=None):
    query = select(m.PublicProfile).where(m.PublicProfile.enabled.is_(True))
    if slug:
        query = query.where(m.PublicProfile.slug == slug)
    else:
        identity = db.get(m.InstanceSetting, "primary_owner")
        query = query.where(m.PublicProfile.owner_id == identity.value.get("owner_id")) if identity else query.join(m.User).where(m.User.username == settings().admin_username)
    profile = db.scalar(query)
    if not profile:
        raise HTTPException(404, "公开收藏页未开放")
    return profile


def gallery(db, profile, q, kind, platform, tag, offset, limit):
    query = select(m.Publication).join(m.Item, m.Item.id == m.Publication.item_id).where(
        m.Publication.owner_id == profile.owner_id, m.Publication.enabled.is_(True),
        m.Publication.listed.is_(True), m.Item.deleted_at.is_(None))
    # Facets and search are built exclusively from the published snapshot.
    rows = db.scalars(query.order_by(m.Publication.published_at.desc(), m.Publication.item_id)).all()
    facets = {"platforms": {}, "kinds": {}, "tags": {}}
    for row in rows:
        for field, values in (("platforms", [row.snapshot.get("platform")]), ("kinds", [row.snapshot.get("kind")]), ("tags", row.snapshot.get("tags", []))):
            for value in values:
                if value:
                    facets[field][value] = facets[field].get(value, 0) + 1
    matching = [row for row in rows if (not q or q.casefold() in row.snapshot.get("_search", ""))
                and (not kind or row.snapshot.get("kind") == kind)
                and (not platform or row.snapshot.get("platform") == platform)
                and (not tag or tag in row.snapshot.get("tags", []))]
    return {"profile": {"slug": profile.slug, "title": profile.title}, "total": len(matching),
            "items": [published_json(row, detail=False) for row in matching[offset:offset + limit]],
            "facets": {field: [{"name": name, "count": count} for name, count in sorted(values.items(), key=lambda x: (-x[1], x[0]))] for field, values in facets.items()}}


@router.get("/public/gallery")
def default_gallery(q: str = Query("", max_length=500), kind: str = "", platform: str = "", tag: str = "",
                    offset: int = Query(0, ge=0), limit: int = Query(36, ge=1, le=100)):
    with session() as db:
        return gallery(db, get_profile(db), q, kind, platform, tag, offset, limit)


@router.get("/public/galleries/{slug}")
def named_gallery(slug: str, q: str = Query("", max_length=500), kind: str = "", platform: str = "", tag: str = "",
                  offset: int = Query(0, ge=0), limit: int = Query(36, ge=1, le=100)):
    with session() as db:
        return gallery(db, get_profile(db, slug), q, kind, platform, tag, offset, limit)
