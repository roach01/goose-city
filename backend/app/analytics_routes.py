"""Private archive aggregates. Counts and tag navigation share archive filters."""
from datetime import datetime, time, timedelta, timezone
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import Field
from sqlalchemy import cast, distinct, func, select, true
from sqlalchemy.dialects.postgresql import JSONB

from . import models as m, services
from .auth import authenticate
from .db import session
from .schemas import Filters
from .tagging import NON_TOPICS, POLICY_VERSION

router = APIRouter(prefix="/api/v1")
SHANGHAI = ZoneInfo("Asia/Shanghai")
TAG_POLICY = {
    "version": POLICY_VERSION, "basis": ["title", "content"], "reuse_existing": True, "allow_new_tags": True,
    "excluded_tags": sorted(NON_TOPICS), "recommended_tags": "1-4, short content 1-2, never fill a quota",
    "max_tags": 6, "insufficient_content": "leave_tags_empty",
    "media": {"default": "text_only", "max_images": 1, "allow_image_batches": False,
              "max_video_seconds": 60, "max_video_frames": 2, "unknown_duration": "skip", "auto_transcribe": False},
    "instructions": ["先根据标题和已取得的正文确定主题，再查询词表，语义相同优先复用现有标签的原始名称。",
                     "允许添加词表尚未覆盖的新主题，但不要用近义词、大小写或空格变体重复造标签。",
                     "通常 1–4 个主题，短文 1–2 个，最多 6 个；不凑数量，内容不足就留空，不仅凭标题或链接猜测。",
                     "禁止把 bookmark、x、oh_Roach、作者账号或采集动作写进主题标签。平台讨论使用具体主题，例如 X运营。",
                     "不把平台、作者账号、文件格式或采集动作当成主题标签，除非它本身就是文章讨论的主题。",
                     "优先使用文字、现有 OCR 和转写；文字足够时不分析媒体。多图、长视频和时长未知的视频禁止主动视觉分析。"]}


def tag_groups(base):
    terms = func.jsonb_array_elements_text(cast(base.c.tags, JSONB)).table_valued("value").alias("terms")
    return select(terms.c.value.label("name"), func.count(distinct(base.c.id)).label("count"),
                  func.max(base.c.received_at).label("last_used_at")).select_from(base.join(terms, true())).where(
                      func.length(func.trim(terms.c.value)) > 0).group_by(terms.c.value)


@router.get("/tag-vocabulary")
def tag_vocabulary(request: Request, q: str = Query("", max_length=100), limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)):
    # An ingest-only bot may consult tag names, never article bodies or IDs.
    try:
        p = authenticate(request, "ingest")
    except HTTPException as error:
        if error.status_code != 403:
            raise
        p = authenticate(request, "read")
    with session() as db:
        statement, _ = services.item_statement(db, p.owner_id, Filters())
        groups = tag_groups(statement.subquery()).subquery()
        query = select(groups.c.name, groups.c.count)
        if q.strip():
            query = query.where(groups.c.name.ilike("%" + services.escape_like(q.strip()) + "%", escape="\\"))
        total = db.scalar(select(func.count()).select_from(query.subquery()))
        items = [dict(row) for row in db.execute(query.order_by(groups.c.count.desc(), func.lower(groups.c.name), groups.c.name).offset(offset).limit(limit)).mappings()]
        return {"items": items, "total": total, "offset": offset, "limit": limit,
                "next_offset": offset + len(items) if offset + len(items) < total else None, "policy": TAG_POLICY}


class TagFilters(Filters):
    tag_q: str = Field(default="", max_length=100)
    tag_sort: Literal["count", "recent", "name"] = "count"


@router.get("/tags")
def tag_index(request: Request, filters: Annotated[TagFilters, Query()]):
    p = authenticate(request)
    with session() as db:
        # Candidate counts use the same date/source/type/search context, before
        # selecting tags. Choosing one tag must not hide all other candidates.
        values = filters.model_dump(exclude={"tag_q", "tag_sort"})
        values.update({"tag": "", "tags": []})
        statement, _ = services.item_statement(db, p.owner_id, Filters.model_validate(values))
        groups = tag_groups(statement.subquery()).subquery()
        query = select(groups)
        if filters.tag_q.strip():
            query = query.where(groups.c.name.ilike("%" + services.escape_like(filters.tag_q.strip()) + "%", escape="\\"))
        total = db.scalar(select(func.count()).select_from(query.subquery()))
        order = groups.c.last_used_at.desc() if filters.tag_sort == "recent" else func.lower(groups.c.name).asc() if filters.tag_sort == "name" else groups.c.count.desc()
        rows = db.execute(query.order_by(order, func.lower(groups.c.name), groups.c.name).offset(filters.offset).limit(filters.limit)).mappings().all()
        return {"items": [dict(row) for row in rows], "total": total, "offset": filters.offset, "limit": filters.limit}


@router.get("/analytics")
def analytics(request: Request, days: int = Query(0, ge=0, le=365)):
    p = authenticate(request)
    if days not in {0, 30, 90, 365}:
        raise HTTPException(422, "请选择全部、30、90 或 365 天")
    today = m.now().astimezone(SHANGHAI).date()
    end = datetime.combine(today + timedelta(days=1), time(), SHANGHAI).astimezone(timezone.utc)
    start = datetime.combine(today - timedelta(days=days - 1), time(), SHANGHAI).astimezone(timezone.utc) if days else None
    filters = Filters(date_from=start, date_to=end)
    with session() as db:
        statement, _ = services.item_statement(db, p.owner_id, filters)
        base = statement.subquery()
        total, unread, favorites, first = db.execute(select(func.count(), func.count().filter(base.c.read.is_(False)),
            func.count().filter(base.c.favorite.is_(True)), func.min(base.c.received_at))).one()
        tagged = tag_groups(base).subquery()
        tag_count = db.scalar(select(func.count()).select_from(tagged))
        tags = db.execute(select(tagged).order_by(tagged.c.count.desc(), tagged.c.name).limit(80)).mappings().all()
        def breakdown(column):
            return [{"name": name, "count": count} for name, count in db.execute(select(column, func.count()).select_from(base)
                    .group_by(column).order_by(func.count().desc(), column))]
        first_day = start.astimezone(SHANGHAI).date() if start else first.astimezone(SHANGHAI).date() if first else today - timedelta(days=29)
        granularity = "day" if (today - first_day).days <= 120 else "month"
        bucket = func.date_trunc(granularity, func.timezone("Asia/Shanghai", base.c.received_at))
        values = {day.date().isoformat(): count for day, count in db.execute(select(bucket, func.count()).select_from(base).group_by(bucket))}
        cursor = first_day if granularity == "day" else first_day.replace(day=1)
        trend = []
        while cursor <= today:
            key = cursor.isoformat()
            trend.append({"date": key, "count": values.get(key, 0)})
            cursor = cursor + timedelta(days=1) if granularity == "day" else (cursor.replace(day=28) + timedelta(days=4)).replace(day=1)
        return {"summary": {"total": total, "unread": unread, "favorites": favorites, "tag_count": tag_count},
                "tags": [dict(row) for row in tags], "sources": breakdown(base.c.platform), "kinds": breakdown(base.c.kind),
                "trend": trend, "granularity": granularity, "timezone": "Asia/Shanghai", "generated_at": m.now(),
                "range": {"from": start, "to": end, "days": days}}
