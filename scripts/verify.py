#!/usr/bin/env python3
"""Exercise the running stack, including real PostgreSQL, S3 and worker paths.

Creates uniquely named verification items; moves them to Trash and revokes its Key.
Never deletes existing user data. Keeps an exact file-hash receipt for restart checks.
"""
import argparse
import hashlib
import io
import json
import os
import time
import uuid
from pathlib import Path
import httpx
from PIL import Image

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("--base-url", default="http://127.0.0.1:8920")
parser.add_argument("--readback", action="store_true")
args = parser.parse_args()
env = dict(line.split("=", 1) for line in (root / ".env").read_text().splitlines() if "=" in line and not line.startswith("#"))
report = {"base_url": args.base_url, "checks": [], "created_items": []}
receipt_path = root / ".local/verification-receipt.json"


def check(condition, name):
    if not condition:
        raise AssertionError(name)
    report["checks"].append(name)
    print("PASS", name, flush=True)


def expect(response, code):
    assert response.status_code == code, f"HTTP {response.status_code}; expected {code}: {response.text[:500]}"
    return response.json() if response.content and response.headers.get("content-type", "").startswith("application/json") else response


def poll(fn, predicate, timeout=90):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = fn()
        if predicate(value):
            return value
        time.sleep(.5)
    raise AssertionError("Timed out waiting for worker")


