import json
import re
from datetime import date, datetime, time, timedelta, timezone
from urllib.parse import urlsplit, urlunsplit
from fastapi import HTTPException
from sqlalchemy import select, func, text, cast, or_
from sqlalchemy.dialects.postgresql import JSONB
from . import models as m
from .schemas import IngestInput, Parsed, Filters
from .auth import digest, Principal
from .storage import put_bytes
from .tagging import topic_tags, POLICY_VERSION


def lock(db, value):
    db.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:value, 0))"), {"value": value})


def own(db, model, identifier, owner):
    row = db.get(model, identifier)
    if not row or row.owner_id != owner:
        raise HTTPException(404, "资料不存在")
    return row


def reindex(db, item):
    revision = db.get(m.Revision, item.current_revision_id) if item.current_revision_id else None
    item.search_text = "\n".join([item.title, item.author, item.summary, item.notes, " ".join(item.tags),
                                    revision.markdown if revision else "", revision.plain_text if revision else "",
                                    json.dumps(revision.structured, ensure_ascii=False) if revision else ""])


def tag_vocabulary(db, owner_id):
    terms = select(func.jsonb_array_elements_text(cast(m.Item.tags, JSONB)).label('name')).where(
        m.Item.owner_id == owner_id, m.Item.deleted_at.is_(None)).subquery()
    return db.execute(select(terms.c.name, func.count()).group_by(terms.c.name)).all()


def add_revision(db, item, parsed: Parsed):
    if "x_thread" in parsed.structured:
        from .threads import merge_threads, asset_ids, thread_markdown
        previous = db.get(m.Revision, item.current_revision_id) if item.current_revision_id else None
        try:
            thread = merge_threads(previous.structured.get("x_thread") if previous else None, parsed.structured["x_thread"])
        except ValueError as error:
            raise HTTPException(422, str(error)) from None
        linked = set(db.scalars(select(m.ItemAsset.asset_id).join(m.Asset, m.Asset.id == m.ItemAsset.asset_id)
                               .where(m.ItemAsset.item_id == item.id, m.Asset.owner_id == item.owner_id)))
        if not asset_ids(thread).issubset(linked):
            raise HTTPException(422, "串文附件必须先上传并关联到当前资料")
        parsed = parsed.model_copy(update={"markdown": thread_markdown(thread),
                                          "structured": {**parsed.structured, "x_thread": thread}})
    fingerprint = digest(json.dumps(parsed.model_dump(), sort_keys=True, ensure_ascii=False).encode())
    existing = db.scalar(select(m.Revision).where(m.Revision.item_id == item.id, m.Revision.content_hash == fingerprint))
    if existing:
        if "x_thread" in parsed.structured:
            thread = parsed.structured["x_thread"]
            item.current_revision_id = existing.id
            item.extra = {**item.extra, "content_type": "x_thread", "thread_root_id": thread["root_id"], "thread_count": len(thread["posts"])}
        return existing
    revision = m.Revision(item_id=item.id, markdown=parsed.markdown, plain_text=parsed.text,
                          structured=parsed.structured, parser=parsed.parser, content_hash=fingerprint)
    db.add(revision)
    db.flush()
    item.current_revision_id = revision.id
    item.updated_at = m.now()
    if "x_thread" in parsed.structured:
        thread = parsed.structured["x_thread"]
        item.extra = {**item.extra, "content_type": "x_thread", "thread_root_id": thread["root_id"], "thread_count": len(thread["posts"])}
    elif item.extra.get("content_type") == "x_thread":
        item.extra = {key: value for key, value in item.extra.items() if key not in {"content_type", "thread_root_id", "thread_count"}}
    return revision


def canonical_url(value):
    if not value:
        return None
    parts = urlsplit(value)
    return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path or "/", parts.query, ""))


