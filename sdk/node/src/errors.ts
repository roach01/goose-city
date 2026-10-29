export interface ErrorContext {
  status?: number;
  code?: string;
  details?: unknown;
  idempotencyKey?: string;
  uploadId?: string;
  ingestionId?: string;
  itemId?: string;
  retryAfterMs?: number;
  cause?: unknown;
}

export class DataCenterError extends Error {
  readonly status?: number;
  readonly code: string;
  readonly details?: unknown;
  readonly idempotencyKey?: string;
  uploadId?: string;
  ingestionId?: string;
  itemId?: string;
  retryAfterMs?: number;

  constructor(message: string, context: ErrorContext = {}) {
    super(message, { cause: context.cause });
    this.name = "DataCenterError";
    this.status = context.status;
    this.code = context.code ?? "UNKNOWN";
    this.details = context.details;
    this.idempotencyKey = context.idempotencyKey;
    this.uploadId = context.uploadId;
    this.ingestionId = context.ingestionId;
    this.itemId = context.itemId;
    this.retryAfterMs = context.retryAfterMs;
  }
}
