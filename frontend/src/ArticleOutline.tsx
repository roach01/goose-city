import { useEffect, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ListBullets, X } from "@phosphor-icons/react";
import type { OutlineEntry } from "./outline";
import {
  navigateReading,
  readingAnchor,
  readingHash,
  readingOffset,
  readingScope,
  sectionAtPosition,
  stopReadingNavigation,
} from "./reading-position";

export function useActiveSection(
  entries: OutlineEntry[],
  enabled = true,
  pageKey = "",
) {
  const [active, setActive] = useState(entries[0]?.id || "");
  const initialized = useRef<string | null>(null);
  useEffect(() => {
    if (!enabled) {
      initialized.current = null;
      setActive("");
      stopReadingNavigation();
      return;
    }
    const scope = readingScope();
    if (!scope) return;
    let disposed = false;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (disposed) return;
      const offset = readingOffset();
      scope.style.setProperty("--reading-anchor-offset", `${offset}px`);
      const sections = entries.flatMap((entry) => {
        const node = readingAnchor(entry.id);
        return node
          ? [{ id: entry.id, top: node.getBoundingClientRect().top }]
          : [];
      });
      setActive(
        sectionAtPosition(
          sections,
          offset,
          scrollY,
          Math.max(0, document.documentElement.scrollHeight - innerHeight),
          innerHeight,
        ),
      );
      if (initialized.current !== pageKey && scope.querySelector(".markdown")) {
        const id = readingHash();
        if (id && !readingAnchor(id)) return;
        initialized.current = pageKey;
        navigateReading(id || null, false, false);
      }
    };
    const schedule = () => {
      if (!disposed && !frame) frame = requestAnimationFrame(update);
    };
    const onHash = () => {
      const id = readingHash();
      if (!id || readingAnchor(id)) navigateReading(id || null, false, false);
      schedule();
    };
    const observer = new ResizeObserver(schedule);
    const content = scope.querySelector(".reader-content, .public-reading");
    if (content) observer.observe(content);
    const toolbar = scope.querySelector(
      ".reader-toolbar, .public-reader-toolbar",
    );
    if (toolbar) observer.observe(toolbar);
    const mutations = new MutationObserver(schedule);
    mutations.observe(scope, { childList: true, subtree: true });
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("hashchange", onHash);
    window.addEventListener("popstate", onHash);
    document.fonts.ready.then(schedule);
    schedule();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      mutations.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("popstate", onHash);
      stopReadingNavigation();
    };
  }, [entries, enabled, pageKey]);
  return active;
}

export function OutlineLinks({
  entries,
  active,
  onNavigate,
}: {
  entries: OutlineEntry[];
  active: string;
  onNavigate?: () => void;
}) {
  const base = Math.min(...entries.map((entry) => entry.level));
  return (
    <nav className="outline-links" aria-label="文章目录">
      {entries.map((entry, index) => (
        <a
          key={entry.id}
          href={`#${entry.id}`}
          className={`outline-level-${Math.min(entry.level - base, 3)} ${active === entry.id ? "active" : ""}`}
          aria-current={active === entry.id ? "location" : undefined}
          onClick={(event) => {
            event.preventDefault();
            navigateReading(entry.id);
            onNavigate?.();
          }}
        >
          <span className="outline-number">
            {String(index + 1).padStart(2, "0")}
          </span>
          <span>{entry.text}</span>
        </a>
      ))}
    </nav>
  );
}

export default function ArticleOutline({
  entries,
  active,
}: {
  entries: OutlineEntry[];
  active: string;
}) {
  const [open, setOpen] = useState(false);
  if (!entries.length) return null;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          className={`icon-button outline-trigger ${open ? "active" : ""}`}
          aria-label="文章目录"
          title="文章目录"
        >
          <ListBullets size={20} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="outline-popover"
          align="end"
          sideOffset={12}
          collisionPadding={14}
        >
          <header>
            <strong>目录</strong>
            <span>{entries.length}</span>
            <Popover.Close className="icon-button" aria-label="关闭目录">
              <X size={17} />
            </Popover.Close>
          </header>
          <OutlineLinks
            entries={entries}
            active={active}
            onNavigate={() => setOpen(false)}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
