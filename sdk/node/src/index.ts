import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join, parse } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { DataCenterError } from "./errors";
import { openFile } from "./files";
import { prepareTopicTags, type TagPreparationInput } from "./tagging";
import type {
  Asset,
  Attachment,
  DataCenterOptions,
  FileInput,
  IngestInput,
  ItemDetail,
  ItemFilters,
  Item,
  Kind,
  Parsed,
  Receipt,
  RequestOptions,
  SaveInput,
  SaveOptions,
  UploadOptions,
  UploadStatus,
  WaitOptions,
  TagVocabulary,
  TagVocabularyOptions,
  SaveThreadInput,
  ThreadPost,
  ThreadQuotedPost,
} from "./types";
export { DataCenterError } from "./errors";
export type * from "./types";
export { normalizeTags, planTaggingMedia, prepareTopicTags } from "./tagging";
export type {
  TaggingMediaInput,
  TaggingMediaPlan,
  TagPreparationInput,
  TagPreparation,
} from "./tagging";

type RawReceipt = {
  ingestion_id: string;
  item_id: string;
  state: "stored";
  replayed?: boolean;
  processing_state?: string;
  tagging?: {
    policy_version: number;
    tags: string[];
    ignored: string[];
    manual: boolean;
  };
};
type HttpOptions = RequestOptions & {
  method?: string;
  json?: unknown;
  body?: Uint8Array;
  safeToRetry?: boolean;
  idempotencyKey?: string;
};
const retryStatuses = new Set([408, 425, 429, 500, 502, 503, 504]);

/** Private archive client. Uses Node's built-in fetch, crypto and streaming filesystem APIs. */
export class DataCenter {
  readonly apiUrl: string;
  readonly appUrl: string;
  readonly #apiKey: string;
  readonly #fetch: typeof globalThis.fetch;
  readonly #timeout: number;
  readonly #retries: number;
  readonly #retryDelay: number;
  readonly #headers: Record<string, string>;
  readonly #stateDir?: string;

