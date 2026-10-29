import { Play } from "@phosphor-icons/react";
import type { Kind } from "./types";
import { formatDuration } from "./types";
import { KindIcon } from "./ui";
import SmartImage, { imageVariant } from "./SmartImage";

export default function ItemCover({
  src,
  kind,
  summary,
  duration,
  eager = false,
}: {
  src: string | null;
  kind: Kind;
  summary?: string;
  duration?: number | null;
  eager?: boolean;
}) {
  const image = !!src;
  return (
    <div className={`item-visual ${image ? "has-cover" : ""}`}>
      {image ? (
        <SmartImage
          src={imageVariant(src!, "thumbnail")}
          alt=""
          mode="cover"
          loading={eager ? "eager" : "lazy"}
        />
      ) : (
        <div className={`document-art ${kind === "pdf" ? "pdf-art" : ""}`}>
          <KindIcon kind={kind} size={40} />
          {summary && <p>{summary}</p>}
        </div>
      )}
      {kind === "video" && (
        <span className="play-preview">
          <Play size={19} weight="fill" />
        </span>
      )}
      {duration != null && duration > 0 && (
        <span className="duration">{formatDuration(duration)}</span>
      )}
      {kind === "pdf" && image && <span className="format-label">PDF</span>}
    </div>
  );
}
