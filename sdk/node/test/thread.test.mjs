import test from "node:test";
import assert from "node:assert/strict";
import { DataCenter, DataCenterError } from "../dist/index.js";

const seed = () => ({
  rootId: "2113525221374488901",
  author: { id: "900", handle: "goose", name: "小鹅" },
  posts: [
    {
      id: "2113525221374488901",
      text: "第一条：把有价值的内容整理起来。",
      publishedAt: "2026-10-29T09:10:11+08:00",
    },
    {
      id: "2113525221374488902",
      replyToId: "2113525221374488901",
      markdown: "第二条：**保留原始内容**。",
    },
  ],
});
const receipt = {
  ingestion_id: "capture",
  item_id: "thread",
  state: "stored",
  replayed: false,
};
function clientFor(onPayload) {
  return new DataCenter({
    apiKey: "test-thread-secret",
    baseUrl: "https://archive.example",
    retries: 0,
    fetch: async (url, init) => {
      assert.equal(url, "https://archive.example/api/v1/ingestions");
      onPayload(JSON.parse(init.body), init);
      return new Response(JSON.stringify(receipt), { status: 202 });
    },
  });
}

test("thread SDK preserves 64-bit IDs, reply edges and known timestamps", async () => {
  let payload;
  const client = clientFor((value) => (payload = value));
  const result = await client.saveThread(
    { ...seed(), complete: true, tags: ["知识管理"] },
    { idempotencyKey: "message:thread-1" },
  );
  const thread = payload.parsed.structured.x_thread;
  assert.equal(thread.root_id, seed().rootId);
  assert.equal(thread.posts[1].reply_to_id, seed().rootId);
  assert.equal(thread.posts[0].published_at, "2026-10-29T09:10:11+08:00");
  assert.equal(payload.published_at, thread.posts[0].published_at);
  assert.equal(payload.source.external_id, seed().rootId);
  assert.equal(payload.kind, "article");
  assert.equal(payload.source.platform, "x");
  assert.equal(thread.complete, true);
  assert.equal(result.itemUrl, "https://archive.example/item/thread");
});

test("incomplete chains preserve a middle-post entry point", async () => {
  const client = clientFor((payload) => {
    assert.equal(payload.parsed.structured.x_thread.complete, false);
    assert.equal(
      payload.parsed.structured.x_thread.entry_id,
      "2113525221374488902",
    );
  });
  await client.saveThread({ ...seed(), entryId: "2113525221374488902" });
});

test("invalid or unsafe numeric IDs stop before transmitting or uploading", async () => {
  let calls = 0;
  const client = clientFor(() => calls++);
  client.uploadFile = async () => {
    calls++;
    throw Error("must not upload");
  };
  for (const value of [
    { ...seed(), rootId: 2113525221374488901 },
    { ...seed(), posts: [] },
    { ...seed(), posts: [{ id: "bad", files: ["local.jpg"] }] },
  ]) {
    await assert.rejects(
      client.saveThread(value),
      (error) =>
        error instanceof DataCenterError && error.code === "INVALID_INPUT",
    );
  }
  assert.equal(calls, 0);
});

test("post and quoted-post files attach correctly without remote downloads", async () => {
  let payload;
  const uploaded = [];
  const client = clientFor((value) => (payload = value));
  client.uploadFile = async (file) => {
    uploaded.push(file);
    return {
      id: "asset-" + uploaded.length,
      mime_type: String(file).endsWith("mp4") ? "video/mp4" : "image/jpeg",
    };
  };
  const input = seed();
  input.posts[0].files = ["one.jpg", "clip.mp4"];
  input.posts[1].quote = {
    id: "500",
    author: { handle: "other", name: "其他作者" },
    text: "相关参考",
    files: ["quote.jpg"],
  };
  await client.saveThread(input);
  assert.deepEqual(uploaded, ["one.jpg", "clip.mp4", "quote.jpg"]);
  const posts = payload.parsed.structured.x_thread.posts;
  assert.deepEqual(
    posts[0].assets.map((ref) => ref.asset_id),
    ["asset-1", "asset-2"],
  );
  assert.deepEqual(
    posts[1].quote.assets.map((ref) => ref.asset_id),
    ["asset-3"],
  );
  assert.equal(posts[0].assets[1].role, "video");
  assert.equal(payload.assets.length, 3);
  assert.equal(posts[1].quote.author.handle, "other");
});

test("raw provider records stay in a separate original JSON file", async () => {
  let payload;
  const uploaded = [];
  const client = clientFor((value) => (payload = value));
  client.uploadFile = async (file) => {
    uploaded.push(file);
    return { id: "raw-source", mime_type: "application/json" };
  };
  await client.saveThread({
    ...seed(),
    rawSource: { provider: "x", source: [1, 2] },
  });
  assert.equal(uploaded[0].filename, "thread-source.json");
  assert.deepEqual(JSON.parse(uploaded[0].data.toString()), {
    provider: "x",
    source: [1, 2],
  });
  assert.equal(payload.assets[0].role, "original");
  assert.equal(payload.parsed.structured.x_thread.rawSource, undefined);
});

test("raw sources containing the live API key fail without reflecting it", async () => {
  let calls = 0;
  const client = clientFor(() => calls++);
  await assert.rejects(
    client.saveThread({
      ...seed(),
      rawSource: { token: "test-thread-secret" },
    }),
    (error) =>
      error.code === "INVALID_INPUT" &&
      !error.message.includes("test-thread-secret"),
  );
  assert.equal(calls, 0);
});

test("a cancelled thread request does not transmit an ingestion", async () => {
  let calls = 0;
  const client = clientFor(() => calls++);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    client.saveThread(seed(), { signal: controller.signal }),
  );
  assert.equal(calls, 0);
});
