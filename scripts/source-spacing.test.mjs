import test from "node:test";
import assert from "node:assert/strict";
import { remark } from "../frontend/node_modules/remark/index.js";
import remarkRehype from "../frontend/node_modules/remark-rehype/index.js";
import { remarkSourceSpacing } from "../frontend/src/source-spacing.ts";
import { readingMarkdown } from "../frontend/src/reading.ts";

test("source blank paragraphs survive Markdown and become inert empty elements", () => {
  const source = "第一段\n\n<!-- goose:empty-paragraph -->\n\n第二段";
  const pipeline = remark().use(remarkSourceSpacing).use(remarkRehype);
  const tree = pipeline.runSync(
    pipeline.parse(readingMarkdown(source, "标题")),
  );
  const paragraphs = tree.children.filter(
    (node) => node.type === "element" && node.tagName === "p",
  );
  assert.equal(paragraphs.length, 3);
  assert.equal(paragraphs[1].properties["data-source-empty"], true);
  assert.equal(paragraphs[1].children.length, 0);
});

test("spacing markers inside code stay literal and arbitrary HTML stays disabled", () => {
  const pipeline = remark().use(remarkSourceSpacing);
  const source =
    "```html\n<!-- goose:empty-paragraph -->\n```\n\n<script>alert(1)</script>";
  const tree = pipeline.runSync(pipeline.parse(source));
  assert.equal(tree.children[0].type, "code");
  assert.equal(tree.children[0].value, "<!-- goose:empty-paragraph -->");
  assert.equal(tree.children[1].type, "html");
  assert.equal(tree.children[1].value, "<script>alert(1)</script>");
});
