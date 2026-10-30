import asyncio
import base64
import io
import json
import math
import re
import secrets
import tempfile
import time
import zipfile
from contextlib import asynccontextmanager
from datetime import timedelta
from pathlib import Path
from typing import Annotated
from urllib.parse import quote
from fastapi import FastAPI, Request, Response, HTTPException, UploadFile, File, Query
from fastapi.responses import StreamingResponse, FileResponse, JSONResponse
from fastapi.exceptions import RequestValidationError
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, Field
from sqlalchemy import select, func, text
from botocore.exceptions import ClientError
from cryptography.fernet import Fernet
from starlette.background import BackgroundTask
from . import models as m, storage, services
from .config import settings
from .db import session, initialize
from .auth import authenticate, admin, bootstrap, digest, verify_password
from .streaming import asset_response
from .schemas import IngestInput, Parsed, ItemPatch, Filters, CollectionInput, UploadInput


@asynccontextmanager
async def lifespan(app):
    for attempt in range(60):
        try:
            initialize()
            bootstrap()
            break
        except Exception:
            if attempt == 59:
                raise
            await asyncio.sleep(1)
    yield


app = FastAPI(title="鹅城 API", version="0.1.0", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
from .security_routes import router as security_router
from .sharing_routes import router as sharing_router
from .account_routes import router as account_router, user_json
from .llm_routes import router as llm_router, revoke_references
from .analytics_routes import router as analytics_router
from .excerpt_routes import router as excerpt_router
app.include_router(security_router)
app.include_router(sharing_router)
app.include_router(account_router)
app.include_router(llm_router)
app.include_router(analytics_router)
app.include_router(excerpt_router)
login_attempts: dict[str, list[float]] = {}


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    # Pydantic's default error response includes the supplied input. In account
    # routes that could be a plaintext password or a recovery key.
    if request.url.path.startswith("/api/v1/auth/"):
        return JSONResponse(status_code=422, content={"detail": [
            {"loc": error["loc"], "msg": error["msg"], "type": error["type"]} for error in exc.errors()
        ]})
    return JSONResponse(status_code=422, content={"detail": jsonable_encoder(exc.errors(), custom_encoder={ValueError: str})})


@app.middleware("http")
async def security(request: Request, call_next):
    if request.method in {"POST", "PUT", "PATCH"}:
        length = request.headers.get("content-length")
        if length and (not length.isdigit() or int(length) > 34 * 1024**2):
            return Response("Request too large; use multipart uploads", 413)
    response = await call_next(request)
    if "Cache-Control" not in response.headers:
        response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    if request.url.path.startswith("/api/v1/llm/"):
        response.headers["X-Robots-Tag"] = "noindex, nofollow, noarchive, nosnippet, noimageindex"
    return response


class Login(BaseModel):
    username: str = Field(max_length=100)
    password: str = Field(max_length=1000)
    remember: bool = True


@app.post("/api/v1/auth/login")
def login(data: Login, request: Request, response: Response):
    ip = request.client.host if request.client else "local"
    recent = [t for t in login_attempts.get(ip, []) if t > time.monotonic() - 900]
    if len(recent) >= 10:
        raise HTTPException(429, "尝试过于频繁，请稍后再试", headers={"Retry-After": "900"})
    login_attempts[ip] = recent + [time.monotonic()]
    with session() as db:
        user = db.scalar(select(m.User).where(m.User.username == data.username))
        if not user or not verify_password(data.password, user.password_hash):
            raise HTTPException(401, "账号或密码不正确")
        login_attempts.pop(ip, None)
        token = secrets.token_urlsafe(40)
        lifetime = 30 * 86400 if data.remember else 86400
        db.add(m.Session(token_hash=digest(token), user_id=user.id, expires_at=m.now() + timedelta(seconds=lifetime)))
        secure = settings().cookie_secure or request.headers.get("x-forwarded-proto") == "https" or request.url.scheme == "https"
        response.set_cookie("dc_session", token, httponly=True, samesite="strict", secure=secure, max_age=lifetime if data.remember else None, path="/")
        return user_json(db, user)


@app.get("/api/v1/auth/me")
def me(request: Request):
    principal = authenticate(request)
    with session() as db:
        user = db.get(m.User, principal.owner_id)
        return user_json(db, user)


@app.post("/api/v1/auth/logout")
def logout(request: Request, response: Response):
    admin(request)
    with session() as db:
        token = request.cookies.get("dc_session", "")
        record = db.get(m.Session, digest(token))
        if record:
            db.delete(record)
    response.delete_cookie("dc_session", path="/")
    return {"ok": True}


@app.get("/api/v1/health/live")
def live():
    return {"status": "ok"}


@app.get("/api/v1/health/ready")
def ready():
    try:
        with session() as db:
            db.execute(text("SELECT 1"))
        storage.client().head_bucket(Bucket=settings().s3_bucket)
    except Exception:
        raise HTTPException(503, "Storage or database unavailable")
    return {"status": "ready"}


@app.get("/api/v1/openapi.json", include_in_schema=False)
def openapi(request: Request):
    admin(request)
    schema = app.openapi()
    body = IngestInput.model_json_schema(ref_template="#/components/schemas/{model}")
    definitions = body.pop("$defs", {})
    components = schema.setdefault("components", {})
    components.setdefault("schemas", {}).update(definitions)
    components["schemas"]["IngestInput"] = body
    schema["paths"]["/api/v1/ingestions"]["post"]["requestBody"] = {"required": True, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/IngestInput"}}}}
    components["securitySchemes"] = {"ApiKey": {"type": "http", "scheme": "bearer"}, "SessionCookie": {"type": "apiKey", "in": "cookie", "name": "dc_session"}}
    for path, methods in schema["paths"].items():
        if not path.startswith(("/api/v1/health/", "/api/v1/llm/", "/api/v1/public/")) and path not in {"/api/v1/auth/login", "/api/v1/auth/reset-password"}:
            for operation in methods.values():
                if isinstance(operation, dict):
                    operation["security"] = [{"ApiKey": []}, {"SessionCookie": []}]
    return schema


@app.get("/api/v1/keys")
def list_keys(request: Request):
    p = admin(request)
    with session() as db:
        return [{"id": k.id, "name": k.name, "prefix": k.prefix, "scopes": k.scopes, "created_at": k.created_at,
                 "last_used_at": k.last_used_at, "expires_at": k.expires_at, "revoked_at": k.revoked_at}
                for k in db.scalars(select(m.ApiKey).where(m.ApiKey.owner_id == p.owner_id).order_by(m.ApiKey.created_at.desc()))]


class KeyInput(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    scopes: list[str] = Field(default_factory=lambda: ["ingest"])
    expires_days: int | None = Field(default=None, ge=1, le=3650)


@app.post("/api/v1/keys")
def new_key(data: KeyInput, request: Request):
    p = admin(request)
    if not set(data.scopes).issubset({"ingest", "read"}) or not data.scopes:
        raise HTTPException(422, "权限只能为 ingest 或 read")
    token = "dc_" + secrets.token_urlsafe(36)
    with session() as db:
        key = m.ApiKey(owner_id=p.owner_id, name=data.name, prefix=token[:12], token_hash=digest(token), scopes=data.scopes,
                       expires_at=m.now() + timedelta(days=data.expires_days) if data.expires_days else None)
        db.add(key)
        db.flush()
        return {"id": key.id, "token": token, "prefix": key.prefix}


@app.delete("/api/v1/keys/{identifier}")
def revoke_key(identifier: str, request: Request):
    p = admin(request)
    with session() as db:
        key = services.own(db, m.ApiKey, identifier, p.owner_id)
        key.revoked_at = m.now()
    return {"ok": True}


@app.post("/api/v1/assets", status_code=201)
def upload_asset(request: Request, file: UploadFile = File(...)):
    p = authenticate(request, "ingest")
    data = file.file.read(32 * 1024**2 + 1)
    if len(data) > 32 * 1024**2:
        raise HTTPException(413, "超过 32 MiB，请使用分块上传接口")
    if not data:
        raise HTTPException(422, "文件为空")
    with session() as db:
        return services.asset_json(storage.put_bytes(db, p.owner_id, data, file.filename or "file"))


@app.get("/api/v1/assets/{identifier}/content")
@app.head("/api/v1/assets/{identifier}/content", include_in_schema=False)
def asset_content(identifier: str, request: Request, variant: str = "original", download: bool = False):
    p = authenticate(request)
    with session() as db:
        asset = services.own(db, m.Asset, identifier, p.owner_id)
        return asset_response(asset, request, variant, download, db=db, private_cache=True)


@app.post("/api/v1/uploads", status_code=201)
def begin_upload(data: UploadInput, request: Request):
    p = authenticate(request, "ingest")
    if data.size > settings().max_asset_bytes:
        raise HTTPException(413, "文件超过实例配置的大小上限")
    identifier = m.uid()
    key = f"incoming/{p.owner_id}/{identifier}"
    result = storage.client().create_multipart_upload(Bucket=settings().s3_bucket, Key=key, ContentType=data.mime_type)
    with session() as db:
        db.add(m.Upload(id=identifier, owner_id=p.owner_id, client_id=p.client_id, filename=Path(data.filename).name,
            mime_type=data.mime_type, size=data.size, expected_sha256=data.sha256, object_key=key, multipart_id=result["UploadId"]))
    return {"id": identifier, "part_size": settings().part_bytes, "state": "uploading"}


def owned_upload(db, identifier, p):
    row = services.own(db, m.Upload, identifier, p.owner_id)
    if not p.is_session and row.client_id != p.client_id:
        raise HTTPException(404, "上传不存在")
    return row


@app.get("/api/v1/uploads/{identifier}")
def upload_status(identifier: str, request: Request):
    p = authenticate(request, "ingest")
    with session() as db:
        row = owned_upload(db, identifier, p)
        parts = db.scalars(select(m.UploadPart).where(m.UploadPart.upload_id == row.id).order_by(m.UploadPart.number)).all()
        asset = db.get(m.Asset, row.asset_id) if row.asset_id else None
        return {"id": row.id, "state": row.state, "filename": row.filename, "size": row.size, "error": row.error,
                "part_size": settings().part_bytes, "parts": [{"number": r.number, "size": r.size, "etag": r.etag} for r in parts],
                "asset": services.asset_json(asset) if asset else None}


@app.put("/api/v1/uploads/{identifier}/parts/{number}")
async def upload_part(identifier: str, number: int, request: Request):
    p = authenticate(request, "ingest")
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > settings().part_bytes:
            raise HTTPException(413, "分块超出大小上限")
    with session() as db:
        row = owned_upload(db, identifier, p)
        services.lock(db, f"upload:{row.id}")
        if row.state != "uploading":
            raise HTTPException(409, "此上传已进入后续处理")
        total = math.ceil(row.size / settings().part_bytes)
        expected = settings().part_bytes if number < total else row.size - settings().part_bytes * (total - 1)
        if number < 1 or number > total or len(data) != expected:
            raise HTTPException(422, "分块序号或大小不正确")
        sha = digest(bytes(data))
        old = db.get(m.UploadPart, (row.id, number))
        if old:
            if old.sha256 != sha:
                raise HTTPException(409, "该分块已上传不同内容")
            return JSONResponse({"number": number, "etag": old.etag}, headers={"ETag": old.etag})
        result = storage.client().upload_part(Bucket=settings().s3_bucket, Key=row.object_key,
            UploadId=row.multipart_id, PartNumber=number, Body=bytes(data))
        db.add(m.UploadPart(upload_id=row.id, number=number, etag=result["ETag"], sha256=sha, size=len(data)))
        return JSONResponse({"number": number, "etag": result["ETag"]}, headers={"ETag": result["ETag"]})


@app.post("/api/v1/uploads/{identifier}/complete", status_code=202)
def complete_upload(identifier: str, request: Request):
    p = authenticate(request, "ingest")
    with session() as db:
        services.lock(db, f"upload:{identifier}")
        row = owned_upload(db, identifier, p)
        if row.state in {"completed", "finalizing"}:
            return {"id": row.id, "state": row.state}
        if row.state != "uploading":
            raise HTTPException(409, "上传不可完成")
        parts = db.scalars(select(m.UploadPart).where(m.UploadPart.upload_id == row.id).order_by(m.UploadPart.number)).all()
        if [r.number for r in parts] != list(range(1, math.ceil(row.size / settings().part_bytes) + 1)) or sum(r.size for r in parts) != row.size:
            raise HTTPException(422, "文件分块尚未完整上传")
        row.state = "finalizing"
        db.add(m.Job(owner_id=p.owner_id, kind="finalize_upload", payload={"upload_id": row.id}))
        return {"id": row.id, "state": row.state}


@app.delete("/api/v1/uploads/{identifier}")
def abort_upload(identifier: str, request: Request):
    p = authenticate(request, "ingest")
    with session() as db:
        services.lock(db, f"upload:{identifier}")
        row = owned_upload(db, identifier, p)
        if row.state != "uploading":
            raise HTTPException(409, "此上传不能取消")
        storage.client().abort_multipart_upload(Bucket=settings().s3_bucket, Key=row.object_key, UploadId=row.multipart_id)
        row.state = "aborted"
    return {"ok": True}


def s3_xml(root_name, values):
    from xml.etree.ElementTree import Element, SubElement, tostring
    root = Element(root_name)
    for key, value in values.items():
        if isinstance(value, list):
            for row in value:
                child = SubElement(root, key)
                for name, content in row.items():
                    SubElement(child, name).text = str(content)
        else:
            SubElement(root, key).text = str(value)
    return Response(tostring(root, encoding="utf-8", xml_declaration=True), media_type="application/xml")


@app.get("/api/v1/uploads/{identifier}/s3-parts", include_in_schema=False)
def uppy_parts(identifier: str, request: Request):
    p = authenticate(request, "ingest")
    with session() as db:
        row = owned_upload(db, identifier, p)
        parts = db.scalars(select(m.UploadPart).where(m.UploadPart.upload_id == row.id).order_by(m.UploadPart.number)).all()
        return s3_xml("ListPartsResult", {"Key": row.filename, "UploadId": row.id,
            "Part": [{"PartNumber": part.number, "Size": part.size, "ETag": part.etag} for part in parts]})


@app.post("/api/v1/uploads/{identifier}/s3-init", include_in_schema=False)
def uppy_init(identifier: str, request: Request):
    p = authenticate(request, "ingest")
    with session() as db:
        row = owned_upload(db, identifier, p)
        return s3_xml("InitiateMultipartUploadResult", {"Key": row.filename, "UploadId": row.id, "Bucket": "datacenter"})


@app.post("/api/v1/uploads/{identifier}/s3-complete", include_in_schema=False)
def uppy_complete(identifier: str, request: Request):
    complete_upload(identifier, request)
    return s3_xml("CompleteMultipartUploadResult", {"Location": f"/api/v1/uploads/{identifier}", "Key": identifier, "Bucket": "datacenter"})


@app.delete("/api/v1/uploads/{identifier}/s3-pause", status_code=204, include_in_schema=False)
def uppy_pause(identifier: str, request: Request):
    p = authenticate(request, "ingest")
    with session() as db:
        owned_upload(db, identifier, p)
    # Uppy transport disposal pauses this upload. The explicit DELETE /uploads/{id}
    # remains the operation that actually aborts it, so reselecting a file resumes.
    return Response(status_code=204)


@app.post("/api/v1/ingestions", status_code=202)
async def ingest(request: Request):
    p = authenticate(request, "ingest")
    raw = await request.body()
    if len(raw) > 12 * 1024**2:
        raise HTTPException(413, "JSON 过大，请将大段原始数据作为附件提交")
    try:
        payload = IngestInput.model_validate_json(raw)
    except Exception as exc:
        raise HTTPException(422, str(exc)[:1000])
    key = request.headers.get("idempotency-key") or m.uid()
    if len(key) > 200:
        raise HTTPException(422, "Idempotency-Key 不能超过 200 字符")
    with session() as db:
        return services.ingest(db, p, payload, raw, key)


@app.get("/api/v1/ingestions/{identifier}")
def ingestion_status(identifier: str, request: Request):
    p = authenticate(request, "ingest")
    with session() as db:
        row = services.own(db, m.Ingestion, identifier, p.owner_id)
        if not p.is_session and row.client_id != p.client_id:
            raise HTTPException(404, "接收记录不存在")
        item = db.get(m.Item, row.item_id)
        return {"ingestion_id": row.id, "item_id": row.item_id, "state": "stored", "processing_state": item.state, "received_at": row.received_at,
                **({"tagging": row.source['_tagging']} if '_tagging' in row.source else {})}


@app.get("/api/v1/items")
def list_items(request: Request, filters: Annotated[Filters, Query()]):
    p = authenticate(request)
    with session() as db:
        return services.item_query(db, p.owner_id, filters)


@app.get("/api/v1/items/{identifier}")
def item_detail(identifier: str, request: Request):
    p = authenticate(request)
    with session() as db:
        return services.item_json(db, services.own(db, m.Item, identifier, p.owner_id), detail=True)


@app.patch("/api/v1/items/{identifier}")
def patch_item(identifier: str, data: ItemPatch, request: Request):
    p = admin(request)
    with session() as db:
        item = services.own(db, m.Item, identifier, p.owner_id)
        values = data.model_dump(exclude_unset=True)
        if any(v is None for v in values.values()):
            raise HTTPException(422, "字段不能为 null")
        if "deleted" in values:
            item.deleted_at = m.now() if values.pop("deleted") else None
            if item.deleted_at:
                revoke_references(db, item.id)
                services.lock(db, "publication:" + item.id)
                publication = db.get(m.Publication, item.id)
                if publication:
                    publication.enabled = False
                    publication.snapshot, publication.allowed_assets, publication.snapshot_hash = {}, [], ""
        if "collection_ids" in values:
            ids = set(values.pop("collection_ids"))
            for collection_id in ids:
                collection = services.own(db, m.Collection, collection_id, p.owner_id)
                if collection.filters is not None:
                    raise HTTPException(422, "不能手动向智能视图添加资料")
            for ref in db.scalars(select(m.ItemCollection).where(m.ItemCollection.item_id == item.id)):
                if ref.collection_id not in ids:
                    db.delete(ref)
            for collection_id in ids:
                if not db.get(m.ItemCollection, (item.id, collection_id)):
                    db.add(m.ItemCollection(item_id=item.id, collection_id=collection_id))
        manual = set(item.extra.get("manual_fields", []))
        for key, value in values.items():
            setattr(item, key, value)
            if key in {"title", "summary", "tags"}:
                manual.add(key)
        item.extra = {**item.extra, "manual_fields": list(manual)}
        item.updated_at = m.now()
        services.reindex(db, item)
        db.flush()
        return services.item_json(db, item, detail=True)


@app.post("/api/v1/items/{identifier}/revisions", status_code=201)
def append_revision(identifier: str, data: Parsed, request: Request):
    p = authenticate(request, "ingest")
    with session() as db:
        item = services.own(db, m.Item, identifier, p.owner_id)
        services.lock(db, "revision:" + item.id)
        revision = services.add_revision(db, item, data)
        services.reindex(db, item)
        return services.revision_json(revision)


@app.get("/api/v1/items/{identifier}/revisions/{revision_id}")
def get_revision(identifier: str, revision_id: str, request: Request):
    p = authenticate(request)
    with session() as db:
        services.own(db, m.Item, identifier, p.owner_id)
        revision = db.get(m.Revision, revision_id)
        if not revision or revision.item_id != identifier:
            raise HTTPException(404, "版本不存在")
        return services.revision_json(revision)


@app.get("/api/v1/facets")
def facets(request: Request):
    p = authenticate(request)
    with session() as db:
        base = [m.Item.owner_id == p.owner_id, m.Item.deleted_at.is_(None)]
        platforms = db.execute(select(m.Item.platform, func.count()).where(*base).group_by(m.Item.platform)).all()
        kinds = db.execute(select(m.Item.kind, func.count()).where(*base).group_by(m.Item.kind)).all()
        total, unread, favorites = db.execute(select(func.count(), func.count().filter(m.Item.read.is_(False)), func.count().filter(m.Item.favorite.is_(True))).where(*base)).one()
        tags: dict[str, int] = {}
        for group in db.scalars(select(m.Item.tags).where(*base)):
            for tag in set(group):
                tags[tag] = tags.get(tag, 0) + 1
        size = db.scalar(select(func.sum(m.Asset.size)).where(m.Asset.owner_id == p.owner_id)) or 0
        return {"total": total, "unread": unread, "favorites": favorites, "storage_bytes": size,
                "platforms": [{"name": n, "count": c} for n, c in platforms],
                "kinds": [{"name": n, "count": c} for n, c in kinds],
                "tags": [{"name": n, "count": c} for n, c in sorted(tags.items(), key=lambda x: -x[1])[:100]]}


@app.get("/api/v1/collections")
def collections(request: Request):
    p = authenticate(request)
    with session() as db:
        return [{"id": c.id, "name": c.name, "color": c.color, "filters": c.filters,
                 "count": services.item_query(db, p.owner_id, Filters(collection_id=c.id, limit=1))["total"]}
            for c in db.scalars(select(m.Collection).where(m.Collection.owner_id == p.owner_id).order_by(m.Collection.created_at))]


@app.post("/api/v1/collections", status_code=201)
def create_collection(data: CollectionInput, request: Request):
    p = admin(request)
    with session() as db:
        collection = m.Collection(owner_id=p.owner_id, name=data.name, color=data.color,
            filters=data.filters.model_dump(mode="json", exclude={"collection_id", "offset", "limit", "trash"}) if data.filters else None)
        db.add(collection)
        db.flush()
        return {"id": collection.id, "name": collection.name}


@app.patch("/api/v1/collections/{identifier}")
def update_collection(identifier: str, data: CollectionInput, request: Request):
    p = admin(request)
    with session() as db:
        collection = services.own(db, m.Collection, identifier, p.owner_id)
        collection.name, collection.color = data.name, data.color
        collection.filters = data.filters.model_dump(mode="json", exclude={"collection_id", "offset", "limit", "trash"}) if data.filters else None
    return {"ok": True}


class AnnotationInput(BaseModel):
    quote: str = Field(default="", max_length=50000)
    note: str = Field(default="", max_length=50000)
    locator: dict = Field(default_factory=dict)


@app.post("/api/v1/items/{identifier}/annotations", status_code=201)
def annotate(identifier: str, data: AnnotationInput, request: Request):
    p = admin(request)
    with session() as db:
        services.own(db, m.Item, identifier, p.owner_id)
        annotation = m.Annotation(owner_id=p.owner_id, item_id=identifier, **data.model_dump())
        db.add(annotation)
        db.flush()
        return {"id": annotation.id}


@app.get("/api/v1/jobs")
def jobs(request: Request):
    p = admin(request)
    with session() as db:
        return [{"id": j.id, "kind": j.kind, "state": j.state, "attempts": j.attempts, "error": j.error,
                 "created_at": j.created_at, "finished_at": j.finished_at, "payload": j.payload}
            for j in db.scalars(select(m.Job).where(m.Job.owner_id == p.owner_id).order_by(m.Job.created_at.desc()).limit(100))]


@app.post("/api/v1/jobs/{identifier}/retry")
def retry_job(identifier: str, request: Request):
    p = admin(request)
    with session() as db:
        job = services.own(db, m.Job, identifier, p.owner_id)
        if job.state != "failed":
            raise HTTPException(409, "只有失败任务可以重试")
        job.state, job.attempts, job.available_at, job.error = "queued", 0, m.now(), None
        if job.kind == "finalize_upload":
            upload = db.get(m.Upload, job.payload["upload_id"])
            upload.state, upload.error = "finalizing", None
    return {"ok": True}


def cipher():
    return Fernet(base64.urlsafe_b64encode(bytes.fromhex(digest(settings().app_secret))))


class AIInput(BaseModel):
    base_url: str = Field(default="https://api.openai.com/v1", max_length=1000)
    model: str = Field(default="", max_length=200)
    api_key: str | None = Field(default=None, max_length=500)
    enabled: bool = False


@app.get("/api/v1/settings/ai")
def ai_settings(request: Request):
    p = admin(request)
    with session() as db:
        row = db.get(m.Setting, (p.owner_id, "ai"))
        cfg = row.value if row else {}
        return {"base_url": cfg.get("base_url", "https://api.openai.com/v1"), "model": cfg.get("model", ""),
                "enabled": cfg.get("enabled", False), "has_key": bool(cfg.get("key_encrypted"))}


@app.put("/api/v1/settings/ai")
def save_ai(data: AIInput, request: Request):
    p = admin(request)
    if not data.base_url.startswith(("https://", "http://")):
        raise HTTPException(422, "请输入有效的模型接口地址")
    with session() as db:
        row = db.get(m.Setting, (p.owner_id, "ai"))
        cfg = dict(row.value) if row else {}
        cfg.update(data.model_dump(exclude={"api_key"}))
        if data.api_key is not None:
            cfg["key_encrypted"] = cipher().encrypt(data.api_key.encode()).decode() if data.api_key else ""
        if row:
            row.value = cfg
        else:
            db.add(m.Setting(owner_id=p.owner_id, name="ai", value=cfg))
    return {"ok": True}


@app.post("/api/v1/items/{identifier}/enrich", status_code=202)
def enrich(identifier: str, request: Request):
    p = admin(request)
    with session() as db:
        item = services.own(db, m.Item, identifier, p.owner_id)
        cfg = db.get(m.Setting, (p.owner_id, "ai"))
        if not cfg or not cfg.value.get("enabled") or not cfg.value.get("model"):
            raise HTTPException(422, "请先在设置中配置模型")
        existing = db.scalar(select(m.Job).where(m.Job.owner_id == p.owner_id, m.Job.kind == "ai_enrich", m.Job.state.in_(["queued", "running"])))
        if existing and existing.payload.get("item_id") == item.id:
            return {"job_id": existing.id}
        job = m.Job(owner_id=p.owner_id, kind="ai_enrich", payload={"item_id": item.id})
        db.add(job)
        db.flush()
        return {"job_id": job.id}


@app.get("/api/v1/items/{identifier}/export")
def export_item(identifier: str, request: Request):
    p = authenticate(request)
    with session() as db:
        item = services.own(db, m.Item, identifier, p.owner_id)
        detail = services.item_json(db, item, True)
        archive = tempfile.NamedTemporaryFile(suffix=".zip", delete=False)
        archive.close()
        try:
            with zipfile.ZipFile(archive.name, "w", zipfile.ZIP_DEFLATED) as z:
                z.writestr("metadata.json", json.dumps(jsonable_encoder(detail), ensure_ascii=False, indent=2))
                z.writestr("notes.md", item.notes)
                if detail["revision"]:
                    z.writestr("content.md", detail["revision"]["markdown"] or detail["revision"]["text"])
                refs = db.scalars(select(m.ItemAsset).where(m.ItemAsset.item_id == item.id)).all()
                identifiers = {r.asset_id for r in refs} | {c["raw_asset_id"] for c in detail["captures"]}
                for asset_id in identifiers:
                    asset = db.get(m.Asset, asset_id)
                    obj = storage.client().get_object(Bucket=settings().s3_bucket, Key=asset.object_key)
                    try:
                        with z.open("assets/" + asset.id + "/" + Path(asset.filename).name, "w") as target:
                            for chunk in obj["Body"].iter_chunks(1024 * 1024):
                                target.write(chunk)
                    finally:
                        obj["Body"].close()
            return FileResponse(archive.name, filename=item.title[:80] + ".zip", background=BackgroundTask(Path(archive.name).unlink))
        except Exception:
            Path(archive.name).unlink(missing_ok=True)
            raise


@app.post("/api/v1/demo")
def create_demo(request: Request):
    from .demo import seed
    p = admin(request)
    with session() as db:
        return seed(db, p)


@app.delete("/api/v1/demo")
def remove_demo(request: Request):
    p = admin(request)
    count = 0
    with session() as db:
        for item in db.scalars(select(m.Item).where(m.Item.owner_id == p.owner_id, m.Item.deleted_at.is_(None))):
            if item.extra.get("is_demo"):
                revoke_references(db, item.id)
                item.deleted_at = m.now()
                count += 1
    return {"count": count}
