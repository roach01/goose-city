import { useEffect } from "react";
import { ArrowSquareOut, File, WarningCircle } from "@phosphor-icons/react";
import Markdown, { PlainText } from "./Markdown";
import SmartImage, { imageVariant } from "./SmartImage";
import type { ThreadPost, XThread } from "./thread";
import { formatDate } from "./utils";

interface ThreadAsset {
  id: string;
  url: string;
  filename: string;
  mime_type: string;
  meta?: Record<string, unknown>;
  has_playback?: boolean;
}

function PostContent({
  post,
  assets,
  prefix,
}: {
  post: ThreadPost;
  assets: ThreadAsset[];
  prefix: string;
}) {
  const inline = [
    ...post.markdown.matchAll(/(?:asset:\/\/|\/api\/v1\/assets\/)([\w-]+)/g),
  ].map((match) => match[1]);
  const media = post.assets
    .map((ref) => ({
      ref,
      asset: assets.find((asset) => asset.id === ref.asset_id),
    }))
    .filter(
      (pair) =>
        pair.asset &&
        !inline.includes(pair.ref.asset_id) &&
        pair.ref.role !== "cover",
    );
  const cover = post.assets.find((ref) => ref.role === "cover");
  const poster = cover
    ? assets.find((asset) => asset.id === cover.asset_id)
    : undefined;
  return (
    <>
      {post.markdown ? (
        <Markdown
          content={post.markdown}
          assets={assets}
          anchorPrefix={prefix}
        />
      ) : post.text ? (
        <PlainText content={post.text} anchorPrefix={prefix} />
      ) : null}
      {media.length > 0 && (
        <div className="thread-media">
          {media.map(({ ref, asset }) => {
            if (!asset) return null;
            if (asset.mime_type.startsWith("image/"))
              return (
                <a
                  key={asset.id}
                  href={asset.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <SmartImage
                    src={imageVariant(asset.url, "display")}
                    alt={ref.alt || asset.filename}
                  />
                </a>
              );
            if (asset.mime_type.startsWith("video/"))
              return (
                <video
                  key={asset.id}
                  controls
                  playsInline
                  preload="none"
                  poster={
                    poster ? imageVariant(poster.url, "display") : undefined
                  }
                  src={
                    asset.url + (asset.has_playback ? "?variant=playback" : "")
                  }
                />
              );
            if (asset.mime_type.startsWith("audio/"))
              return (
                <audio key={asset.id} controls preload="none" src={asset.url} />
              );
            return (
              <a
                className="thread-attachment"
                key={asset.id}
                href={asset.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                <File size={17} />
                {ref.alt || asset.filename}
                <ArrowSquareOut size={14} />
              </a>
            );
          })}
        </div>
      )}
    </>
  );
}

export default function ThreadReader({
  thread,
  assets,
  publishedAt,
}: {
  thread: XThread;
  assets: ThreadAsset[];
  publishedAt?: string | null;
}) {
  useEffect(() => {
    try {
      const id = decodeURIComponent(location.hash.slice(1));
      if (thread.posts.some((post) => "post-" + post.id === id))
        document
          .getElementById(id)
          ?.scrollIntoView({ block: "start", behavior: "instant" });
    } catch {
      /* A malformed URL fragment must not block reading. */
    }
  }, [thread.root_id]);
  return (
    <section className="x-thread" aria-label="X 串文">
      <div className="thread-overview">
        <span>{thread.posts.length} 帖</span>
        {!thread.complete && (
          <span className="thread-partial">
            <WarningCircle size={15} />
            尚未收录完整
          </span>
        )}
      </div>
      <div className="thread-posts">
        {thread.posts.map((post, index) => (
          <article
            className={`thread-post ${post.status === "unavailable" ? "thread-unavailable" : ""}`}
            id={"post-" + post.id}
            key={post.id}
            aria-label={`第 ${index + 1} 条帖子`}
          >
            <header className="thread-post-header">
              <span className="thread-number">
                {String(index + 1).padStart(2, "0")}
              </span>
              {post.published_at &&
              !(
                index === 0 &&
                publishedAt &&
                Date.parse(post.published_at) === Date.parse(publishedAt)
              ) ? (
                <time dateTime={post.published_at}>
                  {formatDate(post.published_at, true)}
                </time>
              ) : (
                <span />
              )}
              <a
                href={post.url}
                target="_blank"
                rel="noopener noreferrer"
                className="icon-button"
                aria-label={`查看第 ${index + 1} 条原帖`}
                title="查看原帖"
              >
                <ArrowSquareOut size={15} />
              </a>
            </header>
            {post.reply_to_id &&
              thread.missing_ids.includes(post.reply_to_id) &&
              !thread.posts.some((row) => row.id === post.reply_to_id) && (
                <a
                  className="thread-gap"
                  href={`https://x.com/i/status/${post.reply_to_id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  前一条尚未收录
                  <ArrowSquareOut size={13} />
                </a>
              )}
            {post.status === "unavailable" && (
              <p className="thread-missing">
                <WarningCircle size={17} />
                {post.reason || "这条帖子暂时无法读取"}
              </p>
            )}
            <div className="thread-post-body">
              <PostContent
                post={post}
                assets={assets}
                prefix={`post-${post.id}-`}
              />
              {post.quote && (
                <blockquote className="thread-quote">
                  <header>
                    <strong>
                      {post.quote.author.name ||
                        (post.quote.author.handle
                          ? "@" + post.quote.author.handle
                          : "引用内容")}
                    </strong>
                    <a
                      href={post.quote.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="查看引用原帖"
                    >
                      <ArrowSquareOut size={14} />
                    </a>
                  </header>
                  <PostContent
                    post={post.quote}
                    assets={assets}
                    prefix={`post-${post.id}-quote-`}
                  />
                </blockquote>
              )}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
