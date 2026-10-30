export interface Excerpt {
  id: string;
  quote: string;
  note: string;
  locator: Record<string, unknown>;
  created_at: string;
}

export interface ExcerptDraft {
  quote: string;
  locator: Record<string, unknown>;
}

/** Keep punctuation and Unicode intact; only layout whitespace is interchangeable. */
export function normalizedText(raw: string) {
  const chars: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let whitespace = -1;
  for (let index = 0; index < raw.length; index++) {
    if (/\s/u.test(raw[index])) {
      if (chars.length && whitespace < 0) whitespace = index;
      continue;
    }
    if (whitespace >= 0) {
      chars.push(" ");
      starts.push(whitespace);
      ends.push(index);
      whitespace = -1;
    }
    chars.push(raw[index]);
    starts.push(index);
    ends.push(index + 1);
  }
  return { text: chars.join(""), starts, ends };
}

export function locateExcerpt(
  raw: string,
  quote: string,
  locator: Record<string, unknown> = {},
  sameRevision = false,
) {
  const source = normalizedText(raw);
  const exact = normalizedText(quote).text;
  if (!exact) return null;
  const selectors = Array.isArray(locator.selector) ? locator.selector : [];
  const quoted = selectors.find(
    (value) =>
      value?.type === "TextQuoteSelector" &&
      normalizedText(String(value.exact || "")).text === exact,
  );
  const position = selectors.find(
    (value) => value?.type === "TextPositionSelector",
  );
  const prefix = normalizedText(String(quoted?.prefix || "")).text;
  const suffix = normalizedText(String(quoted?.suffix || "")).text;
  const contextMatches = (index: number) =>
    (!prefix || source.text.slice(0, index).trimEnd().endsWith(prefix)) &&
    (!suffix ||
      source.text
        .slice(index + exact.length)
        .trimStart()
        .startsWith(suffix));
  const matches: number[] = [];
  for (
    let index = source.text.indexOf(exact);
    index >= 0;
    index = source.text.indexOf(exact, index + 1)
  ) {
    matches.push(index);
  }
  let start: number | undefined;
  if (
    sameRevision &&
    locator.normalization === "whitespace-v1" &&
    locator.unit === "utf16" &&
    Number.isSafeInteger(position?.start) &&
    Number.isSafeInteger(position?.end) &&
    position.end - position.start === exact.length &&
    matches.includes(position.start) &&
    contextMatches(position.start)
  ) {
    start = position.start;
  } else if (matches.length === 1) {
    start = matches[0];
  } else if (quoted) {
    if (prefix || suffix) {
      const contextual = matches.filter(contextMatches);
      if (contextual.length === 1) start = contextual[0];
    }
  }
  // Old excerpts without enough context remain visible, never guessed onto a duplicate.
  return start === undefined
    ? null
    : {
        start: source.starts[start],
        end: source.ends[start + exact.length - 1],
      };
}

interface TextSpan {
  node: Text;
  start: number;
  end: number;
}
const excluded =
  "script,style,button,video,audio,[data-excerpt-ignore],.reader-empty,.source-code-notice,.unarchived-image,.thread-missing,.thread-gap";
const blocks =
  /^(P|DIV|SECTION|ARTICLE|H[1-6]|LI|UL|OL|BLOCKQUOTE|PRE|TABLE|TR|TD|TH)$/;

export function excerptTextIndex(root: HTMLElement) {
  const spans: TextSpan[] = [];
  const parts: string[] = [];
  let offset = 0;
  const append = (value: string, node?: Text) => {
    if (node) spans.push({ node, start: offset, end: offset + value.length });
    parts.push(value);
    offset += value.length;
  };
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.textContent) append(node.textContent, node as Text);
      return;
    }
    if (!(node instanceof Element) || node.matches(excluded)) return;
    const block = blocks.test(node.tagName);
    if (block || node.tagName === "BR") append("\n");
    for (const child of node.childNodes) walk(child);
    if (block) append("\n");
  };
  walk(root);
  return { raw: parts.join(""), spans };
}

export function excerptScope(
  root: HTMLElement,
  locator: Record<string, unknown>,
) {
  return typeof locator.scope_id === "string"
    ? root.querySelector<HTMLElement>(`[id="${CSS.escape(locator.scope_id)}"]`)
    : root;
}

export function resolveExcerpt(
  root: HTMLElement,
  excerpt: Excerpt,
  revisionId?: string,
) {
  const scope = excerptScope(root, excerpt.locator);
  if (!scope) return null;
  const index = excerptTextIndex(scope);
  const found = locateExcerpt(
    index.raw,
    excerpt.quote,
    excerpt.locator,
    excerpt.locator.revision_id === revisionId,
  );
  if (!found) return null;
  const first = index.spans.find(
    (span) => span.start <= found.start && span.end > found.start,
  );
  const last = index.spans.find(
    (span) => span.start < found.end && span.end >= found.end,
  );
  if (!first || !last) return null;
  const range = document.createRange();
  range.setStart(first.node, found.start - first.start);
  range.setEnd(last.node, found.end - last.start);
  return range;
}

export function captureExcerpt(
  root: HTMLElement,
  revisionId?: string,
): ExcerptDraft | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (
    !root.contains(range.startContainer) ||
    !root.contains(range.endContainer)
  )
    return null;
  const parent =
    range.commonAncestorContainer instanceof Element
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement;
  const post = parent?.closest<HTMLElement>(".thread-post");
  const scope = post && root.contains(post) ? post : root;
  const index = excerptTextIndex(scope);
  const selected = index.spans.filter(
    ({ node }) =>
      range.intersectsNode(node) &&
      !(node === range.startContainer && range.startOffset === node.length) &&
      !(node === range.endContainer && range.endOffset === 0),
  );
  const first = selected[0];
  const last = selected.at(-1);
  if (!first || !last) return null;
  const start =
    first.start + (first.node === range.startContainer ? range.startOffset : 0);
  const end =
    last.start +
    (last.node === range.endContainer ? range.endOffset : last.node.length);
  const quote = index.raw.slice(start, end).trim();
  if (quote.length < 3 || quote.length > 50000) return null;
  const normalized = normalizedText(index.raw);
  const a = normalized.starts.findIndex((offset) => offset >= start);
  let b = normalized.ends.length;
  while (b > a && normalized.ends[b - 1] > end) b--;
  return {
    quote,
    locator: {
      revision_id: revisionId,
      ...(post ? { scope_id: post.id } : {}),
      normalization: "whitespace-v1",
      unit: "utf16",
      selector: [
        {
          type: "TextQuoteSelector",
          exact: quote,
          prefix: normalized.text.slice(Math.max(0, a - 64), a),
          suffix: normalized.text.slice(b, b + 64),
        },
        { type: "TextPositionSelector", start: a, end: b },
      ],
    },
  };
}
