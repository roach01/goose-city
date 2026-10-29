import test from "node:test";
import assert from "node:assert/strict";
import { remark } from "../frontend/node_modules/remark/index.js";
import { asThread, threadOutline } from "../frontend/src/thread.ts";
import { remarkOutlineAnchors } from "../frontend/src/outline.ts";

const thread = {
  version: 1,
  root_id: "100",
  complete: false,
  missing_ids: ["200"],
  unlinked_ids: [],
  posts: [
    {
      id: "100",
      url: "https://x.com/i/status/100",
      author: { name: "小鹅", handle: "goose" },
      text: "第一条原文",
      markdown: "",
      status: "available",
      assets: [],
    },
    {
      id: "200",
      url: "https://x.com/i/status/200",
      author: { name: "小鹅", handle: "goose" },
      text: "",
      markdown: "",
      status: "unavailable",
      reason: "这一条暂未读取",
      assets: [],
    },
    {
      id: "300",
      url: "https://x.com/i/status/300",
      author: { name: "小鹅", handle: "goose" },
      text: "",
      markdown: "## 第三条原文\n\n保留 **强调** 与正文。",
      status: "available",
      assets: [],
    },
  ],
};
test("thread navigation uses real excerpts and stable tweet anchors", () => {
  assert.equal(asThread(thread), thread);
  const entries = threadOutline(thread);
  assert.deepEqual(
    entries.map((row) => row.id),
    ["post-100", "post-200", "post-300"],
  );
  assert.equal(entries[0].text, "第一条原文");
  assert.equal(entries[1].text, "这一条暂未读取");
  assert.equal(entries[2].text, "第三条原文");
});
test("malformed structured data falls back to normal reading", () => {
  for (const value of [
    null,
    {},
    { version: 2, posts: [] },
    { ...thread, posts: [{ id: "100" }] },
    { ...thread, posts: [{ ...thread.posts[0], quote: { id: "1" } }] },
  ])
    assert.equal(asThread(value), null);
});
test("repeated headings in different posts have distinct anchors", () => {
  const ids = ["100", "200"].map((id) => {
    const processor = remark().use(remarkOutlineAnchors, {
      prefix: `post-${id}-`,
    });
    const tree = processor.runSync(processor.parse("## 重复标题\n\n正文。"));
    return tree.children[0].data.hProperties.id;
  });
  assert.deepEqual(ids, ["post-100-h-重复标题", "post-200-h-重复标题"]);
});
