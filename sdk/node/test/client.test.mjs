import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DataCenter, DataCenterError } from "../dist/index.js";

const token = "unit-test-key";
const reply = (value, status = 200, headers = {}) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
const receipt = {
  ingestion_id: "capture",
  item_id: "item",
  state: "stored",
  replayed: false,
};

test("ESM and CommonJS both expose the typed client", () => {
  const require = createRequire(import.meta.url);
  assert.equal(typeof require("../dist/index.cjs").DataCenter, "function");
  assert.equal(typeof DataCenter, "function");
});

test("an origin and a full API URL normalize to the same endpoint", () => {
  const root = new DataCenter({
    apiKey: token,
    baseUrl: "https://archive.example/",
  });
  const full = new DataCenter({
    apiKey: token,
    baseUrl: "https://archive.example/api/v1/",
  });
  assert.equal(root.apiUrl, "https://archive.example/api/v1");
  assert.equal(root.apiUrl, full.apiUrl);
});

test("save preserves URL query parameters, Unicode source and date precision", async () => {
  let payload;
  const client = new DataCenter({
    apiKey: token,
    baseUrl: "https://archive.example/api/v1/",
    fetch: async (url, init) => {
      assert.equal(url, "https://archive.example/api/v1/ingestions");
      assert.equal(init.headers.get("Authorization"), `Bearer ${token}`);
      assert.equal(init.redirect, "error");
      assert.equal(init.headers.get("Idempotency-Key"), "message:42");
      payload = JSON.parse(init.body);
      return reply(receipt, 202);
    },
  });
  const result = await client.save(
    {
      url: "https://mp.weixin.qq.com/s?id=一&scene=1",
      title: "中文文章",
      author: "作者",
      markdown: "# 原文",
      rawText: "原始页面",
      publishedAt: "2026-10-28",
      tags: ["知识"],
    },
    { idempotencyKey: "message:42" },
  );
  assert.equal(payload.source.platform, "wechat");
  assert.equal(payload.source.url, "https://mp.weixin.qq.com/s?id=一&scene=1");
  assert.equal(payload.published_at, "2026-10-28");
  assert.equal(payload.raw_text, "原始页面");
  assert.equal(payload.kind, "article");
  assert.equal(result.itemUrl, "https://archive.example/item/item");
});

test("lost ingestion response retries the identical body and idempotency key", async () => {
  const sent = [];
  const client = new DataCenter({
    apiKey: token,
    retryDelayMs: 0,
    fetch: async (_url, init) => {
      sent.push({ key: init.headers.get("Idempotency-Key"), body: init.body });
      if (sent.length === 1)
        throw new TypeError("connection reset after commit");
      return reply({ ...receipt, replayed: true }, 202);
    },
  });
  const result = await client.saveText("可追溯的文字");
  assert.equal(result.replayed, true);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1]);
  assert.ok(sent[0].key.length > 20);
});

test("429 retries, while authorization, validation and idempotency conflict do not", async () => {
  for (const status of [401, 403, 409, 422]) {
    let count = 0;
    const client = new DataCenter({
      apiKey: token,
      retryDelayMs: 0,
      fetch: async () => {
        count++;
        return reply({ detail: "rejected" }, status);
      },
    });
    await assert.rejects(
      client.saveText("test", {}, { idempotencyKey: "fixed" }),
      (error) =>
        error instanceof DataCenterError &&
        error.status === status &&
        error.idempotencyKey === "fixed",
    );
    assert.equal(count, 1);
  }
  let count = 0;
  const client = new DataCenter({
    apiKey: token,
    retryDelayMs: 0,
    fetch: async () =>
      ++count === 1
        ? reply({}, 429, { "Retry-After": "0" })
        : reply(receipt, 202),
  });
  await client.saveText("test");
  assert.equal(count, 2);
});

test("errors redact a reflected Key, and client JSON never exposes it", async () => {
  const client = new DataCenter({
    apiKey: token,
    fetch: async () => reply({ detail: `bad ${token}`, echo: token }, 422),
  });
  await assert.rejects(
    client.saveText("test"),
    (error) =>
      !error.message.includes(token) && !JSON.stringify(error).includes(token),
  );
  assert.ok(!JSON.stringify(client).includes(token));
});

test("creating a new upload is not retried after an unknown network result", async () => {
  let count = 0;
  const client = new DataCenter({
    apiKey: token,
    retries: 5,
    retryDelayMs: 0,
    fetch: async () => {
      count++;
      throw new TypeError("response lost");
    },
  });
  await assert.rejects(
    client.uploadFile({ filename: "x.bin", data: new Uint8Array([1, 2]) }),
    (error) => error.code === "NETWORK_ERROR",
  );
  assert.equal(count, 1);
});

