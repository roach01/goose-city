import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DataCenter, normalizeTags } from "../dist/index.js";

const data = JSON.parse(await readFile(process.argv[2], "utf8"));
const client = new DataCenter({
  baseUrl: data.base_url,
  apiKey: data.ingest_key,
  retries: 0,
});
const reader = new DataCenter({
  baseUrl: data.base_url,
  apiKey: data.read_key,
  retries: 0,
});
const other = new DataCenter({
  baseUrl: data.base_url,
  apiKey: data.other_key,
  retries: 0,
});
let count = 0;
function check(value, label) {
  assert.ok(value, label);
  console.log("PASS " + label);
  count++;
}
const vocabulary = await client.getTagVocabulary();
check(
  vocabulary.items.some((tag) => tag.name === "AI"),
  "Ingest-only SDK key reads existing tag names",
);
check(
  vocabulary.items.every(
    (tag) => Object.keys(tag).sort().join(",") === "count,name",
  ),
  "Vocabulary never returns article IDs, text, notes or account data",
);
check(
  vocabulary.policy.basis.join(",") === "title,content" &&
    vocabulary.policy.allow_new_tags &&
    vocabulary.policy.max_tags === 6,
  "Policy requires title plus content, reuses existing tags and permits new topics",
);
check(
  !vocabulary.policy.media.allow_image_batches &&
    vocabulary.policy.media.max_video_seconds === 60 &&
    vocabulary.policy.media.unknown_duration === "skip",
  "Policy forbids batches and long or unknown-duration video analysis",
);
check(
  !JSON.stringify(vocabulary).includes("PRIVATE_"),
  "Vocabulary excludes foreign and trashed content",
);
const first = await client.getTagVocabulary({ limit: 1 });
check(
  first.items.length === 1 && first.next_offset === 1,
  "Vocabulary offers bounded pagination instead of dumping the whole archive",
);
const second = await client.getTagVocabulary({
  limit: 1,
  offset: first.next_offset,
});
check(
  first.items[0].name !== second.items[0].name,
  "Stable pagination returns another canonical tag",
);
check(
  (await reader.getTagVocabulary()).total === vocabulary.total,
  "Read-only keys can consult the same vocabulary",
);
check(
  (await other.getTagVocabulary()).items.every(
    (tag) => tag.name === "PRIVATE_OTHER_TAG",
  ),
  "Vocabulary always remains scoped to its owner",
);
const tags = normalizeTags(["＃ai", "设计", "PPT"], vocabulary.items);
check(
  tags.join(",") === "AI,设计,PPT",
  "SDK reuses stored names and retains a new content-backed topic",
);
const receipt = await client.saveText(
  "标题讨论 AI 制作 PPT 的工作流。正文说明如何整理设计需求、生成页面，并校验可编辑交付。",
  { title: "AI 制作 PPT 的设计工作流", tags, platform: "sdk-tagging-fixture" },
  { idempotencyKey: data.event_id },
);
check(
  (await client.getTagVocabulary({ q: "PPT" })).items.some(
    (tag) => tag.name === "PPT" && tag.count === 1,
  ),
  "New tags are accepted and become available to the next collection",
);
check(
  (await reader.getItem(receipt.itemId)).tags.join(",") === tags.join(","),
  "Stored tags match the prepared title-and-content candidates",
);
let blocked = false;
try {
  await client.getItem(receipt.itemId);
} catch (error) {
  blocked = error.status === 403;
}
check(
  blocked,
  "Vocabulary permission does not grant a write-only bot access to article bodies",
);
console.log(`${count} live SDK tagging checks passed.`);
