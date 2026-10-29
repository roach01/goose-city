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
export interface AccountUser {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
}
export interface Asset {
  id: string;
  filename: string;
  mime_type: string;
  size: number;
  sha256: string;
  meta: Record<string, unknown>;
  has_preview: boolean;
  has_playback: boolean;
  url: string;
  role?: string;
}
export interface Revision {
  id: string;
  markdown: string;
  text: string;
  structured: {
    transcript?: { start: number; end: number; text: string }[];
    pages?: { page: number; text: string }[];
    [key: string]: unknown;
  };
  parser: Record<string, unknown>;
  created_at: string;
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
  favorite: boolean;
  read: boolean;
  progress: number;
  published_at: string | null;
  published_precision: string | null;
  captured_at: string;
  received_at: string;
  updated_at: string;
  deleted_at: string | null;
  cover_url: string | null;
  duration: number | null;
  asset_count: number;
  is_demo: boolean;
  content_type?: string | null;
  thread_count?: number;
}
export interface ItemDetail extends Item {
  is_public?: boolean;
  notes: string;
  extra: Record<string, unknown>;
  assets: Asset[];
  revision: Revision | null;
  revisions: Pick<Revision, "id" | "parser" | "created_at">[];
  captures: {
    id: string;
    source: Record<string, unknown>;
    captured_at: string;
    received_at: string;
    raw_asset_id: string;
  }[];
  collection_ids: string[];
  annotations: {
    id: string;
    quote: string;
    note: string;
    locator: Record<string, unknown>;
    created_at: string;
  }[];
}
export interface Collection {
  id: string;
  name: string;
  color: string;
  filters: Record<string, unknown> | null;
  count: number;
}
export interface Facets {
  total: number;
  unread: number;
  favorites: number;
  storage_bytes: number;
  platforms: { name: string; count: number }[];
  kinds: { name: string; count: number }[];
  tags: { name: string; count: number }[];
}
export interface Job {
  id: string;
  kind: string;
  state: string;
  attempts: number;
  error: string | null;
  created_at: string;
  payload: Record<string, string>;
}
export const kindNames: Record<Kind, string> = {
  article: "文章",
  video: "视频",
  audio: "音频",
  image: "图片",
  pdf: "PDF",
  note: "笔记",
  link: "链接",
  document: "文档",
  file: "文件",
};
export const platformNames: Record<string, string> = {
  wechat: "微信公众号",
  instagram: "Instagram",
  x: "X",
  youtube: "YouTube",
  bilibili: "哔哩哔哩",
  xiaohongshu: "小红书",
  upload: "本地上传",
  web: "网页",
  note: "随手记",
  sample: "示例资料",
};
export const platformName = (value: string) => platformNames[value] || value;
export { formatBytes, formatDate, formatDuration } from "./utils";
