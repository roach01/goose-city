import { remark } from "remark";
import remarkGfm from "remark-gfm";
import { toString } from "mdast-util-to-string";

/** Only promote a sequence of long, unindented chapters, never a short task list. */
function numberedChapters(content: string) {
  const nodes = remark().use(remarkGfm).parse(content).children;
  const candidates: { number: number; offset: number; end: number }[] = [];
  for (const node of nodes) {
    if (node.type !== "paragraph" && !(node.type === "list" && node.ordered))
      continue;
    const paragraphs =
      node.type === "paragraph"
        ? [node]
        : node.children.flatMap((item) =>
            item.children.filter((child) => child.type === "paragraph"),
          );
    if (
      paragraphs.some((paragraph) =>
        paragraph.children.some(
          (child) =>
            child.type !== "text" &&
            child.position?.start.line !== child.position?.end.line,
        ),
      )
    )
      continue;
    if (
      node.type === "list" &&
      node.children.some((item) =>
        item.children.some((child) => child.type !== "paragraph"),
      )
    )
      continue;
    let offset = node.position!.start.offset!;
    for (const line of content
      .slice(offset, node.position!.end.offset!)
      .split("\n")) {
      if (/^\d{1,2}[.)]\s+\S.{2,95}$/.test(line) && !/[。；;]$/.test(line)) {
        candidates.push({
          number: Number(line.match(/^\d+/)![0]),
          offset,
          end: offset + line.length,
        });
      }
      offset += line.length + 1;
    }
  }
  if (
    candidates.length < 3 ||
    candidates[0].number !== 1 ||
    candidates.some((entry, index) => entry.number !== index + 1)
  )
    return content;
  const longSections = candidates.filter((entry, index) => {
    const body = content.slice(
      entry.end,
      candidates[index + 1]?.offset ?? content.length,
    );
    return (
      body.length >= 160 &&
      body.split("\n").some((line) => /^\S.{40,}$/.test(line))
    );
  });
  if (longSections.length < Math.ceil(candidates.length * 0.6)) return content;
  let result = content;
  for (const entry of candidates.reverse())
    result = result.slice(0, entry.offset) + "## " + result.slice(entry.offset);
  return result;
}

function shellLine(value: string) {
  const line = value.trim();
  if (
    !/^(?:\$\s+)?(?:git|ssh|ssh-add|ssh-keygen|ls|cat|mkdir|cd|eval|npm|npx|pnpm|yarn|bun|pip3?|python3?|docker|curl)\s+\S/.test(
      line,
    )
  )
    return false;
  const unquoted = line.replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, "");
  return !/[\p{Script=Han}，。；：]/u.test(unquoted);
}

/** Suspicious source stays verbatim; never guess shell argument boundaries. */
export function joinedShellCommands(code: string) {
  const unquoted = code.replace(
    /"(?:\\.|[^"\\])*"|'[^']*'/g,
    (text) => text[0] + " ".repeat(text.length - 2) + text.at(-1),
  );
  return (
    /\Sgit\s+(?:config|status|branch|remote|add|commit|push|pull)\b/.test(
      unquoted,
    ) ||
    /["']ssh-add\s/.test(unquoted) ||
    /\Scd\s+~\//.test(unquoted)
  );
}

function sectionLevel(line: string) {
  const text = line.trim();
  if (/^(前言|序言|写在最后|后记|结语)$/.test(text)) return 2;
  if (
    /^[一二三四五六七八九十百]+[、．]\s*\S.{0,78}$/.test(text) &&
    !/[。！？!?；;]$/.test(text)
  )
    return 2;
  if (
    /^\d{1,2}(?:\.\d{1,2}){1,3}\s+\S.{0,88}$/.test(text) &&
    !/[。！？!?；;]$/.test(text)
  )
    return 3;
  if (/^[①②③④⑤⑥⑦⑧⑨⑩]\s*\S.{0,78}$/.test(text)) return 4;
  if (/^第[一二三四五六七八九十]+级[:：]\s*\S.{0,48}$/.test(text)) return 4;
  return 0;
}

