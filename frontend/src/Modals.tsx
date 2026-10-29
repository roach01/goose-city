import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type DragEvent,
} from "react";
import {
  UploadSimple,
  LinkSimple,
  TextT,
  X,
  File,
  CheckCircle,
  FolderSimple,
  Sparkle,
} from "@phosphor-icons/react";
import { post, uploadFile } from "./api";
import type { Collection, Asset } from "./types";
import { formatBytes } from "./types";
import { Select, Button, Modal, useToast } from "./ui";
import { httpUrlSchema, collectionSchema } from "./validation";

export function ImportModal({
  open,
  onOpenChange,
  initialValue,
  initialTitle,
  initialFiles,
  initialContext,
  collections,
  onComplete,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initialValue: string;
  initialTitle: string;
  initialFiles: File[];
  initialContext: { text: string; url: string } | null;
  collections: Collection[];
  onComplete: (id?: string) => void;
}) {
  const [mode, setMode] = useState<"link" | "files" | "text">("link");
  const [value, setValue] = useState("");
  const [title, setTitle] = useState("");
  const [caption, setCaption] = useState("");
  const [collection, setCollection] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const requestIds = useRef(new Map<string, string>());
  const toast = useToast();
  useEffect(() => {
    if (open) {
      setValue(initialValue);
      setTitle(initialTitle);
      setCaption(initialContext?.text || "");
      if (initialFiles.length) {
        setFiles(initialFiles);
        setMode("files");
      } else if (initialValue)
        setMode(/^https?:\/\/\S+$/.test(initialValue) ? "link" : "text");
    }
  }, [open, initialValue, initialTitle, initialFiles, initialContext]);
  const platformFor = (url: string) => {
    try {
      const host = new URL(url).hostname;
      return host.includes("mp.weixin.qq.com")
        ? "wechat"
        : host.includes("instagram.com")
          ? "instagram"
          : /(^|\.)[xt]witter.com$|(^|\.)x.com$/.test(host)
            ? "x"
            : host.includes("youtu")
              ? "youtube"
              : host.includes("bilibili")
                ? "bilibili"
                : host.includes("xiaohongshu") || host.includes("xhslink")
                  ? "xiaohongshu"
                  : "web";
    } catch {
      return "web";
    }
  };
  const send = async (payload: unknown, key: string) => {
    let id = requestIds.current.get(key);
    if (!id) {
      id = crypto.randomUUID();
      requestIds.current.set(key, id);
    }
    return postIngestion(payload, id, controller.current?.signal);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setProgress(0);
    controller.current = new AbortController();
    try {
      let lastId: string | undefined;
      if (mode === "files") {
        if (!files.length) throw new Error("请选择文件");
        const sharedLink = httpUrlSchema.safeParse(initialContext?.url);
        let completed = 0;
        for (const file of files) {
          setPhase(file.name);
          const asset = await uploadFile(
            file,
            (amount, step) => {
              setProgress(
                Math.round(((completed + amount / 100) / files.length) * 100),
              );
              setPhase(`${file.name} · ${step}`);
            },
            controller.current.signal,
          );
          const kind = kindFor(asset);
          const result = await send(
            {
              title:
                files.length === 1 && title
                  ? title
                  : file.name.replace(/\.[^.]+$/, ""),
              kind,
              source: {
                platform: sharedLink.success
                  ? platformFor(sharedLink.data)
                  : "upload",
                url: sharedLink.success ? sharedLink.data : undefined,
              },
              summary: caption.slice(0, 50000),
              metadata: initialContext
                ? { share: { ...initialContext, caption } }
                : {},
              assets: [
                {
                  asset_id: asset.id,
                  role:
                    kind === "video"
                      ? "video"
                      : kind === "audio"
                        ? "audio"
                        : "original",
                },
              ],
              collection_ids: collection ? [collection] : [],
            },
            `${file.name}:${file.size}:${file.lastModified}`,
          );
          lastId = result.item_id;
          completed++;
        }
      } else {
        if (!value.trim())
          throw new Error(mode === "link" ? "请输入链接" : "请输入文字");
        if (mode === "link") {
          const checked = httpUrlSchema.safeParse(value.trim());
          if (!checked.success)
            throw new Error(checked.error.issues[0].message);
        }
        const payload =
          mode === "link"
            ? {
                title,
                kind: "link",
                summary: caption.slice(0, 50000),
                metadata: initialContext
                  ? { share: { ...initialContext, caption } }
                  : {},
                source: {
                  platform: platformFor(value.trim()),
                  url: value.trim(),
                },
                collection_ids: collection ? [collection] : [],
              }
            : {
                title:
                  title ||
                  value
                    .trim()
                    .split("\n")[0]
                    .replace(/^#+\s*/, "")
                    .slice(0, 100),
                kind: "note",
                source: { platform: "note" },
                raw_text: value,
                parsed: { markdown: value },
                collection_ids: collection ? [collection] : [],
              };
        lastId = (await send(payload, JSON.stringify(payload))).item_id;
      }
      toast(mode === "files" ? `已归档 ${files.length} 个文件` : "已保存");
      setFiles([]);
      setValue("");
      setTitle("");
      requestIds.current.clear();
      onComplete(files.length > 1 ? undefined : lastId);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const close = (value: boolean) => {
    if (!value && busy) controller.current?.abort();
    if (!value) {
      setFiles([]);
      setValue("");
      setTitle("");
      setCaption("");
      setError("");
      requestIds.current.clear();
    }
    onOpenChange(value);
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (!busy) {
      setFiles(Array.from(e.dataTransfer.files));
      setMode("files");
    }
  };
  return (
    <Modal open={open} onOpenChange={close} title="添加资料">
      <form onSubmit={submit} className="import-form">
        <div className="segmented">
          {[
            { id: "link", label: "链接", icon: LinkSimple },
            { id: "files", label: "文件", icon: UploadSimple },
            { id: "text", label: "文字", icon: TextT },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              disabled={busy}
              className={mode === id ? "selected" : ""}
              onClick={() => {
                setMode(id as typeof mode);
                setError("");
              }}
            >
              <Icon size={17} />
              {label}
            </button>
          ))}
        </div>
        {mode === "link" ? (
          <label className="sr-label">
            链接
            <input
              autoFocus
              type="url"
              placeholder="粘贴文章、视频或网页链接"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              required
              disabled={busy}
            />
          </label>
        ) : mode === "text" ? (
          <textarea
            className="note-input"
            aria-label="文字内容"
            autoFocus
            placeholder="写下想法，或粘贴 Markdown…"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            required
            disabled={busy}
          />
        ) : (
          <>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              onChange={(e) => setFiles(Array.from(e.target.files || []))}
            />
            <button
              type="button"
              className={`drop-zone ${dragging ? "dragging" : ""}`}
              onClick={() => input.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={drop}
              disabled={busy}
            >
              <span className="upload-symbol">
                <UploadSimple size={28} />
              </span>
              <strong>拖放文件到这里</strong>
              <span>或点击选择</span>
            </button>
            {files.length > 0 && (
              <div className="upload-files">
                {files.map((file, i) => (
                  <div key={`${file.name}-${i}`}>
                    <File size={19} />
                    <span>
                      {file.name}
                      <small>{formatBytes(file.size)}</small>
                    </span>
                    <button
                      className="icon-button"
                      type="button"
                      disabled={busy}
                      aria-label={`移除 ${file.name}`}
                      onClick={() =>
                        setFiles((previous) =>
                          previous.filter((_, index) => index !== i),
                        )
                      }
                    >
                      <X size={16} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
        {mode !== "text" && initialContext?.text && (
          <label>
            附注
            <textarea
              aria-label="分享附注"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              disabled={busy}
            />
          </label>
        )}
        <label>
          标题
          <input
            placeholder="给这份资料起个名字（选填）"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={busy}
          />
        </label>
        {collections.some((c) => !c.filters) && (
          <label>
            合集
            <Select
              label="合集"
              value={collection}
              onValueChange={setCollection}
              options={[
                { value: "", label: "不加入合集" },
                ...collections
                  .filter((c) => !c.filters)
                  .map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
          </label>
        )}
        {busy && mode === "files" && (
          <div className="upload-progress">
            <div>
              <span>{phase}</span>
              <span>{progress}%</span>
            </div>
            <progress value={progress} max={100} />
          </div>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {mode === "link" && (
          <p className="field-hint">
            保存链接后，可由中间件追加原件和解析正文。
          </p>
        )}
        <div className="modal-actions">
          <Button type="button" onClick={() => close(false)}>
            {busy ? "暂停" : "取消"}
          </Button>
          <Button type="submit" tone="primary" disabled={busy}>
            {busy ? "正在保存…" : "保存"}
            {!busy && <CheckCircle size={17} />}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

async function postIngestion(
  payload: unknown,
  id: string,
  signal?: AbortSignal,
): Promise<{ item_id: string }> {
  const response = await fetch("/api/v1/ingestions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-DataCenter-Client": "web",
      "Idempotency-Key": id,
    },
    body: JSON.stringify(payload),
    credentials: "same-origin",
    signal,
  });
  if (!response.ok) {
    const value = await response.json();
    throw new Error(
      typeof value.detail === "string" ? value.detail : "保存失败",
    );
  }
  return response.json();
}
function kindFor(asset: Asset) {
  if (asset.mime_type.startsWith("image/")) return "image";
  if (asset.mime_type.startsWith("video/")) return "video";
  if (asset.mime_type.startsWith("audio/")) return "audio";
  if (asset.mime_type === "application/pdf") return "pdf";
  if (/\.(docx|xlsx|pptx|epub|html|txt|md|csv)$/i.test(asset.filename))
    return "document";
  return "file";
}

export function CollectionModal({
  open,
  onOpenChange,
  onComplete,
  filters,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onComplete: () => void;
  filters?: Record<string, string | string[]>;
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState("sage");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const checked = collectionSchema.safeParse({ name, color });
    if (!checked.success) {
      toast(checked.error.issues[0].message, true);
      return;
    }
    setBusy(true);
    try {
      await post("/collections", { ...checked.data, filters: filters || null });
      setName("");
      onOpenChange(false);
      onComplete();
      toast(filters ? "智能视图已保存" : "合集已创建");
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={filters ? "保存为智能视图" : "新建合集"}
    >
      <form onSubmit={submit} className="collection-form">
        <span className={`collection-large-icon ${color}`}>
          {filters ? <Sparkle size={30} /> : <FolderSimple size={30} />}
        </span>
        <label>
          名称
          <input
            autoFocus
            placeholder={
              filters ? "例如：最近一周的设计文章" : "例如：创作灵感"
            }
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={100}
          />
        </label>
        <div className="color-picker" aria-label="合集颜色">
          {["sage", "blue", "rose", "amber", "gray"].map((value) => (
            <button
              type="button"
              key={value}
              aria-label={value}
              aria-pressed={color === value}
              className={`${value} ${color === value ? "chosen" : ""}`}
              onClick={() => setColor(value)}
            />
          ))}
        </div>
        <div className="modal-actions">
          <Button type="button" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="submit" tone="primary" disabled={busy}>
            保存
          </Button>
        </div>
      </form>
    </Modal>
  );
}
