#!/usr/bin/env python3
"""End-to-end Node SDK vocabulary checks, isolated from existing users."""
import json
import os
from pathlib import Path
import secrets
import subprocess
import uuid

import httpx

root=Path(__file__).resolve().parents[1]
seed={'ingest_key':'dc_'+secrets.token_urlsafe(32),'read_key':'dc_'+secrets.token_urlsafe(32),'other_key':'dc_'+secrets.token_urlsafe(32),'event_id':'tagging-'+uuid.uuid4().hex,'base_url':'https://datacenter.lxwkm.com'}
def internal(code):
    result=subprocess.run(['docker','compose','exec','-T','api','python','-'],input=code,text=True,capture_output=True,cwd=root,check=True)
    return json.loads(result.stdout) if result.stdout.strip() else None
data=internal('''
import json
from app.db import session
from app import models as m,services
from app.auth import digest
from app.schemas import Parsed
d=json.loads('''+repr(json.dumps(seed))+''')
with session() as db:
    a=m.User(username=d['event_id'],password_hash='!');b=m.User(username=d['event_id']+'-other',password_hash='!');db.add_all([a,b]);db.flush()
    for field,owner,scopes in [('ingest_key',a,['ingest']),('read_key',a,['read']),('other_key',b,['ingest'])]:db.add(m.ApiKey(owner_id=owner.id,name='tagging-qa',prefix=d[field][:12],token_hash=digest(d[field]),scopes=scopes))
    for index,(owner,tags,trash) in enumerate([(a,['AI','设计'],False),(a,['AI','工作流'],False),(a,['PRIVATE_TRASH_TAG'],True),(b,['PRIVATE_OTHER_TAG'],False)]):
        item=m.Item(owner_id=owner.id,identity_key=digest(d['event_id']+str(index)),title='PRIVATE_TITLE',notes='PRIVATE_NOTES',kind='note',platform='note',tags=tags,deleted_at=m.now() if trash else None)
        db.add(item);db.flush();services.add_revision(db,item,Parsed(markdown='PRIVATE_BODY'));services.reindex(db,item)
    print(json.dumps({**d,'owners':[a.id,b.id]}))
''')
path=root/'.local/tagging-qa.json'
path.write_text(json.dumps(data));os.chmod(path,0o600)
try:
    with httpx.Client(timeout=30) as client:
        assert client.get(seed['base_url']+'/api/v1/tag-vocabulary').status_code==401
        assert client.get(seed['base_url']+'/api/v1/tag-vocabulary',headers={'Authorization':'Bearer '+seed['ingest_key']},params={'limit':201}).status_code==422
        print('PASS Anonymous vocabulary access and oversized requests are rejected',flush=True)
    subprocess.run(['node','sdk/node/test/live-tagging.mjs',str(path)],cwd=root,check=True)
finally:
    internal('''
import json
from sqlalchemy import select
from app.db import session
from app import models as m
owners=json.loads('''+repr(json.dumps(data['owners']))+''')
with session() as db:
    for item in db.scalars(select(m.Item).where(m.Item.owner_id.in_(owners))):item.deleted_at=m.now()
    for key in db.scalars(select(m.ApiKey).where(m.ApiKey.owner_id.in_(owners))):key.revoked_at=m.now()
''')
    path.unlink(missing_ok=True)
