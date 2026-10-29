import io
import mimetypes
from pathlib import Path
import boto3
import filetype
from botocore.config import Config
from botocore.exceptions import ClientError
from sqlalchemy import select, text
from .config import settings
from .models import Asset
from .auth import digest


def client():
    cfg = settings()
    return boto3.client("s3", endpoint_url=cfg.s3_endpoint, region_name=cfg.s3_region,
                        aws_access_key_id=cfg.s3_access_key, aws_secret_access_key=cfg.s3_secret_key,
                        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}, retries={"max_attempts": 4}))


def detect_mime(prefix: bytes, filename: str) -> str:
    ext = Path(filename).suffix.lower()
    if prefix.startswith(b"PK") and ext in {".docx", ".pptx", ".xlsx", ".epub"}:
        return mimetypes.guess_type(filename)[0] or "application/zip"
    guess = filetype.guess(prefix)
    if guess:
        return guess.mime
    return {".md": "text/markdown", ".txt": "text/plain", ".json": "application/json",
            ".html": "text/html", ".htm": "text/html", ".srt": "text/plain", ".vtt": "text/vtt",
            ".svg": "image/svg+xml", ".csv": "text/csv", ".epub": "application/epub+zip"}.get(ext, mimetypes.guess_type(filename)[0] or "application/octet-stream")


def put_bytes(db, owner_id: str, data: bytes, filename: str, mime_type: str | None = None) -> Asset:
    sha = digest(data)
    db.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:value, 0))"), {"value": "asset:" + owner_id + sha})
    existing = db.scalar(select(Asset).where(Asset.owner_id == owner_id, Asset.sha256 == sha))
    if existing:
        return existing
    key = f"originals/{owner_id}/{sha[:2]}/{sha}"
    actual = mime_type or detect_mime(data[:8192], filename)
    client().put_object(Bucket=settings().s3_bucket, Key=key, Body=data, ContentType=actual)
    asset = Asset(owner_id=owner_id, filename=Path(filename).name[:500], mime_type=actual, size=len(data), sha256=sha, object_key=key)
    db.add(asset)
    db.flush()
    return asset


def exists(key: str):
    try:
        return client().head_object(Bucket=settings().s3_bucket, Key=key)
    except ClientError as exc:
        if exc.response["ResponseMetadata"]["HTTPStatusCode"] == 404:
            return None
        raise


def read_bytes(key: str) -> bytes:
    obj = client().get_object(Bucket=settings().s3_bucket, Key=key)
    try:
        return obj["Body"].read()
    finally:
        obj["Body"].close()
