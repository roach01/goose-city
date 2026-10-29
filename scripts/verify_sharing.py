#!/usr/bin/env python3
"""Exercise recovery, revocation and public-data isolation using disposable users.

Only synthetic fixtures are published. Existing accounts and archive rows are
never modified. --keep-ui leaves a private receipt for visual inspection; use
--cleanup to disable those accounts and move only those fixtures to Trash.
"""
import argparse
import json
import os
import secrets
import subprocess
import uuid
from pathlib import Path

import httpx

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("--base-url", default="http://127.0.0.1:8920")
parser.add_argument("--keep-ui", action="store_true")
parser.add_argument("--cleanup", action="store_true")
args = parser.parse_args()
receipt = root / ".local/security-qa.json"
checks = []


def internal(code):
    result = subprocess.run(["docker", "compose", "exec", "-T", "api", "python", "-"], input=code, text=True,
                            cwd=root, capture_output=True, check=True)
    return json.loads(result.stdout) if result.stdout.strip() else None


def cleanup(data):
    internal('''
import json
from sqlalchemy import delete, select
from app.db import session
from app import models as m
d = json.loads(''' + repr(json.dumps({"owners": data["owners"]})) + ''')
with session() as db:
    for row in db.scalars(select(m.Item).where(m.Item.owner_id.in_(d["owners"]))): row.deleted_at=m.now()
    for row in db.scalars(select(m.Publication).where(m.Publication.owner_id.in_(d["owners"]))):
        row.enabled=False; row.snapshot={}; row.allowed_assets=[]; row.snapshot_hash=""
    for row in db.scalars(select(m.PublicProfile).where(m.PublicProfile.owner_id.in_(d["owners"]))): row.enabled=False
    for row in db.scalars(select(m.User).where(m.User.id.in_(d["owners"]))): row.password_hash="!"
    for row in db.scalars(select(m.ApiKey).where(m.ApiKey.owner_id.in_(d["owners"]))): row.revoked_at=m.now()
    db.execute(delete(m.Session).where(m.Session.user_id.in_(d["owners"])))
    db.execute(delete(m.RecoveryKey).where(m.RecoveryKey.owner_id.in_(d["owners"])))
''')


if args.cleanup:
    data = json.loads(receipt.read_text())
    cleanup(data)
    receipt.unlink()
    print("Synthetic shares disabled; test sessions, recovery keys and API keys revoked.")
    raise SystemExit()


def check(condition, description):
    assert condition, description
    checks.append(description)
    print("PASS", description, flush=True)


def ok(response, code=200):
    assert response.status_code == code, f"HTTP {response.status_code}, expected {code}: {response.text[:250]}"
    return response.json()


