import { useState, useEffect, useRef, type MouseEvent } from "react";
import * as ToggleGroup from "@radix-ui/react-toggle-group";
import { m, LayoutGroup } from "motion/react";
import { startDate, endDate, dateInput } from "./utils";
import { Link, useSearchParams, useNavigate } from "react-router-dom";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import {
  MagnifyingGlass,
  SlidersHorizontal,
  SquaresFour,
  ListBullets,
  Plus,
  Star,
  Check,
  CheckSquare,
  X,
  BookmarkSimple,
  Trash,
  FolderSimple,
  ArrowCounterClockwise,
  Sparkle,
  ShareNetwork,
} from "@phosphor-icons/react";
import { api, patch } from "./api";
import type { Collection, Facets, Item } from "./types";
import { kindNames, platformName, formatDate } from "./types";
import {
  Button,
  Menu,
  MenuItem,
  MenuSeparator,
  PlatformIcon,
  useToast,
  ErrorState,
  Modal,
  Hint,
  Select,
} from "./ui";
import { CollectionModal } from "./Modals";
import ShareModal from "./Sharing";
import ItemCover from "./ItemCover";
import TagExplorer from "./TagExplorer";
import Pagination from "./Pagination";
import { savedFilters, selectedTags, toggleTag } from "./tag-filters";

