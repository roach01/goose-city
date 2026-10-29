import { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CaretDown, Check, Copy, LinkBreak, X } from "@phosphor-icons/react";
import { api, post } from "./api";
import { Button, ErrorState, Modal, useToast } from "./ui";
import { formatDate } from "./types";

interface ReferenceState {
  id: string;
  created_at: string;
  expires_at: string;
}
interface Reference extends ReferenceState {
  url: string;
  copy_text: string;
}
const lifetimes = [1, 3, 6, 12];

export default function LlmReferenceButton({
  id,
  disabled = false,
}: {
  id: string;
  disabled?: boolean;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [hours, setHours] = useState(() => {
    const stored = Number(localStorage.getItem("dc-llm-hours"));
    return lifetimes.includes(stored) ? stored : 3;
  });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revoking, setRevoking] = useState("");
  const [manual, setManual] = useState<Reference | null>(null);
  const links = useQuery({
    queryKey: ["llm-links", id],
    queryFn: () => api<ReferenceState[]>(`/items/${id}/llm-links`),
    enabled: open,
    staleTime: 0,
    refetchInterval: open ? 30000 : false,
  });
  const copy = async () => {
    if (busy || disabled) return;
    setBusy(true);
    // Start the clipboard operation during the click, preserving browser user
    // activation while the server prepares the short-lived reference.
    const pending = post<Reference>(`/items/${id}/llm-links`, {
      expires_hours: hours,
    });
    try {
      let clipboardError = false;
      try {
        if (
          typeof ClipboardItem !== "undefined" &&
          navigator.clipboard?.write
        ) {
          await navigator.clipboard.write([
            new ClipboardItem({
              "text/plain": pending.then(
                (value) => new Blob([value.copy_text], { type: "text/plain" }),
              ),
            }),
          ]);
        } else {
          await navigator.clipboard.writeText((await pending).copy_text);
        }
      } catch {
        clipboardError = true;
      }
      const result = await pending;
      void client.invalidateQueries({ queryKey: ["llm-links", id] });
      if (clipboardError) {
        setManual(result);
      } else {
        toast(`已复制参考链接 · ${hours} 小时后失效`);
      }
    } catch (error) {
      toast((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (referenceId: string) => {
    if (revoking) return;
    setRevoking(referenceId);
    try {
      await api(`/items/${id}/llm-links/${referenceId}`, { method: "DELETE" });
      await client.invalidateQueries({ queryKey: ["llm-links", id] });
      if (manual?.id === referenceId) setManual(null);
      toast("临时链接已撤销");
    } catch (error) {
      toast((error as Error).message, true);
    } finally {
      setRevoking("");
    }
  };
  return (
    <>
      <div className="llm-copy-group">
        <button
          className="llm-copy-button"
          aria-label="Copy for LLM"
          title={`复制临时参考链接 · ${hours} 小时有效，仅当前内容及附件`}
          disabled={busy || disabled}
          onClick={() => void copy()}
        >
          <Copy size={17} className={busy ? "is-copying" : ""} />
          <span className="llm-label-full">
            {busy ? "生成中…" : "Copy for LLM"}
          </span>
          <span className="llm-label-short">{busy ? "…" : "LLM"}</span>
        </button>
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger asChild>
            <button
              className="llm-options-button"
              aria-label="临时链接设置"
              disabled={disabled}
              title="有效期与撤销"
            >
              <CaretDown size={14} />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              className="llm-popover"
              align="end"
              sideOffset={12}
              collisionPadding={14}
            >
              <header>
                <strong>临时参考链接</strong>
                <Popover.Close
                  className="icon-button"
                  aria-label="关闭临时链接设置"
                >
                  <X size={17} />
                </Popover.Close>
              </header>
              <div
                className="llm-lifetimes"
                role="group"
                aria-label="链接有效期"
              >
                {lifetimes.map((value) => (
                  <button
                    key={value}
                    aria-pressed={hours === value}
                    onClick={() => {
                      setHours(value);
                      localStorage.setItem("dc-llm-hours", String(value));
                    }}
                  >
                    {hours === value && <Check size={12} />}
                    {value} 小时
                  </button>
                ))}
              </div>
              <p className="setting-hint">
                持链接可读取当前内容及附件，到期失效。
              </p>
              {links.isPending ? (
                <div className="skeleton-row" />
              ) : links.error ? (
                <ErrorState
                  message={links.error.message}
                  retry={() => void links.refetch()}
                />
              ) : links.data?.length ? (
                <ul className="llm-active-links">
                  {links.data.map((link) => (
                    <li key={link.id}>
                      <span>
                        <time dateTime={link.expires_at}>
                          {formatDate(link.expires_at, true)}
                        </time>{" "}
                        到期
                      </span>
                      <button
                        className="icon-button"
                        aria-label={`撤销 ${formatDate(link.expires_at, true)} 到期的链接`}
                        title="撤销链接"
                        disabled={!!revoking}
                        onClick={() => void revoke(link.id)}
                      >
                        <LinkBreak size={17} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="llm-empty">没有生效中的临时链接</p>
              )}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>
      <Modal
        open={!!manual}
        onOpenChange={(value) => {
          if (!value) setManual(null);
        }}
        title="复制参考资料"
      >
        <p className="setting-hint">
          浏览器未允许自动复制，请选中下方文本复制。
        </p>
        <textarea
          className="llm-manual-copy"
          aria-label="LLM 参考文本"
          readOnly
          value={manual?.copy_text || ""}
          onFocus={(event) => event.target.select()}
        />
        <div className="form-actions">
          <Button onClick={() => setManual(null)}>完成</Button>
          <Button
            tone="ghost"
            onClick={() => manual && void revoke(manual.id)}
          >
            撤销链接
          </Button>
        </div>
      </Modal>
    </>
  );
}