  constructor(options: DataCenterOptions = {}) {
    const token = options.apiKey ?? process.env.DATACENTER_API_KEY;
    if (!token?.trim() || /\s/.test(token))
      throw new DataCenterError("请设置 DATACENTER_API_KEY 或传入 apiKey", {
        code: "INVALID_CONFIG",
      });
    const base = new URL(
      options.baseUrl ??
        process.env.DATACENTER_API_URL ??
        process.env.DATACENTER_URL ??
        "https://datacenter.lxwkm.com",
    );
    if (
      !["http:", "https:"].includes(base.protocol) ||
      base.username ||
      base.password ||
      base.search ||
      base.hash
    ) {
      throw new DataCenterError(
        "baseUrl 必须为不含凭据和查询参数的 HTTP(S) 地址",
        { code: "INVALID_CONFIG" },
      );
    }
    const pathname = base.pathname.replace(/\/+$/, "");
    base.pathname = pathname.endsWith("/api/v1")
      ? pathname
      : `${pathname}/api/v1`;
    this.apiUrl = base.href.replace(/\/$/, "");
    this.appUrl = this.apiUrl.slice(0, -"/api/v1".length);
    this.#apiKey = token;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#timeout = options.timeoutMs ?? 60_000;
    this.#retries = options.retries ?? 3;
    this.#retryDelay = options.retryDelayMs ?? 750;
    this.#headers = options.headers ?? {};
    this.#stateDir = options.stateDir ?? process.env.DATACENTER_STATE_DIR;
    if (
      !Number.isInteger(this.#retries) ||
      this.#retries < 0 ||
      this.#retries > 8 ||
      !Number.isInteger(this.#timeout) ||
      this.#timeout <= 0 ||
      this.#timeout > 2_147_483_647 ||
      !Number.isFinite(this.#retryDelay) ||
      this.#retryDelay < 0
    ) {
      throw new DataCenterError("超时或重试配置无效", {
        code: "INVALID_CONFIG",
      });
    }
  }

  static fromEnv(options: DataCenterOptions = {}) {
    return new DataCenter(options);
  }
  itemUrl(id: string) {
    return `${this.appUrl}/item/${encodeURIComponent(id)}`;
  }
  #receipt(raw: RawReceipt): Receipt {
    return {
      ingestionId: raw.ingestion_id,
      itemId: raw.item_id,
      itemUrl: this.itemUrl(raw.item_id),
      state: raw.state,
      replayed: raw.replayed ?? false,
      ...(raw.processing_state
        ? { processingState: raw.processing_state }
        : {}),
      ...(raw.tagging
        ? {
            tagging: {
              policyVersion: raw.tagging.policy_version,
              tags: raw.tagging.tags,
              ignored: raw.tagging.ignored,
              manual: raw.tagging.manual,
            },
          }
        : {}),
    };
  }
  #redact(value: string) {
    return value.replaceAll(this.#apiKey, "[REDACTED]");
  }

  async #request<T>(path: string, options: HttpOptions = {}): Promise<T> {
    const method = options.method ?? "GET";
    const headers = new Headers(this.#headers);
    headers.set("Authorization", `Bearer ${this.#apiKey}`);
    headers.set("Accept", "application/json");
    if (options.idempotencyKey)
      headers.set("Idempotency-Key", options.idempotencyKey);
    let body: BodyInit | undefined;
    if (options.json !== undefined) {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(options.json);
    } else if (options.body) {
      headers.set("Content-Type", "application/octet-stream");
      body = options.body as BodyInit;
    }
    const retries =
      options.safeToRetry || ["GET", "HEAD", "PUT"].includes(method)
        ? this.#retries
        : 0;
    for (let attempt = 0; ; attempt++) {
      options.signal?.throwIfAborted();
      let retryAfter: string | null = null;
      try {
        const signal = options.signal
          ? AbortSignal.any([
              options.signal,
              AbortSignal.timeout(this.#timeout),
            ])
          : AbortSignal.timeout(this.#timeout);
        const response = await this.#fetch(`${this.apiUrl}${path}`, {
          method,
          headers,
          body,
          signal,
          redirect: "error",
          credentials: "omit",
        });
        retryAfter = response.headers.get("retry-after");
        const text = await response.text();
        let value: unknown;
        try {
          value = text ? JSON.parse(text) : null;
        } catch {
          value = null;
        }
        if (!response.ok) {
          const safeText = this.#redact(
            typeof (value as { detail?: unknown })?.detail === "string"
              ? (value as { detail: string }).detail
              : `DataCenter 请求失败 (HTTP ${response.status})`,
          );
          const safeDetails =
            value == null
              ? undefined
              : JSON.parse(this.#redact(JSON.stringify(value)));
          throw new DataCenterError(safeText, {
            status: response.status,
            code: `HTTP_${response.status}`,
            details: safeDetails,
            idempotencyKey: options.idempotencyKey,
          });
        }
        if (value === null && response.status !== 204)
          throw new DataCenterError("服务端返回了无法识别的响应", {
            code: "INVALID_RESPONSE",
            status: response.status,
            idempotencyKey: options.idempotencyKey,
          });
        return value as T;
      } catch (error) {
        if (options.signal?.aborted) throw options.signal.reason ?? error;
        const failure =
          error instanceof DataCenterError
            ? error
            : new DataCenterError("无法连接 DataCenter", {
                code: "NETWORK_ERROR",
                idempotencyKey: options.idempotencyKey,
                cause: error,
              });
        if (
          attempt >= retries ||
          (failure.status
            ? !retryStatuses.has(failure.status)
            : failure.code !== "NETWORK_ERROR")
        )
          throw failure;
        let delay =
          this.#retryDelay * 2 ** attempt * (0.8 + Math.random() * 0.4);
        if (retryAfter) {
          const seconds = Number(retryAfter);
          delay = Number.isFinite(seconds)
            ? seconds * 1000
            : Date.parse(retryAfter) - Date.now();
          if (delay > 30_000) {
            failure.retryAfterMs = delay;
            throw failure;
          }
        }
        await sleep(
          Math.max(
            0,
            Math.min(30_000, Number.isFinite(delay) ? delay : this.#retryDelay),
          ),
          undefined,
          { signal: options.signal },
        );
      }
    }
  }

  health(options: RequestOptions = {}) {
    return this.#request<{ status: string }>("/health/ready", options);
  }

  async ingest(
    input: IngestInput,
    options: SaveOptions = {},
  ): Promise<Receipt> {
    const idempotencyKey = options.idempotencyKey ?? randomUUID();
    if (
      !idempotencyKey ||
      idempotencyKey.length > 200 ||
      /[\r\n]/.test(idempotencyKey)
    )
      throw new DataCenterError("idempotencyKey 必须为 1–200 字符且不含换行", {
        code: "INVALID_INPUT",
      });
    const receipt = this.#receipt(
      await this.#request<RawReceipt>("/ingestions", {
        method: "POST",
        json: input,
        signal: options.signal,
        safeToRetry: true,
        idempotencyKey,
      }),
    );
    if (!options.waitForProcessing) return receipt;
    return {
      ...(await this.waitFor(receipt, {
        signal: options.signal,
        timeoutMs: options.waitTimeoutMs,
        pollIntervalMs: options.pollIntervalMs,
      })),
      replayed: receipt.replayed,
    };
  }

