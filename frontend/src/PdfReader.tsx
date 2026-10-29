import { Suspense, useEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import { ErrorBoundary } from "react-error-boundary";
import { ArrowLeft, ArrowRight, Minus, Plus } from "@phosphor-icons/react";
import { Button, ErrorState } from "./ui";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();
const options = {
  cMapUrl: "/pdfjs/cmaps/",
  cMapPacked: true,
  standardFontDataUrl: "/pdfjs/standard_fonts/",
  wasmUrl: "/pdfjs/wasm/",
  useWasm: false,
  isEvalSupported: false,
};

export default function PdfReader({ url }: { url: string }) {
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [pages, setPages] = useState(0);
  const [page, setPage] = useState(1);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(200, Math.min(900, entry.contentRect.width - 24))),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    setPage(1);
    setPages(0);
    setScale(1);
  }, [url]);
  return (
    <div className="pdf-reader" ref={container}>
      <div className="pdf-toolbar" aria-label="PDF 阅读控制">
        <Button
          aria-label="上一页"
          disabled={page <= 1}
          onClick={() => setPage((p) => p - 1)}
        >
          <ArrowLeft size={16} />
        </Button>
        <span aria-live="polite">
          {page} / {pages || "…"}
        </span>
        <Button
          aria-label="下一页"
          disabled={page >= pages}
          onClick={() => setPage((p) => p + 1)}
        >
          <ArrowRight size={16} />
        </Button>
        <span className="pdf-toolbar-space" />
        <Button
          aria-label="缩小 PDF"
          disabled={scale <= 0.75}
          onClick={() => setScale((s) => Math.max(0.75, s - 0.25))}
        >
          <Minus size={16} />
        </Button>
        <button
          className="pdf-scale"
          onClick={() => setScale(1)}
          aria-label="适合宽度"
        >
          {Math.round(scale * 100)}%
        </button>
        <Button
          aria-label="放大 PDF"
          disabled={scale >= 2}
          onClick={() => setScale((s) => Math.min(2, s + 0.25))}
        >
          <Plus size={16} />
        </Button>
      </div>
      <div className="pdf-page">
        <ErrorBoundary
          resetKeys={[url]}
          fallbackRender={({ resetErrorBoundary }) => (
            <ErrorState message="PDF 暂时未能加载" retry={resetErrorBoundary} />
          )}
        >
          <Suspense fallback={<div className="pdf-loading">正在载入 PDF…</div>}>
            <Document
              file={url}
              options={options}
              onLoadSuccess={({ numPages }) => setPages(numPages)}
              loading={<div className="pdf-loading">正在载入 PDF…</div>}
            >
              <Page
                pageNumber={page}
                width={width * scale}
                loading={<div className="pdf-loading">正在渲染页面…</div>}
              />
            </Document>
          </Suspense>
        </ErrorBoundary>
      </div>
    </div>
  );
}
