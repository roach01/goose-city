import test from "node:test";
import assert from "node:assert/strict";
import {
  locateExcerpt,
  normalizedText,
} from "../frontend/src/excerpt-anchor.ts";

test("old excerpts survive Markdown whitespace and Unicode without changing their stored text", () => {
  const raw = "开头\n\n留下 🪿 原文\u00a0与\n  想法。\n结尾";
  const found = locateExcerpt(raw, "留下 🪿 原文 与 想法。");
  assert.equal(
    raw.slice(found.start, found.end),
    "留下 🪿 原文\u00a0与\n  想法。",
  );
});

test("duplicates are disambiguated by surrounding text, never by first occurrence", () => {
  const raw = "开头 A 同样的一句话 尾声。开头 B 同样的一句话 下一段。";
  assert.equal(locateExcerpt(raw, "同样的一句话"), null);
  const locator = {
    selector: [
      {
        type: "TextQuoteSelector",
        exact: "同样的一句话",
        prefix: "开头 B ",
        suffix: " 下一段。",
      },
    ],
  };
  const found = locateExcerpt(raw, "同样的一句话", locator);
  assert.equal(found.start, raw.lastIndexOf("同样的一句话"));
  assert.equal(locateExcerpt(raw, "已经删除的句子", locator), null);
});

test("position selectors are trusted only for the matching revision and matching quote", () => {
  const raw = "同样文字 同样文字";
  const locator = {
    normalization: "whitespace-v1",
    unit: "utf16",
    selector: [{ type: "TextPositionSelector", start: 5, end: 9 }],
  };
  assert.deepEqual(locateExcerpt(raw, "同样文字", locator, true), {
    start: 5,
    end: 9,
  });
  assert.equal(locateExcerpt(raw, "同样文字", locator, false), null);
  assert.equal(
    locateExcerpt(
      raw,
      "同样文字",
      {
        ...locator,
        selector: [{ type: "TextPositionSelector", start: 1, end: 5 }],
      },
      true,
    ),
    null,
  );
});

test("whitespace normalization retains exact UTF-16 source offsets", () => {
  const normalized = normalizedText("  鹅\n\n城 🪿  ");
  assert.equal(normalized.text, "鹅 城 🪿");
  assert.equal(normalized.starts[0], 2);
  assert.equal(normalized.ends.at(-1), 9);
  assert.equal(locateExcerpt("正文", ""), null);
});

test("unchanged archive revisions still validate context after a reading-format change", () => {
  const raw = "不同开头 同样文字 不同结尾。原有开头 同样文字 原有结尾。";
  const locator = {
    normalization: "whitespace-v1",
    unit: "utf16",
    selector: [
      { type: "TextPositionSelector", start: 5, end: 9 },
      {
        type: "TextQuoteSelector",
        exact: "同样文字",
        prefix: "原有开头 ",
        suffix: " 原有结尾。",
      },
    ],
  };
  assert.equal(
    locateExcerpt(raw, "同样文字", locator, true).start,
    raw.lastIndexOf("同样文字"),
  );
});