password = secrets.token_urlsafe(24)
seed = {"username": "qa-public-" + uuid.uuid4().hex[:12], "password": password, "key": "dc_" + secrets.token_urlsafe(32)}
data = internal('''
import io, json
from pathlib import Path
from PIL import Image, ImageDraw
from app.db import session
from app import models as m, storage, services
from app.auth import hash_password, digest
from app.schemas import Parsed
d=json.loads(''' + repr(json.dumps(seed)) + ''')
with session() as db:
    a=m.User(username=d["username"],password_hash=hash_password(d["password"])); db.add(a); db.flush()
    b=m.User(username=d["username"]+"-other",password_hash="!"); db.add(b); db.flush()
    db.add(m.ApiKey(owner_id=a.id,name="isolated-public-qa",prefix=d["key"][:12],token_hash=digest(d["key"]),scopes=["ingest","read"]))
    image=Image.new("RGB",(600,900),"#dbe5db"); draw=ImageDraw.Draw(image)
    draw.rectangle((12,12,587,887),outline="#315b4c",width=12)
    draw.rectangle((40,40,560,140),fill="#315b4c"); draw.text((260,82),"TOP",fill="white",font_size=42)
    draw.rectangle((40,760,560,860),fill="#315b4c"); draw.text((202,793),"BOTTOM",fill="white",font_size=36)
    draw.ellipse((110,250,490,630),fill="#95b19b"); draw.text((205,425),"FULL IMAGE",fill="#315b4c",font_size=30)
    buf=io.BytesIO(); image.save(buf,"PNG")
    photo=storage.put_bytes(db,a.id,buf.getvalue(),"完整封面.png","image/png")
    other=storage.put_bytes(db,a.id,b"UNRELATED_PRIVATE_FILE","unrelated.txt","text/plain")
    foreign=storage.put_bytes(db,b.id,buf.getvalue(),"foreign.png","image/png")
    raw=storage.put_bytes(db,a.id,b'{"PRIVATE_RAW_SENTINEL":true}',"ingestion.json","application/json")
    pdf=storage.put_bytes(db,a.id,Path("app/demo_assets/archive-notes.pdf").read_bytes(),"公开文档.pdf","application/pdf")
    video=storage.put_bytes(db,a.id,Path("app/demo_assets/mountain.mp4").read_bytes(),"山间片段.mp4","video/mp4")
    audio=storage.put_bytes(db,a.id,Path("app/demo_assets/sound.mp3").read_bytes(),"声音片段.mp3","audio/mpeg")
    item=m.Item(owner_id=a.id,identity_key=digest(d["username"]),title="封面完整显示",kind="image",platform="upload",author="Studio",summary="每一个边缘，都完整保留。",tags=["设计","资料"],notes="PRIVATE_NOTE_SENTINEL",extra={"PRIVATE_EXTRA_SENTINEL":True},cover_asset_id=photo.id)
    db.add(item); db.flush()
    for asset,role in [(photo,"cover"),(raw,"original"),(pdf,"original"),(video,"original"),(audio,"original")]: db.add(m.ItemAsset(item_id=item.id,asset_id=asset.id,role=role))
    old=services.add_revision(db,item,Parsed(markdown="PRIVATE_OLD_VERSION_SENTINEL",parser={"name":"旧版解析器"}))
    services.add_revision(db,item,Parsed(markdown="## 保留每一处细节\\n\\n正文与原始材料一起归档，随时回看。\\n\\n![完整封面](asset://"+photo.id+")\\n\\n#duck #pets #3dprinted #crafts 3d printing, pet lovers, useful prints",text="公开正文",structured={"transcript":[{"start":0,"end":2,"text":"山间的声音","secret":"PRIVATE_TRANSCRIPT_SENTINEL"}],"PRIVATE_STRUCTURED_SENTINEL":True},parser={"name":"示例解析器","PRIVATE_PARSER_SENTINEL":True}))
    services.reindex(db,item)
    note=m.Item(owner_id=a.id,identity_key=digest(d["username"]+"note"),title="灵感，值得留下",kind="note",platform="note",summary="少一点干扰，多一点专注。",tags=["灵感"])
    db.add(note); db.flush(); services.add_revision(db,note,Parsed(markdown="一段随手记下来的想法。"))
    print(json.dumps({**d,"owners":[a.id,b.id],"item_id":item.id,"note_id":note.id,"photo_id":photo.id,"raw_id":raw.id,"unrelated_id":other.id,"foreign_id":foreign.id,"pdf_id":pdf.id,"video_id":video.id,"audio_id":audio.id,"revision_id":item.current_revision_id}))
''')
headers = {"X-DataCenter-Client": "web"}
client = httpx.Client(base_url=args.base_url, headers=headers, timeout=60)
anonymous = httpx.Client(base_url=args.base_url, timeout=60)
writer = httpx.Client(base_url=args.base_url, headers={"Authorization": "Bearer " + data["key"]}, timeout=60)
completed = False