function field(line: string) {
  const match = line.match(/^([^:：]{1,18})[:：]\s*(\S.*)$/u);
  return match && !/^https?$/i.test(match[1]) && !/[{}\[\]`*]/.test(match[1])
    ? match
    : null;
}

/** Recover explicit structure in flattened captures, never invent section text. */
export function readableLayout(content: string) {
  const recovered = numberedChapters(content);
  const recoveredNumbers = recovered !== content;
  content = recovered;
  const nodes = remark().use(remarkGfm).parse(content).children;
  const paragraphs = nodes.filter((node) => node.type === "paragraph");
  const clues = paragraphs
    .flatMap((node) =>
      content
        .slice(node.position!.start.offset!, node.position!.end.offset!)
        .split(/\r?\n/),
    )
    .filter((line) => sectionLevel(line));
  const flattened = recoveredNumbers || clues.length >= 2;
  const replacements: [number, number, string][] = [];
  nodes.forEach((node, index) => {
    const start = node.position!.start.offset!,
      end = node.position!.end.offset!;
    if (
      node.type === "blockquote" &&
      node.children.every((child) => child.type === "paragraph")
    ) {
      const code = content
        .slice(start, end)
        .split("\n")
        .map((line) => line.replace(/^ {0,3}> ?/, ""))
        .join("\n");
      const lines = code.split("\n").filter(Boolean);
      if (lines.length && lines.every(shellLine))
        replacements.push([start, end, "```bash\n" + code + "\n```"]);
      return;
    }
    if (!flattened) return;
    if (
      index <= 1 &&
      node.type === "heading" &&
      toString(node).trim() === "正文"
    ) {
      replacements.push([start, end, ""]);
      return;
    }
    if (node.type !== "paragraph") return;
    if (toString(node).trim() === "目录") {
      const next = nodes[index + 1];
      const firstLine =
        next?.type === "paragraph" ? toString(next).split("\n")[0] : "";
      if (sectionLevel(firstLine) === 2) {
        replacements.push([start, end, ""]);
        return;
      }
    }
    // Do not split images, multi-line emphasis/links, inline code spanning lines
    // or indented examples. Fences, tables, quotes and real lists stay intact.
    if (
      node.children.some(
        (child) =>
          child.type === "image" ||
          (child.type !== "text" &&
            child.position?.start.line !== child.position?.end.line),
      )
    )
      return;
    const raw = content.slice(start, end);
    if (raw.split(/\r?\n/).some((line) => /^( {4}|\t)/.test(line))) return;
    const lines = raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const blocks: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const level = sectionLevel(line);
      if (level) {
        blocks.push(`${"#".repeat(level)} ${line}`);
        continue;
      }
      if (shellLine(line)) {
        let last = i + 1;
        while (last < lines.length && shellLine(lines[last])) last++;
        blocks.push("```bash\n" + lines.slice(i, last).join("\n") + "\n```");
        i = last - 1;
        continue;
      }
      if (line === "目录") {
        const next = nodes[index + 1];
        const nextLine =
          lines[i + 1] ||
          (next?.type === "paragraph" ? toString(next).split("\n")[0] : "");
        if (sectionLevel(nextLine) === 2) continue;
      }
      if (/^发给\s*(?:AI|客户|店铺客服|店铺对接人)\s*[｜|]/i.test(line)) {
        blocks.push(`**${line}**`);
        continue;
      }
      if (field(line)) {
        let last = i + 1;
        while (
          last < lines.length &&
          !sectionLevel(lines[last]) &&
          field(lines[last])
        )
          last++;
        if (last - i >= 2) {
          blocks.push(
            lines
              .slice(i, last)
              .map((value) => {
                const match = field(value)!;
                return `- **${match[1]}**：${match[2]}`;
              })
              .join("\n"),
          );
          i = last - 1;
          continue;
        }
      }
      blocks.push(line);
    }
    replacements.push([start, end, blocks.join("\n\n")]);
  });
  let body = content;
  for (const [start, end, replacement] of replacements.sort(
    (a, b) => b[0] - a[0],
  ))
    body = body.slice(0, start) + replacement + body.slice(end);
  return body.replace(/^(?:[ \t]*\r?\n)+/, "");
}
