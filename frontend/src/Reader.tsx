import { lazy, Suspense, useEffect, useRef, useState, useMemo } from "react";
import { useParams, Link, useNavigate, useLocation } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Tabs from "@radix-ui/react-tabs";
import { m, useScroll, useSpring } from "motion/react";
import Markdown, { PlainText } from "./Markdown";
import ShareModal from "./Sharing";
import LlmReferenceButton from "./LlmReference";
import { readingMarkdown } from "./reading";
import { getOutline, getPlainOutline } from "./outline";
import ArticleOutline, {
  OutlineLinks,
  useActiveSection,
} from "./ArticleOutline";
import SmartImage, { imageVariant } from "./SmartImage";
import ThreadReader from "./ThreadReader";
import { asThread, threadOutline } from "./thread";
import { navigateReading } from "./reading-position";
import ExcerptReader, { ExcerptList } from "./Excerpts";
import type { ExcerptDraft } from "./excerpt-anchor";
const PdfReader = lazy(() => import("./PdfReader"));
import {
  ArrowLeft,
  Star,
  Check,
  ArrowSquareOut,
  DownloadSimple,
  Info,
  TextAa,
  Trash,
  BookmarkSimple,
  Quotes,
  Sparkle,
  X,
  File,
  Clock,
  ArrowCounterClockwise,
  FolderSimple,
  FloppyDisk,
  ShareNetwork,
} from "@phosphor-icons/react";
import { api, patch, post } from "./api";
import type { Collection, ItemDetail, Revision } from "./types";
import { platformName, formatDate, formatBytes, formatDuration } from "./types";
import {
  Button,
  Menu,
  MenuItem,
  MenuSeparator,
  KindIcon,
  PlatformIcon,
  Modal,
  useToast,
  ErrorState,
  Select,
} from "./ui";

