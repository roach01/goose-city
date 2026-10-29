import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Tabs from "@radix-ui/react-tabs";
import { m } from "motion/react";
import {
  Copy,
  Plus,
  Key,
  ArrowCounterClockwise,
  Check,
  ArrowSquareOut,
  Sun,
  Moon,
} from "@phosphor-icons/react";
import { api, post } from "./api";
import type { Job } from "./types";
import { formatDate } from "./types";
import {
  Button,
  Modal,
  useToast,
  ErrorState,
  Checkbox,
  Switch,
  PasswordInput,
} from "./ui";

import ProfileSettings from "./ProfileSettings";
import { AccountSettings, PublicSettings } from "./Account";

interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}
interface AIConfig {
  base_url: string;
  model: string;
  enabled: boolean;
  has_key: boolean;
}
export default function Settings({
  theme,
  onThemeChange,
}: {
  theme: string;
  onThemeChange: (v: string) => void;
}) {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") || "general";
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [readAccess, setReadAccess] = useState(false);
  const [newToken, setNewToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [aiKey, setAiKey] = useState("");
  const [ai, setAi] = useState<AIConfig>({
    base_url: "https://api.openai.com/v1",
    model: "",
    enabled: false,
    has_key: false,
  });
  const toast = useToast();
  const client = useQueryClient();
  const keys = useQuery({
    queryKey: ["keys"],
    queryFn: () => api<ApiKey[]>("/keys"),
    enabled: tab === "connections",
  });
  const jobs = useQuery({
    queryKey: ["jobs"],
    queryFn: () => api<Job[]>("/jobs"),
    enabled: tab === "jobs",
    refetchInterval: tab === "jobs" ? 5000 : false,
  });
  const config = useQuery({
    queryKey: ["ai-settings"],
    queryFn: () => api<AIConfig>("/settings/ai"),
    enabled: tab === "ai",
  });
  useEffect(() => {
    if (config.data) setAi(config.data);
  }, [config.data]);
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast("已复制");
    } catch {
      toast("复制失败，请手动选择文本", true);
    }
  };
  const createKey = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const result = await post<{ token: string }>("/keys", {
        name,
        scopes: readAccess ? ["ingest", "read"] : ["ingest"],
      });
      setNewToken(result.token);
      setName("");
      keys.refetch();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const curl = [
    "POST https://datacenter.lxwkm.com/api/v1/ingestions",
    "Authorization: Bearer YOUR_API_KEY",
    "Idempotency-Key: capture-20261028-001",
    "Content-Type: application/json",
    "",
    JSON.stringify(
      {
        title: "一篇值得留下的文章",
        kind: "article",
        source: {
          platform: "wechat",
          author: "公众号名称",
          url: "https://mp.weixin.qq.com/s/example",
        },
        captured_at: "2026-10-28T12:00:00+08:00",
        raw_text: "采集到的原文",
        parsed: { markdown: "## 正文\n\n解析后的内容" },
        tags: ["设计"],
      },
      null,
      2,
    ),
  ].join("\n");
  return (
    <Tabs.Root
      asChild
      value={tab}
      onValueChange={(value) => setParams({ tab: value })}
    >
      <div className="settings page-enter">
        <header className="library-header">
          <div className="page-heading">
            <h1>设置</h1>
          </div>
        </header>
        <Tabs.List className="settings-tabs" aria-label="设置">
          {[
            { id: "general", name: "通用" },
            { id: "profile", name: "个人资料" },
            { id: "account", name: "账号安全" },
            { id: "public", name: "公开收藏" },
            { id: "connections", name: "API 接入" },
            { id: "jobs", name: "后台任务" },
            { id: "ai", name: "智能整理" },
          ].map((t) => (
            <Tabs.Trigger
              key={t.id}
              value={t.id}
              className={tab === t.id ? "selected" : ""}
            >
              {t.name}
              {tab === t.id && (
                <m.span className="tab-indicator" layoutId="settings-tab" />
              )}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content className="settings-content" value={tab}>
          {tab === "profile" && <ProfileSettings />}
          {tab === "account" && <AccountSettings />}
          {tab === "public" && <PublicSettings />}
          {tab === "general" && (
            <>
              <section className="setting-section">
                <h2>外观</h2>
                <div className="theme-options">
                  <button
                    className={theme === "light" ? "selected" : ""}
                    onClick={() => onThemeChange("light")}
                  >
                    <div className="theme-preview light">
                      <i />
                      <i />
                      <i />
                    </div>
                    <span>
                      <Sun size={17} />
                      浅色{theme === "light" && <Check size={16} />}
                    </span>
                  </button>
                  <button
                    className={theme === "dark" ? "selected" : ""}
                    onClick={() => onThemeChange("dark")}
                  >
                    <div className="theme-preview dark">
                      <i />
                      <i />
                      <i />
                    </div>
                    <span>
                      <Moon size={17} />
                      深色{theme === "dark" && <Check size={16} />}
                    </span>
                  </button>
                </div>
              </section>
              <section className="setting-section">
                <h2>快捷键</h2>
                <dl className="shortcut-list">
                  <dt>搜索全部资料</dt>
                  <dd>
                    <kbd>⌘</kbd>
                    <kbd>K</kbd>
                  </dd>
                  <dt>添加资料</dt>
                  <dd>
                    <kbd>⌘</kbd>
                    <kbd>N</kbd>
                  </dd>
                  <dt>关闭弹窗</dt>
                  <dd>
                    <kbd>Esc</kbd>
                  </dd>
                </dl>
              </section>
              <section className="setting-section">
                <h2>示例资料</h2>
                <div className="setting-inline">
                  <span>用于体验不同资料类型</span>
                  <Button
                    onClick={async () => {
                      try {
                        await post("/demo");
                        client.invalidateQueries({ queryKey: ["items"] });
                        client.invalidateQueries({ queryKey: ["facets"] });
                        client.invalidateQueries({ queryKey: ["collections"] });
                        toast("已加入示例资料");
                      } catch (e) {
                        toast((e as Error).message, true);
                      }
                    }}
                  >
                    加入示例
                  </Button>
                  <Button
                    onClick={async () => {
                      try {
                        await api("/demo", { method: "DELETE" });
                        client.invalidateQueries({ queryKey: ["items"] });
                        client.invalidateQueries({ queryKey: ["facets"] });
                        client.invalidateQueries({ queryKey: ["collections"] });
                        toast("示例资料已移到回收站");
                      } catch (e) {
                        toast((e as Error).message, true);
                      }
                    }}
                  >
                    移除示例
                  </Button>
                </div>
              </section>
            </>
          )}
          {tab === "connections" && (
            <>
              <section className="setting-section">
                <div className="section-title">
                  <h2>API Keys</h2>
                  <Button
                    tone="primary"
                    onClick={() => {
                      setNewToken("");
                      setCreateOpen(true);
                    }}
                  >
                    <Plus size={17} />
                    创建 Key
                  </Button>
                </div>
                {keys.isError ? (
                  <ErrorState
                    message={keys.error.message}
                    retry={() => keys.refetch()}
                  />
                ) : !keys.data?.length ? (
                  <div className="keys-empty">
                    <Key size={28} weight="light" />
                    <p>创建一个 Key，连接你的中间件。</p>
                  </div>
                ) : (
                  <div className="keys-list">
                    {keys.data.map((key) => (
                      <div
                        className={`key-row ${key.revoked_at ? "revoked" : ""}`}
                        key={key.id}
                      >
                        <span className="key-icon">
                          <Key size={22} />
                        </span>
                        <div>
                          <strong>{key.name}</strong>
                          <small>
                            <code>{key.prefix}••••••</code>
                            <span>
                              {key.revoked_at
                                ? "已停用"
                                : key.last_used_at
                                  ? `最近使用 ${formatDate(key.last_used_at, true)}`
                                  : "尚未使用"}
                            </span>
                          </small>
                        </div>
                        {!key.revoked_at && (
                          <Button
                            tone="ghost"
                            onClick={async () => {
                              try {
                                await api(`/keys/${key.id}`, {
                                  method: "DELETE",
                                });
                                keys.refetch();
                                toast("Key 已停用");
                              } catch (e) {
                                toast((e as Error).message, true);
                              }
                            }}
                          >
                            停用
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
              <section className="setting-section">
                <div className="section-title">
                  <h2>接入示例</h2>
                  <button
                    className="icon-button"
                    aria-label="复制接入示例"
                    onClick={() => copy(curl)}
                  >
                    <Copy size={18} />
                  </button>
                </div>
                <pre className="integration-code">
                  <code>{curl}</code>
                </pre>
                <div className="api-resources">
                  <a
                    href="/api/v1/openapi.json"
                    target="_blank"
                    rel="noreferrer"
                  >
                    OpenAPI 契约
                    <ArrowSquareOut size={15} />
                  </a>
                  <span>大文件使用 /uploads 分块上传</span>
                </div>
              </section>
            </>
          )}
          {tab === "jobs" && (
            <section className="setting-section">
              <div className="section-title">
                <h2>最近任务</h2>
                <Button tone="ghost" onClick={() => jobs.refetch()}>
                  <ArrowCounterClockwise size={16} />
                  刷新
                </Button>
              </div>
              {jobs.isError ? (
                <ErrorState message={jobs.error.message} />
              ) : jobs.data?.length === 0 ? (
                <p className="empty-small">所有资料都已整理好</p>
              ) : (
                <div className="jobs-list">
                  {jobs.data?.map((job) => (
                    <div className="job-row" key={job.id}>
                      <span className={`job-indicator ${job.state}`}>
                        {job.state === "completed" && <Check size={13} />}
                      </span>
                      <div>
                        <strong>
                          {{
                            process_asset: "解析文件",
                            finalize_upload: "文件归档",
                            ai_enrich: "智能整理",
                          }[job.kind] || job.kind}
                        </strong>
                        <small>
                          {formatDate(job.created_at, true)}
                          {job.error && (
                            <span className="form-error">{job.error}</span>
                          )}
                        </small>
                      </div>
                      <span className={`job-status ${job.state}`}>
                        {
                          {
                            queued: "等待中",
                            running: "处理中",
                            completed: "已完成",
                            failed: "未完成",
                          }[job.state]
                        }
                      </span>
                      {job.state === "failed" && (
                        <button
                          className="icon-button"
                          aria-label="重试任务"
                          onClick={async () => {
                            try {
                              await post(`/jobs/${job.id}/retry`);
                              jobs.refetch();
                            } catch (e) {
                              toast((e as Error).message, true);
                            }
                          }}
                        >
                          <ArrowCounterClockwise size={18} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
          {tab === "ai" && (
            <section className="setting-section">
              <h2>模型连接</h2>
              <form
                className="ai-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  setBusy(true);
                  try {
                    await api("/settings/ai", {
                      method: "PUT",
                      body: JSON.stringify({
                        ...ai,
                        ...(aiKey ? { api_key: aiKey } : {}),
                      }),
                    });
                    setAiKey("");
                    config.refetch();
                    toast("模型设置已保存");
                  } catch (e) {
                    toast((e as Error).message, true);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <label>
                  接口地址
                  <input
                    type="url"
                    placeholder="https://api.example.com/v1"
                    value={ai.base_url}
                    onChange={(e) => setAi({ ...ai, base_url: e.target.value })}
                    required
                  />
                </label>
                <label>
                  模型名称
                  <input
                    value={ai.model}
                    onChange={(e) => setAi({ ...ai, model: e.target.value })}
                    placeholder="输入服务商提供的模型 ID"
                  />
                </label>
                <label>
                  API Key
                  <PasswordInput
                    aria-label="API Key"
                    type="password"
                    autoComplete="off"
                    value={aiKey}
                    onChange={(e) => setAiKey(e.target.value)}
                    placeholder={
                      ai.has_key ? "已保存，留空沿用" : "本地服务可留空"
                    }
                  />
                </label>
                <Switch
                  checked={ai.enabled}
                  onCheckedChange={(enabled) => setAi({ ...ai, enabled })}
                  label="启用智能整理"
                />
                <p className="field-hint">
                  在资料菜单中手动发起；正文将发送到此接口。人工编辑的摘要和标签优先保留。
                </p>
                <div className="modal-actions">
                  <Button type="submit" tone="primary" disabled={busy}>
                    {busy ? "保存中" : "保存设置"}
                  </Button>
                </div>
              </form>
            </section>
          )}
        </Tabs.Content>
        <Modal
          open={createOpen}
          onOpenChange={setCreateOpen}
          title={newToken ? "Key 已创建" : "创建 API Key"}
        >
          {newToken ? (
            <div className="new-key">
              <p>完整 Key 只显示这一次。</p>
              <code>{newToken}</code>
              <div className="modal-actions">
                <Button onClick={() => copy(newToken)}>
                  <Copy size={17} />
                  复制
                </Button>
                <Button
                  tone="primary"
                  onClick={() => {
                    setCreateOpen(false);
                    setNewToken("");
                  }}
                >
                  完成
                </Button>
              </div>
            </div>
          ) : (
            <form className="key-form" onSubmit={createKey}>
              <label>
                名称
                <input
                  autoFocus
                  placeholder="例如：公众号采集中间件"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  maxLength={100}
                />
              </label>
              <Checkbox
                checked={readAccess}
                onCheckedChange={setReadAccess}
                label="同时允许读取资料"
              />
              <div className="modal-actions">
                <Button type="button" onClick={() => setCreateOpen(false)}>
                  取消
                </Button>
                <Button type="submit" tone="primary" disabled={busy}>
                  创建
                </Button>
              </div>
            </form>
          )}
        </Modal>
      </div>
    </Tabs.Root>
  );
}