  async save(input: SaveInput, options: SaveOptions = {}): Promise<Receipt> {
    if (
      (input.files?.length ?? 0) + (input.assets?.length ?? 0) > 200 ||
      (input.tags?.length ?? 0) > 50
    ) {
      throw new DataCenterError("一份资料最多包含 200 个附件和 50 个标签", {
        code: "INVALID_INPUT",
      });
    }
    const inferredPlatform = input.url ? platformFor(input.url) : undefined;
    const assets = [...(input.assets ?? [])];
    let first: Asset | undefined;
    for (const entry of input.files ?? []) {
      const attachment: Attachment =
        typeof entry === "object" && "file" in entry
          ? entry
          : { file: entry as FileInput };
      const asset = await this.uploadFile(attachment.file, options);
      if (
        !attachment.role ||
        ["original", "video", "audio"].includes(attachment.role)
      )
        first ??= asset;
      assets.push({
        asset_id: asset.id,
        role:
          attachment.role ??
          (asset.mime_type.startsWith("video/")
            ? "video"
            : asset.mime_type.startsWith("audio/")
              ? "audio"
              : first?.id === asset.id
                ? "original"
                : asset.mime_type.startsWith("image/")
                  ? "image"
                  : "attachment"),
      });
    }
    const kind =
      input.kind ??
      (first
        ? kindFor(first)
        : input.markdown || input.text
          ? input.url
            ? "article"
            : "note"
          : input.url
            ? "link"
            : "note");
    return this.ingest(
      {
        title: input.title ?? (first ? parse(first.filename).name : ""),
        kind,
        source: {
          platform:
            input.platform ?? inferredPlatform ?? (first ? "upload" : "note"),
          url: input.url,
          author: input.author,
          external_id: input.externalId,
          account_id: input.accountId,
          metadata: input.sourceMetadata,
        },
        published_at: input.publishedAt,
        captured_at: input.capturedAt,
        source_updated_at: input.sourceUpdatedAt,
        summary: input.summary,
        tags: input.tags,
        assets,
        parsed: {
          markdown: input.markdown,
          text: input.text,
          structured: input.structured,
          parser: input.parser,
        },
        raw_text: input.rawText,
        collection_ids: input.collectionIds,
        metadata: input.metadata,
      },
      options,
    );
  }

  saveUrl(
    url: string,
    input: Omit<SaveInput, "url"> = {},
    options: SaveOptions = {},
  ) {
    return this.save({ ...input, url }, options);
  }