interface Props {
  tagBrowser?: boolean;
  collections: Collection[];
  facets: Facets | undefined;
  onAdd: () => void;
  onSeed: () => void;
  onRefresh: () => void;
}
export default function Library({
  tagBrowser = false,
  collections,
  facets,
  onAdd,
  onSeed,
  onRefresh,
}: Props) {
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get("q") || "");
  const [view, setView] = useState(
    () => localStorage.getItem("dc-view") || "grid",
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const resultsStart = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const navigate = useNavigate();
  const section = params.get("section") || "all";
  const query = new URLSearchParams(params);
  query.delete("section");
  if (section === "unread") query.set("read", "false");
  if (section === "favorites") query.set("favorite", "true");
  if (section === "recent") query.set("past_days", "7");
  if (section === "trash") query.set("trash", "true");
  const queryKey = query.toString();
  const data = useQuery({
    queryKey: ["items", queryKey],
    queryFn: ({ signal }) =>
      api<{ items: Item[]; total: number; limit: number; offset: number }>(
        `/items?${queryKey}`,
        { signal },
      ),
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      query.state.data?.items.some((i) => i.state === "processing")
        ? 5000
        : false,
  });
  const update = (key: string, value: string) => {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("offset");
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    });
  };
  useEffect(() => {
    const result = data.data;
    if (
      !result ||
      data.isPlaceholderData ||
      result.offset === 0 ||
      result.offset < result.total
    )
      return;
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        const offset =
          Math.max(0, Math.ceil(result.total / result.limit) - 1) *
          result.limit;
        if (offset) next.set("offset", String(offset));
        else next.delete("offset");
        return next;
      },
      { replace: true },
    );
  }, [data.data, data.isPlaceholderData, setParams]);
  useEffect(() => {
    setSearch(params.get("q") || "");
  }, [params.get("q")]);
  useEffect(() => {
    if (search === (params.get("q") || "")) return;
    const timer = setTimeout(() => update("q", search), 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    setSelected(new Set());
  }, [queryKey]);
  useEffect(() => {
    localStorage.setItem("dc-view", view);
  }, [view]);
  const currentCollection = collections.find(
    (c) => c.id === params.get("collection_id"),
  );
  const title =
    (tagBrowser ? "标签" : "") ||
    currentCollection?.name ||
    (params.get("platform")
      ? platformName(params.get("platform")!)
      : params.get("tag")
        ? `# ${params.get("tag")}`
        : {
            all: "资料库",
            unread: "稍后阅读",
            favorites: "收藏",
            recent: "最近添加",
            trash: "回收站",
          }[section] || "资料库");
  const toggle = (id: string) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const updateItem = async (id: string, value: Record<string, unknown>) => {
    try {
      await patch(`/items/${id}`, value);
      onRefresh();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const bulk = async (value: Record<string, unknown>) => {
    setBusy(true);
    const ids = [...selected];
    const results = await Promise.allSettled(
      ids.map((id) => patch(`/items/${id}`, value)),
    );
    const failed = ids.filter((_, i) => results[i].status === "rejected");
    onRefresh();
    setSelected(new Set(failed));
    setBusy(false);
    toast(
      failed.length
        ? `${ids.length - failed.length} 项已完成，${failed.length} 项未完成`
        : `已更新 ${ids.length} 项`,
      !!failed.length,
    );
  };
  const saveFilters = savedFilters(query);
  const chosenTags = selectedTags(params);
  const activeFilters = [
    "platform",
    "date_from",
    "date_to",
    "state",
    "read",
    "favorite",
  ].filter((key) => params.has(key));
  return (
    <div className={`library page-enter ${tagBrowser ? "tag-library" : ""}`}>
      <header className="library-header">
        <div className="page-heading">
          <h1>{title}</h1>
          {data.data && (
            <span className="total-count">
              {data.data.total}
              {tagBrowser ? " 份资料" : ""}
            </span>
          )}
          {currentCollection?.filters && (
            <Sparkle size={19} className="muted" />
          )}
        </div>
        <div className="header-actions">
          <Button
            tone="ghost"
            onClick={() => navigate("/settings?tab=connections")}
          >
            <span className="connection-dot" />
            API 接入
          </Button>
          <Button tone="primary" onClick={onAdd}>
            <Plus size={18} />
            添加资料
          </Button>
        </div>
      </header>
      {tagBrowser && <TagExplorer />}
      <div className="library-toolbar" ref={resultsStart}>
        <ToggleGroup.Root
          type="single"
          className="type-tabs"
          value={params.get("kind") || "all"}
          onValueChange={(value) => {
            if (value) update("kind", value === "all" ? "" : value);
          }}
          aria-label="资料类型"
        >
          {[
            { label: "全部", value: "" },
            { label: "文章", value: "article,note,link" },
            { label: "图片", value: "image" },
            { label: "视频", value: "video" },
            { label: "音频", value: "audio" },
            { label: "文档", value: "pdf,document,file" },
          ].map((tab) => (
            <ToggleGroup.Item
              key={tab.label}
              value={tab.value || "all"}
              className={
                (params.get("kind") || "") === tab.value ? "selected" : ""
              }
            >
              {tab.label}
            </ToggleGroup.Item>
          ))}
        </ToggleGroup.Root>
        <div className="view-switch" aria-label="视图">
          <button
            className={view === "grid" ? "selected" : ""}
            aria-label="网格视图"
            aria-pressed={view === "grid"}
            onClick={() => setView("grid")}
          >
            <SquaresFour size={18} />
          </button>
          <button
            className={view === "list" ? "selected" : ""}
            aria-label="列表视图"
            aria-pressed={view === "list"}
            onClick={() => setView("list")}
          >
            <ListBullets size={18} />
          </button>
        </div>
      </div>
      <div className="filter-toolbar">
        <div className="library-search">
          <MagnifyingGlass size={18} />
          <input
            aria-label="搜索资料"
            placeholder="搜索标题、正文与标签…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button
              className="icon-button"
              aria-label="清除搜索"
              onClick={() => setSearch("")}
            >
              <X size={15} />
            </button>
          )}
        </div>
        <button
          className={`filter-button ${activeFilters.length || chosenTags.length ? "active" : ""}`}
          onClick={() => setFiltersOpen(true)}
        >
          <SlidersHorizontal size={17} />
          筛选
          {activeFilters.length + chosenTags.length > 0 && (
            <span className="filter-dot" />
          )}
        </button>
        <Select
          label="排序"
          className="sort-select"
          value={params.get("sort") || "newest"}
          onValueChange={(value) => update("sort", value)}
          options={[
            { value: "newest", label: "最新添加" },
            { value: "oldest", label: "最早添加" },
            { value: "title", label: "标题排序" },
          ]}
        />
        <Hint label="保存为智能视图">
          <button
            className="icon-button"
            aria-label="保存为智能视图"
            onClick={() => setSaveOpen(true)}
          >
            <BookmarkSimple size={18} />
          </button>
        </Hint>
      </div>
      {(activeFilters.length > 0 ||
        chosenTags.length > 0 ||
        params.get("q")) && (
        <div className="active-filters">
          {chosenTags.map((tag) => (
            <button
              key={`tag-${tag}`}
              onClick={() => setParams((previous) => toggleTag(previous, tag))}
            >
              #{tag.replace(/^#/, "")}
              <X size={12} />
            </button>
          ))}
          {params.get("q") && (
            <button
              onClick={() => {
                setSearch("");
                update("q", "");
              }}
            >
              “{params.get("q")}”<X size={12} />
            </button>
          )}
          {activeFilters.map((key) => (
            <button key={key} onClick={() => update(key, "")}>
              {key === "platform"
                ? platformName(params.get(key)!)
                : key === "tag"
                  ? `#${params.get(key)}`
                  : key === "date_from"
                    ? `从 ${params.get(key)!.slice(0, 10)}`
                    : key === "date_to"
                      ? `截至 ${params.get(key)!.slice(0, 10)}`
                      : key === "read"
                        ? params.get(key) === "true"
                          ? "已读"
                          : "未读"
                        : key === "favorite"
                          ? "已收藏"
                          : params.get(key)}
              <X size={12} />
            </button>
          ))}
          <button
            className="clear-filters"
            onClick={() => {
              setSearch("");
              setParams(section !== "all" ? { section } : {});
            }}
          >
            清除
          </button>
        </div>
      )}
      {data.isPending ? (
        <div className={`items-grid skeleton-grid`}>
          {Array.from({ length: 8 }, (_, i) => (
            <div className="skeleton-card" key={i}>
              <div />
              <span />
              <span />
            </div>
          ))}
        </div>
      ) : data.isError ? (
        <ErrorState message={data.error.message} retry={() => data.refetch()} />
      ) : data.data.items.length === 0 ? (
        <div className="empty">
          <span className="empty-icon">
            <SquaresFour size={30} weight="duotone" />
          </span>
          <h2>
            {chosenTags.length
              ? "没有匹配这些标签的资料"
              : facets?.total === 0 && section === "all"
                ? "从第一份资料开始"
                : "这里还没有资料"}
          </h2>
          <div className="empty-actions">
            {chosenTags.length > 0 && (
              <Button
                onClick={() =>
                  setParams((previous) => {
                    const next = new URLSearchParams(previous);
                    next.delete("tags");
                    next.delete("tag");
                    next.delete("offset");
                    return next;
                  })
                }
              >
                清除标签
              </Button>
            )}
            <Button tone="primary" onClick={onAdd}>
              <Plus size={17} />
              添加资料
            </Button>
            {facets?.total === 0 && <Button onClick={onSeed}>查看示例</Button>}
          </div>
        </div>
      ) : (
        <>
          <LayoutGroup>
            <div
              className={`${view === "grid" ? "items-grid" : "items-list"} ${data.isPlaceholderData ? "refreshing" : ""}`}
            >
              {data.data.items.map((item, index) => (
                <ItemCard
                  key={item.id}
                  item={item}
                  index={index}
                  view={view}
                  selected={selected.has(item.id)}
                  selecting={selected.size > 0}
                  onToggle={() => toggle(item.id)}
                  onPatch={(value) => updateItem(item.id, value)}
                  onMove={() => {
                    setSelected(new Set([item.id]));
                    setMoveOpen(true);
                  }}
                />
              ))}
            </div>
          </LayoutGroup>
          <Pagination
            label="资料"
            page={Math.floor(data.data.offset / data.data.limit) + 1}
            totalPages={Math.ceil(data.data.total / data.data.limit)}
            disabled={data.isPlaceholderData}
            onPageChange={(page) => {
              update("offset", String((page - 1) * data.data!.limit));
              resultsStart.current?.scrollIntoView({
                block: "start",
                behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
                  ? "instant"
                  : "smooth",
              });
            }}
          />
          <div className="library-end">
            <span className="end-line" />
            <span>{data.data.total} 份资料</span>
            <span className="end-line" />
          </div>
        </>
      )}
      {selected.size > 0 && (
        <div className="selection-bar">
          <button
            className="selection-count"
            onClick={() =>
              setSelected(new Set(data.data?.items.map((i) => i.id)))
            }
          >
            <CheckSquare size={18} />
            {selected.size} 项
          </button>
          <span className="separator" />
          <button disabled={busy} onClick={() => bulk({ favorite: true })}>
            <Star size={17} />
            <span>收藏</span>
          </button>
          <button disabled={busy} onClick={() => setMoveOpen(true)}>
            <FolderSimple size={17} />
            <span>加入合集</span>
          </button>
          <button
            disabled={busy}
            onClick={() => bulk({ deleted: section !== "trash" })}
          >
            {section === "trash" ? (
              <ArrowCounterClockwise size={17} />
            ) : (
              <Trash size={17} />
            )}
            <span>{section === "trash" ? "还原" : "移到回收站"}</span>
          </button>
          <span className="separator" />
          <button aria-label="退出选择" onClick={() => setSelected(new Set())}>
            <X size={18} />
          </button>
        </div>
      )}
      <Modal open={filtersOpen} onOpenChange={setFiltersOpen} title="筛选">
        <div className="filter-form">
          <label>
            来源
            <Select
              label="来源"
              value={params.get("platform") || ""}
              onValueChange={(value) => update("platform", value)}
              options={[
                { value: "", label: "全部来源" },
                ...(facets?.platforms || []).map((p) => ({
                  value: p.name,
                  label: platformName(p.name),
                })),
              ]}
            />
          </label>
          <label>
            标签
            <Select
              label="标签"
              value={params.get("tag") || ""}
              onValueChange={(value) => update("tag", value)}
              options={[
                { value: "", label: "全部标签" },
                ...(facets?.tags || []).map((t) => ({
                  value: t.name,
                  label: t.name,
                })),
              ]}
            />
          </label>
          <label>
            日期依据
            <Select
              label="日期依据"
              value={params.get("date_field") || "received_at"}
              onValueChange={(value) => update("date_field", value)}
              options={[
                { value: "received_at", label: "收集时间" },
                { value: "published_at", label: "发布时间" },
                { value: "captured_at", label: "采集时间" },
              ]}
            />
          </label>
          <div className="form-row">
            <label>
              开始日期
              <input
                type="date"
                value={dateInput(params.get("date_from"))}
                onChange={(e) => update("date_from", startDate(e.target.value))}
              />
            </label>
            <label>
              结束日期
              <input
                type="date"
                value={dateInput(params.get("date_to"), true)}
                onChange={(e) => update("date_to", endDate(e.target.value))}
              />
            </label>
          </div>
          <label>
            阅读状态
            <Select
              label="阅读状态"
              value={params.get("read") || ""}
              onValueChange={(value) => update("read", value)}
              options={[
                { value: "", label: "全部" },
                { value: "false", label: "未读" },
                { value: "true", label: "已读" },
              ]}
            />
          </label>
          <div className="modal-actions">
            <Button
              onClick={() => {
                setParams(section !== "all" ? { section } : {});
                setFiltersOpen(false);
              }}
            >
              重置
            </Button>
            <Button tone="primary" onClick={() => setFiltersOpen(false)}>
              完成
            </Button>
          </div>
        </div>
      </Modal>
      <CollectionModal
        open={saveOpen}
        onOpenChange={setSaveOpen}
        onComplete={onRefresh}
        filters={saveFilters}
      />
      <Modal open={moveOpen} onOpenChange={setMoveOpen} title="加入合集">
        <div className="collection-picker">
          {collections
            .filter((c) => !c.filters)
            .map((c) => (
              <button
                key={c.id}
                onClick={async () => {
                  setBusy(true);
                  try {
                    for (const id of selected) {
                      const current = await api<{ collection_ids: string[] }>(
                        `/items/${id}`,
                      );
                      await patch(`/items/${id}`, {
                        collection_ids: [
                          ...new Set([...current.collection_ids, c.id]),
                        ],
                      });
                    }
                    setMoveOpen(false);
                    onRefresh();
                    setSelected(new Set());
                    toast("已加入合集");
                  } catch (e) {
                    toast((e as Error).message, true);
                  } finally {
                    setBusy(false);
                  }
                }}
                disabled={busy}
              >
                <FolderSimple size={20} />
                <span>{c.name}</span>
                <Plus size={17} />
              </button>
            ))}
          {!collections.some((c) => !c.filters) && (
            <p className="empty-small">先从侧栏新建一个合集</p>
          )}
        </div>
      </Modal>
    </div>
  );
}

