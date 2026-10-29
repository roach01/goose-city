"""Small, aspect-preserving WebP derivatives; original bytes are immutable."""
import io
from pathlib import Path
import tempfile

from PIL import Image, ImageOps
from sqlalchemy import or_, select

from . import models as m, storage
from .auth import digest
from .config import settings
from .db import session
from .services import lock


def make_variants(db, asset, source):
    lock(db, "image-variants:" + asset.id)
    with Image.open(source) as opened:
        animated = getattr(opened, "is_animated", False)
        image = ImageOps.exif_transpose(opened)
        image = image.convert("RGBA" if "A" in image.getbands() or "transparency" in image.info else "RGB")
        for name, maximum, quality in [("thumbnail", 640, 78), ("display", 1600, 85)]:
            # Preserve animation in the reader; only grid thumbnails use a still.
            if animated and name == "display":
                continue
            scaled = image.copy()
            scaled.thumbnail((maximum, maximum), Image.Resampling.LANCZOS)
            data = io.BytesIO()
            scaled.save(data, "WEBP", quality=quality, method=4)
            raw = data.getvalue()
            sha = digest(raw)
            existing = db.get(m.AssetVariant, (asset.id, name))
            if existing and existing.sha256 == sha:
                continue
            key = f"derived/{asset.id}/{name}-v1-{sha[:16]}.webp"
            storage.client().put_object(Bucket=settings().s3_bucket, Key=key, Body=raw, ContentType="image/webp")
            values = dict(object_key=key, mime_type="image/webp", sha256=sha, size=len(raw), width=scaled.width, height=scaled.height)
            if existing:
                for field, value in values.items():
                    setattr(existing, field, value)
            else:
                db.add(m.AssetVariant(asset_id=asset.id, name=name, **values))


def backfill():
    # Process only live archive material and profile avatars, not trashed fixtures
    # or ingestion JSON. No ingestion, revision, note or original bytes change.
    with session() as db:
        linked = select(m.ItemAsset.asset_id).join(m.Item, m.Item.id == m.ItemAsset.item_id).where(m.Item.deleted_at.is_(None))
        covers = select(m.Item.cover_asset_id).where(m.Item.deleted_at.is_(None), m.Item.cover_asset_id.is_not(None))
        avatars = select(m.UserProfile.avatar_asset_id).where(m.UserProfile.avatar_asset_id.is_not(None))
        identifiers = list(db.scalars(select(m.Asset.id).where(
            or_(m.Asset.id.in_(linked), m.Asset.id.in_(covers), m.Asset.id.in_(avatars)),
            or_(m.Asset.mime_type.in_(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "image/bmp"]), m.Asset.preview_key.is_not(None)))))
    processed = 0
    for identifier in identifiers:
        with session() as db:
            asset = db.get(m.Asset, identifier)
            if db.get(m.AssetVariant, (identifier, "thumbnail")):
                continue
            with tempfile.TemporaryDirectory(prefix="goose-thumbnail-") as directory:
                target = Path(directory) / "image"
                key = asset.object_key if asset.mime_type.startswith("image/") else asset.preview_key
                storage.client().download_file(settings().s3_bucket, key, str(target))
                make_variants(db, asset, target)
                processed += 1
    print(f"Optimized {processed} active image assets.")


if __name__ == "__main__":
    backfill()