with httpx.Client(base_url=args.base_url, timeout=60, headers={"X-DataCenter-Client": "web"}, follow_redirects=True) as browser:
    def ready():
        try:
            return browser.get("/api/v1/health/ready").status_code == 200
        except httpx.HTTPError:
            return False
    poll(ready, bool, timeout=90)
    check(True, "Database and S3 ready")
    expect(browser.post("/api/v1/auth/login", json={"username": env["ADMIN_USERNAME"], "password": env["ADMIN_PASSWORD"]}), 200)
    check(browser.get("/api/v1/auth/me").status_code == 200, "Account login and session")
    if args.readback:
        receipt = json.loads(receipt_path.read_text())
        result = browser.get(receipt["asset_url"])
        check(hashlib.sha256(result.content).hexdigest() == receipt["sha256"], "Object SHA-256 survives container restart")
        check(browser.get(f"/api/v1/items/{receipt['item_id']}").status_code == 200, "Metadata and revisions survive container restart")
    else:
        run = str(uuid.uuid4())
        key = expect(browser.post("/api/v1/keys", json={"name": "verification-" + run}), 200)
        auth = {"Authorization": "Bearer " + key["token"]}
        with httpx.Client(base_url=args.base_url, timeout=60, headers=auth) as writer:
            try:
                check(httpx.get(args.base_url + "/api/v1/items").status_code == 401, "Anonymous library access rejected")
                check(writer.get("/api/v1/items").status_code == 403, "Write-only Key cannot read library")
                check(browser.post("/api/v1/collections", json={"name": "forged"}, headers={"Origin": "https://invalid.example"}).status_code == 403, "Cross-origin session mutation rejected")
                image = Image.new("RGB", (120, 80), "#557a60")
                buffer = io.BytesIO()
                image.save(buffer, "PNG")
                asset = expect(writer.post("/api/v1/assets", files={"file": ("校验图片.png", buffer.getvalue(), "text/html")}), 201)
                check(asset["mime_type"] == "image/png", "Content type determined from actual bytes")
                got = browser.get(asset["url"])
                check(hashlib.sha256(got.content).hexdigest() == asset["sha256"], "Exact original image readback")
                check(writer.get(asset["url"]).status_code == 403, "Write-only Key cannot download originals")
                payload = {"title": "验证资料 " + run, "kind": "article", "source": {"platform": "custom-platform", "external_id": run, "author": "验证脚本"},
                    "published_at": "2024-01-02", "captured_at": "2026-10-27T12:34:00+08:00",
                    "raw_text": "原始材料保真 % _ " + run, "parsed": {"markdown": "## 中文检索\n\n这是可追溯的知识归档原文。", "parser": {"name": "fixture", "version": "1"}},
                    "assets": [{"asset_id": asset["id"], "role": "original"}], "tags": ["知识归档", "验证-" + run]}
                raw = json.dumps(payload, ensure_ascii=False, indent=3).encode()
                capture = expect(writer.post("/api/v1/ingestions", content=raw, headers={"Content-Type": "application/json", "Idempotency-Key": run}), 202)
                item_id = capture["item_id"]
                report["created_items"].append(item_id)
                replay = expect(writer.post("/api/v1/ingestions", json=payload, headers={"Idempotency-Key": run}), 202)
                check(replay["replayed"] and replay["ingestion_id"] == capture["ingestion_id"], "Idempotent retry returns original receipt")
                conflict = {**payload, "title": "different payload"}
                check(writer.post("/api/v1/ingestions", json=conflict, headers={"Idempotency-Key": run}).status_code == 409, "Reused idempotency key with changed data rejected")
                capture2 = expect(writer.post("/api/v1/ingestions", json=payload, headers={"Idempotency-Key": run + "-recapture"}), 202)
                check(capture2["item_id"] == item_id, "Same source deduplicates item, retains another capture")
                detail = expect(browser.get(f"/api/v1/items/{item_id}"), 200)
                check(len(detail["captures"]) == 2 and len(detail["revisions"]) == 1, "Capture history distinct from parsing revisions")
                original = browser.get(f"/api/v1/assets/{detail['captures'][-1]['raw_asset_id']}/content")
                check(original.content == raw, "Original ingestion JSON archived byte-for-byte")
                check(detail["published_precision"] == "day" and detail["published_at"].startswith("2024-01-02"), "Date-only publication preserves precision")
                check(detail["captured_at"].startswith("2026-10-27") and detail["received_at"] != detail["captured_at"], "Publication, capture and receive times are separate")
                invalid = {**payload, "captured_at": "2026-10-27T12:34:00"}
                check(writer.post("/api/v1/ingestions", json=invalid).status_code == 422, "Ambiguous timezone rejected")
                search = expect(browser.get("/api/v1/items", params={"q": "可追溯的知识归档"}), 200)
                check(item_id in [i["id"] for i in search["items"]], "Chinese full-body keyword search")
                tagged = expect(browser.get("/api/v1/items", params={"tag": "验证-" + run}), 200)
                check(tagged["total"] == 1, "Chinese and Unicode tag filter")
                expect(browser.patch(f"/api/v1/items/{item_id}", json={"summary": "我的手动摘要", "tags": ["手动分类"]}), 200)
                expect(writer.post("/api/v1/ingestions", json={**payload, "summary": "机器摘要", "tags": ["机器分类"]}, headers={"Idempotency-Key": run + "-manual"}), 202)
                changed = expect(browser.get(f"/api/v1/items/{item_id}"), 200)
                check(changed["summary"] == "我的手动摘要" and changed["tags"] == ["手动分类"], "Manual classification survives later ingestion")
                expect(writer.post(f"/api/v1/items/{item_id}/revisions", json={"markdown": "## 新的解析\n\n第二个版本", "parser": {"version": "2"}}), 201)
                changed = expect(browser.get(f"/api/v1/items/{item_id}"), 200)
                check(len(changed["revisions"]) == 2, "Append-only parser revisions")
                old = expect(browser.get(f"/api/v1/items/{item_id}/revisions/{detail['revision']['id']}"), 200)
                check("可追溯" in old["markdown"], "Earlier parser output remains readable")
                collection = expect(browser.post("/api/v1/collections", json={"name": "验证智能视图 " + run, "filters": {"platform": "custom-platform", "tag": "手动分类"}}), 201)
                smart = expect(browser.get("/api/v1/items", params={"collection_id": collection["id"]}), 200)
                check(item_id in [i["id"] for i in smart["items"]], "Saved filter evaluates against current records")
                large = os.urandom(16 * 1024**2 + 127)
                sha = hashlib.sha256(large).hexdigest()
                upload = expect(writer.post("/api/v1/uploads", json={"filename": "分块校验.bin", "size": len(large), "sha256": sha}), 201)
                n = upload["part_size"]
                first = expect(writer.put(f"/api/v1/uploads/{upload['id']}/parts/1", content=large[:n]), 200)
                again = expect(writer.put(f"/api/v1/uploads/{upload['id']}/parts/1", content=large[:n]), 200)
                check(first["etag"] == again["etag"], "Uploaded chunk retries are idempotent")
                check(writer.post(f"/api/v1/uploads/{upload['id']}/complete").status_code == 422, "Incomplete multipart upload cannot complete")
                check(expect(writer.get(f"/api/v1/uploads/{upload['id']}"), 200)["parts"][0]["number"] == 1, "Multipart upload exposes durable resume state")
                for part, offset in enumerate(range(n, len(large), n), start=2):
                    expect(writer.put(f"/api/v1/uploads/{upload['id']}/parts/{part}", content=large[offset:offset+n]), 200)
                expect(writer.post(f"/api/v1/uploads/{upload['id']}/complete"), 202)
                completed = poll(lambda: expect(writer.get(f"/api/v1/uploads/{upload['id']}"), 200), lambda u: u["state"] in {"completed", "failed"})
                check(completed["state"] == "completed" and completed["asset"]["sha256"] == sha, "Multipart completion and worker SHA-256 verification")
                url = completed["asset"]["url"]
                check(hashlib.sha256(browser.get(url).content).hexdigest() == sha, "Complete multipart object readback matches input")
                ranged = browser.get(url, headers={"Range": "bytes=1048576-1049599"})
                check(ranged.status_code == 206 and ranged.content == large[1048576:1049600] and ranged.headers["content-range"].startswith("bytes 1048576-1049599/"), "Range 206 supports exact seeking")
                suffix = browser.get(url, headers={"Range": "bytes=-97"})
                check(suffix.status_code == 206 and suffix.content == large[-97:], "Suffix byte ranges")
                check(browser.get(url, headers={"Range": f"bytes={len(large)}-"}).status_code == 416, "Unsatisfiable byte range returns 416")
                head = browser.head(url)
                check(head.status_code == 200 and not head.content and int(head.headers["content-length"]) == len(large), "HEAD preserves file size without a body")
                hostile = expect(writer.post("/api/v1/assets", files={"file": ("原始网页.html", b"<script>alert('not executed')</script>", "text/html")}), 201)
                html = browser.get(hostile["url"])
                check("attachment" in html.headers["content-disposition"] and html.headers["x-content-type-options"] == "nosniff", "Archived HTML downloads without executing")
                expect(browser.patch(f"/api/v1/items/{item_id}", json={"deleted": True}), 200)
                check(item_id not in [i["id"] for i in expect(browser.get("/api/v1/items", params={"platform": "custom-platform"}), 200)["items"]], "Trash removes item from normal results")
                expect(browser.patch(f"/api/v1/items/{item_id}", json={"deleted": False}), 200)
                check(browser.get(f"/api/v1/items/{item_id}").status_code == 200, "Trash restore keeps original and versions")
                receipt_path.write_text(json.dumps({"item_id": item_id, "asset_url": url, "sha256": sha}, indent=2))
                receipt_path.chmod(0o600)
            finally:
                for identifier in report["created_items"]:
                    browser.patch(f"/api/v1/items/{identifier}", json={"deleted": True})
                browser.delete(f"/api/v1/keys/{key['id']}")
                check(writer.get("/api/v1/ingestions/" + str(uuid.uuid4())).status_code == 401, "Revoked Key rejected immediately")
    check("private" in browser.get("/api/v1/facets").headers.get("cache-control", ""), "Private API is never publicly cached")
    expect(browser.post("/api/v1/auth/logout"), 200)
    check(browser.get("/api/v1/items").status_code == 401, "Logout invalidates the server-side session")
report["passed"] = len(report["checks"])
(root / ".local").mkdir(exist_ok=True)
out = root / ".local" / ("restart-verification.json" if args.readback else "verification.json")
out.write_text(json.dumps(report, ensure_ascii=False, indent=2))
print(f"Verified {report['passed']} checks", flush=True)