function ItemCard({
  item,
  index,
  view,
  selected,
  selecting,
  onToggle,
  onPatch,
  onMove,
}: {
  item: Item;
  index: number;
  view: string;
  selected: boolean;
  selecting: boolean;
  onToggle: () => void;
  onPatch: (v: Record<string, unknown>) => void;
  onMove: () => void;
}) {
  const [shareOpen, setShareOpen] = useState(false);
  const check = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onToggle();
  };
  return (
    <m.article
      layout="position"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        opacity: { duration: 0.2, delay: Math.min(index, 8) * 0.025 },
        y: { type: "spring", stiffness: 400, damping: 35 },
        layout: { type: "spring", stiffness: 400, damping: 35 },
      }}
      className={`item-card ${selected ? "is-selected" : ""} ${selecting ? "is-selecting" : ""} kind-${item.kind}`}
    >
      <Link
        to={`/item/${item.id}`}
        className="item-link"
        onClick={(e) => {
          if (selecting) {
            e.preventDefault();
            onToggle();
          }
        }}
      >
        <ItemCover
          src={item.cover_url}
          kind={item.kind}
          summary={item.summary}
          duration={item.duration}
          eager={index < 4}
        />
        <div className="item-body">
          <div className="item-source">
            <PlatformIcon platform={item.platform} size={14} />
            <span>{item.author || platformName(item.platform)}</span>
            <span className="source-date">{formatDate(item.received_at)}</span>
          </div>
          <h2>{item.title}</h2>
          {view === "list" && item.summary && <p>{item.summary}</p>}
          <div className="item-meta">
            <span>
              {item.content_type === "x_thread"
                ? `${item.thread_count} 帖`
                : item.tags[0] || kindNames[item.kind]}
            </span>
            {item.state === "processing" ? (
              <span className="processing-dot" title="正在后台处理" />
            ) : item.state === "needs_attention" ? (
              <span className="attention-dot" title="后台处理需要检查" />
            ) : !item.read ? (
              <span className="unread-dot" title="未读" />
            ) : (
              <Check size={13} className="muted" />
            )}
          </div>
        </div>
      </Link>
      <button
        className={`card-select ${selected ? "checked" : ""}`}
        aria-label={selected ? `取消选择 ${item.title}` : `选择 ${item.title}`}
        onClick={check}
      >
        {selected && <Check size={13} weight="bold" />}
      </button>
      <div className="card-actions">
        <button
          className={`icon-button favorite ${item.favorite ? "saved" : ""}`}
          aria-label={item.favorite ? "取消收藏" : "收藏资料"}
          onClick={() => onPatch({ favorite: !item.favorite })}
        >
          <Star size={18} weight={item.favorite ? "fill" : "regular"} />
        </button>
        <Menu>
          {!item.deleted_at && (
            <MenuItem onSelect={() => setShareOpen(true)}>
              <ShareNetwork size={17} />
              分享
            </MenuItem>
          )}
          <MenuItem onSelect={() => onPatch({ read: !item.read })}>
            <BookmarkSimple size={17} />
            {item.read ? "标为未读" : "标为已读"}
          </MenuItem>
          <MenuItem onSelect={onMove}>
            <FolderSimple size={17} />
            加入合集
          </MenuItem>
          <MenuItem onSelect={onToggle}>
            <CheckSquare size={17} />
            选择
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            danger={!item.deleted_at}
            onSelect={() => onPatch({ deleted: !item.deleted_at })}
          >
            {item.deleted_at ? (
              <ArrowCounterClockwise size={17} />
            ) : (
              <Trash size={17} />
            )}{" "}
            {item.deleted_at ? "还原" : "移到回收站"}
          </MenuItem>
        </Menu>
      </div>
      <ShareModal id={item.id} open={shareOpen} onOpenChange={setShareOpen} />
    </m.article>
  );
}