test("already aborted calls do not transmit a request", async () => {
  let count = 0;
  const client = new DataCenter({
    apiKey: token,
    fetch: async () => {
      count++;
      return reply(receipt, 202);
    },
  });
  const controller = new AbortController();
  controller.abort(new Error("cancelled"));
  await assert.rejects(
    client.saveText("test", {}, { signal: controller.signal }),
    /cancelled/,
  );
  assert.equal(count, 0);
});

test("file upload resumes after process restart, skips accepted chunks, checks SHA-256", async () => {
  const directory = await mkdtemp(join(tmpdir(), "datacenter-sdk-"));
  const content = Buffer.from("分块上传与恢复");
  const filename = "中文资料.bin";
  const source = join(directory, filename);
  const stateDir = join(directory, "state");
  await writeFile(source, content);
  const sha = createHash("sha256").update(content).digest("hex");
  const parts = new Map();
  const putCounts = new Map();
  let creates = 0;
  let completed = false;
  const asset = {
    id: "asset",
    filename,
    size: content.length,
    mime_type: "application/octet-stream",
    sha256: sha,
  };
  const status = () => ({
    id: "upload",
    filename,
    size: content.length,
    part_size: 7,
    parts: [...parts].map(([number, bytes]) => ({
      number,
      size: bytes.length,
      etag: String(number),
    })),
    state: completed ? "completed" : "uploading",
    asset: completed ? asset : null,
    error: null,
  });
  const fetch = async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/api/v1/uploads" && init.method === "POST") {
      creates++;
      assert.equal(JSON.parse(init.body).sha256, sha);
      return reply({ id: "upload", part_size: 7 }, 201);
    }
    if (path.endsWith("/complete")) {
      assert.deepEqual(
        Buffer.concat(
          [...parts].sort(([a], [b]) => a - b).map(([, bytes]) => bytes),
        ),
        content,
      );
      completed = true;
      return reply({ id: "upload", state: "finalizing" }, 202);
    }
    if (path.includes("/parts/")) {
      const number = Number(path.split("/").at(-1));
      putCounts.set(number, (putCounts.get(number) || 0) + 1);
      parts.set(number, Buffer.from(init.body));
      return reply({ number, etag: String(number) });
    }
    return reply(status());
  };
  try {
    const controller = new AbortController();
    const first = new DataCenter({ apiKey: token, stateDir, fetch });
    await assert.rejects(
      first.uploadFile(source, {
        signal: controller.signal,
        onProgress: (event) => {
          if (event.phase === "uploading") controller.abort();
        },
      }),
      (error) => error.code === "ABORTED" && error.uploadId === "upload",
    );
    const checkpointName = (await readdir(stateDir))[0];
    const checkpoint = join(stateDir, checkpointName);
    assert.equal((await stat(checkpoint)).mode & 0o777, 0o600);
    assert.ok(!(await readFile(checkpoint, "utf8")).includes(token));
    const second = new DataCenter({ apiKey: token, stateDir, fetch });
    const result = await second.uploadFile(source, { pollIntervalMs: 1 });
    assert.equal(result.sha256, sha);
    assert.equal(creates, 1);
    assert.equal(putCounts.get(1), 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("server hash mismatch stops before a file can be archived", async () => {
  const client = new DataCenter({
    apiKey: token,
    fetch: async (url, init) => {
      if (url.endsWith("/uploads"))
        return reply({ id: "bad", part_size: 8 }, 201);
      if (init.method === "PUT") return reply({ number: 1 });
      if (url.endsWith("/complete")) return reply({}, 202);
      return reply({
        id: "bad",
        filename: "file.txt",
        size: 2,
        part_size: 8,
        parts: [],
        state: "completed",
        asset: { size: 2, sha256: "0".repeat(64) },
      });
    },
  });
  await assert.rejects(
    client.uploadFile({ filename: "file.txt", data: new Uint8Array([1, 2]) }),
    (error) => error.code === "INTEGRITY_ERROR",
  );
});

test("polling distinguishes stored, link-only and failed processing", async () => {
  let count = 0;
  const client = new DataCenter({
    apiKey: token,
    fetch: async () =>
      reply({
        ...receipt,
        processing_state: ++count === 1 ? "processing" : "link_only",
      }),
  });
  const result = await client.waitFor("capture", { pollIntervalMs: 1 });
  assert.equal(result.processingState, "link_only");
  const failed = new DataCenter({
    apiKey: token,
    fetch: async () =>
      reply({ ...receipt, processing_state: "needs_attention" }),
  });
  await assert.rejects(
    failed.waitFor("capture"),
    (error) => error.code === "PROCESSING_FAILED" && error.itemId === "item",
  );
});
