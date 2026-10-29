#!/usr/bin/env python3
"""Exercise thread SDK, ingestion, snapshots and privacy using isolated users."""
import argparse
import base64
import json
import os
from pathlib import Path
import secrets
import subprocess

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("--base-url", default="https://datacenter.lxwkm.com")
parser.add_argument("--keep-ui", action="store_true")
parser.add_argument("--cleanup", action="store_true")
args = parser.parse_args()
receipt = root / ".local/x-thread-qa.json"


def internal(code, data):
    result = subprocess.run(["docker", "compose", "exec", "-T", "api", "python", "-c", code], input=json.dumps(data), text=True, capture_output=True, cwd=root, check=True)
    return json.loads(result.stdout) if result.stdout.strip() else None


def cleanup(data):
    internal('''
import json,sys
from sqlalchemy import select,delete
from app.db import session
from app import models as m
d=json.load(sys.stdin)
with session() as db:
    for owner_id in d['owners']:
        user=db.get(m.User,owner_id);assert user.username.startswith('qa-x-thread-');user.password_hash='!'
        for item in db.scalars(select(m.Item).where(m.Item.owner_id==owner_id)):item.deleted_at=m.now()
        for publication in db.scalars(select(m.Publication).where(m.Publication.owner_id==owner_id)):publication.enabled=False;publication.snapshot={};publication.allowed_assets=[]
        for profile in db.scalars(select(m.PublicProfile).where(m.PublicProfile.owner_id==owner_id)):profile.enabled=False
        for key in db.scalars(select(m.ApiKey).where(m.ApiKey.owner_id==owner_id)):key.revoked_at=m.now()
        for link in db.scalars(select(m.LlmReference).where(m.LlmReference.owner_id==owner_id)):link.revoked_at=m.now();link.snapshot={};link.allowed_assets=[]
        db.execute(delete(m.Session).where(m.Session.user_id==owner_id))
''', data)
    receipt.unlink(missing_ok=True)


if args.cleanup:
    cleanup(json.loads(receipt.read_text()))
    print("Synthetic thread accounts, links and sessions disabled; test items moved to trash.")
    raise SystemExit()

if receipt.exists():
    raise SystemExit("Existing isolated thread fixture found; clean it up before creating another.")
seed = {"username": "qa-x-thread-" + secrets.token_hex(5), "password": secrets.token_urlsafe(24),
        "ingest_key": "dc_" + secrets.token_urlsafe(32), "read_key": "dc_" + secrets.token_urlsafe(32), "other_key": "dc_" + secrets.token_urlsafe(32),
        "event_id": "thread-" + secrets.token_hex(12), "root_id": "9300010000000000000", "base_url": args.base_url,
        "result_path": str(root / ".local/thread-live-verification.json")}
seed["image"] = base64.b64encode((root / "frontend/public/brand/goose-mark-v1.webp").read_bytes()).decode()
data = internal('''
import base64,json,sys
from app import models as m,storage
from app.auth import digest,hash_password
from app.db import session
d=json.load(sys.stdin)
with session() as db:
    owner=m.User(username=d['username'],password_hash=hash_password(d['password']));other=m.User(username=d['username']+'-other',password_hash='!');db.add_all([owner,other]);db.flush()
    db.add(m.UserProfile(user_id=owner.id,display_name='阅读实验室'))
    for field,who,scopes in [('ingest_key',owner,['ingest']),('read_key',owner,['read']),('other_key',other,['read'])]:db.add(m.ApiKey(owner_id=who.id,name='thread-qa',prefix=d[field][:12],token_hash=digest(d[field]),scopes=scopes))
    asset=storage.put_bytes(db,other.id,base64.b64decode(d.pop('image')),'foreign-image.webp')
    print(json.dumps({**d,'owners':[owner.id,other.id],'foreign_asset_id':asset.id}))
''', seed)
receipt.write_text(json.dumps(data));os.chmod(receipt, 0o600)
try:
    subprocess.run(["node", "sdk/node/test/live-threads.mjs", str(receipt)], cwd=root, check=True)
finally:
    if not args.keep_ui:
        cleanup(data)
