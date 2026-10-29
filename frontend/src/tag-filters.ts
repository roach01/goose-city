export function selectedTags(params: URLSearchParams) {
  return [
    ...new Set(
      [params.get("tag") || "", ...params.getAll("tags")].filter(Boolean),
    ),
  ];
}

export function toggleTag(params: URLSearchParams, tag: string) {
  const chosen = selectedTags(params);
  const next = new URLSearchParams(params);
  next.delete("tag");
  next.delete("tags");
  next.delete("offset");
  (chosen.includes(tag)
    ? chosen.filter((value) => value !== tag)
    : [...chosen, tag]
  ).forEach((value) => next.append("tags", value));
  return next;
}

export function savedFilters(
  params: URLSearchParams,
): Record<string, string | string[]> {
  const result: Record<string, string | string[]> = Object.fromEntries(
    [...params].filter(
      ([key]) => !["offset", "limit", "tag", "tags"].includes(key),
    ),
  );
  const tags = selectedTags(params);
  if (tags.length) result.tags = tags;
  return result;
}
