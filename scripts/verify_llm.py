#!/usr/bin/env python3
"""Verify expiring references with synthetic data; never share an existing item."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import secrets
import subprocess
from urllib.parse import urlsplit
import uuid

import httpx

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("--base-url", default="http://127.0.0.1:8920")
parser.add_argument("--keep-ui", action="store_true")
parser.add_argument("--cleanup", action="store_true")
args = parser.parse_args()
receipt = root / ".local/llm-qa.json"
checks = []


def internal(code):
    result = subprocess.run(["docker", "compose", "exec", "-T", "api", "python", "-"], input=code,
                            cwd=root, capture_output=True, text=True, check=True)
    return json.loads(result.stdout) if result.stdout.strip() else None


def cleanup(data):
    internal('''
import json
from sqlalchemy import select,delete
from app.db import session
from app import models as m
owners=json.loads(''' + repr(json.dumps(data["owners"])) + ''')
with session() as db:
    for row in db.scalars(select(m.LlmReference).where(m.LlmReference.owner_id.in_(owners))):
        row.revoked_at=m.now();row.snapshot={};row.allowed_assets=[]
    for row in db.scalars(select(m.Item).where(m.Item.owner_id.in_(owners))): row.deleted_at=m.now()
    for row in db.scalars(select(m.ApiKey).where(m.ApiKey.owner_id.in_(owners))): row.revoked_at=m.now()
    for row in db.scalars(select(m.PublicProfile).where(m.PublicProfile.owner_id.in_(owners))): row.enabled=False
    for row in db.scalars(select(m.User).where(m.User.id.in_(owners))): row.password_hash="!"
    db.execute(delete(m.Session).where(m.Session.user_id.in_(owners)))
''')


if args.cleanup:
    cleanup(json.loads(receipt.read_text()))
    receipt.unlink()
    print("Synthetic temporary links revoked and test accounts disabled.")
    raise SystemExit()


def check(value, label):
    assert value, label
    checks.append(label)
    print("PASS", label, flush=True)


def ok(response, status=200):
    assert response.status_code == status, f"Expected {status}, got {response.status_code}"
    return response.json()


seed = {"username": "qa-llm-" + uuid.uuid4().hex[:10], "password": secrets.token_urlsafe(24), "key": "dc_" + secrets.token_urlsafe(32)}
data = internal('''
import json
from datetime import datetime,timezone
from pathlib import Path
from app import models as m,storage,services
from app.db import session
from app.auth import digest,hash_password
from app.schemas import Parsed
d=json.loads(''' + repr(json.dumps(seed)) + ''')
with session() as db:
    a=m.User(username=d["username"],password_hash=hash_password(d["password"])); b=m.User(username=d["username"]+"-other",password_hash=hash_password(d["password"]))
    db.add_all([a,b]);db.flush()
    db.add(m.ApiKey(owner_id=a.id,name="synthetic-llm-qa",prefix=d["key"][:12],token_hash=digest(d["key"]),scopes=["read","ingest"]))
    photo=storage.put_bytes(db,a.id,Path("app/demo_assets/desk.jpg").read_bytes(),"桌边的灵感.jpg","image/jpeg")
    pdf=storage.put_bytes(db,a.id,Path("app/demo_assets/archive-notes.pdf").read_bytes(),"笔记.pdf","application/pdf")
    video=storage.put_bytes(db,a.id,Path("app/demo_assets/mountain.mp4").read_bytes(),"片段.mp4","video/mp4")
    raw=storage.put_bytes(db,a.id,b'{"PRIVATE_RAW":true}',"raw.json","application/json")
    unrelated=storage.put_bytes(db,a.id,b"PRIVATE_UNRELATED","unrelated.txt","text/plain")
    foreign=storage.put_bytes(db,b.id,Path("app/demo_assets/desk.jpg").read_bytes(),"other.jpg","image/jpeg")
    item=m.Item(owner_id=a.id,identity_key=digest(d["username"]),title="让 LLM 读到这一页",kind="article",platform="web",author="鹅城",published_at=datetime(2026,10,29,1,2,3,tzinfo=timezone.utc),published_precision="second",summary="收集、连接，再生长。",notes="PRIVATE_NOTES",extra={"PRIVATE_EXTRA":True},cover_asset_id=photo.id,tags=["知识管理","阅读"])
    db.add(item);db.flush()
    for asset,role in [(photo,"cover"),(pdf,"original"),(video,"original"),(raw,"original")]:db.add(m.ItemAsset(item_id=item.id,asset_id=asset.id,role=role))
    services.add_revision(db,item,Parsed(markdown="PRIVATE_OLD_REVISION",parser={"PRIVATE_PARSER":True}))
    body="## 每一条参考，都有边界\\n\\n把这篇内容交给 LLM 作为参考，让值得留下的想法继续生长。\\n\\n![桌边](asset://"+photo.id+")\\n\\n## 随时收回\\n\\n三小时后链接自动失效，也可以提前撤销。原始资料继续留在自己的鹅城。\\n\\n[不可访问的附件](asset://"+foreign.id+")"
    services.add_revision(db,item,Parsed(markdown=body,text="参考正文",structured={"transcript":[{"start":62,"end":65,"text":"保留来源，建立联系。","PRIVATE_TRANSCRIPT":True}],"PRIVATE_STRUCTURED":True},parser={"PRIVATE_PARSER":True}))
    services.reindex(db,item)
    other=m.Item(owner_id=b.id,identity_key=digest(d["username"]+"foreign"),title="OTHER_ACCOUNT",kind="note",platform="note")
    db.add(other);db.flush();services.add_revision(db,other,Parsed(markdown="PRIVATE_OTHER_ITEM"))
    print(json.dumps({**d,"owners":[a.id,b.id],"other_username":b.username,"item_id":item.id,"other_item":other.id,"photo_id":photo.id,"pdf_id":pdf.id,"video_id":video.id,"raw_id":raw.id,"unrelated_id":unrelated.id,"foreign_id":foreign.id}))
''')
owner = httpx.Client(base_url=args.base_url, headers={"X-DataCenter-Client": "web"}, timeout=60)
other = httpx.Client(base_url=args.base_url, headers={"X-DataCenter-Client": "web"}, timeout=60)
anon = httpx.Client(base_url=args.base_url, timeout=60)
writer = httpx.Client(base_url=args.base_url, headers={"Authorization": "Bearer " + seed["key"]}, timeout=60)
complete = False
try:
    ok(owner.post("/api/v1/auth/login", json={"username": seed["username"], "password": seed["password"]}))
    ok(other.post("/api/v1/auth/login", json={"username": data["other_username"], "password": seed["password"]}))
    item = "/api/v1/items/" + data["item_id"]
    path = item + "/llm-links"
    check(anon.post(path, json={}).status_code == 401 and anon.get(path).status_code == 401, "Creating and listing references requires an owner session")
    check(writer.post(path, json={}).status_code == 403, "Bot API keys cannot authorize temporary disclosure")
    check(owner.post(path, json={}, headers={"Origin": "https://evil.invalid"}).status_code == 403, "Cross-origin creation is rejected")
    check(other.post(path, json={}).status_code == 404 and other.get(path).status_code == 404, "Other accounts cannot create or list links for this item")
    for value in (0,25,True,"3"):
        check(owner.post(path, json={"expires_hours": value}).status_code == 422, "Invalid or ambiguous lifetime is rejected: " + repr(value))
    first = ok(owner.post(path, json={}), 201)
    token = first["url"].split("/")[-2]
    content_path = urlsplit(first["url"]).path
    check(10795 <= (datetime.fromisoformat(first["expires_at"]) - datetime.now(timezone.utc)).total_seconds() <= 10800, "Default reference expires after three hours")
    check(len(token)==43 and first["url"] in first["copy_text"] and "Asia/Shanghai" in first["copy_text"], "Copy text includes an unguessable direct Markdown URL and explicit expiry")
    listed = ok(owner.get(path))
    check(len(listed)==1 and "token" not in json.dumps(listed) and "url" not in json.dumps(listed), "Reference listings never disclose stored bearer tokens")
    stored = internal('''
import json
from app.db import session
from app.models import LlmReference
from app.auth import digest
with session() as db:
    r=db.get(LlmReference,''' + repr(first["id"]) + ''');print(json.dumps({"hashed":r.token_hash==digest(''' + repr(token) + '''),"search":"_search" in r.snapshot}))
''')
    check(stored["hashed"] and not stored["search"], "Database stores a token digest and a whitelisted snapshot only")
    read = anon.get(content_path)
    check(read.status_code==200 and read.headers["content-type"].startswith("text/markdown") and "每一条参考" in read.text, "Anonymous LLM fetch returns real UTF-8 Markdown without JavaScript")
    check("PRIVATE_" not in read.text and "object_key" not in read.text and "owner_id" not in read.text, "Notes, ingestion JSON, historical versions, account IDs and parser data stay private")
    check("2026-10-29 09:02:03" in read.text and "00:01:02" in read.text, "Published timestamp and sanitized transcript are readable")
    check("no-store" in read.headers["cache-control"] and "noindex" in read.headers["x-robots-tag"] and read.headers["referrer-policy"]=="no-referrer", "Reference bytes are not cacheable or indexable and do not send referrers")
    head = anon.head(content_path)
    # Cloudflare may remove Content-Length when applying transport encoding.
    check(head.status_code==200 and not head.content and head.headers["content-type"].startswith("text/markdown"), "HEAD supports link preview without transferring the article")
    check("asset://" not in read.text and "about:blank#asset-unavailable" in read.text, "Only allowlisted archived asset references become temporary URLs")
    asset_base = content_path.rsplit("/",1)[0] + "/assets/"
    for name in ("photo_id","pdf_id","video_id"):
        response=anon.get(asset_base + data[name] + "/content",headers={"Range":"bytes=0-15"})
        check(response.status_code==206 and len(response.content)==16 and "no-store" in response.headers["cache-control"], "Related media supports scoped Range requests: " + name)
    for name in ("raw_id","foreign_id","unrelated_id"):
        check(anon.get(asset_base + data[name] + "/content").status_code==404, "Raw, foreign and unrelated attachments are blocked: " + name)
    check(not ok(owner.get(item + "/publication"))["enabled"], "Copy for LLM does not enable public sharing or gallery listing")
    check(anon.get("/api/v1/items/"+data["other_item"],params={"token":token}).status_code==401, "A reference grants no authority over other private APIs")
    internal('''
from app.db import session
from app import models as m,services
from app.schemas import Parsed
with session() as db:
    item=db.get(m.Item,''' + repr(data["item_id"]) + ''');services.add_revision(db,item,Parsed(markdown="NEW_REVISION_BODY"))
''')
    check("NEW_REVISION_BODY" not in anon.get(content_path).text, "Existing links retain the exact snapshot instead of exposing later revisions")
    second=ok(owner.post(path,json={"expires_hours":1}),201)
    check("NEW_REVISION_BODY" in anon.get(urlsplit(second["url"]).path).text, "A fresh link includes the latest revision")
    check(other.delete(path+"/"+first["id"]).status_code==404 and writer.delete(path+"/"+first["id"]).status_code==403, "Only the owner session can revoke a reference")
    ok(owner.delete(path+"/"+first["id"]))
    check(anon.get(content_path).status_code==404 and anon.get(asset_base+data["photo_id"]+"/content").status_code==404, "Revocation immediately closes both Markdown and media")
    check(anon.get(urlsplit(second["url"]).path).status_code==200, "Revoking one link leaves other explicitly created links valid")
    internal('''
from datetime import timedelta
from app.db import session
from app import models as m
with session() as db:db.get(m.LlmReference,''' + repr(second["id"]) + ''').expires_at=m.now()-timedelta(seconds=1)
''')
    second_path=urlsplit(second["url"]).path
    check(anon.get(second_path).status_code==404 and anon.head(second_path).status_code==404, "Expiry is enforced server-side for GET and HEAD without waiting for cleanup")
    check(anon.get(second_path.rsplit("/",1)[0]+"/assets/"+data["pdf_id"]+"/content").status_code==404, "Expired references cannot download attachments")
    third=ok(owner.post(path,json={"expires_hours":6}),201)
    ok(owner.patch(item,json={"deleted":True}))
    check(anon.get(urlsplit(third["url"]).path).status_code==404 and owner.post(path,json={}).status_code==422, "Moving an item to Trash closes references and blocks new creation")
    ok(owner.patch(item,json={"deleted":False}))
    check(anon.get(urlsplit(third["url"]).path).status_code==404, "Restoring an item never revives a revoked reference")
    check(anon.get('/api/v1/llm/'+'x'*43+'/content.md').status_code==404, "Unknown bearer URLs do not reveal article existence")
    # Restore attractive synthetic content for browser inspection.
    internal('''
from app.db import session
from app import models as m,services
from app.schemas import Parsed
from sqlalchemy import delete
with session() as db:
    item=db.get(m.Item,''' + repr(data["item_id"]) + ''')
    db.execute(delete(m.ItemAsset).where(m.ItemAsset.item_id==item.id,m.ItemAsset.role!="cover"))
    services.add_revision(db,item,Parsed(markdown="## 每一条参考，都有边界\\n\\n把这篇内容交给 LLM 作为参考，让值得留下的想法继续生长。\\n\\n## 随时收回\\n\\n三小时后链接自动失效，也可以提前撤销。原始资料继续留在自己的鹅城。"))
''')
    if args.keep_ui:
        receipt.write_text(json.dumps(data,ensure_ascii=False,indent=2));os.chmod(receipt,0o600)
    complete=True
finally:
    owner.close();other.close();anon.close();writer.close()
    if not args.keep_ui or not complete:cleanup(data)
    (root/".local/llm-verification.json").write_text(json.dumps({"base_url":args.base_url,"passed":len(checks),"checks":checks},ensure_ascii=False,indent=2))
print(f"{len(checks)} checks passed.")
