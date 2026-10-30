import { useEffect, useRef, useState, type ReactNode } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ArrowUpRight, Quotes, X } from "@phosphor-icons/react";
import { formatDate } from "./types";
import { Button } from "./ui";
import {
  captureExcerpt,
  resolveExcerpt,
  type Excerpt,
  type ExcerptDraft,
} from "./excerpt-anchor";
import { navigateReadingRange } from "./reading-position";

export function ExcerptCard({
  excerpt,
  onLocate,
  source,
  collapsible = false,
}: {
  excerpt: Pick<Excerpt, "id" | "quote" | "note" | "created_at">;
  onLocate?: () => void;
  source?: ReactNode;
  collapsible?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const canCollapse = collapsible && excerpt.quote.length > 500;
  return (
    <article className="annotation">
      {excerpt.quote && (
        <blockquote
          className={canCollapse && !expanded ? "excerpt-collapsed" : ""}
        >
          {excerpt.quote}
        </blockquote>
      )}
      {canCollapse && (
        <Button
          tone="ghost"
          className="excerpt-expand"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "收起" : "展开摘录"}
        </Button>
      )}
      {excerpt.note.trim() && <p>{excerpt.note}</p>}
      <footer>
        {source}
        <time dateTime={excerpt.created_at}>
          {formatDate(excerpt.created_at, true)}
        </time>
        {onLocate && (
          <Button tone="ghost" onClick={onLocate}>
            回到原文
            <ArrowUpRight size={14} />
          </Button>
        )}
      </footer>
    </article>
  );
}

export function ExcerptList({
  excerpts,
  onLocate,
}: {
  excerpts: Excerpt[];
  onLocate: (id: string) => void;
}) {
  return excerpts.length ? (
    <div className="excerpt-list">
      {excerpts.map((excerpt) => (
        <ExcerptCard
          key={excerpt.id}
          excerpt={excerpt}
          onLocate={() => onLocate(excerpt.id)}
        />
      ))}
    </div>
  ) : (
    <div className="excerpt-empty">
      <Quotes size={28} />
      <p>选中正文中的文字，就能保存摘录和想法。</p>
    </div>
  );
}

interface Props {
  children: ReactNode;
  excerpts: Excerpt[];
  revisionId?: string;
  focusId: string;
  onSelection: (draft: ExcerptDraft) => void;
  onLocated: (found: boolean) => void;
}

