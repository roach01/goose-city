import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DataCenter } from '../dist/index.js';

const root = new URL('../../../', import.meta.url);
const reportUrl = new URL('.local/sdk-live-verification.json', root);
const checks = [];
const items = [];
const persist = async () => writeFile(reportUrl, JSON.stringify({ baseUrl: client.apiUrl, checks, createdItems: items, passed: checks.length }, null, 2), { mode: 0o600 });
const check = async (condition, label) => { assert.ok(condition, label); checks.push(label); console.log('PASS', label); await persist(); };
const directory = await mkdtemp(join(tmpdir(), 'datacenter-sdk-live-'));
const client = DataCenter.fromEnv({ stateDir: join(directory, 'state'), pollIntervalMs: 100 });
const run = randomUUID();
try {
  await check((await client.health()).status === 'ready', 'SDK reaches real database and object storage');
  const metadata = { title: `SDK 验证 ${run}`, platform: 'sdk-verification', tags: ['SDK验证'], publishedAt: '2024-01-02' };
  const options = { idempotencyKey: `sdk:${run}:note`, waitForProcessing: true, pollIntervalMs: 200 };
  const receipt = await client.saveText('# Node SDK\n\n真实服务中的中文归档。', metadata, options);
  items.push(receipt.itemId); await persist();
  const replay = await client.saveText('# Node SDK\n\n真实服务中的中文归档。', metadata, options);
  await check(replay.replayed && replay.ingestionId === receipt.ingestionId, 'Repeated Bot event returns the same persisted receipt');
  const detail = await client.getItem(receipt.itemId);
  await check(detail.title === metadata.title && detail.published_precision === 'day' && detail.revision.markdown.includes('中文归档'), 'SDK preserves Markdown, Unicode and date-only precision');
  await client.addRevision(receipt.itemId, { markdown: '# 第二版\n\n追加解析', parser: { name: 'sdk-verification', version: '2' } });
  await check((await client.getItem(receipt.itemId)).revision.markdown.includes('追加解析'), 'SDK appends parser revisions');
  const list = await client.listItems({ platform: 'sdk-verification', q: run, limit: 5 });
  await check(list.items.some((item) => item.id === receipt.itemId), 'SDK read methods use the real permission and search path');
  const content = randomBytes(10 * 1024 ** 2 + 127);
  const file = join(directory, '原始文件.bin');
  await writeFile(file, content);
  const controller = new AbortController();
  let interrupted;
  try {
    await client.uploadFile(file, { signal: controller.signal, onProgress: (progress) => { if (progress.phase === 'uploading') controller.abort(); } });
  } catch (error) { interrupted = error; }
  assert.equal(interrupted?.code, 'ABORTED');
  const partial = await client.getUpload(interrupted.uploadId);
  await check(partial.parts.length === 1 && partial.state === 'uploading', 'Real multipart upload pauses after one durable chunk');
  const restarted = DataCenter.fromEnv({ stateDir: join(directory, 'state') });
  const asset = await restarted.uploadFile(file, { pollIntervalMs: 200 });
  const sha = createHash('sha256').update(content).digest('hex');
  await check(asset.sha256 === sha && asset.size === content.length, 'A new SDK instance resumes and verifies the complete original');
  const response = await fetch(new URL(asset.url, client.appUrl), { headers: { Authorization: `Bearer ${process.env.DATACENTER_API_KEY}` } });
  assert.equal(response.status, 200);
  await check(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex') === sha, 'Uploaded original reads back byte-for-byte');
  const fileReceipt = await client.save({ title: `SDK 文件 ${run}`, kind: 'file', platform: 'sdk-verification', assets: [{ asset_id: asset.id, role: 'original' }] }, { idempotencyKey: `sdk:${run}:file`, waitForProcessing: true, pollIntervalMs: 200 });
  items.push(fileReceipt.itemId); await persist();
  await check((await client.getItem(fileReceipt.itemId)).assets[0].sha256 === sha, 'SDK attaches uploaded originals to a real archive item');
  console.log(`Verified ${checks.length} live SDK checks`);
} finally {
  await persist();
  await rm(directory, { recursive: true, force: true });
}