def ingest(db, principal: Principal, payload: IngestInput, raw: bytes, idempotency_key: str):
    lock(db, f"ingest:{principal.owner_id}:{principal.client_id}:{idempotency_key}")
    payload_hash = digest(json.dumps(json.loads(raw), sort_keys=True, ensure_ascii=False, separators=(",", ":")))
    previous = db.scalar(select(m.Ingestion).where(m.Ingestion.owner_id == principal.owner_id,
        m.Ingestion.client_id == principal.client_id, m.Ingestion.idempotency_key == idempotency_key))
    if previous:
        if previous.payload_hash != payload_hash:
            raise HTTPException(409, "同一个 Idempotency-Key 已用于不同内容")
        return {"ingestion_id": previous.id, "item_id": previous.item_id, "state": "stored", "replayed": True,
                **({"tagging": previous.source['_tagging']} if '_tagging' in previous.source else {})}
    assets = [own(db, m.Asset, ref.asset_id, principal.owner_id) for ref in payload.assets]
    for collection_id in payload.collection_ids:
        collection = own(db, m.Collection, collection_id, principal.owner_id)
        if collection.filters is not None:
            raise HTTPException(422, "智能视图由筛选规则决定内容")
    source = payload.source
    incoming_thread = payload.parsed.structured.get("x_thread")
    if incoming_thread:
        root = incoming_thread["root_id"]
        lock(db, f"x-thread:{principal.owner_id}:{root}")
        who = incoming_thread["author"]
        source = source.model_copy(update={"platform": "x", "external_id": root, "url": incoming_thread["root_url"],
                                           "author": who["name"] + (" (@" + who["handle"] + ")" if who["handle"] else "")})
    identity = source.platform + ":" + source.external_id if source.external_id else canonical_url(source.url)
    if not identity and assets and payload.kind in {"image", "video", "audio", "pdf", "document", "file"}:
        identity = f"{source.platform}:{payload.kind}:asset:{assets[0].sha256}"
    identity_key = digest(identity) if identity else digest(m.uid())
    lock(db, f"identity:{principal.owner_id}:{identity_key}")
    item = db.scalar(select(m.Item).where(m.Item.owner_id == principal.owner_id, m.Item.identity_key == identity_key))
    if not item and not incoming_thread and source.platform in {"x", "twitter"}:
        from .threads import post_url
        match = re.search(r"/status/([0-9]{1,30})(?:[/?#]|$)", source.url or "")
        root_hint = source.external_id if source.external_id and source.external_id.isdigit() else match[1] if match else None
        if root_hint:
            try:
                if source.url:
                    post_url(source.url, root_hint)
                item = db.scalar(select(m.Item).where(m.Item.owner_id == principal.owner_id,
                                 m.Item.extra["thread_root_id"].as_string() == root_hint).order_by(m.Item.received_at).limit(1))
            except ValueError:
                pass
    if not item and incoming_thread:
        from .threads import post_url
        aliases = db.scalars(select(m.Item).where(m.Item.owner_id == principal.owner_id, m.Item.platform.in_(["x", "twitter"]),
                            or_(m.Item.external_id == root, m.Item.source_url.contains("/status/" + root)))
                            .order_by(m.Item.received_at)).all()
        for candidate in aliases:
            try:
                if candidate.external_id != root:
                    post_url(candidate.source_url, root)
                item = candidate
                break
            except ValueError:
                continue
    thread_title = next((row["text"] or row["markdown"] for row in incoming_thread["posts"] if row["text"] or row["markdown"]), "").strip().split("\n")[0].lstrip("# ")[:120] if incoming_thread else ""
    title = payload.title.strip() or thread_title or (assets[0].filename if assets else "") or payload.raw_text.strip().split("\n")[0][:150] or (urlsplit(source.url).hostname if source.url else "未命名资料")
    is_new = not item
    content = payload.parsed.text or payload.parsed.markdown or payload.raw_text
    if incoming_thread:
        content = '\n'.join(row['text'] or row['markdown'] for row in incoming_thread['posts'])
    if not content and item and item.current_revision_id:
        old_revision = db.get(m.Revision, item.current_revision_id)
        content = (old_revision.plain_text or old_revision.markdown) if old_revision else ''
    automatic, ignored = topic_tags((item.tags if item else []) + payload.tags, tag_vocabulary(db, principal.owner_id),
                                   content=content, platform=source.platform, account_id=source.account_id, author=source.author)
    if is_new:
        item = m.Item(owner_id=principal.owner_id, identity_key=identity_key, title=title, kind=payload.kind,
                      platform=source.platform, author=source.author, source_url=source.url, external_id=source.external_id,
                      summary=payload.summary, tags=automatic, extra=payload.metadata)
        db.add(item)
        db.flush()
    manual = item.extra.get("manual_fields", [])
    if incoming_thread:
        item.kind, item.platform, item.source_url, item.external_id, item.author = "article", "x", source.url, source.external_id, source.author
    if payload.title and "title" not in manual:
        item.title = title
    if payload.summary and "summary" not in manual:
        item.summary = payload.summary
    if "tags" not in manual:
        item.tags = automatic
    tagging = {"policy_version": POLICY_VERSION, "tags": list(item.tags), "ignored": ignored, "manual": 'tags' in manual}
    root_published = next((row["published_at"] for row in incoming_thread["posts"] if row["id"] == incoming_thread["root_id"]), None) if incoming_thread else None
    effective_published = datetime.fromisoformat(root_published) if root_published else payload.published_at
    if effective_published:
        if isinstance(effective_published, datetime):
            item.published_at = effective_published
            item.published_precision = payload.published_precision or "second"
        else:
            item.published_at = datetime.combine(effective_published, time.min, timezone.utc)
            item.published_precision = "day"
    item.captured_at = payload.captured_at or m.now()
    if payload.source_updated_at:
        item.extra = {**item.extra, "source_updated_at": payload.source_updated_at.isoformat()}
    raw_asset = put_bytes(db, principal.owner_id, raw, "ingestion.json", "application/json")
    capture = m.Ingestion(owner_id=principal.owner_id, client_id=principal.client_id, idempotency_key=idempotency_key,
                          payload_hash=payload_hash, raw_asset_id=raw_asset.id, item_id=item.id,
                          source={**source.model_dump(), '_tagging': tagging}, captured_at=payload.captured_at or m.now())
    db.add(capture)
    if payload.raw_text:
        original = put_bytes(db, principal.owner_id, payload.raw_text.encode(), "original.txt", "text/plain")
        if not db.get(m.ItemAsset, (item.id, original.id, "original")):
            db.add(m.ItemAsset(item_id=item.id, asset_id=original.id, role="original"))
    for position, (ref, asset) in enumerate(zip(payload.assets, assets)):
        if not db.get(m.ItemAsset, (item.id, asset.id, ref.role)):
            db.add(m.ItemAsset(item_id=item.id, asset_id=asset.id, role=ref.role, position=position))
        if ref.role == "cover" or (not item.cover_asset_id and asset.mime_type.startswith("image/")):
            item.cover_asset_id = asset.id
        db.add(m.Job(owner_id=principal.owner_id, kind="process_asset", payload={"asset_id": asset.id, "item_id": item.id}))
    parsed = payload.parsed
    if not (parsed.markdown or parsed.text) and payload.raw_text:
        parsed = parsed.model_copy(update={"text": payload.raw_text, "markdown": payload.raw_text if payload.kind == "note" else ""})
    if not incoming_thread and (parsed.markdown or parsed.text) and item.extra.get("content_type") == "x_thread":
        current = db.get(m.Revision, item.current_revision_id)
        thread = current.structured.get("x_thread") if current else None
        if thread:
            original = next(row for row in thread["posts"] if row["id"] == thread["root_id"])
            root_post = {**original, "markdown": parsed.markdown, "text": parsed.text, "status": "available", "reason": ""}
            parsed = parsed.model_copy(update={"structured": {**parsed.structured, "x_thread": {**thread, "posts": [root_post], "complete": False}}})
    if parsed.markdown or parsed.text or parsed.structured:
        add_revision(db, item, parsed)
        item.state = "ready"
    elif assets and not item.current_revision_id:
        item.state = "processing"
    elif not item.current_revision_id:
        item.state = "link_only"
    for collection_id in payload.collection_ids:
        if not db.get(m.ItemCollection, (item.id, collection_id)):
            db.add(m.ItemCollection(item_id=item.id, collection_id=collection_id))
    item.updated_at = m.now()
    reindex(db, item)
    db.flush()
    return {"ingestion_id": capture.id, "item_id": item.id, "state": "stored", "replayed": False, "tagging": tagging}


