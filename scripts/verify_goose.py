#!/usr/bin/env python3
"""Live profile, persistent-login and authenticated image-cache verification."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import secrets
import subprocess
import time
import uuid

import httpx
from PIL import Image

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("--base-url", default="http://127.0.0.1:8920")
parser.add_argument("--keep-ui", action="store_true")
parser.add_argument("--cleanup", action="store_true")
args = parser.parse_args()
receipt = root / ".local/goose-qa.json"
checks = []


def internal(code):
    result = subprocess.run(["docker", "compose", "exec", "-T", "api", "python", "-"], input=code, text=True, capture_output=True, cwd=root, check=True)
    return json.loads(result.stdout) if result.stdout.strip() else None


def cleanup(data):
    internal('''
import json
from sqlalchemy import select,delete
from app.db import session
from app import models as m
d=json.loads(''' + repr(json.dumps(data["owners"])) + ''')
with session() as db:
    for row in db.scalars(select(m.Item).where(m.Item.owner_id.in_(d))): row.deleted_at=m.now()
    for row in db.scalars(select(m.Publication).where(m.Publication.owner_id.in_(d))): row.enabled=False;row.snapshot={};row.allowed_assets=[];row.snapshot_hash=""
    for row in db.scalars(select(m.PublicProfile).where(m.PublicProfile.owner_id.in_(d))): row.enabled=False
    for row in db.scalars(select(m.ApiKey).where(m.ApiKey.owner_id.in_(d))): row.revoked_at=m.now()
    for row in db.scalars(select(m.User).where(m.User.id.in_(d))): row.password_hash="!"
    db.execute(delete(m.Session).where(m.Session.user_id.in_(d)))
    db.execute(delete(m.RecoveryKey).where(m.RecoveryKey.owner_id.in_(d)))
''')


if args.cleanup:
    cleanup(json.loads(receipt.read_text()))
    receipt.unlink()
    print("Goose UI test accounts and shares disabled.")
    raise SystemExit()


def check(condition, name):
    assert condition, name
    checks.append(name)
    print("PASS", name, flush=True)


def ok(response, status=200):
    assert response.status_code == status, f"Expected {status}, got {response.status_code}: {response.text[:180]}"
    return response.json()


seed = {"username": "qa-goose-" + uuid.uuid4().hex[:10], "password": secrets.token_urlsafe(18)}
data = internal('''
import json
from app.db import session
from app import models as m
from app.auth import hash_password
d=json.loads(''' + repr(json.dumps(seed)) + ''')
with session() as db:
    a=m.User(username=d["username"],password_hash=hash_password(d["password"]));b=m.User(username=d["username"]+"-other",password_hash=hash_password(d["password"]))
    db.add_all([a,b]);db.flush();print(json.dumps({**d,"owners":[a.id,b.id],"other_username":b.username}))
''')
client = httpx.Client(base_url=args.base_url, timeout=60, headers={"X-DataCenter-Client": "web"})
anonymous = httpx.Client(base_url=args.base_url, timeout=60)
other = httpx.Client(base_url=args.base_url, timeout=60, headers={"X-DataCenter-Client": "web"})
complete = False
try:
    login = client.post("/api/v1/auth/login", json={**seed, "remember": True})
    me = ok(login)
    cookie = login.headers["set-cookie"].lower()
    check("max-age=2592000" in cookie and "httponly" in cookie and "samesite=strict" in cookie, "Keep-login cookie persists for 30 days with HttpOnly and SameSite")
    with httpx.Client(base_url=args.base_url, cookies=client.cookies, timeout=60) as reopened:
        check(reopened.get("/api/v1/auth/me").status_code == 200, "A reopened browser session retains account authentication")
    with httpx.Client(base_url=args.base_url, timeout=60, headers={"X-DataCenter-Client": "web"}) as temporary:
        response = temporary.post("/api/v1/auth/login", json={**seed, "remember": False})
        check(response.status_code == 200 and "max-age" not in response.headers["set-cookie"].lower(), "Unchecking keep-login creates a browser-session cookie")
        ok(temporary.post("/api/v1/auth/logout"))
    ok(other.post("/api/v1/auth/login", json={"username": data["other_username"], "password": seed["password"]}))
    check(me["display_name"] == "" and me["avatar_url"] is None, "New profile starts without a fabricated nickname or avatar")
    check(anonymous.patch("/api/v1/auth/profile", json={"display_name": "forged"}).status_code == 401, "Profile changes require a logged-in owner")
    check(client.patch("/api/v1/auth/profile", json={"display_name": "forged"}, headers={"Origin": "https://evil.invalid"}).status_code == 403, "Profile changes retain origin validation")
    profile = ok(client.patch("/api/v1/auth/profile", json={"display_name": "鹅城体验官"}))
    check(profile["display_name"] == "鹅城体验官", "Display name is stored and returned by the account API")
    new_username = "鹅城_" + uuid.uuid4().hex[:8]
    check(client.patch("/api/v1/auth/profile", json={"username": new_username}).status_code == 400, "Renaming the login account requires the current password")
    check(client.patch("/api/v1/auth/profile", json={"username": data["other_username"], "current_password": seed["password"]}).status_code == 409, "Duplicate usernames are rejected")
    profile = ok(client.patch("/api/v1/auth/profile", json={"username": new_username, "current_password": seed["password"]}))
    check(profile["id"] == me["id"] and ok(client.get("/api/v1/auth/me"))["username"] == new_username, "Username changes preserve the current login and owner identity")
    with httpx.Client(base_url=args.base_url, timeout=60, headers={"X-DataCenter-Client": "web"}) as relogin:
        check(relogin.post("/api/v1/auth/login", json=seed).status_code == 401, "Previous username no longer signs in")
        check(relogin.post("/api/v1/auth/login", json={"username": new_username, "password": seed["password"]}).status_code == 200, "Updated Unicode username signs in successfully")
    data["username"] = new_username
    check(client.post("/api/v1/auth/avatar", files={"file": ("bad.svg", b'<svg><script>alert(1)</script></svg>', "image/svg+xml")}).status_code == 422, "Avatar upload rejects non-raster and executable content")
    picture = Image.effect_noise((1200, 1800), 25).convert("RGB")
    image = io.BytesIO(); picture.save(image, "PNG"); original = image.getvalue()
    avatar = ok(client.post("/api/v1/auth/avatar", files={"file": ("portrait.png", original, "image/png")}))
    avatar_url = avatar["avatar_url"]
    got = client.get(avatar_url)
    check(got.status_code == 200 and Image.open(io.BytesIO(got.content)).size == (512, 512), "Avatar is resized into a real square WebP")
    check("private" in got.headers.get("cache-control", "") and "no-cache" in got.headers.get("cache-control", "") and "no-store" not in got.headers.get("cache-control", ""), "Private images may retain bytes while requiring permission revalidation")
    etag = got.headers["etag"]
    check(client.get(avatar_url, headers={"If-None-Match": etag}).status_code == 304, "Repeated authorized avatar request reuses cached bytes via 304")
    check(anonymous.get(avatar_url, headers={"If-None-Match": etag}).status_code == 401, "Cached image validators cannot bypass logout or missing authentication")
    check(other.get(avatar_url, headers={"If-None-Match": etag}).status_code == 404, "Another logged-in account cannot reuse the private avatar cache")
    key = ok(client.post("/api/v1/keys", json={"name": "goose-qa", "scopes": ["ingest", "read"]}))
    with httpx.Client(base_url=args.base_url, timeout=60, headers={"Authorization": "Bearer " + key["token"]}) as writer:
        check(writer.patch("/api/v1/auth/profile", json={"display_name": "forged"}).status_code == 403, "API keys cannot change identity settings")
        asset = ok(writer.post("/api/v1/assets", files={"file": ("完整图片.png", original, "image/png")}), 201)
        body = "## 在鹅城收藏灵感\n\n收集只是开始，重新打开时能够轻松找到重点，才是资料库真正的价值。\n\n## 让内容轻一点\n\n原件安心留存，阅读使用更轻巧的展示版本。\n\n## 保留每一个边缘\n\n图片保持完整比例，标题和目录也始终触手可及。"
        ingestion = ok(writer.post("/api/v1/ingestions", json={"title": "让收藏更轻，让阅读更舒服", "kind": "article", "source": {"platform": "web", "external_id": "goose-" + uuid.uuid4().hex, "author": "鹅城笔记"}, "summary": "把值得留下的内容，放在一个舒服的地方。", "tags": ["设计", "灵感"], "published_at": "2026-10-28T18:10:08+08:00", "assets": [{"asset_id": asset["id"], "role": "cover"}], "parsed": {"markdown": body}}, headers={"Idempotency-Key": "goose-" + uuid.uuid4().hex}), 202)
    item_id = ingestion["item_id"]
    deadline = time.monotonic() + 100
    while time.monotonic() < deadline:
        detail = ok(client.get(f"/api/v1/items/{item_id}"))
        if any(a["id"] == asset["id"] and a["has_preview"] for a in detail["assets"]): break
        time.sleep(.5)
    thumb_url = asset["url"] + "?variant=thumbnail"
    thumb = client.get(thumb_url)
    thumbnail = Image.open(io.BytesIO(thumb.content))
    check(thumb.status_code == 200 and thumb.headers.get("content-type") == "image/webp" and max(thumbnail.size) == 640, "Worker creates a small WebP grid thumbnail")
    check(abs(thumbnail.width / thumbnail.height - picture.width / picture.height) < .005, "Thumbnail preserves the entire image aspect ratio")
    check(len(thumb.content) < len(original) / 2, "Display thumbnail transfers less than half the original bytes")
    display = client.get(asset["url"] + "?variant=display")
    check(display.status_code == 200 and max(Image.open(io.BytesIO(display.content)).size) == 1600, "Reader receives a separate high-resolution display derivative")
    raw = client.get(asset["url"])
    check(hashlib.sha256(raw.content).hexdigest() == hashlib.sha256(original).hexdigest(), "Optimizing images preserves the exact original upload bytes")
    check("cookie" in thumb.headers.get("vary", "").lower() and "authorization" in thumb.headers.get("vary", "").lower(), "Browser image cache varies by session cookie and API credentials")
    check(client.get(thumb_url, headers={"If-None-Match": thumb.headers["etag"]}).status_code == 304, "Grid thumbnails support authenticated conditional cache reuse")
    check(client.get(thumb_url, headers={"Range": "bytes=0-15"}).status_code == 206, "Optimized image routes preserve Range support")
    publication = ok(client.put(f"/api/v1/items/{item_id}/publication", json={"enabled": True}))
    token = publication["url"].rsplit("/", 1)[-1]
    public_path = f"/api/v1/public/shares/{token}"
    public = ok(anonymous.get(public_path))
    public_image = f"{public_path}/assets/{asset['id']}/content?variant=thumbnail"
    first = anonymous.get(public_image)
    check(first.status_code == 200 and first.headers["content-type"] == "image/webp" and "no-store" in first.headers["cache-control"], "Public shares use lightweight thumbnails and retain revocable no-store delivery")
    check(anonymous.get(public_image, headers={"If-None-Match": first.headers["etag"]}).status_code == 200, "Public media still rechecks publication instead of trusting a 304 shortcut")
    check(avatar_url.split("/")[4] not in json.dumps(public), "Private account avatar is not included in public article data")
    ok(client.put(f"/api/v1/items/{item_id}/publication", json={"enabled": False}))
    check(anonymous.get(public_image, headers={"If-None-Match": first.headers["etag"]}).status_code == 404, "Revoking a share blocks cached-thumbnail revalidation immediately")
    check(ok(client.delete("/api/v1/auth/avatar"))["avatar_url"] is None, "Avatar can be removed")
    # Restore the safe fixture for visual inspection, with a simple real avatar.
    goose_avatar = (root / "frontend/public/icon-512.png").read_bytes()
    ok(client.post("/api/v1/auth/avatar", files={"file": ("goose.png", goose_avatar, "image/png")}))
    profile = ok(client.get("/api/v1/settings/public-profile"))
    ok(client.put(f"/api/v1/items/{item_id}/publication", json={"enabled": True}))
    data.update({"item_id": item_id, "token": token, "gallery_slug": profile["slug"], "asset_url": asset["url"]})
    manifest = ok(anonymous.get("/manifest.webmanifest"))
    check(manifest["name"] == "鹅城" and manifest["short_name"] == "鹅城", "PWA uses the Goose City name")
    check(anonymous.get("/brand/goose-mark-v1.webp").headers["content-type"].startswith("image/webp"), "Real goose mascot asset is deployed")
    check(ok(client.get("/api/v1/auth/me"))["username"] == new_username, "Session remains authenticated through profile, avatar and media operations")
    if args.keep_ui:
        receipt.write_text(json.dumps(data, ensure_ascii=False, indent=2)); os.chmod(receipt, 0o600)
        print("Private UI fixture receipt saved.")
    complete = True
finally:
    client.close(); other.close(); anonymous.close()
    if not args.keep_ui or not complete: cleanup(data)
    (root / ".local/goose-verification.json").write_text(json.dumps({"base_url": args.base_url, "passed": len(checks), "checks": checks}, ensure_ascii=False, indent=2))
print(f"{len(checks)} checks passed.")
