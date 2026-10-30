export type Kind =
  | "article"
  | "video"
  | "audio"
  | "image"
  | "pdf"
  | "note"
  | "link"
  | "document"
  | "file";
export type AssetRole =
  | "original"
  | "image"
  | "cover"
  | "video"
  | "audio"
  | "transcript"
  | "parsed"
  | "attachment";

export interface Source {
  platform?: string;
  author?: string;
  account_id?: string | null;
  external_id?: string | null;
  url?: string | null;
  metadata?: Record<string, unknown>;
}
export interface Parsed {
  markdown?: string;
  text?: string;
  structured?: Record<string, unknown>;
  parser?: Record<string, unknown>;
}
/** Advanced input uses the exact HTTP contract. Prefer save() for camelCase input. */
export interface IngestInput {
  title?: string;
  kind?: Kind;
  source?: Source;
  published_at?: string | null;
  published_precision?: "day" | "second" | null;
  captured_at?: string | null;
  source_updated_at?: string | null;
  summary?: string;
  tags?: string[];
  assets?: Array<{ asset_id: string; role?: AssetRole }>;
  parsed?: Parsed;
  raw_text?: string;
  collection_ids?: string[];
  metadata?: Record<string, unknown>;
}
export interface Asset {
  id: string;
  filename: string;
  mime_type: string;
  size: number;
  sha256: string;
  meta: Record<string, unknown>;
  url: string;
  has_preview: boolean;
  has_playback: boolean;
}
export interface Receipt {
  ingestionId: string;
  itemId: string;
  itemUrl: string;
  state: "stored";
  replayed: boolean;
  processingState?: string;
  tagging?: {
    policyVersion: number;
    tags: string[];
    ignored: string[];
    manual: boolean;
  };
}
export interface UploadStatus {
  id: string;
  state: "uploading" | "finalizing" | "completed" | "failed" | "aborted";
  filename: string;
  size: number;
  part_size: number;
  parts: Array<{ number: number; size: number; etag: string }>;
  asset: Asset | null;
  error: string | null;
}
export type FileInput =
  | string
  | { path: string; filename?: string; mimeType?: string }
  | { data: Uint8Array | Blob; filename: string; mimeType?: string };
export interface Attachment {
  file: FileInput;
  role?: AssetRole;
}
export interface SaveInput {
  url?: string;
  title?: string;
  kind?: Kind;
  platform?: string;
  author?: string;
  externalId?: string;
  accountId?: string;
  sourceMetadata?: Record<string, unknown>;
  publishedAt?: string;
  capturedAt?: string;
  sourceUpdatedAt?: string;
  markdown?: string;
  text?: string;
  rawText?: string;
  structured?: Record<string, unknown>;
  parser?: Record<string, unknown>;
  summary?: string;
  tags?: string[];
  files?: Array<FileInput | Attachment>;
  assets?: Array<{ asset_id: string; role?: AssetRole }>;
  collectionIds?: string[];
  metadata?: Record<string, unknown>;
}
export interface ThreadAuthor {
  id?: string;
  name?: string;
  handle?: string;
}
export interface ThreadAssetRef {
  asset_id: string;
  role?: AssetRole;
  alt?: string;
}
export interface ThreadAttachment extends Attachment {
  alt?: string;
}
export interface ThreadQuotedPost {
  id: string;
  url?: string;
  author: ThreadAuthor;
  publishedAt?: string;
  markdown?: string;
  text?: string;
  status?: "available" | "unavailable";
  reason?: string;
  assets?: ThreadAssetRef[];
  files?: Array<FileInput | ThreadAttachment>;
}
export interface ThreadPost extends Omit<ThreadQuotedPost, "author"> {
  author?: ThreadAuthor;
  replyToId?: string;
  quote?: ThreadQuotedPost;
}
export interface SaveThreadInput extends Omit<
  SaveInput,
  "url" | "kind" | "platform" | "author" | "externalId" | "markdown" | "text"
> {
  rootId: string;
  rootUrl?: string;
  entryId?: string;
  author: ThreadAuthor;
  posts: ThreadPost[];
  /** Set true only after confirming the full author reply chain was collected. */
  complete?: boolean;
  /** Optional provider response; archived privately as thread-source.json. Never include credentials. */
  rawSource?: unknown;
}
export interface RequestOptions {
  signal?: AbortSignal;
}
export interface WaitOptions extends RequestOptions {
  timeoutMs?: number;
  pollIntervalMs?: number;
}
export interface UploadProgress {
  phase: "hashing" | "uploading" | "verifying";
  transferred: number;
  total: number;
  percent: number;
  uploadId?: string;
}
export interface UploadOptions extends RequestOptions {
  resumeId?: string;
  waitTimeoutMs?: number;
  pollIntervalMs?: number;
  onProgress?: (progress: UploadProgress) => void;
}
export interface SaveOptions extends UploadOptions {
  idempotencyKey?: string;
  waitForProcessing?: boolean;
}
export interface DataCenterOptions {
  apiKey?: string;
  /** Origin or full /api/v1 base URL. Defaults to DATACENTER_API_URL or the public origin. */
  baseUrl?: string;
  /** Optional directory for durable upload checkpoints. Contains no API Key or file bytes. */
  stateDir?: string;
  timeoutMs?: number;
  retries?: number;
  retryDelayMs?: number;
  headers?: Record<string, string>;
  fetch?: typeof globalThis.fetch;
}
export interface Item {
  id: string;
  title: string;
  kind: Kind;
  platform: string;
  author: string;
  source_url: string | null;
  summary: string;
  tags: string[];
  state: string;
  published_at: string | null;
  captured_at: string;
  received_at: string;
  [key: string]: unknown;
}
export interface ItemDetail extends Item {
  assets: Asset[];
  revision: (Parsed & { id: string; created_at: string }) | null;
  notes: string;
}
export interface ItemFilters {
  q?: string;
  kind?: Kind | string;
  platform?: string;
  tag?: string;
  favorite?: boolean;
  read?: boolean;
  state?: string;
  date_field?: "received_at" | "published_at" | "captured_at";
  date_from?: string;
  date_to?: string;
  past_days?: number;
  collection_id?: string;
  trash?: boolean;
  sort?: "newest" | "oldest" | "title";
  offset?: number;
  limit?: number;
}

export interface TagVocabularyOptions {
  q?: string;
  limit?: number;
  offset?: number;
}
export interface TagVocabularyEntry {
  name: string;
  count: number;
}
export interface TagVocabulary {
  items: TagVocabularyEntry[];
  total: number;
  offset: number;
  limit: number;
  next_offset: number | null;
  policy: {
    version: number;
    basis: string[];
    reuse_existing: boolean;
    allow_new_tags: boolean;
    max_tags: number;
    excluded_tags?: string[];
    recommended_tags?: string;
    insufficient_content: string;
    media: {
      default: string;
      max_images: number;
      allow_image_batches: boolean;
      max_video_seconds: number;
      max_video_frames: number;
      unknown_duration: string;
      auto_transcribe: boolean;
    };
    instructions: string[];
  };
}
