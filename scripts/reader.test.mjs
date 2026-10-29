import test from "node:test";
import assert from "node:assert/strict";
import { getOutline, getPlainOutline } from "../frontend/src/outline.ts";
import { readingMarkdown } from "../frontend/src/reading.ts";
import {
  readableLayout,
  joinedShellCommands,
} from "../frontend/src/reading-layout.ts";

test("outline uses real Markdown headings and unique anchors, ignoring code blocks", () => {
  const entries = getOutline(
    "# Same\n\n```md\n# Fake heading\n```\n\n## **Same**\n\n###### 子章节",
  );
  assert.deepEqual(
    entries.map((v) => v.id),
    ["h-same", "h-same-1", "h-子章节"],
  );
  assert.deepEqual(
    entries.map((v) => v.level),
    [1, 2, 6],
  );
});

test("articles without headings get navigation from actual paragraph excerpts", () => {
  const one =
    "第一段原文，讨论怎样整理自己的知识、资料和灵感，让每一次回看都可以重新建立联系，并继续发现值得保留的内容。";
  const two =
    "第二段原文，说明图片和文件应该保存原件，同时提供更轻巧的展示版本，让重复访问变得更快，也保持原本的阅读比例。";
  const entries = getOutline(
    "短介绍\n\n![cover](asset://example)\n\n" + one + "\n\n" + two,
  );
  assert.deepEqual(
    entries.map((v) => v.id),
    ["p-1", "p-2"],
  );
  assert.equal(entries[0].text, Array.from(one).slice(0, 28).join("") + "…");
  assert.ok(entries.every((v) => v.kind === "paragraph"));
});

test("metadata cleanup is presentation only and does not remove real prose", () => {
  const source =
    "# 标题\n\n**公众号**：示例\n**作者**：作者\n**发布时间**：2026-10-28\n\n## 正文\n\n内容";
  assert.equal(readingMarkdown(source, "标题"), "## 正文\n\n内容");
  assert.ok(source.includes("**作者**：作者"));
  const prose =
    "# 标题\n\n作者：这是正文的一部分，并不是需要删除的元数据。\n\n下一段";
  assert.ok(readingMarkdown(prose, "标题").includes("这是正文的一部分"));
});

test("social notes hide their repeated title and linked attribution regardless of item kind", () => {
  const title = "靠做内容一辈子不用找工作的幻想清单";
  const source = `# ${title}\n\n**作者**：[山羊赚钱笔记 (@shanyanggm)](https://x.com/shanyanggm)\n**来源**：[X 帖](https://x.com/shanyanggm/status/example)\n**发布时间**：2026-10-28T07:38:41.000Z\n\n## 正文\n\n真正的文章内容。`;
  assert.equal(
    readingMarkdown(source, title + " — @shanyanggm"),
    "## 正文\n\n真正的文章内容。",
  );
  assert.ok(source.includes("**发布时间**：2026-10-28T07:38:41.000Z"));
});

test("leading attribution accepts separate paragraphs, bold punctuation and hard breaks", () => {
  const source =
    "# **标题**\n\n**作者：** [小鹅](https://example.com)  \n**来源：** X\n\n__发布时间：__ 2026-10-28\n\n保留正文。";
  assert.equal(readingMarkdown(source, "标题"), "保留正文。");
  assert.equal(
    readingMarkdown("作者：小鹅\n\n来源：X\n\n正文", "其他标题"),
    "正文",
  );
});

test("cleanup keeps mixed prose, later attribution and unrelated section titles", () => {
  const mixed = "作者：小鹅\n这句话是真正的正文。\n来源：X\n\n下一段";
  assert.equal(readingMarkdown(mixed, "标题"), mixed);
  const later = "开篇正文。\n\n作者：小鹅\n来源：X\n发布时间：2026-10-28";
  assert.equal(readingMarkdown(later, "标题"), later);
  const section = "# 概述\n\n作者：小鹅\n来源：X\n发布时间：2026-10-28\n\n内容";
  assert.equal(
    readingMarkdown(section, "概述 — 深入阅读"),
    "# 概述\n\n\n\n内容",
  );
});

