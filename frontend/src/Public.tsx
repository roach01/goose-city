import { lazy, Suspense, useEffect, useRef, useState, useMemo } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowSquareOut,
  DownloadSimple,
  MagnifyingGlass,
  Copy,
  Globe,
  X,
} from "@phosphor-icons/react";
import { api } from "./api";
import type { Kind } from "./types";
import {
  kindNames,
  platformName,
  formatDate,
  formatBytes,
  formatDuration,
} from "./types";
import {
  Button,
  Logo,
  ErrorState,
  Select,
  PlatformIcon,
  KindIcon,
  useToast,
} from "./ui";
import Markdown, { PlainText } from "./Markdown";
import ItemCover from "./ItemCover";
import { getOutline, getPlainOutline } from "./outline";
import ArticleOutline, { useActiveSection } from "./ArticleOutline";
import SmartImage, { imageVariant } from "./SmartImage";
import { readingMarkdown } from "./reading";
import ThreadReader from "./ThreadReader";
import { asThread, threadOutline } from "./thread";
import { useReducedMotion } from "motion/react";
const PdfReader = lazy(() => import("./PdfReader"));

interface SharedAsset {
  id: string;
  url: string;
  filename: string;
  mime_type: string;
  size: number;
  role: string;
  has_playback: boolean;
  has_preview: boolean;
}
interface PublicItem {
  id: string;
  title: string;
  kind: Kind;
  platform: string;
  author: string;
  source_url: string | null;
  summary: string;
  tags: string[];
  published_at: string | null;
  published_precision: string | null;
  shared_at: string;
  cover_url: string | null;
  duration: number | null;
}
interface PublicDetail extends PublicItem {
  x_thread?: unknown;
  markdown: string;
  text: string;
  transcript: { start: number; end: number | null; text: string }[];
  assets: SharedAsset[];
  collection: { slug: string; title: string } | null;
}
interface Gallery {
  profile: { slug: string; title: string };
  total: number;
  items: PublicItem[];
  facets: {
    platforms: { name: string; count: number }[];
    kinds: { name: string; count: number }[];
    tags: { name: string; count: number }[];
  };
}

