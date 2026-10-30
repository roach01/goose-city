import { memo, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { remarkOutlineAnchors } from "./outline";
import { joinedShellCommands } from "./reading-layout";
import { remarkSourceSpacing } from "./source-spacing";
import SmartImage, { imageVariant } from "./SmartImage";

const plain = (node: ReactNode): string =>
  typeof node === "string"
    ? node
    : Array.isArray(node)
      ? node.map(plain).join("")
      : typeof node === "number"
        ? String(node)
        : node && typeof node === "object" && "props" in node
          ? plain((node as { props: { children: ReactNode } }).props.children)
          : "";

function Paragraph({ children, id }: { children?: ReactNode; id?: string }) {
  const text = plain(children);
  if (/^发给\s*(?:AI|客户|店铺客服|店铺对接人)\s*[｜|]/i.test(text))
    return (
      <p id={id} className="reading-prompt-label">
        {children}
      </p>
    );
  const match =
    text.length <= 1200 && text.match(/^((?:#[\p{L}\p{N}_-]+\s*){2,})(.*)$/u);
  if (match) {
    const terms = [
      ...(match[1].match(/#[\p{L}\p{N}_-]+/gu) || []),
      ...match[2]
        .split(/[,，]/)
        .map((v) => v.trim())
        .filter(Boolean),
    ];
    return (
      <div className="keyword-chips" id={id}>
        {terms.map((term, i) => (
          <span key={`${i}-${term}`}>{term}</span>
        ))}
      </div>
    );
  }
  return <p id={id}>{children}</p>;
}

export function PlainText({
  content,
  anchorPrefix = "",
}: {
  content: string;
  anchorPrefix?: string;
}) {
  let counter = 0;
  return (
    <div className="plain-text">
      {content.split(/\n\s*\n/).map((text, index) => (
        <p
          key={index}
          id={
            text.trim().length >= 40
              ? `${anchorPrefix}p-${++counter}`
              : undefined
          }
        >
          {text}
        </p>
      ))}
    </div>
  );
}

function Markdown({
  content,
  assets,
  anchorPrefix = "",
}: {
  content: string;
  anchorPrefix?: string;
  assets?: {
    id: string;
    url: string;
    meta?: Record<string, unknown>;
    width?: number;
    height?: number;
  }[];
}) {
  const resolve = (id: string) =>
    assets
      ? assets.find((a) => a.id === id)?.url || ""
      : `/api/v1/assets/${encodeURIComponent(id)}/content`;
  const transform = (value: string) => {
    if (value.startsWith("asset://")) return resolve(value.slice(8));
    const internal = value.match(
      /^\/api\/v1\/assets\/([^/]+)\/content(?:\?.*)?$/,
    );
    if (internal) return resolve(internal[1]);
    if (
      assets &&
      value.startsWith("/api/") &&
      !assets.some((a) => value.split("?")[0] === a.url)
    )
      return "";
    return defaultUrlTransform(value);
  };
  const archived = (value: string) =>
    assets
      ? assets.some((a) => value.split("?")[0] === a.url)
      : /^\/api\/v1\/assets\/[^/]+\/content(?:\?.*)?$/.test(value);
  return (
    <ReactMarkdown
      remarkPlugins={[
        remarkGfm,
        remarkSourceSpacing,
        [remarkOutlineAnchors, { prefix: anchorPrefix }],
      ]}
      rehypePlugins={[rehypeHighlight]}
      skipHtml
      urlTransform={transform}
      components={{
        pre: ({ children }) =>
          joinedShellCommands(plain(children)) ? (
            <div className="source-code-review">
              <p className="source-code-notice">
                原文命令可能缺少换行，复制前请核对。
              </p>
              <pre>{children}</pre>
            </div>
          ) : (
            <pre>{children}</pre>
          ),
        p: ({ node, children }) =>
          node?.properties["data-source-empty"] ? (
            <p
              className="source-empty-paragraph"
              aria-hidden="true"
              data-excerpt-ignore
            />
          ) : (
            <Paragraph
              id={
                typeof node?.properties.id === "string"
                  ? node.properties.id
                  : undefined
              }
            >
              {children}
            </Paragraph>
          ),
        a: ({ href, children }) => (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        ),
        img: ({ src, alt }) => {
          const asset = assets?.find(
            (value) => value.url.split("?")[0] === src?.split("?")[0],
          );
          const width = Number(asset?.width || asset?.meta?.width) || undefined;
          const height =
            Number(asset?.height || asset?.meta?.height) || undefined;
          return src && archived(src) ? (
            <a href={src} target="_blank" rel="noopener noreferrer">
              <SmartImage
                src={imageVariant(src, "display")}
                alt={alt || ""}
                width={width}
                height={height}
              />
            </a>
          ) : (
            <span className="unarchived-image">{alt || "图片尚未归档"}</span>
          );
        },
        table: ({ children }) => (
          <div className="table-scroll">
            <table>{children}</table>
          </div>
        ),
      }}
    >
      {content}
    </ReactMarkdown>
  );
}

export default memo(Markdown);
