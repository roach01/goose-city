export function clampPage(page: number, totalPages: number): number {
  const last = Math.max(1, Math.floor(totalPages) || 1);
  return Math.min(last, Math.max(1, Math.floor(page) || 1));
}

export function pageFromInput(
  value: string,
  totalPages: number,
): number | null {
  if (!/^\d+$/.test(value.trim())) return null;
  const page = Number(value);
  return Number.isSafeInteger(page) ? clampPage(page, totalPages) : null;
}

export function pageNumbers(
  page: number,
  totalPages: number,
): (number | "before" | "after")[] {
  const last = clampPage(totalPages, totalPages);
  const current = clampPage(page, last);
  if (last <= 7) return Array.from({ length: last }, (_, index) => index + 1);
  if (current <= 4) return [1, 2, 3, 4, 5, "after", last];
  if (current >= last - 3)
    return [1, "before", last - 4, last - 3, last - 2, last - 1, last];
  return [1, "before", current - 1, current, current + 1, "after", last];
}