function PublicHeader() {
  return (
    <header className="public-header">
      <Link to="/public" aria-label="公开收藏">
        <Logo />
      </Link>
      <Link to="/" className="text-link">
        我的资料库
        <ArrowSquareOut size={15} />
      </Link>
    </header>
  );
}
export function PublicGallery() {
  const { slug } = useParams();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get("q") || "");
  const query = params.toString();
  const gallery = useInfiniteQuery({
    queryKey: ["public-gallery", slug || "default", query],
    queryFn: ({ pageParam }) =>
      api<Gallery>(
        `${slug ? `/public/galleries/${encodeURIComponent(slug)}` : "/public/gallery"}?${query}&offset=${pageParam}&limit=36`,
      ),
    initialPageParam: 0,
    getNextPageParam: (page, all) => {
      const count = all.reduce((sum, p) => sum + p.items.length, 0);
      return count < page.total ? count : undefined;
    },
  });
  const first = gallery.data?.pages[0];
  const items = gallery.data?.pages.flatMap((p) => p.items) || [];
  const update = (key: string, value: string) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value && value !== "all") next.set(key, value);
      else next.delete(key);
      return next;
    });
  useEffect(() => setSearch(params.get("q") || ""), [params.get("q")]);
  useEffect(() => {
    if (search === (params.get("q") || "")) return;
    const timer = setTimeout(() => update("q", search), 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    document.title = `${first?.profile.title || "公开收藏"} · 鹅城`;
    return () => {
      document.title = "鹅城";
    };
  }, [first?.profile.title]);
  return (
    <div className="public-shell">
      <PublicHeader />
      <main className="public-gallery">
        <div className="public-heading">
          <div>
            <Globe size={21} />
            <h1>{first?.profile.title || "公开收藏"}</h1>
          </div>
          {first && <span>{first.total} 份资料</span>}
        </div>
        <div className="public-tools">
          <div className="public-search">
            <MagnifyingGlass size={19} />
            <input
              aria-label="搜索公开收藏"
              placeholder="搜索收藏…"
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
          <Select
            label="资料类型"
            value={params.get("kind") || "all"}
            onValueChange={(value) => update("kind", value)}
            options={[
              { value: "all", label: "全部类型" },
              ...(first?.facets.kinds || []).map((v) => ({
                value: v.name,
                label: kindNames[v.name as Kind] || v.name,
              })),
            ]}
          />
          <Select
            label="来源"
            value={params.get("platform") || "all"}
            onValueChange={(value) => update("platform", value)}
            options={[
              { value: "all", label: "全部来源" },
              ...(first?.facets.platforms || []).map((v) => ({
                value: v.name,
                label: platformName(v.name),
              })),
            ]}
          />
        </div>
        {!!first?.facets.tags.length && (
          <div className="public-tags">
            {first.facets.tags.map((tag) => (
              <button
                key={tag.name}
                className={params.get("tag") === tag.name ? "active" : ""}
                onClick={() =>
                  update("tag", params.get("tag") === tag.name ? "" : tag.name)
                }
              >
                #{tag.name.replace(/^#/, "")}
              </button>
            ))}
          </div>
        )}
        {gallery.isPending ? (
          <div className="items-grid">
            {[1, 2, 3].map((n) => (
              <div className="skeleton-card" key={n} />
            ))}
          </div>
        ) : gallery.error ? (
          <ErrorState
            message={gallery.error.message}
            retry={() => void gallery.refetch()}
          />
        ) : items.length ? (
          <>
            <div className="items-grid public-grid">
              {items.map((item, index) => (
                <article
                  key={item.id}
                  className={`item-card kind-${item.kind}`}
                >
                  <Link className="item-link" to={`/s/${item.id}`}>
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
                        <span>
                          {item.author || platformName(item.platform)}
                        </span>
                        <time className="source-date">
                          {formatDate(item.published_at || item.shared_at)}
                        </time>
                      </div>
                      <h2>{item.title}</h2>
                      <div className="item-meta">
                        <span>{item.tags[0] || kindNames[item.kind]}</span>
                      </div>
                    </div>
                  </Link>
                </article>
              ))}
            </div>
            {gallery.hasNextPage && (
              <div className="load-more">
                <Button
                  disabled={gallery.isFetchingNextPage}
                  onClick={() => void gallery.fetchNextPage()}
                >
                  {gallery.isFetchingNextPage ? "加载中" : "加载更多"}
                </Button>
              </div>
            )}
          </>
        ) : (
          <div className="public-empty">
            <KindIcon kind="article" size={36} />
            <h2>{query ? "没有匹配的收藏" : "还没有公开收藏"}</h2>
            {query && (
              <Button
                onClick={() => {
                  setSearch("");
                  setParams({});
                }}
              >
                清除筛选
              </Button>
            )}
          </div>
        )}
      </main>
      <footer className="public-footer">
        <Logo small />
      </footer>
    </div>
  );
}