test("cleanup preserves leading code indentation and fenced metadata examples", () => {
  const code = "    作者：小鹅\n    来源：X\n    发布时间：2026-10-28";
  assert.equal(readingMarkdown(code, "标题"), code);
  const fenced = "```md\n作者：小鹅\n来源：X\n发布时间：2026-10-28\n```";
  assert.equal(readingMarkdown(fenced, "标题"), fenced);
  assert.equal(
    readingMarkdown(
      "# 标题\n\n作者：小鹅\n来源：X\n\n    保留代码缩进",
      "标题",
    ),
    "    保留代码缩进",
  );
});

test("short notes and metadata-only tags do not create fictitious sections", () => {
  assert.deepEqual(
    getOutline(
      "简单的笔记。\n\n#duck #pets #print useful things for pets, clever household projects",
    ),
    [],
  );
});

test("plain-text navigation preserves literal Markdown-looking source text", () => {
  const text =
    "# 这不是要解析的标题，而是一段带有井号的原始文字。它仍然可以按原文段落导航，并保持文字原来的样子。";
  assert.equal(getPlainOutline(text)[0].id, "p-1");
  assert.equal(getPlainOutline(text)[0].kind, "paragraph");
});

test("flattened captures regain existing chapters, steps, natural paragraphs and parallel lists", () => {
  const raw =
    "## 正文\n\n前言\n第一段文字。\n第二段文字。\n目录\n\n一、准备工作\n1.1 准备材料\n把资料留存好。\n客户要求：保留原文。\n交付格式：可以编辑。\n发给 AI｜确认提示词：\n先理解，不要开始制作。\n\n二、开始制作\n2.1 先做一页\n① 上传图片\n按顺序继续。";
  const result = readableLayout(raw);
  assert.ok(result.includes("## 前言\n\n第一段文字。\n\n第二段文字。"));
  assert.ok(result.includes("## 一、准备工作\n\n### 1.1 准备材料"));
  assert.ok(
    result.includes("- **客户要求**：保留原文。\n- **交付格式**：可以编辑。"),
  );
  assert.ok(result.includes("**发给 AI｜确认提示词：**"));
  assert.ok(result.includes("#### ① 上传图片"));
  assert.ok(!result.includes("## 正文") && !result.includes("\n目录\n"));
  assert.equal(
    getOutline(result).find((value) => value.text === "1.1 准备材料").level,
    3,
  );
});

test("format recovery preserves fenced code, real lists, tables and multiline inline formatting", () => {
  const raw =
    "一、准备\n普通段落。\n\n```md\n1.1 不是标题\n原样保留\n```\n\n| 字段 | 内容 |\n| --- | --- |\n| 1 | 文字 |\n\n二、继续\n继续阅读。\n\n- 原有列表\n- 第二项\n\n**跨行\n强调**不能拆坏。";
  const result = readableLayout(raw);
  assert.ok(result.includes("```md\n1.1 不是标题\n原样保留\n```"));
  assert.ok(result.includes("| 字段 | 内容 |\n| --- | --- |\n| 1 | 文字 |"));
  assert.ok(result.includes("- 原有列表\n- 第二项"));
  assert.ok(result.includes("**跨行\n强调**不能拆坏。"));
  const alreadyMarkdown =
    "## 第一章\n\n正文正常换行\n继续正文。\n\n## 第二章\n\n下一段。";
  assert.equal(readableLayout(alreadyMarkdown), alreadyMarkdown);
});

test("captured metadata lists hide duplicates and bookkeeping while preserving resource links", () => {
  const source =
    '# 教程\n\n- 作者：小鹅\n- 帖子：https://example.com/post\n- Article：https://example.com/article\n- 发布时间：2026-10-29\n- 互动：{"likes":10}\n- 开源：https://github.com/example/repo\n- 收录请求：https://example.com/request\n\n## 正文\n\n内容';
  const result = readingMarkdown(source, "教程 — @goose");
  assert.ok(
    !result.includes("# 教程") &&
      !result.includes("作者：") &&
      !result.includes("互动：") &&
      !result.includes("收录请求"),
  );
  assert.ok(
    result.includes("https://example.com/article") &&
      result.includes("https://github.com/example/repo"),
  );
  assert.ok(source.includes('互动：{"likes":10}'));
});