try:
    ok(client.post("/api/v1/auth/login", json={"username": data["username"], "password": password}))
    item_path = "/api/v1/items/" + data["item_id"]
    check(anonymous.get(item_path).status_code == 401, "Private archive requires authentication")
    check(not ok(client.get(item_path + "/publication"))["enabled"], "Existing items start private")
    check(writer.put(item_path + "/publication", json={"enabled": True}).status_code == 403, "API keys cannot publish")
    check(client.put(item_path + "/publication", json={"enabled": True}, headers={"Origin": "https://evil.invalid"}).status_code == 403, "Cross-origin publication is rejected")
    state = ok(client.put(item_path + "/publication", json={"enabled": True}))
    token = state["url"].rsplit("/", 1)[-1]
    shared_path = "/api/v1/public/shares/" + token
    public = ok(anonymous.get(shared_path))
    text = json.dumps(public)
    check(public["title"] == "封面完整显示" and "PRIVATE_" not in text, "Public DTO excludes notes, captures, metadata, raw JSON and old versions")
    check("parser" not in text and "object_key" not in text and "owner_id" not in text and "_search" not in text, "Only whitelisted public fields are serialized")
    check(len(public["assets"]) == 4, "Only related image, PDF, video and audio assets are shared")
    check(public["transcript"] == [{"start": 0, "end": 2, "text": "山间的声音"}], "Transcript fields are sanitized")
    for asset_id in [data["unrelated_id"], data["foreign_id"], data["raw_id"]]:
        check(anonymous.get(f"{shared_path}/assets/{asset_id}/content").status_code == 404, "Unrelated, cross-owner or raw asset blocked: " + asset_id[:6])
    for name in ["photo_id", "pdf_id", "video_id", "audio_id"]:
        url = f"{shared_path}/assets/{data[name]}/content"
        r = anonymous.get(url, headers={"Range": "bytes=0-15"})
        check(r.status_code == 206 and len(r.content) == 16 and r.headers.get("content-range", "").startswith("bytes 0-15/"), name + " anonymous Range streaming works")
        check(anonymous.head(url).status_code == 200 and "no-store" in r.headers.get("cache-control", ""), name + " HEAD and noncached transport work")
        check(anonymous.get(f"/api/v1/assets/{data[name]}/content").status_code == 401, "Private asset route stays private: " + name)
    profile = ok(client.get("/api/v1/settings/public-profile"))
    gallery_path = "/api/v1/public/galleries/" + profile["slug"]
    check(ok(anonymous.get(gallery_path))["total"] == 1, "Public gallery includes only explicitly published items")
    check(ok(anonymous.get(gallery_path, params={"q": "PRIVATE_NOTE_SENTINEL"}))["total"] == 0, "Public search cannot find private notes")
    check(ok(anonymous.get(gallery_path, params={"tag": "设计", "kind": "image", "platform": "upload"}))["total"] == 1, "Public type, source and tag filters work")
    ok(client.put(item_path + "/publication", json={"enabled": True, "listed": False}))
    check(ok(anonymous.get(gallery_path))["total"] == 0 and anonymous.get(shared_path).status_code == 200, "Unlisting hides gallery entry while preserving direct share")
    ok(client.put(item_path + "/publication", json={"enabled": True, "listed": True}))
    ok(client.patch(item_path, json={"read": True, "favorite": True}))
    check(not ok(client.get(item_path + "/publication"))["has_updates"], "Read and favorite changes do not flag public content updates")
    ok(client.post(item_path + "/revisions", json={"markdown": "## 更新后的正文\n\n尚未审核的新内容"}), 201)
    check(ok(client.get(item_path + "/publication"))["has_updates"] and "尚未审核" not in ok(anonymous.get(shared_path))["markdown"], "Middleware revisions do not silently alter public snapshots")
    ok(client.put(item_path + "/publication", json={"enabled": True, "refresh": True}))
    check("尚未审核" in ok(anonymous.get(shared_path))["markdown"], "Explicit refresh publishes the latest content")
    ok(client.put(item_path + "/publication", json={"enabled": False}))
    check(anonymous.get(shared_path).status_code == 404 and anonymous.get(f"{shared_path}/assets/{data['photo_id']}/content").status_code == 404 and anonymous.head(f"{shared_path}/assets/{data['photo_id']}/content").status_code == 404, "Revoking a share immediately blocks content, media and HEAD")
    ok(client.put(item_path + "/publication", json={"enabled": True}))
    ok(client.patch(item_path, json={"deleted": True}))
    check(anonymous.get(shared_path).status_code == 404, "Trashing an item revokes its share")
    ok(client.patch(item_path, json={"deleted": False}))
    check(not ok(client.get(item_path + "/publication"))["enabled"] and anonymous.get(shared_path).status_code == 404, "Restoring a trashed item keeps it private")
    ok(client.put(item_path + "/publication", json={"enabled": True}))
    ok(client.patch("/api/v1/settings/public-profile", json={"enabled": False}))
    check(anonymous.get(gallery_path).status_code == 404 and anonymous.get(shared_path).status_code == 200, "Gallery visibility is independent from direct shares")
    ok(client.patch("/api/v1/settings/public-profile", json={"enabled": True, "title": "灵感与收藏"}))

    check(not ok(client.get("/api/v1/auth/security"))["has_recovery_key"], "No recovery key is provisioned silently")
    short_password = secrets.token_urlsafe(8)[:7]
    check(client.post("/api/v1/auth/change-password", json={"current_password": password, "new_password": short_password}).status_code == 422, "Seven-character password change is rejected")
    changed_password = secrets.token_urlsafe(8)[:8]
    changed = client.post("/api/v1/auth/change-password", json={"current_password": password, "new_password": changed_password})
    check(changed.status_code == 200, "Exactly eight characters are accepted for password change")
    password = changed_password
    check(client.get("/api/v1/auth/me").status_code == 401, "Password change invalidates the active session")
    check(client.post("/api/v1/auth/login", json={"username": data["username"], "password": data["password"]}).status_code == 401, "Old password no longer logs in")
    ok(client.post("/api/v1/auth/login", json={"username": data["username"], "password": password}))
    invalid = client.post("/api/v1/auth/change-password", json={"current_password": "DO_NOT_ECHO_PASSWORD", "new_password": "short"})
    check(invalid.status_code == 422 and "DO_NOT_ECHO_PASSWORD" not in invalid.text and '"input"' not in invalid.text, "Validation errors never echo passwords")
    check(client.post("/api/v1/auth/recovery-key", json={"current_password": "wrong"}).status_code == 400, "Creating recovery keys requires the current password")
    key = ok(client.post("/api/v1/auth/recovery-key", json={"current_password": password}))["recovery_key"]
    key2 = ok(client.post("/api/v1/auth/recovery-key", json={"current_password": password}))["recovery_key"]
    next_password = secrets.token_urlsafe(8)[:8]
    check(anonymous.post("/api/v1/auth/reset-password", json={"username": data["username"], "recovery_key": key, "new_password": next_password}).status_code == 400, "Rotated recovery keys are rejected")
    other_session = httpx.Client(base_url=args.base_url, headers=headers, timeout=60)
    ok(other_session.post("/api/v1/auth/login", json={"username": data["username"], "password": password}))
    check(anonymous.post("/api/v1/auth/reset-password", json={"username": data["username"], "recovery_key": key2, "new_password": short_password}).status_code == 422, "Seven-character recovery password is rejected without consuming the key")
    ok(anonymous.post("/api/v1/auth/reset-password", json={"username": data["username"], "recovery_key": key2, "new_password": next_password}))
    check(True, "Exactly eight characters are accepted for password recovery")
    check(client.get("/api/v1/auth/me").status_code == 401 and other_session.get("/api/v1/auth/me").status_code == 401, "Recovery invalidates sessions on all devices")
    check(anonymous.get("/api/v1/auth/me").status_code == 401, "Recovery does not automatically log in")
    check(anonymous.post("/api/v1/auth/reset-password", json={"username": data["username"], "recovery_key": key2, "new_password": secrets.token_urlsafe(24)}).status_code == 400, "Recovery keys are single-use")
    ok(client.post("/api/v1/auth/login", json={"username": data["username"], "password": next_password}))
    check(not ok(client.get("/api/v1/auth/security"))["has_recovery_key"], "Consumed recovery key is marked unavailable")
    check(writer.get(item_path).status_code == 200, "Bot API keys survive account password recovery")
    username = "absent-" + uuid.uuid4().hex
    attempts = [anonymous.post("/api/v1/auth/reset-password", json={"username": username, "recovery_key": "invalid", "new_password": next_password}) for _ in range(11)]
    check(attempts[-1].status_code == 429 and attempts[-1].headers.get("retry-after"), "Recovery attempts are rate limited with Retry-After")

    # Restore the visual fixture's original, harmless content explicitly.
    original = ok(client.get(f"{item_path}/revisions/{data['revision_id']}"))
    ok(client.post(item_path + "/revisions", json={**original, "parser": {"name": "示例解析器", "qa_refresh": True}}), 201)
    ok(client.put(item_path + "/publication", json={"enabled": True, "refresh": True}))
    ok(client.put(f"/api/v1/items/{data['note_id']}/publication", json={"enabled": True}))
    data.update({"password": next_password, "token": token, "gallery_slug": profile["slug"], "base_url": args.base_url})
    if args.keep_ui:
        receipt.write_text(json.dumps(data, ensure_ascii=False, indent=2))
        os.chmod(receipt, 0o600)
        print("Isolated UI fixtures ready; secret receipt saved privately.")
    completed = True
finally:
    client.close(); writer.close(); anonymous.close()
    if not args.keep_ui or not completed:
        cleanup(data)
    report = {"base_url": args.base_url, "checks": checks, "passed": len(checks)}
    report_name = "security-public-verification.json" if args.base_url.startswith("https:") else "security-local-verification.json"
    (root / ".local" / report_name).write_text(json.dumps(report, ensure_ascii=False, indent=2))
print(f"{len(checks)} checks passed.")
