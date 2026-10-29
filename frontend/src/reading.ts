import { remark } from "remark";
import remarkGfm from "remark-gfm";
import { toString } from "mdast-util-to-string";
import { readableLayout } from "./reading-layout.ts";

/** Presentation only: original Markdown and revision exports remain untouched. */
export function readingMarkdown(content: string, title: string) {
  const nodes = remark().use(remarkGfm).parse(content).children;
  const heading = nodes[0]?.type === "heading" ? nodes[0] : undefined;
  const ranges: [number, number, string?][] = [];
  const labels = new Set<string>();
  let metadataEnd: number | undefined;
  const metadataStart = heading ? 1 : 0;

  // Only complete metadata paragraphs at the beginning qualify. The AST
  // handles linked/bold labels, hard breaks and separately spaced fields.
  // A normal paragraph or code block stops the scan, so body prose survives.
  for (const node of nodes.slice(metadataStart)) {
    if (node.type !== "paragraph") break;
    const text = node.children
      .map((child) => (child.type === "break" ? "\n" : toString(child)))
      .join("")
      .trim();
    const lines = text.split("\n").filter((line) => line.trim());
    const matches = lines.map((line) =>
      line
        .trim()
        .match(
          /^(公众号|作者|发布时间|发布日期|来源|原文(?:链接)?)\s*[:：]\s*\S/,
        ),
    );
    if (!lines.length || text.length >= 1600 || matches.some((match) => !match))
      break;
    matches.forEach((match) => labels.add(match![1]));
    metadataEnd = node.position?.end.offset;
  }
  const metadataList = nodes[metadataStart];
  let listMetadata = false;
  if (metadataList?.type === "list" && !metadataList.ordered) {
    const fields = metadataList.children.map((item) =>
      toString(item)
        .trim()
        .match(
          /^(公众号|作者|发布时间|发布日期|来源|帖子|Article|原文(?:链接)?|互动|收录请求|采集时间|开源)\s*[:：]\s*\S/i,
        ),
    );
    if (
      fields.length >= 3 &&
      fields.every(Boolean) &&
      fields.some((value) => value![1] === "作者") &&
      fields.some((value) =>
        ["发布时间", "发布日期", "来源", "帖子"].includes(value![1]),
      )
    ) {
      listMetadata = true;
      const retained = metadataList.children
        .filter((_, index) => ["开源", "Article"].includes(fields[index]![1]))
        .map((item) =>
          content.slice(
            item.position!.start.offset!,
            item.position!.end.offset!,
          ),
        );
      ranges.push([
        metadataList.position!.start.offset!,
        metadataList.position!.end.offset!,
        retained.join("\n"),
      ]);
    }
  }
  const hasMetadata =
    (labels.size >= 2 && metadataEnd !== undefined) || listMetadata;
  if (labels.size >= 2 && metadataEnd !== undefined) {
    ranges.push([nodes[metadataStart].position!.start.offset!, metadataEnd!]);
  }
  if (heading && heading.depth <= 2) {
    const normalize = (value: string) =>
      value.normalize("NFKC").trim().replace(/\s+/g, " ");
    const text = normalize(toString(heading));
    const displayTitle = normalize(title);
    // Ingested social titles can append an account handle to the same title.
    const suffix = displayTitle.startsWith(text)
      ? displayTitle.slice(text.length)
      : "";
    if (
      text &&
      (text === displayTitle ||
        (hasMetadata && /^\s+[—–-]\s*@\w+$/.test(suffix)))
    ) {
      ranges.push([
        heading.position!.start.offset!,
        heading.position!.end.offset!,
      ]);
    }
  }
  let body = content;
  for (const [start, end, replacement = ""] of ranges.sort(
    (a, b) => b[0] - a[0],
  )) {
    body = body.slice(0, start) + replacement + body.slice(end);
  }
  return readableLayout(body.replace(/^(?:[ \t]*\r?\n)+/, ""));
}