def asset_json(asset, role=None):
    result = {"id": asset.id, "filename": asset.filename, "mime_type": asset.mime_type, "size": asset.size,
              "sha256": asset.sha256, "meta": asset.meta, "has_preview": bool(asset.preview_key),
              "has_playback": bool(asset.playback_key), "url": f"/api/v1/assets/{asset.id}/content"}
    if role:
        result["role"] = role
    return result


def item_json(db, item, detail=False):
    cover = db.get(m.Asset, item.cover_asset_id) if item.cover_asset_id else None
    links = db.execute(select(m.ItemAsset, m.Asset).join(m.Asset, m.ItemAsset.asset_id == m.Asset.id)
                       .where(m.ItemAsset.item_id == item.id).order_by(m.ItemAsset.position)).all()
    preview_asset = cover or next((asset for _, asset in links if asset.preview_key), None)
    media_asset = next((asset for _, asset in links if asset.mime_type.startswith(("video/", "audio/"))), None)
    result = {"id": item.id, "title": item.title, "kind": item.kind, "platform": item.platform, "author": item.author,
              "source_url": item.source_url, "summary": item.summary, "tags": item.tags, "state": item.state,
              "favorite": item.favorite, "read": item.read, "progress": item.progress,
              "published_at": item.published_at, "published_precision": item.published_precision,
              "captured_at": item.captured_at, "received_at": item.received_at, "updated_at": item.updated_at,
              "deleted_at": item.deleted_at, "duration": media_asset.meta.get("duration") if media_asset else None,
              "cover_url": f"/api/v1/assets/{preview_asset.id}/content?variant={'preview' if preview_asset.preview_key else 'original'}" if preview_asset else None,
              "asset_count": len({a.id for _, a in links}), "is_demo": item.extra.get("is_demo", False),
              "content_type": item.extra.get("content_type"), "thread_count": item.extra.get("thread_count", 0)}
    if detail:
        publication = db.get(m.Publication, item.id)
        result["is_public"] = bool(publication and publication.enabled and not item.deleted_at)
        revision = db.get(m.Revision, item.current_revision_id) if item.current_revision_id else None
        result.update({"notes": item.notes, "extra": item.extra,
            "assets": [asset_json(asset, ref.role) for ref, asset in links],
            "revision": revision_json(revision) if revision else None,
            "revisions": [{"id": r.id, "parser": r.parser, "created_at": r.created_at} for r in db.scalars(select(m.Revision).where(m.Revision.item_id == item.id).order_by(m.Revision.created_at.desc()))],
            "captures": [{"id": c.id, "source": c.source, "captured_at": c.captured_at, "received_at": c.received_at,
                          "raw_asset_id": c.raw_asset_id} for c in db.scalars(select(m.Ingestion).where(m.Ingestion.item_id == item.id).order_by(m.Ingestion.received_at.desc()))],
            "collection_ids": list(db.scalars(select(m.ItemCollection.collection_id).where(m.ItemCollection.item_id == item.id))),
            "annotations": [{"id": a.id, "quote": a.quote, "note": a.note, "locator": a.locator, "created_at": a.created_at}
                for a in db.scalars(select(m.Annotation).where(m.Annotation.item_id == item.id).order_by(m.Annotation.created_at.desc()))]})
    return result


