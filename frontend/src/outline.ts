import { remark } from "remark";
import remarkGfm from "remark-gfm";
import GithubSlugger from "github-slugger";
import { toString } from "mdast-util-to-string";
import type { Root } from "mdast";

export interface OutlineEntry {
  id: string;
  text: string;
  level: number;
  kind: "heading" | "paragraph";
}
function annotate(tree: Root, prefix = ""): OutlineEntry[] {
  const slugger = new GithubSlugger();
  const headings = tree.children.filter((node) => node.type === "heading");
  const selected = headings.length
    ? headings
    : tree.children.filter(
        (node) =>
          node.type === "paragraph" &&
          toString(node).trim().length >= 40 &&
          !toString(node).trim().startsWith("#"),
      );
  return selected.map((node, index) => {
    const text = toString(node).trim();
    const heading = node.type === "heading";
    const id =
      prefix + (heading ? "h-" + slugger.slug(text) : `p-${index + 1}`);
    node.data = {
      ...node.data,
      hProperties: { ...node.data?.hProperties, id },
    };
    return {
      id,
      text: heading
        ? text
        : Array.from(text).slice(0, 28).join("") +
          (Array.from(text).length > 28 ? "…" : ""),
      level: node.type === "heading" ? node.depth : 1,
      kind: heading ? "heading" : "paragraph",
    };
  });
}
export function getOutline(content: string) {
  return annotate(remark().use(remarkGfm).parse(content));
}
export function getPlainOutline(content: string): OutlineEntry[] {
  return content
    .split(/\n\s*\n/)
    .filter((text) => text.trim().length >= 40)
    .map((text, index) => ({
      id: `p-${index + 1}`,
      text:
        Array.from(text.trim()).slice(0, 28).join("") +
        (Array.from(text.trim()).length > 28 ? "…" : ""),
      level: 1,
      kind: "paragraph",
    }));
}
export function remarkOutlineAnchors(options: { prefix?: string } = {}) {
  return (tree: Root) => {
    annotate(tree, options.prefix);
  };
}