test("flattened numeric chapters recover headings and prose while commands become fenced blocks", () => {
  const prose =
    "这一段解释当前步骤的目的与操作条件。为了方便核对，每一段都保留原有文字与顺序，不补写教程或执行文中的命令。";
  const source = [1, 2, 3]
    .map(
      (n) =>
        `${n}. 第 ${n} 个章节\n${prose}\n${prose}\n${prose}\ngit status\ngit config --global user.name "我的署名"`,
    )
    .join("\n");
  const result = readableLayout(source);
  assert.deepEqual(
    getOutline(result).map((v) => v.text),
    ["1. 第 1 个章节", "2. 第 2 个章节", "3. 第 3 个章节"],
  );
  assert.ok(result.includes(prose + "\n\n" + prose));
  assert.ok(
    result.includes(
      '```bash\ngit status\ngit config --global user.name "我的署名"\n```',
    ),
  );
});

test("real numbered lists, indented continuations, fenced samples and prose about Git remain intact", () => {
  const short = "1. 下载文件\n2. 打开软件\n3. 保存结果";
  assert.equal(readableLayout(short), short);
  const prose =
    "这一段是正常编号列表的缩进续段，需要保持原有的列表语义，不应该被当成文章章节。".repeat(
      5,
    );
  const proper = [1, 2, 3]
    .map((n) => `${n}. 正常的步骤\n\n   ${prose}`)
    .join("\n\n");
  assert.equal(readableLayout(proper), proper);
  const inlineCode =
    "示例：`开始\n" +
    [1, 2, 3].map((n) => `    ${n}. 代码中的编号\n    ${prose}`).join("\n") +
    "\n`";
  assert.equal(readableLayout(inlineCode), inlineCode);
  const code =
    "```text\n1. 示例编号\n2. 示例编号\n3. 示例编号\n```\n\ngit config 用于设置提交署名。\n\n> 引用文章里的真实说明。";
  assert.equal(readableLayout(code), code);
});

test("command quotations preserve exact text including broken commands and quoted Unicode", () => {
  const command = "git config --global user.namegit config --global user.email";
  assert.equal(readableLayout("> " + command), "```bash\n" + command + "\n```");
  assert.equal(
    readableLayout('> git config user.name "我的署名"\ngit status'),
    '```bash\ngit config user.name "我的署名"\ngit status\n```',
  );
  assert.ok(joinedShellCommands(command));
  assert.ok(
    joinedShellCommands('eval "$(ssh-agent -s)"ssh-add ~/.ssh/id_ed25519'),
  );
  assert.ok(joinedShellCommands("mkdir -p ~/examplecd ~/example"));
  assert.ok(
    !joinedShellCommands(
      'git commit -m "example: git statusgit config"\ngit push origin main',
    ),
  );
  assert.ok(!joinedShellCommands("git status && git branch --show-current"));
});

test("a proven truncated excerpt and duplicate title are removed without losing the real introduction", () => {
  const title = "工具入门教程";
  const intro =
    "大家好，这里是文章真实的介绍内容，需要完整保留，而不是作为截断标题重复出现。";
  const metadata =
    "- **作者**: 小鹅\n- **链接**: https://example.com/article\n- **发布时间**: 2026-10-29\n- **互动**: 赞 10";
  const result = readingMarkdown(
    `# ${intro.slice(0, 26)}\n\n${metadata}\n\n## ${title}\n\n${intro}`,
    title + " — @goose",
  );
  assert.equal(result, intro);
  const unrelated = readingMarkdown(
    `# 其他真实章节\n\n${metadata}\n\n## ${title}\n\n${intro}`,
    title + " — @goose",
  );
  assert.ok(unrelated.startsWith("# 其他真实章节"));
  assert.ok(unrelated.includes(intro));
  assert.equal(
    readingMarkdown(
      `# ${title}\n\n${metadata}\n\n## ${title}\n\n${intro}`,
      title,
    ),
    intro,
  );
});
