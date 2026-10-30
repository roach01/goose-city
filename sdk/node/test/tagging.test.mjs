import test from "node:test";
import assert from "node:assert/strict";
import {
  DataCenter,
  normalizeTags,
  planTaggingMedia,
  prepareTopicTags,
} from "../dist/index.js";

test("vocabulary API is typed, read-only, scoped and URL-encoded", async () => {
  const client = new DataCenter({
    apiKey: "test-ingest-key",
    baseUrl: "https://archive.example",
    fetch: async (url, init) => {
      assert.equal(
        url,
        "https://archive.example/api/v1/tag-vocabulary?q=AI+%26+PPT&limit=20&offset=40",
      );
      assert.equal(init.headers.get("Authorization"), "Bearer test-ingest-key");
      assert.ok(!init.method || init.method === "GET");
      return new Response(
        JSON.stringify({
          items: [{ name: "AI", count: 7 }],
          total: 41,
          next_offset: null,
          policy: { basis: ["title", "content"], allow_new_tags: true },
        }),
        { headers: { "Content-Type": "application/json" } },
      );
    },
  });
  const result = await client.getTagVocabulary({
    q: "AI & PPT",
    limit: 20,
    offset: 40,
  });
  assert.equal(result.items[0].name, "AI");
  assert.equal(result.policy.allow_new_tags, true);
});
test("cosmetic variants reuse the most-used stored spelling while new topics remain allowed", () => {
  const existing = [
    { name: "AI", count: 10 },
    { name: "ai", count: 1 },
    { name: "AI 编程", count: 5 },
  ];
  assert.deepEqual(
    normalizeTags(["＃ＡＩ", " ai ", "AI编程", "AI 绘画"], existing),
    ["AI", "AI 编程", "AI 绘画"],
  );
  assert.deepEqual(normalizeTags([], existing), []);
  assert.throws(() => normalizeTags([""]), /标签/);
  assert.throws(
    () => normalizeTags(["a", "b", "c", "d", "e", "f", "g"]),
    /最多 6/,
  );
});
test("topic preparation rejects collector metadata and requires actual body text", () => {
  const input = {
    candidates: [
      "bookmark",
      "x",
      "oh_Roach",
      "@fanxing321",
      "沟通表达",
      "语用学",
    ],
    content: "严格遵守格赖斯语用准则进行高效沟通。",
    platform: "x",
    author: "FanXing (@fanxing321)",
  };
  assert.deepEqual(prepareTopicTags(input), {
    policyVersion: 2,
    tags: ["沟通表达", "语用学"],
    ignored: ["bookmark", "x", "oh_Roach", "@fanxing321"],
  });
  assert.deepEqual(
    prepareTopicTags({
      ...input,
      content: "![图片](asset://abc) https://example.com",
    }).tags,
    [],
  );
});
test("prepareTags consults the current vocabulary without uploading or changing an event", async () => {
  let calls = 0;
  const client = new DataCenter({
    apiKey: "test-key",
    baseUrl: "https://archive.example",
    fetch: async (url, init) => {
      calls++;
      assert.equal(
        url,
        "https://archive.example/api/v1/tag-vocabulary?limit=200",
      );
      assert.ok(!init.method || init.method === "GET");
      return new Response(
        JSON.stringify({ items: [{ name: "AI 编程", count: 8 }] }),
        { headers: { "Content-Type": "application/json" } },
      );
    },
  });
  const result = await client.prepareTags({
    candidates: ["bookmark", "AI编程"],
    content: "利用人工智能辅助编程并提升开发效率。",
  });
  assert.deepEqual(result.tags, ["AI 编程"]);
  assert.deepEqual(result.ignored, ["bookmark"]);
  assert.equal(calls, 1);
});
test("sufficient text never triggers media review", () => {
  assert.equal(
    planTaggingMedia({
      hasUsefulText: true,
      imageCount: 1,
      video: { durationSeconds: 20 },
    }).mode,
    "text",
  );
});
test("multiple images are forbidden even if the accompanying video is short", () => {
  const plan = planTaggingMedia({
    hasUsefulText: false,
    imageCount: 2,
    video: { durationSeconds: 10 },
  });
  assert.equal(plan.mode, "text");
  assert.equal(plan.reason, "image_batch_forbidden");
  assert.equal(plan.maxImages, 0);
});
test("long and unknown-duration videos cannot trigger vision or transcription", () => {
  for (const seconds of [61, 600, undefined, null, NaN, Infinity, -1]) {
    const plan = planTaggingMedia({
      hasUsefulText: false,
      imageCount: 1,
      video: { durationSeconds: seconds },
    });
    assert.equal(plan.mode, "text");
    assert.equal(plan.maxImages, 0);
    assert.equal(plan.maxVideoFrames, 0);
  }
});
test("only necessary single images and at most two short-video frames are permitted", () => {
  assert.deepEqual(planTaggingMedia({ hasUsefulText: false, imageCount: 1 }), {
    mode: "single_image",
    maxImages: 1,
    maxVideoFrames: 0,
    maxImageEdge: 768,
    reason: "single_image_needed",
  });
  const short = planTaggingMedia({
    hasUsefulText: false,
    video: { durationSeconds: 60 },
  });
  assert.equal(short.mode, "short_video_frames");
  assert.equal(short.maxVideoFrames, 2);
  assert.equal(planTaggingMedia({ hasUsefulText: false }).mode, "text");
});
