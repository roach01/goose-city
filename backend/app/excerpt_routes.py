"""Owner-scoped collection of excerpts across active articles."""
from typing import Literal

from fastapi import APIRouter, Query, Request
from sqlalchemy import func, or_, select

from . import models as m, services
from .auth import authenticate
from .db import session

router = APIRouter(prefix='/api/v1')


@router.get('/annotations')
def excerpt_collection(request: Request, q: str = Query('', max_length=200),
                       platform: str = Query('', max_length=100),
                       sort: Literal['newest', 'oldest'] = 'newest',
                       limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0)):
    principal = authenticate(request)
    with session() as db:
        conditions = [m.Annotation.owner_id == principal.owner_id,
                      m.Item.owner_id == principal.owner_id, m.Item.deleted_at.is_(None)]
        if q.strip():
            term = '%' + services.escape_like(q.strip()) + '%'
            conditions.append(or_(*(column.ilike(term, escape='\\') for column in
                                   [m.Annotation.quote, m.Annotation.note, m.Item.title, m.Item.author])))
        statement = select(m.Annotation.id, m.Annotation.quote, m.Annotation.note, m.Annotation.created_at,
                           m.Item.id.label('item_id'), m.Item.title.label('item_title'), m.Item.platform).select_from(
                               m.Annotation).join(m.Item, m.Item.id == m.Annotation.item_id).where(*conditions)
        platforms = db.execute(select(m.Item.platform.label('name'), func.count().label('count')).select_from(
            m.Annotation).join(m.Item, m.Item.id == m.Annotation.item_id).where(*conditions).group_by(
                m.Item.platform).order_by(func.count().desc(), m.Item.platform)).mappings().all()
        if platform:
            statement = statement.where(m.Item.platform == platform)
        total = db.scalar(select(func.count()).select_from(statement.subquery()))
        order = [m.Annotation.created_at.asc(), m.Annotation.id.asc()] if sort == 'oldest' else [
            m.Annotation.created_at.desc(), m.Annotation.id.desc()]
        entries = db.execute(statement.order_by(*order).offset(offset).limit(limit)).mappings().all()
        return {'items': [dict(row) for row in entries], 'total': total, 'limit': limit, 'offset': offset,
                'platforms': [dict(row) for row in platforms]}
