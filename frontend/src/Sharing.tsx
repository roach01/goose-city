import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowSquareOut,
  Copy,
  Globe,
  LockSimple,
  ArrowClockwise,
} from "@phosphor-icons/react";
import { api } from "./api";
import { Button, Modal, Switch, ErrorState, useToast } from "./ui";
import { formatDate } from "./types";

interface Publication {
  enabled: boolean;
  listed: boolean;
  url: string | null;
  published_at: string | null;
  has_updates: boolean;
}
export default function ShareModal({
  id,
  open,
  onOpenChange,
}: {
  id: string;
  open: boolean;
  onOpenChange: (value: boolean) => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const state = useQuery({
    queryKey: ["publication", id],
    queryFn: () => api<Publication>(`/items/${id}/publication`),
    enabled: open,
    staleTime: 0,
  });
  const update = async (
    value: Partial<Publication> & { refresh?: boolean },
  ) => {
    if (busy || !state.data) return;
    setBusy(true);
    try {
      const result = await api<Publication>(`/items/${id}/publication`, {
        method: "PUT",
        body: JSON.stringify({ enabled: state.data.enabled, ...value }),
      });
      client.setQueryData(["publication", id], result);
      void client.invalidateQueries({ queryKey: ["item", id] });
      void client.invalidateQueries({ queryKey: ["public-gallery"] });
      void client.invalidateQueries({ queryKey: ["public-share"] });
      toast(
        result.enabled
          ? value.refresh
            ? "公开内容已更新"
            : "分享设置已保存"
          : "已关闭公开分享",
      );
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="分享">
      <div className="share-settings">
        {state.isPending ? (
          <div className="skeleton-row" />
        ) : state.error ? (
          <ErrorState
            message={state.error.message}
            retry={() => void state.refetch()}
          />
        ) : (
          state.data && (
            <>
              <div className="share-visibility">
                <span
                  className={`visibility-icon ${state.data.enabled ? "is-public" : ""}`}
                >
                  {state.data.enabled ? (
                    <Globe size={24} />
                  ) : (
                    <LockSimple size={24} />
                  )}
                </span>
                <Switch
                  label="公开可见"
                  checked={state.data.enabled}
                  disabled={busy}
                  onCheckedChange={(enabled) => void update({ enabled })}
                />
              </div>
              <p className="setting-hint">
                开启后，任何人都能查看当前正文、图片、PDF
                和音视频。笔记、采集记录与历史版本保持私有。
              </p>
              {state.data.enabled && (
                <>
                  <Switch
                    label="显示在公开收藏页"
                    checked={state.data.listed}
                    disabled={busy}
                    onCheckedChange={(listed) => void update({ listed })}
                  />
                  <div className="copy-link">
                    <input
                      aria-label="分享链接"
                      value={state.data.url || ""}
                      readOnly
                      onFocus={(e) => e.target.select()}
                    />
                    <Button
                      aria-label="复制分享链接"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(state.data!.url!);
                          toast("链接已复制");
                        } catch {
                          toast("请手动复制链接", true);
                        }
                      }}
                    >
                      <Copy size={18} />
                    </Button>
                  </div>
                  <div className="share-footer">
                    <span>{formatDate(state.data.published_at!, true)}</span>
                    <a
                      className="text-link"
                      href={state.data.url!}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      查看公开页
                      <ArrowSquareOut size={14} />
                    </a>
                  </div>
                  {state.data.has_updates && (
                    <div className="share-update">
                      <p>资料有新内容，公开页仍显示上次分享的版本。</p>
                      <Button
                        onClick={() => void update({ refresh: true })}
                        disabled={busy}
                      >
                        <ArrowClockwise size={16} />
                        更新公开内容
                      </Button>
                    </div>
                  )}
                </>
              )}
            </>
          )
        )}
      </div>
    </Modal>
  );
}