  /** Archive an already collected X reply chain as one versioned item. */
  async saveThread(
    input: SaveThreadInput,
    options: SaveOptions = {},
  ): Promise<Receipt> {
    const invalid = (message: string): never => {
      throw new DataCenterError(message, { code: "INVALID_INPUT" });
    };
    const id = (value: unknown) =>
      typeof value === "string" && /^[0-9]{1,30}$/.test(value);
    if (!id(input.rootId) || (input.entryId && !id(input.entryId)))
      invalid("rootId 和 entryId 必须为数字字符串");
    if (
      !Array.isArray(input.posts) ||
      !input.posts.length ||
      input.posts.length > 100
    )
      invalid("一份串文需要 1–100 条帖子");
    if (!input.author || !(input.author.handle || input.author.id))
      invalid("请提供串文作者的 handle 或 ID");
    if (
      input.posts.length === 100 &&
      !input.posts.some((post) => post.id === input.rootId)
    )
      invalid("请为缺失首帖预留占位，串文最多 100 条");
    let fileCount =
      (input.files?.length ?? 0) + (input.rawSource === undefined ? 0 : 1);
    const refKeys = new Set(
      (input.assets ?? []).map(
        (ref) => ref.asset_id + ":" + (ref.role || "original"),
      ),
    );
    const inspect = (row: ThreadPost | ThreadQuotedPost) => {
      if (
        !row ||
        !id(row.id) ||
        ("replyToId" in row && row.replyToId && !id(row.replyToId))
      )
        invalid("每条帖子的 ID 和 replyToId 必须为数字字符串");
      fileCount += row.files?.length ?? 0;
      for (const ref of row.assets ?? [])
        refKeys.add(ref.asset_id + ":" + (ref.role || "image"));
    };
    for (const row of input.posts) {
      inspect(row);
      if (row.quote) {
        if (!row.quote.author) invalid("引用帖子需要保留实际作者");
        inspect(row.quote);
      }
    }
    if (fileCount + refKeys.size > 200) invalid("一份串文最多关联 200 个附件");
    let raw: string | undefined;
    if (input.rawSource !== undefined) {
      try {
        raw = JSON.stringify(input.rawSource);
      } catch {
        invalid("rawSource 必须可以序列化为 JSON");
      }
      if (!raw || Buffer.byteLength(raw) > 8 * 1024 * 1024)
        invalid("rawSource 应为不超过 8 MiB 的 JSON");
      if (raw?.includes(this.#apiKey)) invalid("原始资料不能包含鹅城 API Key");
    }
    const linked = new Map(
      (input.assets ?? []).map((ref) => [
        ref.asset_id + ":" + (ref.role || "original"),
        ref,
      ]),
    );
    const prepare = async (row: ThreadPost | ThreadQuotedPost) => {
      const assets = [...(row.assets ?? [])];
      for (const entry of row.files ?? []) {
        const attachment =
          typeof entry === "object" && "file" in entry
            ? entry
            : { file: entry as FileInput };
        const asset = await this.uploadFile(attachment.file, options);
        assets.push({
          asset_id: asset.id,
          role:
            attachment.role ??
            (asset.mime_type.startsWith("image/")
              ? "image"
              : asset.mime_type.startsWith("video/")
                ? "video"
                : asset.mime_type.startsWith("audio/")
                  ? "audio"
                  : "attachment"),
          alt: "alt" in attachment ? String(attachment.alt || "") : "",
        });
      }
      for (const ref of assets)
        linked.set(ref.asset_id + ":" + (ref.role || "image"), {
          asset_id: ref.asset_id,
          role: ref.role || "image",
        });
      return {
        id: row.id,
        url: row.url,
        author: row.author || input.author,
        published_at: row.publishedAt,
        markdown: row.markdown,
        text: row.text,
        status: row.status,
        reason: row.reason,
        assets,
      };
    };
    const posts = [];
    for (const row of input.posts)
      posts.push({
        ...(await prepare(row)),
        reply_to_id: row.replyToId,
        ...(row.quote ? { quote: await prepare(row.quote) } : {}),
      });
    const {
      rootId,
      rootUrl,
      entryId,
      author,
      posts: ignoredPosts,
      complete,
      rawSource,
      structured,
      ...metadata
    } = input;
    const root = input.posts.find((post) => post.id === rootId);
    const title =
      input.title ||
      (root?.text || root?.markdown || "")
        .trim()
        .split("\n")[0]
        .replace(/^#+\s*/, "")
        .slice(0, 120) ||
      `${author.name || author.handle || "X"} 的串文`;
    return this.save(
      {
        ...metadata,
        title,
        kind: "article",
        platform: "x",
        externalId: rootId,
        url: rootUrl || `https://x.com/i/status/${rootId}`,
        author:
          `${author.name || ""}${author.handle ? ` (@${author.handle.replace(/^@/, "")})` : ""}`.trim(),
        publishedAt: input.publishedAt || root?.publishedAt,
        assets: [...linked.values()],
        files: [
          ...(input.files ?? []),
          ...(raw
            ? [
                {
                  file: {
                    data: Buffer.from(raw),
                    filename: "thread-source.json",
                    mimeType: "application/json",
                  },
                  role: "original" as const,
                },
              ]
            : []),
        ],
        structured: {
          ...structured,
          x_thread: {
            version: 1,
            root_id: rootId,
            root_url: rootUrl,
            entry_id: entryId,
            author,
            posts,
            complete: complete === true,
          },
        },
      },
      options,
    );
  }
  saveText(
    text: string,
    input: Omit<SaveInput, "markdown" | "rawText"> = {},
    options: SaveOptions = {},
  ) {
    return this.save(
      {
        title: text
          .trim()
          .split("\n")[0]
          .replace(/^#+\s*/, "")
          .slice(0, 120),
        ...input,
        markdown: text,
        rawText: text,
      },
      options,
    );
  }
  saveFile(
    file: FileInput,
    input: Omit<SaveInput, "files"> = {},
    options: SaveOptions = {},
  ) {
    return this.save({ ...input, files: [file] }, options);
  }
  async getIngestion(id: string, options: RequestOptions = {}) {
    return this.#receipt(
      await this.#request<RawReceipt>(
        `/ingestions/${encodeURIComponent(id)}`,
        options,
      ),
    );
  }

  async waitFor(
    receipt: Receipt | string,
    options: WaitOptions = {},
  ): Promise<Receipt> {
    const id = typeof receipt === "string" ? receipt : receipt.ingestionId;
    const timeout = options.timeoutMs ?? 15 * 60_000;
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const state = await this.getIngestion(id, options);
      if (state.processingState === "needs_attention")
        throw new DataCenterError("原件已接收，后台处理需要检查", {
          code: "PROCESSING_FAILED",
          ingestionId: id,
          itemId: state.itemId,
        });
      if (state.processingState && state.processingState !== "processing")
        return {
          ...state,
          replayed:
            typeof receipt === "string" ? state.replayed : receipt.replayed,
        };
      await sleep(options.pollIntervalMs ?? 1000, undefined, {
        signal: options.signal,
      });
    }
    throw new DataCenterError(
      "等待处理超时，已接收的资料仍然保留，可用 getIngestion 查询",
      {
        code: "WAIT_TIMEOUT",
        ingestionId: id,
        itemId: typeof receipt === "string" ? undefined : receipt.itemId,
      },
    );
  }

  getUpload(id: string, options: RequestOptions = {}) {
    return this.#request<UploadStatus>(
      `/uploads/${encodeURIComponent(id)}`,
      options,
    );
  }
  cancelUpload(id: string, options: RequestOptions = {}) {
    return this.#request<{ ok: boolean }>(
      `/uploads/${encodeURIComponent(id)}`,
      { ...options, method: "DELETE" },
    );
  }

  async uploadFile(
    input: FileInput,
    options: UploadOptions = {},
  ): Promise<Asset> {
    const source = await openFile(input);
    let uploadId = options.resumeId;
    try {
      const progress = (
        phase: "hashing" | "uploading" | "verifying",
        transferred: number,
      ) =>
        options.onProgress?.({
          phase,
          transferred,
          total: source.size,
          percent: Math.round((transferred / source.size) * 100),
          uploadId,
        });
      const sha = await source.hash(options.signal, (n) =>
        progress("hashing", n),
      );
      const fingerprint = createHash("sha256")
        .update(
          `${this.apiUrl}\0${this.#apiKey}\0${sha}\0${source.filename}\0${source.size}`,
        )
        .digest("hex");
      const checkpoint = this.#stateDir
        ? join(this.#stateDir, `${fingerprint}.json`)
        : undefined;
      if (!uploadId && checkpoint) {
        try {
          uploadId = (
            JSON.parse(await readFile(checkpoint, "utf8")) as { id: string }
          ).id;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT")
            throw new DataCenterError("无法读取上传断点", {
              code: "CHECKPOINT_ERROR",
              cause: error,
            });
        }
      }
      let status: UploadStatus | undefined;
      if (uploadId) {
        try {
          status = await this.getUpload(uploadId, options);
        } catch (error) {
          if (!(error instanceof DataCenterError) || error.status !== 404)
            throw error;
          uploadId = undefined;
        }
        if (status?.state === "aborted" || status?.state === "failed") {
          status = undefined;
          uploadId = undefined;
        }
      }
      if (!uploadId) {
        const created = await this.#request<{ id: string; part_size: number }>(
          "/uploads",
          {
            method: "POST",
            json: {
              filename: source.filename,
              mime_type: source.mimeType,
              size: source.size,
              sha256: sha,
            },
            signal: options.signal,
          },
        );
        uploadId = created.id;
        status = {
          ...created,
          filename: source.filename,
          size: source.size,
          state: "uploading",
          parts: [],
          asset: null,
          error: null,
        };
        if (checkpoint) {
          await mkdir(this.#stateDir!, { recursive: true, mode: 0o700 });
          const temporary = `${checkpoint}.${randomUUID()}.tmp`;
          await writeFile(
            temporary,
            JSON.stringify({
              id: uploadId,
              sha256: sha,
              size: source.size,
              filename: source.filename,
            }),
            { mode: 0o600, flag: "wx" },
          );
          await rename(temporary, checkpoint);
        }
      }
      if (
        !status ||
        status.filename !== source.filename ||
        status.size !== source.size ||
        !Number.isInteger(status.part_size) ||
        status.part_size <= 0 ||
        status.part_size > 64 * 1024 ** 2
      ) {
        throw new DataCenterError("上传会话与文件不匹配", {
          code: "RESUME_MISMATCH",
          uploadId,
        });
      }
      const path = `/uploads/${encodeURIComponent(uploadId)}`;
      if (status.state === "uploading") {
        const existing = new Map(
          status.parts.map((part) => [part.number, part.size]),
        );
        let transferred = 0;
        for (
          let start = 0, part = 1;
          start < source.size;
          start += status.part_size, part++
        ) {
          options.signal?.throwIfAborted();
          const length = Math.min(status.part_size, source.size - start);
          if (existing.has(part)) {
            if (existing.get(part) !== length)
              throw new DataCenterError("已上传分块大小不匹配", {
                code: "RESUME_MISMATCH",
                uploadId,
              });
          } else {
            const body = await source.read(start, length);
            await this.#request(`${path}/parts/${part}`, {
              method: "PUT",
              body,
              signal: options.signal,
            });
          }
          transferred += length;
          progress("uploading", transferred);
        }
        options.signal?.throwIfAborted();
        await this.#request(`${path}/complete`, {
          method: "POST",
          safeToRetry: true,
          signal: options.signal,
        });
      }
      const deadline = Date.now() + (options.waitTimeoutMs ?? 15 * 60_000);
      while (status.state !== "completed") {
        options.signal?.throwIfAborted();
        if (Date.now() >= deadline)
          throw new DataCenterError(
            "文件仍在后台校验，可重新调用 uploadFile 恢复等待",
            { code: "WAIT_TIMEOUT", uploadId },
          );
        progress("verifying", source.size);
        status = await this.getUpload(uploadId, options);
        if (status.state === "failed" || status.state === "aborted")
          throw new DataCenterError(status.error ?? "文件处理失败", {
            code: "UPLOAD_FAILED",
            uploadId,
          });
        if (status.state !== "completed")
          await sleep(options.pollIntervalMs ?? 1000, undefined, {
            signal: options.signal,
          });
      }
      if (
        !status.asset ||
        status.asset.sha256 !== sha ||
        status.asset.size !== source.size
      )
        throw new DataCenterError("服务端文件校验结果与源文件不一致", {
          code: "INTEGRITY_ERROR",
          uploadId,
        });
      return status.asset;
    } catch (error) {
      if (error instanceof DataCenterError) {
        error.uploadId ??= uploadId;
        throw error;
      }
      throw new DataCenterError(
        options.signal?.aborted ? "上传已暂停，可恢复" : "上传未完成，可恢复",
        {
          code: options.signal?.aborted ? "ABORTED" : "UPLOAD_ERROR",
          uploadId,
          cause: error,
        },
      );
    } finally {
      await source.close();
    }
  }

  /** Requires a Key with read permission. Writer Keys intentionally cannot call this. */
  getItem(id: string, options: RequestOptions = {}) {
    return this.#request<ItemDetail>(
      `/items/${encodeURIComponent(id)}`,
      options,
    );
  }
  listItems(filters: ItemFilters = {}, options: RequestOptions = {}) {
    const query = new URLSearchParams(
      Object.entries(filters)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => [key, String(value)]),
    );
    return this.#request<{
      items: Item[];
      total: number;
      limit: number;
      offset: number;
    }>(`/items?${query}`, options);
  }
  /** Prepare once before persisting the ingestion event; does not call an LLM. */
  async prepareTags(input: TagPreparationInput, options: RequestOptions = {}) {
    const preliminary = prepareTopicTags(input);
    if (!preliminary.tags.length) return preliminary;
    const vocabulary = await this.getTagVocabulary({ limit: 200 }, options);
    return prepareTopicTags(input, vocabulary.items);
  }

  /** Works with ingest-only keys; exposes tag names/counts, never article data. */
  getTagVocabulary(
    filters: TagVocabularyOptions = {},
    options: RequestOptions = {},
  ) {
    const query = new URLSearchParams(
      Object.entries(filters)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => [key, String(value)]),
    );
    return this.#request<TagVocabulary>(`/tag-vocabulary?${query}`, options);
  }
  addRevision(itemId: string, parsed: Parsed, options: RequestOptions = {}) {
    return this.#request<{ id: string }>(
      `/items/${encodeURIComponent(itemId)}/revisions`,
      { method: "POST", json: parsed, signal: options.signal },
    );
  }
}

function kindFor(asset: Asset): Kind {
  const mime = asset.mime_type;
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("image/")) return "image";
  if (mime === "application/pdf") return "pdf";
  if (mime.startsWith("text/") || /word|sheet|presentation|epub/.test(mime))
    return "document";
  return "file";
}

function platformFor(value: string) {
  let host: string;
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("scheme");
    host = url.hostname.toLowerCase();
  } catch {
    throw new DataCenterError("url 必须是有效的 HTTP(S) 链接", {
      code: "INVALID_INPUT",
    });
  }
  const known: Array<[string, string]> = [
    ["mp.weixin.qq.com", "wechat"],
    ["instagram.com", "instagram"],
    ["x.com", "x"],
    ["twitter.com", "x"],
    ["youtube.com", "youtube"],
    ["youtu.be", "youtube"],
    ["bilibili.com", "bilibili"],
    ["xiaohongshu.com", "xiaohongshu"],
    ["xhslink.com", "xiaohongshu"],
    ["xhslink.cn", "xiaohongshu"],
  ];
  return (
    known.find(
      ([domain]) => host === domain || host.endsWith(`.${domain}`),
    )?.[1] ?? "web"
  );
}
