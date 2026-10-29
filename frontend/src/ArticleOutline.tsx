import { useEffect, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ListBullets, X } from "@phosphor-icons/react";
import type { OutlineEntry } from "./outline";

export function useActiveSection(entries: OutlineEntry[], enabled = true) {
  const [active, setActive] = useState(entries[0]?.id || "");
  useEffect(() => {
    if (!enabled) return;
    if (!entries.length) {
      setActive("");
      return;
    }
    const elements = entries
      .map((entry) => document.getElementById(entry.id))
      .filter((node): node is HTMLElement => !!node);
    const update = () => {
      const offset = innerWidth <= 760 ? 155 : 115;
      const previous = elements.filter(
        (node) => node.getBoundingClientRect().top <= offset,
      );
      setActive(previous.at(-1)?.id || elements[0]?.id || "");
    };
    const observer = new IntersectionObserver(update, {
      rootMargin: "-10% 0px -65% 0px",
    });
    elements.forEach((node) => observer.observe(node));
    update();
    window.addEventListener("hashchange", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("hashchange", update);
    };
  }, [entries, enabled]);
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
            document
              .getElementById(entry.id)
              ?.scrollIntoView({
                behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
                  ? "instant"
                  : "smooth",
                block: "start",
              });
            history.replaceState(history.state, "", `#${entry.id}`);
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
