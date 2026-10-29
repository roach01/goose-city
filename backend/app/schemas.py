from datetime import datetime, date, timezone
from typing import Annotated, Any, Literal
from pydantic import BaseModel, Field, field_validator, model_validator


Kind = Literal["article", "video", "audio", "image", "pdf", "note", "link", "document", "file"]


class Source(BaseModel):
    platform: str = Field(default="upload", min_length=1, max_length=100)
    author: str = Field(default="", max_length=500)
    account_id: str | None = Field(default=None, max_length=500)
    external_id: str | None = Field(default=None, max_length=2000)
    url: str | None = Field(default=None, max_length=8192)
    metadata: dict = Field(default_factory=dict)

    @field_validator("url")
    @classmethod
    def valid_url(cls, value):
        if value and not value.startswith(("https://", "http://")):
            raise ValueError("来源链接必须为 HTTP 或 HTTPS")
        return value


class AssetRef(BaseModel):
    asset_id: str
    role: Literal["original", "image", "cover", "video", "audio", "transcript", "parsed", "attachment"] = "original"


class Parsed(BaseModel):
    markdown: str = Field(default="", max_length=5_000_000)
    text: str = Field(default="", max_length=5_000_000)
    structured: dict = Field(default_factory=dict)
    parser: dict = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_thread(self):
        if "x_thread" in self.structured:
            from .threads import normalize_thread
            self.structured = {**self.structured, "x_thread": normalize_thread(self.structured["x_thread"])}
        return self


class IngestInput(BaseModel):
    title: str = Field(default="", max_length=2000)
    kind: Kind = "article"
    source: Source = Field(default_factory=Source)
    published_at: datetime | date | None = None
    captured_at: datetime | None = None
    published_precision: Literal["day", "second"] | None = None
    source_updated_at: datetime | None = None
    summary: str = Field(default="", max_length=50000)
    tags: list[str] = Field(default_factory=list, max_length=50)
    assets: list[AssetRef] = Field(default_factory=list, max_length=200)
    parsed: Parsed = Field(default_factory=Parsed)
    raw_text: str = Field(default="", max_length=5_000_000)
    collection_ids: list[str] = Field(default_factory=list, max_length=50)
    metadata: dict = Field(default_factory=dict)

    @field_validator("published_at", mode="before")
    @classmethod
    def preserve_day_precision(cls, value):
        if isinstance(value, str) and len(value) == 10:
            return date.fromisoformat(value)
        return value

    @field_validator("captured_at", "source_updated_at")
    @classmethod
    def aware(cls, value):
        if value and not value.tzinfo:
            raise ValueError("时间必须包含时区")
        return value

    @model_validator(mode="after")
    def has_content(self):
        if not (self.source.url or self.raw_text or self.assets or self.parsed.markdown or self.parsed.text or self.parsed.structured):
            raise ValueError("请提交文字、链接、文件或解析结果")
        if isinstance(self.published_at, datetime) and not self.published_at.tzinfo:
            if self.published_precision == "day":
                self.published_at = self.published_at.replace(tzinfo=timezone.utc)
            else:
                raise ValueError("发布时间必须包含时区；仅日期请使用 YYYY-MM-DD")
        return self


class ItemPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=2000)
    summary: str | None = Field(default=None, max_length=50000)
    tags: list[str] | None = Field(default=None, max_length=50)
    favorite: bool | None = None
    read: bool | None = None
    notes: str | None = Field(default=None, max_length=1_000_000)
    progress: float | None = Field(default=None, ge=0, le=1)
    deleted: bool | None = None
    collection_ids: list[str] | None = Field(default=None, max_length=50)


class Filters(BaseModel):
    q: str = Field(default="", max_length=500)
    kind: str = Field(default="", max_length=100)
    platform: str = Field(default="", max_length=100)
    tag: str = Field(default="", max_length=100)
    tags: list[Annotated[str, Field(min_length=1, max_length=100)]] = Field(default_factory=list, max_length=20)
    tag_mode: Literal["all", "any"] = "all"
    favorite: bool | None = None
    read: bool | None = None
    state: str = Field(default="", max_length=30)
    date_field: Literal["received_at", "published_at", "captured_at"] = "received_at"
    date_from: datetime | None = None
    date_to: datetime | None = None
    past_days: int | None = Field(default=None, ge=1, le=36500)
    collection_id: str = Field(default="", max_length=36)
    trash: bool = False
    sort: Literal["newest", "oldest", "title"] = "newest"
    offset: int = Field(default=0, ge=0)
    limit: int = Field(default=48, ge=1, le=200)

    @field_validator("date_from", "date_to")
    @classmethod
    def date_aware(cls, value):
        if value and not value.tzinfo:
            raise ValueError("筛选时间必须包含时区")
        return value


class CollectionInput(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    color: Literal["sage", "blue", "rose", "amber", "gray"] = "sage"
    filters: Filters | None = None


class UploadInput(BaseModel):
    filename: str = Field(min_length=1, max_length=500)
    mime_type: str = Field(default="application/octet-stream", max_length=150)
    size: int = Field(gt=0)
    sha256: str | None = Field(default=None, pattern="^[a-f0-9]{64}$")