def revision_json(revision):
    return {"id": revision.id, "markdown": revision.markdown, "text": revision.plain_text,
            "structured": revision.structured, "parser": revision.parser, "created_at": revision.created_at}


def item_statement(db, owner, filters: Filters, resolve_collection=True):
    if resolve_collection and filters.collection_id:
        collection = own(db, m.Collection, filters.collection_id, owner)
        if collection.filters is not None:
            # Saved views resolve relative dates on every request, never freeze a result set.
            saved = Filters.model_validate(collection.filters)
            values = saved.model_dump()
            values.update({"limit": filters.limit, "offset": filters.offset, "sort": filters.sort})
            if filters.q:
                values["q"] = " ".join(filter(None, [saved.q, filters.q]))
            filters = Filters.model_validate(values)
    query = select(m.Item).where(m.Item.owner_id == owner)
    query = query.where(m.Item.deleted_at.is_not(None) if filters.trash else m.Item.deleted_at.is_(None))
    if filters.kind:
        query = query.where(m.Item.kind.in_(filters.kind.split(",")))
    if filters.platform:
        query = query.where(m.Item.platform == filters.platform)
    if filters.state:
        query = query.where(m.Item.state == filters.state)
    if filters.favorite is not None:
        query = query.where(m.Item.favorite == filters.favorite)
    if filters.read is not None:
        query = query.where(m.Item.read == filters.read)
    selected_tags = list(dict.fromkeys(([filters.tag] if filters.tag else []) + filters.tags))
    if selected_tags:
        query = query.where(cast(m.Item.tags, JSONB).contains(selected_tags) if filters.tag_mode == "all" else
                            or_(*(cast(m.Item.tags, JSONB).contains([tag]) for tag in selected_tags)))
    for term in re.findall(r'"([^"]+)"|(\S+)', filters.q):
        value = term[0] or term[1]
        query = query.where(m.Item.search_text.ilike("%" + escape_like(value) + "%", escape="\\"))
    column = getattr(m.Item, filters.date_field)
    if filters.date_from:
        query = query.where(column >= filters.date_from)
    if filters.date_to:
        query = query.where(column < filters.date_to)
    if filters.past_days:
        query = query.where(column >= m.now() - timedelta(days=filters.past_days))
    if filters.collection_id and not (resolve_collection and own(db, m.Collection, filters.collection_id, owner).filters is not None):
        query = query.where(m.Item.id.in_(select(m.ItemCollection.item_id).where(m.ItemCollection.collection_id == filters.collection_id)))
    return query, filters


def item_query(db, owner, filters: Filters, resolve_collection=True):
    query, filters = item_statement(db, owner, filters, resolve_collection)
    column = getattr(m.Item, filters.date_field)
    count = db.scalar(select(func.count()).select_from(query.subquery()))
    order = m.Item.title.asc() if filters.sort == "title" else column.asc().nullslast() if filters.sort == "oldest" else column.desc().nullslast()
    rows = db.scalars(query.order_by(order, m.Item.id).offset(filters.offset).limit(filters.limit)).all()
    return {"items": [item_json(db, item) for item in rows], "total": count, "offset": filters.offset, "limit": filters.limit}


def escape_like(value):
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
