"""The same authorized, range-aware media transport for private and public routes."""
import re
from pathlib import Path
from urllib.parse import quote
from fastapi import HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from . import storage
from .config import settings
from .models import AssetVariant


def asset_response(asset, request: Request, variant="original", download=False, db=None, private_cache=False):
    if variant not in {"original", "preview", "playback", "thumbnail", "display"}:
        raise HTTPException(422, "未知文件版本")
    derivative = db.get(AssetVariant, (asset.id, variant)) if db is not None and variant in {"thumbnail", "display"} else None
    if variant in {"thumbnail", "display"} and not derivative:
        variant = "original" if variant == "display" and asset.mime_type.startswith("image/") else "preview" if asset.preview_key else "original"
    if derivative:
        key, mime = derivative.object_key, derivative.mime_type
        filename = Path(asset.filename).stem + ".webp"
    else:
        key = {"original": asset.object_key, "preview": asset.preview_key, "playback": asset.playback_key}[variant]
        filename = asset.filename if variant == "original" else Path(asset.filename).stem + (".jpg" if variant == "preview" else ".mp4")
        mime = asset.mime_type if variant == "original" else "image/jpeg" if variant == "preview" else "video/mp4"
    if not key:
        raise HTTPException(404, "预览尚未生成")
    client = storage.client()
    head = client.head_object(Bucket=settings().s3_bucket, Key=key)
    length = head["ContentLength"]
    etag = f'"{derivative.sha256}"' if derivative else f'"{asset.sha256}"' if variant == "original" else head["ETag"]
    safe = mime in {"application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "video/mp4", "video/webm", "audio/mpeg", "audio/mp4", "audio/wav", "audio/ogg", "audio/flac", "text/vtt"}
    headers = {"Accept-Ranges": "bytes", "ETag": etag,
               "Content-Disposition": f"{'attachment' if download or not safe else 'inline'}; filename=\"download\"; filename*=UTF-8''{quote(filename)}"}
    if private_cache and safe and mime.startswith("image/") and not download:
        # Browser may retain the bytes, but every reuse revalidates AFTER account
        # authorization. Cookie/Key changes cannot reuse another login's cache.
        headers.update({"Cache-Control": "private, no-cache", "Vary": "Cookie, Authorization"})
        candidates = [value.strip().removeprefix("W/") for value in request.headers.get("if-none-match", "").split(",")]
        if not request.headers.get("range") and (etag in candidates or "*" in candidates):
            return Response(status_code=304, headers=headers)
    status = 200
    params = {"Bucket": settings().s3_bucket, "Key": key}
    range_header = request.headers.get("range")
    if range_header and (not request.headers.get("if-range") or request.headers["if-range"] == etag):
        match = re.fullmatch(r"bytes=(\d*)-(\d*)", range_header)
        if not match or not any(match.groups()):
            raise HTTPException(416, "无效的字节范围", headers={"Content-Range": f"bytes */{length}"})
        start_s, end_s = match.groups()
        if start_s:
            start, end = int(start_s), min(int(end_s), length - 1) if end_s else length - 1
        else:
            start, end = max(0, length - int(end_s)), length - 1
        if start >= length or end < start or length == 0:
            raise HTTPException(416, "超出文件范围", headers={"Content-Range": f"bytes */{length}"})
        headers["Content-Range"] = f"bytes {start}-{end}/{length}"
        params["Range"] = f"bytes={start}-{end}"
        length = end - start + 1
        status = 206
    headers["Content-Length"] = str(length)
    if request.method == "HEAD":
        return Response(status_code=status, media_type=mime if safe else "application/octet-stream", headers=headers)
    obj = client.get_object(**params)
    def chunks():
        try:
            yield from obj["Body"].iter_chunks(chunk_size=256 * 1024)
        finally:
            obj["Body"].close()
    return StreamingResponse(chunks(), status_code=status, media_type=mime if safe else "application/octet-stream", headers=headers)
