import type { Root } from "mdast";

/** A source paragraph break, never raw HTML or an instruction from the article. */
export function remarkSourceSpacing() {
  return (tree: Root) => {
    tree.children = tree.children.map((node) =>
      node.type === "html" &&
      node.value.trim() === "<!-- goose:empty-paragraph -->"
        ? {
            type: "paragraph",
            children: [],
            position: node.position,
            data: { hProperties: { "data-source-empty": true } },
          }
        : node,
    );
  };
}
