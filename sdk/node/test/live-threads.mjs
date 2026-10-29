import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { DataCenter } from "../dist/index.js";

const seed = JSON.parse(await readFile(process.argv[2], "utf8"));
const project = fileURLToPath(new URL("../../../", import.meta.url));
const writer = new DataCenter({
  baseUrl: seed.base_url,
  apiKey: seed.ingest_key,
  retries: 2,
});
const reader = new DataCenter({
  baseUrl: seed.base_url,
  apiKey: seed.read_key,
  retries: 0,
});
const outsider = new DataCenter({
  baseUrl: seed.base_url,
  apiKey: seed.other_key,
  retries: 0,
});
const origin = seed.base_url.replace(/\/api\/v1\/?$/, "");
let checks = 0;
const check = (condition, label) => {
  assert.ok(condition, label);
  console.log("PASS " + label);
  checks++;
};
let cookie = "";
async function session(path, method = "GET", body) {
  const response = await fetch(origin + "/api/v1" + path, {
    method,
    redirect: "error",
    headers: {
      "X-DataCenter-Client": "web",
      Origin: origin,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (path === "/auth/login")
    cookie = response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
  assert.ok(response.ok, `${method} ${path} returned ${response.status}`);
  return response.status === 204 ? null : response.json();
}
await session("/auth/login", "POST", {
  username: seed.username,
  password: seed.password,
  remember: false,
});
const id = (n) => (BigInt(seed.root_id) + BigInt(n)).toString();
const url = (n) => `https://x.com/goose_fixture/status/${id(n)}`;
const author = { id: "900", name: "阅读实验室", handle: "goose_fixture" };
const posts = [
  {
    id: id(0),
    url: url(0),
    publishedAt: "2026-10-29T09:10:11+08:00",
    text: "收藏之后，怎样才能再次用上？\n\n我把资料整理拆成了四个小步骤，记录在这条串文里。",
  },
  {
    id: id(1),
    url: url(1),
    replyToId: id(0),
    publishedAt: "2026-10-29T09:12:13+08:00",
    markdown:
      "先保留来源。\n\n原始链接、时间和附件一起留下，阅读时才有可以追溯的依据。",
    files: [
      {
        file: resolve(project, "frontend/public/brand/goose-mark-v1.webp"),
        role: "image",
        alt: "鹅城示例附件",
      },
    ],
  },
  {
    id: id(2),
    url: url(2),
    replyToId: id(1),
    publishedAt: "2026-10-29T09:14:15+08:00",
    markdown:
      "再把同一个主题接起来。\n\n优先复用已有标签，结合标题和整串正文判断，不按每句话另造分类。",
    quote: {
      id: id(50),
      author: { name: "另一位读者", handle: "another_reader" },
      text: "先用已经取得的文字理解内容，媒体原件留给真正需要回看的时候。",
    },
  },
  {
    id: id(3),
    url: url(3),
    replyToId: id(2),
    publishedAt: "2026-10-29T09:16:17+08:00",
    text: "最后，给未来的自己留一个入口。\n\n按来源、时间和主题找回资料；视频按原位保留，点击后才播放。",
    files: [
      {
        file: resolve(project, "backend/app/demo_assets/mountain.mp4"),
        role: "video",
      },
    ],
  },
];
const common = {
  rootId: id(0),
  rootUrl: url(0),
  entryId: id(1),
  author,
  title: "采集端提供的标题",
  tags: ["知识管理", "归档"],
  parser: { name: "sdk-thread-qa", version: "1" },
};
const event = (suffix) => ({ idempotencyKey: seed.event_id + ":" + suffix });
if (seed.resume_video_id) {
  const restored = await writer.uploadFile(
    resolve(project, "backend/app/demo_assets/mountain.mp4"),
    { resumeId: seed.resume_video_id },
  );
  posts[3].files = [];
  posts[3].assets = [{ asset_id: restored.id, role: "video" }];
  check(true, "Interrupted media resumes accepted parts and completes verification");
}
const root = await writer.saveText(
  posts[0].text,
  { title: "把收藏变成自己的知识", url: url(0), platform: "x" },
  event("root"),
);
await session(`/items/${root.itemId}`, "PATCH", {
  title: "把收藏变成自己的知识",
  notes: "PRIVATE_THREAD_NOTE",
  summary: "把零散的内容，整理成一条可以再次回看的线。",
  favorite: true,
});
const first = await writer.saveThread(
  {
    ...common,
    posts: posts.slice(0, 2),
    rawSource: {
      fixture: true,
      private_capture_metadata: "PRIVATE_CAPTURE_METADATA",
      posts: [1, 2],
    },
  },
  event("initial"),
);
check(
  first.itemId === root.itemId,
  "An already saved root URL becomes the same thread item",
);
let detail = await reader.getItem(first.itemId);
check(
  detail.content_type === "x_thread" &&
    detail.thread_count === (seed.resume_video_id ? 3 : 2),
  "Library metadata identifies a single thread archive",
);
check(
  detail.title === "把收藏变成自己的知识" &&
    detail.notes === "PRIVATE_THREAD_NOTE" &&
    detail.favorite,
  "Thread ingestion preserves manual title, notes and favorite state",
);
const initialVersion = detail.revision.id;
const imageAssets = detail.revision.structured.x_thread.posts[1].assets;
posts[1].files = [];
posts[1].assets = imageAssets;
const next = await writer.saveThread(
  { ...common, posts: [posts[2]], complete: false },
  event("append"),
);
detail = await reader.getItem(next.itemId);
check(
  next.itemId === first.itemId &&
    detail.revision.structured.x_thread.posts.length === 3,
  "Partial follow-up collection adds posts without dropping the root or prior body",
);
check(
  detail.revision.structured.x_thread.posts[0].text === posts[0].text,
  "An automatically missing root never overwrites an archived root",
);
const complete = await writer.saveThread(
  {
    ...common,
    posts: [posts[3], posts[1], posts[0], posts[2]],
    complete: true,
  },
  event("complete"),
);
detail = await reader.getItem(complete.itemId);
let thread = detail.revision.structured.x_thread;
check(
  thread.complete &&
    thread.posts.map((row) => row.id).join(",") ===
      posts.map((row) => row.id).join(","),
  "Full collection sorts by reply edges and marks the complete chain",
);
check(
  detail.revision.id !== initialVersion &&
    detail.revisions.some((row) => row.id === initialVersion),
  "Updated threads retain earlier parsed versions",
);
check(
  thread.posts[1].assets[0].asset_id === imageAssets[0].asset_id &&
    thread.posts[3].assets[0].role === "video",
  "Image and video belong to their original posts",
);
check(
  thread.posts[2].quote.author.handle === "another_reader",
  "Quoted authors remain distinct from the author's own chain",
);
check(
  detail.published_at === "2026-10-29T01:10:11+00:00",
  "Archive publication date comes from the first post and retains seconds",
);
const replay = await writer.saveThread(
  {
    ...common,
    posts: [posts[3], posts[1], posts[0], posts[2]],
    complete: true,
  },
  event("complete"),
);
check(
  replay.replayed && replay.itemId === complete.itemId,
  "Identical collection event replays the original receipt",
);
await assert.rejects(
  outsider.getItem(complete.itemId),
  (error) => error.status === 404,
);
check(true, "Another owner cannot read the thread");
await assert.rejects(
  writer.getItem(complete.itemId),
  (error) => error.status === 403,
);
check(
  true,
  "Ingest-only keys do not gain article reading or sharing permission",
);
const publication = await session(
  `/items/${complete.itemId}/publication`,
  "PUT",
  { enabled: true, listed: false },
);
const shareToken = publication.url.split("/").pop();
let shared = await (
  await fetch(`${origin}/api/v1/public/shares/${shareToken}`)
).json();
check(
  shared.x_thread.posts.length === 4 &&
    !JSON.stringify(shared).includes("PRIVATE_"),
  "Public thread projection includes all four posts and excludes private notes or raw records",
);
const reference = await session(`/items/${complete.itemId}/llm-links`, "POST", {
  expires_hours: 3,
});
let markdown = await (await fetch(reference.url)).text();
check(
  posts.every((post) =>
    markdown.includes(
      post.text?.split("\n")[0] || post.markdown?.split("\n")[0],
    ),
  ) && !markdown.includes("PRIVATE_"),
  "Copy for LLM includes the whole thread with its quote and no private data",
);
check(
  markdown.includes("https://x.com/i/status/" + id(3)) &&
    markdown.includes("2026-10-29 09:16:17"),
  "LLM reference preserves individual source links and Shanghai timestamps",
);
const fifth = {
  id: id(4),
  url: url(4),
  replyToId: id(3),
  publishedAt: "2026-10-29T09:18:19+08:00",
  text: "补充：从目录直接跳到某一条，就不用在长串文里反复滚动寻找。",
};
await writer.saveThread(
  { ...common, posts: [fifth], complete: false },
  event("fifth"),
);
detail = await reader.getItem(complete.itemId);
shared = await (
  await fetch(`${origin}/api/v1/public/shares/${shareToken}`)
).json();
markdown = await (await fetch(reference.url)).text();
check(
  detail.revision.structured.x_thread.posts.length === 5 &&
    shared.x_thread.posts.length === 4 &&
    !markdown.includes(fifth.text),
  "Public and temporary reference snapshots stay fixed while the private thread grows",
);
await writer.saveText(
  "首帖补充了新的文字。",
  { title: "机器人新标题", url: url(0), platform: "x", externalId: id(0) },
  event("single-root-update"),
);
detail = await reader.getItem(complete.itemId);
check(
  detail.revision.structured.x_thread.posts.length === 5 &&
    detail.revision.structured.x_thread.posts[0].markdown ===
      "首帖补充了新的文字。",
  "A later root-only capture updates its post while preserving the rest of the thread",
);
posts[3].files = [];
posts[3].assets = thread.posts[3].assets;
await writer.saveThread(
  { ...common, posts: [...posts, fifth], complete: true },
  event("restore-complete"),
);
detail = await reader.getItem(complete.itemId);
const stableVersion = detail.revision.id;
await writer.saveThread(
  { ...common, posts: [...posts, fifth], complete: true },
  event("same-data-new-event"),
);
check(
  (await reader.getItem(complete.itemId)).revision.id === stableVersion,
  "Unchanged normalized thread content does not create another parsed version",
);
await session(`/items/${complete.itemId}/publication`, "PUT", {
  enabled: true,
  listed: false,
  refresh: true,
});
shared = await (
  await fetch(`${origin}/api/v1/public/shares/${shareToken}`)
).json();
check(
  shared.x_thread.posts.length === 5,
  "Explicit refresh publishes the updated thread snapshot",
);
for (const [label, changes] of [
  [
    "Foreign author comments cannot be silently merged",
    {
      posts: [
        posts[0],
        { ...posts[2], author: { handle: "unrelated_author" } },
      ],
    },
  ],
  [
    "Cyclic reply relations are rejected",
    {
      posts: [
        posts[0],
        { id: id(1), text: "A", replyToId: id(2) },
        { id: id(2), text: "B", replyToId: id(1) },
      ],
    },
  ],
  [
    "Conflicting copies of a post are rejected",
    { posts: [posts[0], { ...posts[0], text: "conflicting body" }] },
  ],
  [
    "An incorrect source URL is rejected",
    { posts: [{ ...posts[0], url: url(99) }] },
  ],
]) {
  await assert.rejects(
    writer.saveThread({ ...common, ...changes }, event(label)),
    (error) => error.status === 422,
  );
  check(true, label);
}
await assert.rejects(
  writer.saveThread(
    {
      ...common,
      posts: [
        {
          ...posts[0],
          assets: [{ asset_id: seed.foreign_asset_id, role: "image" }],
        },
      ],
    },
    event("foreign-asset"),
  ),
  (error) => error.status === 404,
);
check(true, "A thread cannot attach another owner's media");
check(
  (await reader.getItem(complete.itemId)).revision.id === stableVersion,
  "Rejected captures leave the active archive version intact",
);
const partial = await writer.saveThread(
  {
    rootId: id(100),
    author,
    title: "尚未收全的串文",
    complete: true,
    posts: [
      {
        id: id(101),
        replyToId: id(100),
        text: "这一条已经收录，首帖暂时无法取得。",
      },
      {
        id: id(102),
        replyToId: id(101),
        status: "unavailable",
        reason: "原帖暂时无法读取",
      },
    ],
  },
  event("partial"),
);
const partialDetail = await reader.getItem(partial.itemId);
check(
  !partialDetail.revision.structured.x_thread.complete &&
    partialDetail.revision.structured.x_thread.posts[0].status ===
      "unavailable",
  "Missing root or unavailable posts override a caller's complete flag",
);
await session(`/items/${complete.itemId}/llm-links/${reference.id}`, "DELETE");
check(
  (await fetch(reference.url)).status === 404,
  "Revoking a whole-thread LLM reference takes effect immediately",
);
const result = {
  passed: checks,
  item_id: complete.itemId,
  partial_item_id: partial.itemId,
  share_url: publication.url,
  share_token: shareToken,
  current_version: stableVersion,
};
await writeFile(seed.result_path, JSON.stringify(result, null, 2));
console.log(`${checks} live thread checks passed.`);
