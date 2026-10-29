import { remark } from "remark";
import remarkGfm from "remark-gfm";
import { toString } from "mdast-util-to-string";
import type { OutlineEntry } from "./outline";

export interface ThreadAuthor {
  id?: string;
  name: string;
  handle: string;
}
export interface ThreadPost {
  id: string;
  url: string;
  author: ThreadAuthor;
  published_at: string | null;
  reply_to_id?: string | null;
  markdown: string;
  text: string;
  status: "available" | "unavailable";
  reason: string;
  assets: { asset_id: string; role: string; alt: string }[];
  quote?: ThreadPost;
}
export interface XThread {
  version: 1;
  root_id: string;
  root_url: string;
  author: ThreadAuthor;
  posts: ThreadPost[];
  complete: boolean;
  missing_ids: string[];
  unlinked_ids: string[];
}
export function asThread(value: unknown): XThread | null {
  if (!value || typeof value !== "object") return null;
  const thread = value as XThread;
  const validPost = (post: ThreadPost, quoted = false): boolean =>
    !!post &&
    typeof post.id === "string" &&
    /^\d{1,30}$/.test(post.id) &&
    typeof post.url === "string" &&
    !!post.author &&
    typeof post.author.name === "string" &&
    typeof post.author.handle === "string" &&
    Array.isArray(post.assets) &&
    post.assets.every(
      (ref) => typeof ref.asset_id === "string" && typeof ref.role === "string",
    ) &&
    typeof post.text === "string" &&
    typeof post.markdown === "string" &&
    ["available", "unavailable"].includes(post.status) &&
    (!post.quote || (!quoted && validPost(post.quote, true)));
  return thread.version === 1 &&
    typeof thread.root_id === "string" &&
    Array.isArray(thread.posts) &&
    thread.posts.length > 0 &&
    thread.posts.length <= 100 &&
    Array.isArray(thread.missing_ids) &&
    Array.isArray(thread.unlinked_ids) &&
    thread.posts.every((post) => validPost(post))
    ? thread
    : null;
}
export function threadOutline(thread: XThread): OutlineEntry[] {
  return thread.posts.map((post) => {
    const raw = post.markdown
      ? remark()
          .use(remarkGfm)
          .parse(post.markdown)
          .children.map((node) => toString(node))
          .find((text) => text.trim()) || ""
      : post.text;
    const excerpt =
      raw
        .trim()
        .split("\n")
        .find((line) => line.trim()) ||
      post.reason ||
      (post.assets.length ? "附件" : "暂未读取");
    return {
      id: "post-" + post.id,
      text:
        [...excerpt].slice(0, 28).join("") +
        ([...excerpt].length > 28 ? "…" : ""),
      level: 1,
      kind: "heading",
    };
  });
}
