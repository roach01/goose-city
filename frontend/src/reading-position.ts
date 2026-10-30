/** Geometry shared by article, thread and public reading navigation. */
export function anchorScrollTop(
  top: number,
  scrollY: number,
  offset: number,
  max: number,
) {
  return Math.max(0, Math.min(max, scrollY + top - offset));
}

export function sectionAtPosition(
  sections: { id: string; top: number }[],
  offset: number,
  scrollY: number,
  max: number,
  height: number,
) {
  if (max > 0 && scrollY >= max - 2)
    return sections.filter((section) => section.top < height).at(-1)?.id || "";
  return (
    sections.filter((section) => section.top <= offset + 2).at(-1)?.id ||
    sections[0]?.id ||
    ""
  );
}

export function readingOffset() {
  const toolbar = document.querySelector<HTMLElement>(
    ".reader-toolbar, .public-reader-toolbar",
  );
  const gap = innerWidth <= 760 ? 28 : 42;
  return toolbar
    ? (parseFloat(getComputedStyle(toolbar).top) || 0) +
        toolbar.getBoundingClientRect().height +
        gap
    : gap;
}

export function readingScope() {
  return document.querySelector<HTMLElement>(".reader, .public-shell");
}

export function readingAnchor(id: string) {
  const target = document.getElementById(id);
  return target &&
    readingScope()?.querySelector(".markdown")?.contains(target) &&
    target.getClientRects().length
    ? target
    : null;
}

export function readingHash() {
  try {
    return decodeURIComponent(location.hash.slice(1));
  } catch {
    return "";
  }
}

let cancelNavigation = () => {};
export function stopReadingNavigation() {
  cancelNavigation();
}

/** Keep an explicit destination stable as media settles, until the reader takes control. */
export function navigateReading(
  id: string | null,
  smooth = true,
  updateHash = true,
  textRange?: Range | (() => Range | null),
) {
  stopReadingNavigation();
  const element = id ? readingAnchor(id) : null;
  const target = () =>
    (typeof textRange === "function" ? textRange() : textRange) || element;
  if (id && !target()) return;
  const scope = readingScope();
  if (!scope) return;
  if (updateHash) {
    const url = new URL(location.href);
    url.hash = id ? encodeURIComponent(id) : "";
    history.replaceState(history.state, "", url);
  }
  let stopped = false;
  let frame = 0;
  let settled =
    !smooth || matchMedia("(prefers-reduced-motion: reduce)").matches;
  const destination = () => {
    const current = target();
    return current
      ? anchorScrollTop(
          current.getBoundingClientRect().top,
          scrollY,
          readingOffset(),
          Math.max(0, document.documentElement.scrollHeight - innerHeight),
        )
      : 0;
  };
  const align = () => {
    frame = 0;
    const current = target();
    if (
      !stopped &&
      settled &&
      (!textRange || !!current) &&
      (!current ||
        (current instanceof Range
          ? current.commonAncestorContainer.isConnected
          : current.isConnected)) &&
      Math.abs(scrollY - destination()) > 1
    )
      window.scrollTo({ top: destination(), behavior: "instant" });
  };
  const schedule = () => {
    if (!stopped && !frame) frame = requestAnimationFrame(align);
  };
  const onEnd = () => {
    settled = true;
    schedule();
  };
  const observer = new ResizeObserver(schedule);
  const content = scope.querySelector(".reader-content, .public-reading");
  if (content) observer.observe(content);
  const toolbar = scope.querySelector(
    ".reader-toolbar, .public-reader-toolbar",
  );
  if (toolbar) observer.observe(toolbar);
  const cancel = () => {
    if (stopped) return;
    stopped = true;
    observer.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(fallback);
    for (const event of ["wheel", "touchstart", "pointerdown", "keydown"])
      window.removeEventListener(event, cancel, true);
    window.removeEventListener("scrollend", onEnd);
    window.removeEventListener("resize", schedule);
    scope.removeEventListener("load", schedule, true);
    scope.removeEventListener("loadedmetadata", schedule, true);
    scope.removeEventListener("animationend", schedule, true);
    if (cancelNavigation === cancel) cancelNavigation = () => {};
  };
  cancelNavigation = cancel;
  for (const event of ["wheel", "touchstart", "pointerdown", "keydown"])
    window.addEventListener(event, cancel, { capture: true, passive: true });
  window.addEventListener("scrollend", onEnd);
  window.addEventListener("resize", schedule);
  scope.addEventListener("load", schedule, true);
  scope.addEventListener("loadedmetadata", schedule, true);
  scope.addEventListener("animationend", schedule, true);
  document.fonts.ready.then(schedule);
  // Browsers without scrollend still get a final correction after smooth scrolling.
  const fallback = window.setTimeout(onEnd, 1200);
  const top = destination();
  if (Math.abs(scrollY - top) <= 1) settled = true;
  window.scrollTo({ top, behavior: settled ? "instant" : "smooth" });
  schedule();
}

export function navigateReadingRange(range: Range | (() => Range | null)) {
  navigateReading(null, true, false, range);
}
