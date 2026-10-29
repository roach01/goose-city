import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { Check, Hash, MagnifyingGlass } from "@phosphor-icons/react";
import { api } from "./api";
import { Button, ErrorState, Select } from "./ui";
import { selectedTags, toggleTag } from "./tag-filters";
import Pagination from "./Pagination";

interface TagIndex {
  items: { name: string; count: number; last_used_at: string }[];
  total: number;
  offset: number;
  limit: number;
}

export default function TagExplorer() {
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [sort, setSort] = useState("count");
  const [page, setPage] = useState(0);
  const chosen = selectedTags(params);
  const base = new URLSearchParams(params);
  ["tags", "tag", "tag_mode", "offset", "limit", "section"].forEach((key) =>
    base.delete(key),
  );
  const scope = base.toString();
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    setPage(0);
  }, [debounced, sort, scope]);
  base.set("tag_q", debounced);
  base.set("tag_sort", sort);
  base.set("limit", "18");
  base.set("offset", String(page * 18));
  const query = base.toString();
  const tags = useQuery({
    queryKey: ["tag-index", query],
    queryFn: ({ signal }) => api<TagIndex>(`/tags?${query}`, { signal }),
    placeholderData: keepPreviousData,
  });
  useEffect(() => {
    if (!tags.data || tags.isPlaceholderData) return;
    const lastPage = Math.max(0, Math.ceil(tags.data.total / 18) - 1);
    if (page > lastPage) setPage(lastPage);
  }, [tags.data, tags.isPlaceholderData, page]);
  return (
    <section className="tag-explorer" aria-label="标签浏览">
      <div className="tag-explorer-tools">
        <div className="tag-search">
          <MagnifyingGlass size={17} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="找到一个标签…"
            aria-label="搜索标签"
          />
        </div>
        <Select
          label="标签排序"
          value={sort}
          onValueChange={setSort}
          options={[
            { value: "count", label: "最常用" },
            { value: "recent", label: "最近使用" },
            { value: "name", label: "名称" },
          ]}
        />
        <div className="tag-match" role="group" aria-label="多标签匹配方式">
          {[
            ["all", "同时包含"],
            ["any", "任一匹配"],
          ].map(([value, label]) => (
            <button
              key={value}
              aria-pressed={(params.get("tag_mode") || "all") === value}
              onClick={() =>
                setParams((previous) => {
                  const next = new URLSearchParams(previous);
                  next.set("tag_mode", value);
                  next.delete("offset");
                  return next;
                })
              }
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {tags.isPending ? (
        <div className="tag-index-skeleton" />
      ) : tags.error ? (
        <ErrorState
          message={tags.error.message}
          retry={() => void tags.refetch()}
        />
      ) : tags.data.items.length ? (
        <>
          <div
            className={`tag-index-grid ${tags.isPlaceholderData ? "refreshing" : ""}`}
          >
            {tags.data.items.map((tag) => (
              <button
                key={tag.name}
                className={chosen.includes(tag.name) ? "selected" : ""}
                aria-pressed={chosen.includes(tag.name)}
                aria-label={`标签 ${tag.name}，${tag.count} 份资料`}
                title={tag.name}
                onClick={() =>
                  setParams((previous) => toggleTag(previous, tag.name))
                }
              >
                {chosen.includes(tag.name) ? (
                  <Check size={14} />
                ) : (
                  <Hash size={14} />
                )}
                <span>{tag.name.replace(/^#/, "")}</span>
                <small>{tag.count}</small>
              </button>
            ))}
          </div>
          <footer className="tag-index-footer">
            <span>{tags.data.total} 个标签</span>
            <Pagination
              label="标签"
              page={page + 1}
              totalPages={Math.ceil(tags.data.total / 18)}
              disabled={tags.isPlaceholderData}
              onPageChange={(next) => setPage(next - 1)}
            />
          </footer>
        </>
      ) : (
        <div className="tag-index-empty">
          <Hash size={24} />
          <span>{debounced ? "没有匹配的标签" : "这里还没有标签"}</span>
          {debounced && (
            <Button tone="ghost" onClick={() => setSearch("")}>
              清除搜索
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
