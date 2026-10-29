import { useEffect, useRef, useState, type ReactNode } from "react";
import { ImageSquare } from "@phosphor-icons/react";

export function imageVariant(src: string, variant: "thumbnail" | "display") {
  if (
    !/^\/api\/v1\/(?:assets\/[^/]+|public\/shares\/[^/]+\/assets\/[^/]+)\/content(?:\?|$)/.test(
      src,
    )
  )
    return src;
  const url = new URL(src, "https://goose.invalid");
  url.searchParams.set("variant", variant);
  return url.pathname + url.search;
}

export default function SmartImage({
  src,
  alt = "",
  loading = "lazy",
  mode = "content",
  fallback,
  width,
  height,
}: {
  src: string;
  alt?: string;
  loading?: "lazy" | "eager";
  mode?: "content" | "cover" | "avatar";
  fallback?: ReactNode;
  width?: number;
  height?: number;
}) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const element = useRef<HTMLImageElement>(null);
  useEffect(() => {
    setReady(!!element.current?.complete && !!element.current.naturalWidth);
    setFailed(false);
  }, [src]);
  return (
    <span
      className={`smart-image image-${mode} ${ready ? "is-loaded" : ""} ${failed ? "is-failed" : ""}`}
    >
      {failed ? (
        fallback || (
          <span className="image-fallback">
            <ImageSquare size={28} />
            <span>图片暂时无法加载</span>
          </span>
        )
      ) : (
        <>
          {!ready && (
            <span className="image-loading" aria-hidden="true">
              <ImageSquare size={26} />
            </span>
          )}
          <img
            ref={element}
            src={src}
            alt={alt}
            loading={loading}
            decoding="async"
            width={width}
            height={height}
            onLoad={() => setReady(true)}
            onError={() => setFailed(true)}
          />
        </>
      )}
    </span>
  );
}
