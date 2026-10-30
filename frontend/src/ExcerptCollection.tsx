import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  MagnifyingGlass,
  Quotes,
  X,
} from "@phosphor-icons/react";
import { api } from "./api";
import { ExcerptCard } from "./Excerpts";
import Pagination from "./Pagination";
import { Button, ErrorState, PlatformIcon, Select } from "./ui";
import { platformName } from "./types";

interface Entry {
  id: string;
  quote: string;
  note: string;
  created_at: string;
  item_id: string;
  item_title: string;
  platform: string;
}
interface Response {
  items: Entry[];
  total: number;
  offset: number;
  limit: number;
  platforms: { name: string; count: number }[];
}

export default function ExcerptCollection() {
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get("q") || "");
  const query = new URLSearchParams(params);
  query.set("limit", "20");
  const key = query.toString();
  const excerpts = useQuery({
    queryKey: ["excerpts", key],
    queryFn: ({ signal }) => api<Response>(`/annotations?${key}`, { signal }),
    placeholderData: keepPreviousData,
  });
  const update = (name: string, value: string) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("offset");
      if (value) next.set(name, value);
      else next.delete(name);
      return next;
    });
  useEffect(() => {
    document.title = "摘录集锦 · 鹅城";
    return () => {
      document.title = "鹅城";
    };
  }, []);
  useEffect(() => {
    setSearch(params.get("q") || "");
  }, [params.get("q")]);
  useEffect(() => {
    if (search === (params.get("q") || "")) return;
    const timer = setTimeout(() => update("q", search), 250);
    return () => clearTimeout(timer);
  }, [search, params]);
  useEffect(() => {
    const data = excerpts.data;
    if (
      !data ||
      excerpts.isPlaceholderData ||
      data.offset === 0 ||
      data.offset < data.total
    )
      return;
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        const offset =
          Math.max(0, Math.ceil(data.total / data.limit) - 1) * data.limit;
        if (offset) next.set("offset", String(offset));
        else next.delete("offset");
        return next;
      },
      { replace: true },
    );
  }, [excerpts.data, excerpts.isPlaceholderData, setParams]);
  const selectedPlatform = params.get("platform") || "";
  const platforms = excerpts.data?.platforms || [];
  const sourceOptions = platforms.map((entry) => ({
    value: entry.name,
    label: platformName(entry.name),
  }));
  if (
    selectedPlatform &&
    !platforms.some((entry) => entry.name === selectedPlatform)
  )
    sourceOptions.push({
      value: selectedPlatform,
      label: platformName(selectedPlatform),
    });
  const filtered = !!(params.get("q") || selectedPlatform);
  return (
    <div className="library excerpts-page page-enter">
      <div className="excerpt-collection-inner">
        <header className="library-header">
          <div className="page-heading">
            <h1>摘录集锦</h1>
            {excerpts.data && (
              <span className="total-count">{excerpts.data.total}</span>
            )}
          </div>
        </header>
        <div className="excerpt-tools">
          <div className="library-search">
            <MagnifyingGlass size={18} />
            <input
              aria-label="搜索所有摘录"
              placeholder="搜索摘录、想法和文章…"
              maxLength={200}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {search && (
              <button
                className="icon-button"
                aria-label="清除摘录搜索"
                onClick={() => setSearch("")}
              >
                <X size={15} />
              </button>
            )}
          </div>
          <Select
            label="摘录来源"
            value={params.get("platform") || "all"}
            onValueChange={(value) =>
              update("platform", value === "all" ? "" : value)
            }
            options={[{ value: "all", label: "全部来源" }, ...sourceOptions]}
          />
          <Select
            label="摘录排序"
            value={params.get("sort") || "newest"}
            onValueChange={(value) =>
              update("sort", value === "newest" ? "" : value)
            }
            options={[
              { value: "newest", label: "最近摘录" },
              { value: "oldest", label: "最早摘录" },
            ]}
          />
        </div>
        {excerpts.isPending ? (
          <div className="excerpt-feed">
            {[1, 2, 3].map((id) => (
              <div className="skeleton-row" key={id} />
            ))}
          </div>
        ) : excerpts.error ? (
          <ErrorState
            message={excerpts.error.message}
            retry={() => void excerpts.refetch()}
          />
        ) : !excerpts.data.items.length ? (
          <div className="empty">
            <span className="empty-icon">
              <Quotes size={30} weight="duotone" />
            </span>
            <h2>{filtered ? "没有匹配的摘录" : "这里会留下你读过的好句子"}</h2>
            {filtered ? (
              <Button
                onClick={() => {
                  setSearch("");
                  setParams({});
                }}
              >
                清除筛选
              </Button>
            ) : (
              <>
                <p>在文章中选中文字，保存后的摘录与想法会汇在这里。</p>
                <Link className="button" to="/">
                  去资料库
                </Link>
              </>
            )}
          </div>
        ) : (
          <>
            <div
              className={`excerpt-feed ${excerpts.isPlaceholderData ? "refreshing" : ""}`}
              aria-busy={excerpts.isPlaceholderData}
            >
              {excerpts.data.items.map((entry) => (
                <ExcerptCard
                  key={entry.id}
                  excerpt={entry}
                  collapsible
                  source={
                    <Link
                      className="excerpt-source"
                      to={`/item/${encodeURIComponent(entry.item_id)}#excerpt-${encodeURIComponent(entry.id)}`}
                      aria-label={`回到原文：${entry.item_title}`}
                    >
                      <PlatformIcon platform={entry.platform} size={14} />
                      <span>{entry.item_title}</span>
                      <ArrowUpRight size={13} />
                    </Link>
                  }
                />
              ))}
            </div>
            <Pagination
              label="摘录"
              page={Math.floor(excerpts.data.offset / excerpts.data.limit) + 1}
              totalPages={Math.ceil(excerpts.data.total / excerpts.data.limit)}
              disabled={excerpts.isPlaceholderData}
              onPageChange={(page) => {
                update("offset", String((page - 1) * excerpts.data.limit));
                window.scrollTo({
                  top: 0,
                  behavior: matchMedia("(prefers-reduced-motion: reduce)")
                    .matches
                    ? "instant"
                    : "smooth",
                });
              }}
            />
          </>
        )}
      </div>
    </div>
  );
}
