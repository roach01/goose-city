import { DataCenterError } from "./errors";
import type { TagVocabularyEntry } from "./types";

const tagKey = (value: string) =>
  value
    .normalize("NFKC")
    .trim()
    .replace(/^#+/, "")
    .replace(/\s+/g, "")
    .toLowerCase();

/** Reuse known spelling/case, remove cosmetic duplicates, allow truly new topics.
 * Semantic equivalence must be decided by the collecting LLM using title + body.
 */
export function normalizeTags(
  candidates: string[],
  vocabulary: readonly TagVocabularyEntry[] = [],
): string[] {
  const canonical = new Map<string, string>();
  for (const tag of [...vocabulary].sort((a, b) => b.count - a.count)) {
    const key = tagKey(tag.name);
    if (!canonical.has(key)) canonical.set(key, tag.name);
  }
  const unique = new Map<string, string>();
  for (const value of candidates) {
    if (typeof value !== "string")
      throw new DataCenterError("标签必须是字符串", { code: "INVALID_INPUT" });
    const key = tagKey(value);
    const name =
      canonical.get(key) ||
      value
        .normalize("NFKC")
        .trim()
        .replace(/^#+\s*/, "")
        .replace(/\s+/g, " ");
    if (!key || !name || name.length > 100)
      throw new DataCenterError("标签应为 1–100 字符的主题名称", {
        code: "INVALID_INPUT",
      });
    if (!unique.has(key)) unique.set(key, name);
  }
  if (unique.size > 6)
    throw new DataCenterError("请根据标题和正文选择最多 6 个主题标签", {
      code: "INVALID_INPUT",
    });
  return [...unique.values()];
}

export interface TagPreparationInput {
  candidates: string[];
  /** Actual captured body or existing OCR/transcript, never just the title. */
  content: string;
  platform?: string;
  author?: string;
  accountId?: string;
}
export interface TagPreparation {
  policyVersion: 2;
  tags: string[];
  ignored: string[];
}

const nonTopics = new Set([
  "bookmark",
  "bookmarks",
  "收藏",
  "已收藏",
  "收录",
  "采集",
  "我的收藏",
  "oh_roach",
  "ohroach",
  "x",
  "twitter",
  "wechat",
  "微信",
  "微信公众号",
  "instagram",
  "youtube",
  "web",
  "网页",
  "upload",
  "link",
  "url",
  "article",
  "video",
  "audio",
  "image",
  "pdf",
  "screenshot",
  "note",
  "file",
]);

/** A deterministic guard, not a topic-generating model. Persist its result with
 * the event before save(), so later retries never depend on a changed vocabulary.
 */
export function prepareTopicTags(
  input: TagPreparationInput,
  vocabulary: readonly TagVocabularyEntry[] = [],
): TagPreparation {
  const text = input.content.replace(
    /!\[[^\]]*\]\([^)]*\)|https?:\/\/\S+|asset:\/\/\S+/g,
    "",
  );
  const useful =
    [...text].reduce(
      (count, char) =>
        count +
        (/\p{L}/u.test(char) ? (/[\u3400-\u9fff]/u.test(char) ? 2 : 1) : 0),
      0,
    ) >= 8;
  const identities = new Set(
    [
      input.platform,
      input.author,
      input.accountId,
      ...[...(input.author || "").matchAll(/@([\w.]+)/g)].map(
        (match) => match[1],
      ),
    ]
      .filter((value): value is string => !!value)
      .map(tagKey),
  );
  const ignored: string[] = [];
  const accepted = input.candidates.filter((name) => {
    if (typeof name !== "string")
      throw new DataCenterError("标签必须是字符串", { code: "INVALID_INPUT" });
    const key = tagKey(name);
    const retain =
      useful &&
      !!key &&
      !nonTopics.has(key) &&
      !identities.has(key) &&
      !name
        .normalize("NFKC")
        .trim()
        .replace(/^#+\s*/, "")
        .startsWith("@");
    if (!retain && !ignored.includes(name)) ignored.push(name);
    return retain;
  });
  return {
    policyVersion: 2,
    tags: normalizeTags(
      accepted,
      vocabulary.filter(
        (tag) =>
          !nonTopics.has(tagKey(tag.name)) &&
          !identities.has(tagKey(tag.name)) &&
          !tag.name.trim().startsWith("@"),
      ),
    ),
    ignored,
  };
}

export interface TaggingMediaInput {
  hasUsefulText: boolean;
  imageCount?: number;
  video?: { durationSeconds?: number | null };
}
export interface TaggingMediaPlan {
  mode: "text" | "single_image" | "short_video_frames";
  maxImages: number;
  maxVideoFrames: number;
  maxImageEdge: number;
  reason:
    | "text_sufficient"
    | "image_batch_forbidden"
    | "unknown_media"
    | "long_video_forbidden"
    | "single_image_needed"
    | "short_video_needed"
    | "no_usable_media";
}

/** Planning only: this SDK never downloads, decodes or calls a vision model. */
export function planTaggingMedia(input: TaggingMediaInput): TaggingMediaPlan {
  const text = (reason: TaggingMediaPlan["reason"]): TaggingMediaPlan => ({
    mode: "text",
    maxImages: 0,
    maxVideoFrames: 0,
    maxImageEdge: 0,
    reason,
  });
  if (input.hasUsefulText !== false) return text("text_sufficient");
  const count = input.imageCount ?? 0;
  if (!Number.isInteger(count) || count < 0) return text("unknown_media");
  if (count > 1) return text("image_batch_forbidden");
  if (input.video) {
    const seconds = input.video.durationSeconds;
    if (
      typeof seconds !== "number" ||
      !Number.isFinite(seconds) ||
      seconds <= 0
    )
      return text("unknown_media");
    if (seconds > 60) return text("long_video_forbidden");
  }
  if (count === 1)
    return {
      mode: "single_image",
      maxImages: 1,
      maxVideoFrames: 0,
      maxImageEdge: 768,
      reason: "single_image_needed",
    };
  if (input.video)
    return {
      mode: "short_video_frames",
      maxImages: 0,
      maxVideoFrames: 2,
      maxImageEdge: 768,
      reason: "short_video_needed",
    };
  return text("no_usable_media");
}