export default function ExcerptReader({
  children,
  excerpts,
  revisionId,
  focusId,
  onSelection,
  onLocated,
}: Props) {
  const root = useRef<HTMLDivElement>(null);
  const ranges = useRef(new Map<string, Range>());
  const hitRects = useRef(
    new Map<
      string,
      { left: number; right: number; top: number; bottom: number }[]
    >(),
  );
  const [opened, setOpened] = useState<string[]>([]);
  const [marks, setMarks] = useState<
    { left: number; top: number; width: number; height: number }[]
  >([]);
  const anchor = useRef<{
    getBoundingClientRect: () => DOMRect;
    contextElement?: Element;
  }>({ getBoundingClientRect: () => new DOMRect() });
  const select = useRef(onSelection);
  select.current = onSelection;
  useEffect(() => {
    if (!root.current) return;
    let timer = 0;
    const capture = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        const draft = root.current && captureExcerpt(root.current, revisionId);
        if (draft) select.current(draft);
      }, 160);
    };
    document.addEventListener("selectionchange", capture);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", capture);
    };
  }, [revisionId]);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const next = new Map<string, Range>();
    for (const excerpt of excerpts) {
      const range = resolveExcerpt(element, excerpt, revisionId);
      if (range) next.set(excerpt.id, range);
    }
    ranges.current = next;
    const supported = typeof Highlight !== "undefined" && "highlights" in CSS;
    const highlight = supported ? new Highlight(...next.values()) : null;
    if (highlight) CSS.highlights.set("goose-excerpts", highlight);
    const paint = () => {
      hitRects.current = new Map(
        [...next.entries()].map(([id, range]) => [
          id,
          [...range.getClientRects()]
            .filter((rect) => rect.width > 0)
            .map((rect) => ({
              left: rect.left + scrollX,
              right: rect.right + scrollX,
              top: rect.top + scrollY,
              bottom: rect.bottom + scrollY,
            })),
        ]),
      );
      const box = element.getBoundingClientRect();
      setMarks(
        [...next.values()].flatMap((range) =>
          [...range.getClientRects()]
            .filter((rect) => rect.width > 0)
            .map((rect) => ({
              left: rect.left - box.left,
              top: rect.top - box.top,
              width: rect.width,
              height: rect.height,
            })),
        ),
      );
    };
    const observer = new ResizeObserver(paint);
    observer.observe(element);
    window.addEventListener("resize", paint);
    element.addEventListener("load", paint, true);
    element.addEventListener("scroll", paint, true);
    document.fonts.ready.then(() => {
      if (element.isConnected) paint();
    });
    paint();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", paint);
      element.removeEventListener("load", paint, true);
      element.removeEventListener("scroll", paint, true);
      if (highlight && CSS.highlights.get("goose-excerpts") === highlight)
        CSS.highlights.delete("goose-excerpts");
      ranges.current.clear();
      hitRects.current.clear();
    };
  }, [excerpts, revisionId, children]);
  const open = (ids: string[]) => {
    const range = ranges.current.get(ids[0]);
    if (!range) return;
    anchor.current = {
      contextElement: root.current || undefined,
      getBoundingClientRect: () => {
        const current = ranges.current.get(ids[0]);
        return current?.getBoundingClientRect() || new DOMRect();
      },
    };
    setOpened(ids);
  };
  useEffect(() => {
    if (!focusId) return;
    const range = ranges.current.get(focusId);
    if (range) {
      navigateReadingRange(() => ranges.current.get(focusId) || null);
      open([focusId]);
    }
    onLocated(!!range);
  }, [focusId]);
  const atPoint = (x: number, y: number) =>
    [...hitRects.current.entries()]
      .filter(([, rects]) =>
        rects.some(
          (rect) =>
            x + scrollX >= rect.left &&
            x + scrollX <= rect.right &&
            y + scrollY >= rect.top - 2 &&
            y + scrollY <= rect.bottom + 3,
        ),
      )
      .map(([id]) => id);
  return (
    <>
      <div
        ref={root}
        className="markdown excerpt-reading"
        onPointerUp={() => {
          const draft =
            root.current && captureExcerpt(root.current, revisionId);
          if (draft) onSelection(draft);
        }}
        onPointerMove={(event) => {
          event.currentTarget.style.cursor = atPoint(
            event.clientX,
            event.clientY,
          ).length
            ? "pointer"
            : "";
        }}
        onClick={(event) => {
          if (
            window.getSelection()?.toString().trim() ||
            (event.target as Element).closest("a,button,video,audio")
          )
            return;
          const ids = atPoint(event.clientX, event.clientY);
          if (ids.length) open(ids);
        }}
      >
        {children}
        {marks.length > 0 && (
          <div className="excerpt-marks" aria-hidden="true" data-excerpt-ignore>
            {marks.map((rect, index) => (
              <span key={index} style={rect} />
            ))}
          </div>
        )}
      </div>
      <Popover.Root
        open={opened.length > 0}
        onOpenChange={(value) => {
          if (!value) setOpened([]);
        }}
      >
        <Popover.Anchor virtualRef={anchor} />
        <Popover.Portal>
          <Popover.Content
            className="excerpt-popover"
            updatePositionStrategy="always"
            side="bottom"
            align="start"
            sideOffset={10}
            collisionPadding={16}
            aria-label="摘录详情"
          >
            <header>
              <span>
                <Quotes size={16} />
                摘录
              </span>
              <Popover.Close className="icon-button" aria-label="关闭摘录">
                <X size={16} />
              </Popover.Close>
            </header>
            {excerpts
              .filter((excerpt) => opened.includes(excerpt.id))
              .map((excerpt) => (
                <ExcerptCard key={excerpt.id} excerpt={excerpt} />
              ))}
            <Popover.Arrow className="excerpt-popover-arrow" />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
}