export function PublicReader() {
  const { token } = useParams();
  const toast = useToast();
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const reduceMotion = useReducedMotion();
  const detail = useQuery({
    queryKey: ["public-share", token],
    queryFn: () => api<PublicDetail>(`/public/shares/${token}`),
    retry: false,
  });
  const item = detail.data;
  useEffect(() => {
    document.title = `${item?.title || "分享"} · 鹅城`;
    return () => {
      document.title = "鹅城";
    };
  }, [item?.title]);
  const video = item?.assets.find((a) => a.mime_type.startsWith("video/"));
  const audio = item?.assets.find((a) => a.mime_type.startsWith("audio/"));
  const pdf = item?.assets.find((a) => a.mime_type === "application/pdf");
  const images =
    item?.assets.filter((a) => a.mime_type.startsWith("image/")) || [];
  const thread = useMemo(() => asThread(item?.x_thread), [item?.x_thread]);
  const body = useMemo(
    () =>
      item && !thread
        ? readingMarkdown(item.markdown || item.text || "", item.title)
        : "",
    [item?.markdown, item?.text, item?.title, thread],
  );
  const outline = useMemo(() => {
    const thread = asThread(item?.x_thread);
    return thread
      ? threadOutline(thread)
      : item?.markdown
        ? getOutline(body)
        : getPlainOutline(body);
  }, [body, item?.markdown, item?.x_thread]);
  const activeSection = useActiveSection(outline);
  return (
    <div className="public-shell">
      <PublicHeader />
      <div className="public-reader-toolbar">
        <Link
          to={item?.collection ? `/public/${item.collection.slug}` : "/public"}
          className="text-link"
        >
          <ArrowLeft size={17} />
          {item?.collection?.title || "公开收藏"}
        </Link>
        {item && (
          <button
            className="reader-toolbar-title"
            title={item.title}
            onClick={() =>
              window.scrollTo({
                top: 0,
                behavior: reduceMotion ? "instant" : "smooth",
              })
            }
          >
            {item.title}
          </button>
        )}
        <ArticleOutline entries={outline} active={activeSection} />
        <Button
          tone="ghost"
          aria-label="复制分享链接"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(location.href);
              toast("链接已复制");
            } catch {
              toast("请从地址栏复制链接", true);
            }
          }}
        >
          <Copy size={17} />
          分享
        </Button>
      </div>
      {detail.isPending ? (
        <div className="public-reading">
          <div className="skeleton-row" />
        </div>
      ) : detail.error ? (
        <ErrorState
          message={detail.error.message}
          retry={() => void detail.refetch()}
        />
      ) : (
        item && (
          <main className="public-reading">
            <div className="public-reader-source">
              <PlatformIcon platform={item.platform} size={16} />
              <span>{item.author || platformName(item.platform)}</span>
              {item.published_at && (
                <time>
                  {formatDate(
                    item.published_at,
                    true,
                    item.published_precision,
                  )}
                </time>
              )}
            </div>
            <h1>{item.title}</h1>
            {!!item.tags.length && (
              <div className="public-tags reader-tag-list">
                {item.tags.map((tag) => (
                  <Link
                    key={tag}
                    to={`/public${item.collection ? `/${item.collection.slug}` : ""}?tag=${encodeURIComponent(tag)}`}
                  >
                    #{tag.replace(/^#/, "")}
                  </Link>
                ))}
              </div>
            )}
            {item.summary && <p className="public-summary">{item.summary}</p>}
            {!thread && video && (
              <div className="media-player">
                <video
                  ref={media}
                  src={
                    video.url + (video.has_playback ? "?variant=playback" : "")
                  }
                  controls
                  playsInline
                  preload="metadata"
                  poster={
                    item.cover_url
                      ? imageVariant(item.cover_url, "display")
                      : undefined
                  }
                />
              </div>
            )}
            {!thread && !video && audio && (
              <div className="public-audio">
                <KindIcon kind="audio" size={30} />
                <audio
                  ref={media}
                  src={audio.url}
                  controls
                  preload="metadata"
                />
              </div>
            )}
            {!thread && pdf && (
              <Suspense fallback={<div className="skeleton-row" />}>
                <PdfReader url={pdf.url} />
              </Suspense>
            )}
            {item.kind === "image" && (
              <div className="public-images">
                {images.map((image) => (
                  <a
                    key={image.id}
                    href={image.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <SmartImage
                      src={imageVariant(image.url, "display")}
                      alt={image.filename}
                    />
                  </a>
                ))}
              </div>
            )}
            {(thread || body) && (
              <div className="markdown">
                {thread ? (
                  <ThreadReader
                    thread={thread}
                    assets={item.assets}
                    publishedAt={item.published_at}
                  />
                ) : item.markdown ? (
                  <Markdown content={body} assets={item.assets} />
                ) : (
                  <PlainText content={body} />
                )}
              </div>
            )}
            {!!item.transcript?.length && (
              <details className="public-transcript">
                <summary>字幕 · {item.transcript.length}</summary>
                {item.transcript.map((line, index) => (
                  <button
                    key={index}
                    disabled={!video && !audio}
                    onClick={() => {
                      if (media.current) {
                        media.current.currentTime = line.start;
                        void media.current.play().catch(() => {});
                      }
                    }}
                  >
                    <time>{formatDuration(line.start)}</time>
                    <span>{line.text}</span>
                  </button>
                ))}
              </details>
            )}
            {!!item.assets.length && (
              <details className="public-attachments">
                <summary>附件 · {item.assets.length}</summary>
                {item.assets.map((asset) => (
                  <a key={asset.id} href={`${asset.url}?download=true`}>
                    <KindIcon
                      kind={
                        asset.mime_type === "application/pdf"
                          ? "pdf"
                          : asset.mime_type.startsWith("video/")
                            ? "video"
                            : asset.mime_type.startsWith("audio/")
                              ? "audio"
                              : "image"
                      }
                      size={18}
                    />
                    <span>
                      {asset.filename}
                      <small>{formatBytes(asset.size)}</small>
                    </span>
                    <DownloadSimple size={17} />
                  </a>
                ))}
              </details>
            )}
            <div className="reader-bottom">
              {item.source_url ? (
                <a
                  href={item.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  查看原始来源
                  <ArrowSquareOut size={15} />
                </a>
              ) : (
                <span />
              )}
              {item.collection && (
                <Link to={`/public/${item.collection.slug}`}>
                  更多收藏
                  <ArrowSquareOut size={15} />
                </Link>
              )}
            </div>
          </main>
        )
      )}
      <footer className="public-footer">
        <Logo small />
      </footer>
    </div>
  );
}