export default function Reader({
  collections,
  onRefresh,
}: {
  collections: Collection[];
  onRefresh: () => void;
}) {
  const { id } = useParams();
  const location = useLocation();
  const requestedExcerpt = location.hash.startsWith("#excerpt-")
    ? location.hash.slice(9)
    : "";
  const handledExcerpt = useRef("");
  const { scrollYProgress } = useScroll();
  const readingProgress = useSpring(scrollYProgress, {
    stiffness: 140,
    damping: 28,
  });
  const navigate = useNavigate();
  const client = useQueryClient();
  const toast = useToast();
  const detail = useQuery({
    queryKey: ["item", id],
    queryFn: () => api<ItemDetail>(`/items/${id}`),
    refetchInterval: (query) =>
      query.state.data?.state === "processing" ? 4000 : false,
  });
  const [tab, setTab] = useState("read");
  const [infoOpen, setInfoOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [fontSize, setFontSize] = useState(() =>
    Number(localStorage.getItem("dc-font-size") || 18),
  );
  const [selectedVersion, setSelectedVersion] = useState("");
  const [quote, setQuote] = useState("");
  const [note, setNote] = useState("");
  const [noteDirty, setNoteDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pendingQuote, setPendingQuote] = useState("");
  const [pendingLocator, setPendingLocator] = useState<Record<string, unknown>>(
    {},
  );
  const [excerptsOpen, setExcerptsOpen] = useState(false);
  const [focusExcerpt, setFocusExcerpt] = useState("");
  const [savingExcerpt, setSavingExcerpt] = useState(false);
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const version = useQuery({
    queryKey: ["revision", id, selectedVersion],
    queryFn: () => api<Revision>(`/items/${id}/revisions/${selectedVersion}`),
    enabled: !!selectedVersion,
  });
  const item = detail.data;
  const revision =
    tab === "versions" && selectedVersion ? version.data : item?.revision;
  const thread = useMemo(
    () => asThread(revision?.structured.x_thread),
    [revision?.structured.x_thread],
  );
  const bodyMarkdown = useMemo(
    () =>
      thread
        ? ""
        : readingMarkdown(revision?.markdown || "", item?.title || ""),
    [revision?.markdown, item?.title, thread],
  );
  const headings = useMemo(
    () =>
      thread
        ? threadOutline(thread)
        : revision?.markdown
          ? getOutline(bodyMarkdown)
          : getPlainOutline(revision?.text || ""),
    [bodyMarkdown, revision?.markdown, revision?.text, thread],
  );
  const activeSection = useActiveSection(
    headings,
    !!item && tab === "read",
    `${id}:${revision?.id}`,
  );
  useEffect(() => {
    if (item) document.title = `${item.title} · 鹅城`;
    return () => {
      document.title = "鹅城";
    };
  }, [item?.title]);
  useEffect(() => {
    setTab("read");
    setSelectedVersion("");
    setQuote("");
    setPendingQuote("");
    setPendingLocator({});
    setExcerptsOpen(false);
    setFocusExcerpt("");
    handledExcerpt.current = "";
    setNoteDirty(false);
  }, [id]);
  useEffect(() => {
    if (!requestedExcerpt) {
      handledExcerpt.current = "";
      return;
    }
    if (!item || handledExcerpt.current === `${id}:${requestedExcerpt}`) return;
    handledExcerpt.current = `${id}:${requestedExcerpt}`;
    if (item.annotations.some((entry) => entry.id === requestedExcerpt)) {
      setTab("read");
      setFocusExcerpt(requestedExcerpt);
    } else toast("这条摘录已不存在", true);
  }, [id, requestedExcerpt, item?.annotations]);
  useEffect(() => {
    if (item && !noteDirty) setNote(item.notes);
  }, [item?.notes, noteDirty]);
  useEffect(() => {
    localStorage.setItem("dc-font-size", String(fontSize));
  }, [fontSize]);
  const refresh = () => {
    detail.refetch();
    onRefresh();
  };
  const update = async (value: Record<string, unknown>) => {
    try {
      const next = await patch<ItemDetail>(`/items/${id}`, value);
      client.setQueryData(["item", id], next);
      onRefresh();
      return true;
    } catch (e) {
      toast((e as Error).message, true);
      return false;
    }
  };
  if (detail.isPending)
    return (
      <div className="reader-skeleton">
        <div />
        <div />
        <p />
        <p />
        <p />
      </div>
    );
  if (detail.isError || !item)
    return (
      <ErrorState
        message={detail.error?.message || "资料不存在"}
        retry={() => detail.refetch()}
      />
    );
  const mediaAsset = item.assets.find((a) =>
    a.mime_type.startsWith(item.kind === "audio" ? "audio/" : "video/"),
  );
  const pdf = item.assets.find((a) => a.mime_type === "application/pdf");
  const images = item.assets.filter(
    (a) => a.mime_type.startsWith("image/") && a.role !== "cover",
  );
  const annotate = async () => {
    if (savingExcerpt) return;
    setSavingExcerpt(true);
    try {
      await post(`/items/${id}/annotations`, {
        quote: pendingQuote,
        note: quote.trim(),
        locator: {
          ...pendingLocator,
          revision_id: pendingLocator.revision_id || revision?.id,
          ...(media.current ? { time: media.current.currentTime } : {}),
        },
      });
      setPendingQuote("");
      setQuote("");
      window.getSelection()?.removeAllRanges();
      refresh();
      toast("摘录已保存");
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setSavingExcerpt(false);
    }
  };
  const locateExcerpt = (annotationId: string) => {
    setExcerptsOpen(false);
    setTab("read");
    setFocusExcerpt(annotationId);
  };
  return (
    <Tabs.Root asChild value={tab} onValueChange={setTab}>
      <div className="reader page-enter">
        <header className="reader-toolbar">
          <div>
            <button
              className="icon-button"
              aria-label="返回资料库"
              onClick={() => navigate("/")}
            >
              <ArrowLeft />
            </button>
            <span className="toolbar-divider" />
            <KindIcon kind={item.kind} size={17} />
            <button
              className="reader-toolbar-title"
              title={item.title}
              onClick={() => navigateReading(null)}
            >
              {item.title}
            </button>
          </div>
          <div className="reader-actions">
            <button
              className="icon-button excerpt-entry"
              aria-label={`查看摘录（${item.annotations.length}）`}
              title="查看摘录"
              onClick={() => setExcerptsOpen(true)}
            >
              <Quotes />
              <span>{item.annotations.length || ""}</span>
            </button>
            <LlmReferenceButton id={item.id} disabled={!!item.deleted_at} />
            {tab === "read" && (
              <ArticleOutline entries={headings} active={activeSection} />
            )}
            <button
              className={`icon-button reader-secondary ${item.read ? "active" : ""}`}
              aria-label={item.read ? "标为未读" : "标为已读"}
              title={item.read ? "标为未读" : "标为已读"}
              onClick={() => update({ read: !item.read })}
            >
              {item.read ? <Check /> : <BookmarkSimple />}
            </button>
            <button
              className={`icon-button reader-secondary ${item.favorite ? "favorite saved" : ""}`}
              aria-label={item.favorite ? "取消收藏" : "收藏"}
              onClick={() => update({ favorite: !item.favorite })}
            >
              <Star weight={item.favorite ? "fill" : "regular"} />
            </button>
            <button
              className={`icon-button ${item.is_public ? "active" : ""}`}
              aria-label="分享资料"
              title="分享"
              onClick={() => setShareOpen(true)}
              disabled={!!item.deleted_at}
            >
              <ShareNetwork />
            </button>
            <button
              className={`icon-button reader-secondary ${infoOpen ? "active" : ""}`}
              aria-label="资料信息"
              onClick={() => setInfoOpen(true)}
            >
              <Info />
            </button>
            <Menu>
              <MenuItem onSelect={() => void update({ read: !item.read })}>
                <BookmarkSimple size={17} />
                {item.read ? "标为未读" : "标为已读"}
              </MenuItem>
              <MenuItem
                onSelect={() => void update({ favorite: !item.favorite })}
              >
                <Star size={17} />
                {item.favorite ? "取消收藏" : "收藏"}
              </MenuItem>
              <MenuItem onSelect={() => setInfoOpen(true)}>
                <Info size={17} />
                资料信息
              </MenuItem>
              <MenuSeparator />
              <MenuItem onSelect={() => setEditOpen(true)}>编辑资料</MenuItem>
              <MenuItem onSelect={() => setMoveOpen(true)}>
                <FolderSimple size={17} />
                加入合集
              </MenuItem>
              <MenuItem
                onSelect={() => {
                  setFontSize((v) => (v >= 22 ? 16 : v + 2));
                }}
              >
                <TextAa size={17} />
                调整字号 · {fontSize}
              </MenuItem>
              <MenuItem
                onSelect={async () => {
                  try {
                    await post(`/items/${id}/enrich`);
                    toast("已加入整理任务，可在设置中查看进度");
                  } catch (e) {
                    toast((e as Error).message, true);
                  }
                }}
              >
                <Sparkle size={17} />
                智能整理
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                onSelect={() => {
                  window.location.href = `/api/v1/items/${id}/export`;
                }}
              >
                <DownloadSimple size={17} />
                导出资料
              </MenuItem>
              <MenuItem
                danger={!item.deleted_at}
                onSelect={async () => {
                  if (await update({ deleted: !item.deleted_at })) {
                    toast(item.deleted_at ? "已还原" : "已移到回收站");
                    navigate("/");
                  }
                }}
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
          <m.div
            className="reading-progress"
            style={{ scaleX: readingProgress }}
          />
        </header>
        <Tabs.List className="reader-tabs" aria-label="资料视图">
          {[
            { id: "read", label: "阅读" },
            { id: "original", label: "原始材料" },
            {
              id: "notes",
              label: `笔记与摘录${item.annotations.length ? " · " + item.annotations.length : ""}`,
            },
            { id: "versions", label: "解析版本" },
          ].map((value) => (
            <Tabs.Trigger
              key={value.id}
              value={value.id}
              className={tab === value.id ? "selected" : ""}
            >
              {value.label}
              {tab === value.id && (
                <m.span className="tab-indicator" layoutId="reader-tab" />
              )}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value={tab} className="reader-layout">
          <div
            className="reader-content"
            style={{ "--reader-font": `${fontSize}px` } as React.CSSProperties}
          >
            <div
              className={`reader-heading ${tab !== "read" ? "compact-heading" : ""}`}
            >
              <h1>{item.title}</h1>
              <div className="reader-byline">
                <PlatformIcon platform={item.platform} />
                <span>{item.author || platformName(item.platform)}</span>
                {item.published_at && (
                  <>
                    <span className="middle-dot">·</span>
                    <time
                      className="published-date"
                      dateTime={item.published_at}
                    >
                      {formatDate(
                        item.published_at,
                        true,
                        item.published_precision,
                      )}
                    </time>
                  </>
                )}
                {item.is_demo && <span className="demo-label">示例</span>}
                {item.source_url && (
                  <a
                    className="reader-source-link"
                    href={item.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    原文
                    <ArrowSquareOut size={13} />
                  </a>
                )}
              </div>
              <div className="reader-tags">
                {item.tags.map((tag) => (
                  <Link to={`/tags?tags=${encodeURIComponent(tag)}`} key={tag}>
                    {tag}
                  </Link>
                ))}
              </div>
            </div>
            {tab === "read" && (
              <>
                {!thread && mediaAsset && (
                  <div className="media-player">
                    {item.kind === "audio" ? (
                      <div className="audio-player">
                        <span className="audio-cover">
                          <KindIcon kind="audio" size={38} />
                        </span>
                        <audio
                          ref={media}
                          controls
                          preload="metadata"
                          src={
                            mediaAsset.url +
                            (mediaAsset.has_playback ? "?variant=playback" : "")
                          }
                          onEnded={() => update({ read: true, progress: 1 })}
                        />
                      </div>
                    ) : (
                      <video
                        ref={media}
                        controls
                        playsInline
                        preload="metadata"
                        poster={
                          item.cover_url
                            ? imageVariant(item.cover_url, "display")
                            : undefined
                        }
                        src={
                          mediaAsset.url +
                          (mediaAsset.has_playback ? "?variant=playback" : "")
                        }
                        onEnded={() => update({ read: true, progress: 1 })}
                      />
                    )}
                  </div>
                )}
                {!thread && pdf && (
                  <div className="pdf-viewer">
                    <Suspense
                      fallback={
                        <div className="pdf-loading">正在载入 PDF…</div>
                      }
                    >
                      <PdfReader url={pdf.url} />
                    </Suspense>
                    <a
                      href={pdf.url}
                      target="_blank"
                      rel="noreferrer"
                      className="button"
                    >
                      打开 PDF 原文
                      <ArrowSquareOut size={16} />
                    </a>
                  </div>
                )}
                {item.kind === "image" && images.length > 0 && (
                  <div className="image-gallery">
                    {images.map((asset) => (
                      <a
                        key={asset.id}
                        href={asset.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <SmartImage
                          src={imageVariant(asset.url, "display")}
                          alt={asset.filename}
                        />
                      </a>
                    ))}
                  </div>
                )}
                {item.summary && (
                  <div className="reader-summary">{item.summary}</div>
                )}
                {!thread && !!revision?.structured.transcript?.length && (
                  <div className="transcript">
                    {revision.structured.transcript.map((cue, i) => (
                      <button
                        key={i}
                        onClick={() => {
                          if (media.current) {
                            media.current.currentTime = cue.start;
                            media.current.play().catch(() => {});
                          }
                        }}
                      >
                        <time>{formatDuration(cue.start)}</time>
                        <span>{cue.text}</span>
                      </button>
                    ))}
                  </div>
                )}
                <ExcerptReader
                  excerpts={item.annotations}
                  revisionId={revision?.id}
                  focusId={focusExcerpt}
                  onSelection={(draft: ExcerptDraft) => {
                    setPendingQuote(draft.quote);
                    setPendingLocator(draft.locator);
                  }}
                  onLocated={(found) => {
                    setFocusExcerpt("");
                    if (!found) {
                      setExcerptsOpen(true);
                      toast("当前正文无法准确定位，摘录内容仍已保留", true);
                    }
                  }}
                >
                  {thread ? (
                    <ThreadReader
                      thread={thread}
                      assets={item.assets}
                      publishedAt={item.published_at}
                    />
                  ) : revision?.markdown ? (
                    <Markdown content={bodyMarkdown} assets={item.assets} />
                  ) : revision?.text ? (
                    <PlainText content={revision.text} />
                  ) : !mediaAsset && !pdf && item.kind !== "image" ? (
                    <div className="reader-empty">
                      <LinkIconText />
                      <p>
                        {item.state === "processing"
                          ? "正在整理正文…"
                          : item.state === "link_only"
                            ? "已保存链接，等待中间件提交正文。"
                            : "原件已归档，可以在原始材料中查看。"}
                      </p>
                      {item.source_url && (
                        <a
                          className="button"
                          href={item.source_url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          打开来源
                          <ArrowSquareOut size={16} />
                        </a>
                      )}
                    </div>
                  ) : null}
                </ExcerptReader>
                <div className="reader-bottom">
                  <Button
                    tone={item.read ? "default" : "primary"}
                    onClick={() =>
                      update({ read: !item.read, progress: item.read ? 0 : 1 })
                    }
                  >
                    <Check size={17} />
                    {item.read ? "已读完" : "标为已读"}
                  </Button>
                  {item.source_url && (
                    <a href={item.source_url} target="_blank" rel="noreferrer">
                      查看原文
                      <ArrowSquareOut size={15} />
                    </a>
                  )}
                </div>
              </>
            )}
            {tab === "original" && (
              <div className="originals">
                <div className="asset-list">
                  {item.assets.map((asset, i) => (
                    <a
                      key={`${asset.id}-${i}`}
                      href={`${asset.url}?download=true`}
                      className="asset-row"
                    >
                      <span className="asset-icon">
                        <File size={25} />
                      </span>
                      <span>
                        <strong>{asset.filename}</strong>
                        <small>
                          {formatBytes(asset.size)} · {asset.mime_type}
                        </small>
                      </span>
                      <DownloadSimple size={19} />
                    </a>
                  ))}
                </div>
                <div className="capture-list">
                  <h2>采集记录</h2>
                  {item.captures.map((capture) => (
                    <div className="capture-row" key={capture.id}>
                      <Clock size={18} />
                      <div>
                        <strong>{formatDate(capture.received_at, true)}</strong>
                        <small>
                          {String(capture.source.platform || "")} ·{" "}
                          {String(capture.source.author || "")}
                        </small>
                      </div>
                      <a
                        href={`/api/v1/assets/${capture.raw_asset_id}/content?download=true`}
                        aria-label="下载原始请求"
                        title="下载原始请求"
                      >
                        <DownloadSimple size={18} />
                      </a>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {tab === "notes" && (
              <div className="notes-panel">
                <textarea
                  aria-label="个人笔记"
                  placeholder="记下重点、灵感，或你的判断…"
                  value={note}
                  onChange={(e) => {
                    setNote(e.target.value);
                    setNoteDirty(true);
                  }}
                />
                <div className="notes-actions">
                  <span aria-live="polite">
                    {saving
                      ? "正在保存…"
                      : noteDirty
                        ? "未保存的修改"
                        : note
                          ? "已保存"
                          : "仅自己可见"}
                  </span>
                  <Button
                    tone="primary"
                    disabled={!noteDirty || saving}
                    onClick={async () => {
                      setSaving(true);
                      if (await update({ notes: note })) {
                        setNoteDirty(false);
                        toast("笔记已保存");
                      }
                      setSaving(false);
                    }}
                  >
                    <FloppyDisk size={17} />
                    {saving ? "保存中" : "保存笔记"}
                  </Button>
                </div>
                <h2 className="excerpt-section-title">
                  摘录 <span>{item.annotations.length}</span>
                </h2>
                <ExcerptList
                  excerpts={item.annotations}
                  onLocate={locateExcerpt}
                />
              </div>
            )}
            {tab === "versions" && (
              <div className="versions-panel">
                {item.revisions.length === 0 ? (
                  <p className="empty-small">暂无解析版本</p>
                ) : (
                  <>
                    <label>
                      查看版本
                      <Select
                        label="查看版本"
                        value={
                          selectedVersion ||
                          item.revision?.id ||
                          item.revisions[0].id
                        }
                        onValueChange={setSelectedVersion}
                        options={item.revisions.map((r) => ({
                          value: r.id,
                          label: `${formatDate(r.created_at, true)} · ${String(r.parser.name || "中间件")}${r.id === item.revision?.id ? " · 当前" : ""}`,
                        }))}
                      />
                    </label>
                    {version.isPending && selectedVersion ? (
                      <div className="skeleton-row" />
                    ) : version.error ? (
                      <ErrorState message={version.error.message} />
                    ) : (
                      <>
                        <details className="parser-details">
                          <summary>解析信息</summary>
                          <pre className="parser-json">
                            {JSON.stringify(revision?.parser || {}, null, 2)}
                          </pre>
                        </details>
                        <div className="markdown">
                          <Markdown
                            content={revision?.markdown || revision?.text || ""}
                          />
                        </div>
                        {revision?.structured &&
                          Object.keys(revision.structured).length > 0 && (
                            <details>
                              <summary>结构化数据</summary>
                              <pre>
                                {JSON.stringify(revision.structured, null, 2)}
                              </pre>
                            </details>
                          )}
                      </>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
          {tab === "read" && headings.length > 0 && (
            <aside className="reader-outline">
              <span>目录</span>
              <OutlineLinks entries={headings} active={activeSection} />
            </aside>
          )}
        </Tabs.Content>
        <Modal
          open={excerptsOpen}
          onOpenChange={setExcerptsOpen}
          title={`摘录 · ${item.annotations.length}`}
        >
          <ExcerptList excerpts={item.annotations} onLocate={locateExcerpt} />
        </Modal>
        {pendingQuote && tab === "read" && (
          <div className="quote-bar">
            <Quotes size={19} />
            <span>
              {pendingQuote.slice(0, 35)}
              {pendingQuote.length > 35 ? "…" : ""}
            </span>
            <Button tone="primary" onClick={() => setQuote(" ")}>
              摘录
            </Button>
            <button
              className="icon-button"
              aria-label="取消摘录"
              onClick={() => setPendingQuote("")}
            >
              <X size={17} />
            </button>
          </div>
        )}
        <Modal
          open={!!quote}
          onOpenChange={(value) => {
            if (!value) setQuote("");
          }}
          title="保存摘录"
        >
          <div className="annotation-form">
            <blockquote>{pendingQuote}</blockquote>
            <textarea
              aria-label="摘录笔记"
              placeholder="添加想法（选填）"
              value={quote.trimStart()}
              onChange={(e) => setQuote(e.target.value || " ")}
            />
            <div className="modal-actions">
              <Button onClick={() => setQuote("")}>取消</Button>
              <Button
                tone="primary"
                disabled={savingExcerpt}
                onClick={annotate}
              >
                {savingExcerpt ? "保存中…" : "保存"}
              </Button>
            </div>
          </div>
        </Modal>
        <Modal open={infoOpen} onOpenChange={setInfoOpen} title="资料信息">
          <dl className="detail-list">
            <dt>来源</dt>
            <dd>{platformName(item.platform)}</dd>
            <dt>作者</dt>
            <dd>{item.author || "—"}</dd>
            <dt>发布时间</dt>
            <dd>
              {formatDate(item.published_at, true, item.published_precision)}
            </dd>
            <dt>采集时间</dt>
            <dd>{formatDate(item.captured_at, true)}</dd>
            <dt>收集时间</dt>
            <dd>{formatDate(item.received_at, true)}</dd>
            <dt>原始链接</dt>
            <dd>
              {item.source_url ? (
                <a href={item.source_url} target="_blank" rel="noreferrer">
                  {item.source_url}
                </a>
              ) : (
                "—"
              )}
            </dd>
            <dt>状态</dt>
            <dd>
              {{
                ready: "已归档",
                processing: "处理中",
                link_only: "仅链接",
                needs_attention: "处理需要检查",
              }[item.state] || item.state}
            </dd>
            <dt>资料 ID</dt>
            <dd className="mono">{item.id}</dd>
          </dl>
        </Modal>
        <ShareModal id={item.id} open={shareOpen} onOpenChange={setShareOpen} />
        <EditItem
          item={item}
          open={editOpen}
          onOpenChange={setEditOpen}
          onSave={update}
        />
        <Modal open={moveOpen} onOpenChange={setMoveOpen} title="加入合集">
          <div className="collection-picker">
            {collections
              .filter((c) => !c.filters)
              .map((c) => (
                <button
                  key={c.id}
                  onClick={async () => {
                    const ids = item.collection_ids.includes(c.id)
                      ? item.collection_ids.filter((id) => id !== c.id)
                      : [...item.collection_ids, c.id];
                    await update({ collection_ids: ids });
                  }}
                >
                  <FolderSimple size={20} />
                  <span>{c.name}</span>
                  {item.collection_ids.includes(c.id) ? (
                    <Check size={18} />
                  ) : (
                    <span />
                  )}
                </button>
              ))}
            {!collections.some((c) => !c.filters) && (
              <p className="empty-small">先从侧栏新建一个合集</p>
            )}
          </div>
        </Modal>
      </div>
    </Tabs.Root>
  );
}

function LinkIconText() {
  return <BookmarkSimple size={30} weight="light" />;
}
function EditItem({
  item,
  open,
  onOpenChange,
  onSave,
}: {
  item: ItemDetail;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSave: (v: Record<string, unknown>) => Promise<boolean>;
}) {
  const [title, setTitle] = useState(item.title);
  const [tags, setTags] = useState(item.tags.join("，"));
  const [summary, setSummary] = useState(item.summary);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setTitle(item.title);
      setTags(item.tags.join("，"));
      setSummary(item.summary);
    }
  }, [open, item]);
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="编辑资料">
      <form
        className="edit-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          if (
            await onSave({
              title,
              tags: tags
                .split(/[,，]/)
                .map((v) => v.trim())
                .filter(Boolean),
              summary,
            })
          )
            onOpenChange(false);
          setBusy(false);
        }}
      >
        <label>
          标题
          <input
            value={title}
            placeholder="资料标题"
            onChange={(e) => setTitle(e.target.value)}
            required
          />
        </label>
        <label>
          标签
          <input
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="用逗号分隔"
          />
        </label>
        <label>
          摘要
          <textarea
            value={summary}
            placeholder="用一两句话记录这份资料的重点（选填）"
            onChange={(e) => setSummary(e.target.value)}
          />
        </label>
        <div className="modal-actions">
          <Button type="button" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button tone="primary" type="submit" disabled={busy}>
            保存
          </Button>
        </div>
      </form>
    </Modal>
  );
}
