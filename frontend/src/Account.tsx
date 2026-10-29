import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Copy,
  DownloadSimple,
  ArrowSquareOut,
  Key,
} from "@phosphor-icons/react";
import { api, patch, post } from "./api";
import {
  Button,
  Modal,
  Checkbox,
  Switch,
  Logo,
  ErrorState,
  useToast,
  PasswordInput,
} from "./ui";
import { clearSharedDrafts } from "./share-store";
import { MIN_PASSWORD_LENGTH } from "./validation";

export function AccountSettings() {
  const toast = useToast();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recovery, setRecovery] = useState("");
  const [saved, setSaved] = useState(false);
  const security = useQuery({
    queryKey: ["account-security"],
    queryFn: () => api<{ has_recovery_key: boolean }>("/auth/security"),
  });
  const changePassword = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const values = new FormData(form);
    setError("");
    if (values.get("new_password") !== values.get("confirm_password")) {
      setError("两次输入的新密码不同");
      return;
    }
    setBusy(true);
    try {
      await post("/auth/change-password", {
        current_password: values.get("current_password"),
        new_password: values.get("new_password"),
      });
      form.reset();
      await clearSharedDrafts().catch(() => {});
      client.clear();
      navigate("/", { replace: true });
      toast("密码已修改，请重新登录");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <section className="setting-section">
        <h2>修改密码</h2>
        <form className="account-form" onSubmit={changePassword}>
          <label>
            当前密码
            <PasswordInput
              type="password"
              name="current_password"
              aria-label="当前密码"
              placeholder="输入当前密码"
              autoComplete="current-password"
              required
              maxLength={1000}
            />
          </label>
          <label>
            新密码
            <PasswordInput
              type="password"
              name="new_password"
              aria-label="新密码"
              autoComplete="new-password"
              required
              minLength={MIN_PASSWORD_LENGTH}
              maxLength={256}
              placeholder={`至少 ${MIN_PASSWORD_LENGTH} 个字符`}
            />
          </label>
          <label>
            确认新密码
            <PasswordInput
              type="password"
              name="confirm_password"
              aria-label="确认新密码"
              placeholder="再次输入新密码"
              autoComplete="new-password"
              required
              minLength={MIN_PASSWORD_LENGTH}
              maxLength={256}
            />
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <p className="setting-hint">
            修改后，所有设备需要重新登录。Bot 的 API Key 继续有效。
          </p>
          <Button type="submit" tone="primary" disabled={busy}>
            {busy ? "正在修改" : "修改密码"}
          </Button>
        </form>
      </section>
      <section className="setting-section">
        <h2>账号恢复</h2>
        <p className="setting-hint">
          忘记密码时，使用一次性恢复密钥重置密码。请保存在密码管理器中。
        </p>
        {security.error ? (
          <ErrorState
            message={security.error.message}
            retry={() => void security.refetch()}
          />
        ) : (
          <div className="security-status">
            <span>
              <Key size={18} />
              {security.isPending
                ? "正在读取"
                : security.data?.has_recovery_key
                  ? "已设置恢复密钥"
                  : "尚未设置恢复密钥"}
            </span>
            <Button
              disabled={security.isPending}
              onClick={() => {
                setError("");
                setRecoveryOpen(true);
              }}
            >
              {security.data?.has_recovery_key ? "重新生成" : "生成恢复密钥"}
            </Button>
          </div>
        )}
      </section>
      <Modal
        open={recoveryOpen}
        onOpenChange={(value) => {
          if (!busy) {
            setRecoveryOpen(value);
            if (!value) {
              setRecovery("");
              setSaved(false);
              setError("");
            }
          }
        }}
        title={recovery ? "保存恢复密钥" : "生成恢复密钥"}
      >
        {recovery ? (
          <div className="recovery-result">
            <p className="setting-hint">
              只显示这一次；使用后失效。旧密钥已被替换。
            </p>
            <textarea
              aria-label="恢复密钥"
              readOnly
              value={recovery}
              onFocus={(e) => e.target.select()}
              rows={3}
              className="mono"
            />
            <div className="recovery-actions">
              <Button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(recovery);
                    toast("恢复密钥已复制");
                  } catch {
                    toast("请手动复制恢复密钥", true);
                  }
                }}
              >
                <Copy size={16} />
                复制
              </Button>
              <Button
                onClick={() => {
                  const url = URL.createObjectURL(
                    new Blob(
                      [
                        `鹅城恢复密钥\n${location.origin}\n\n${recovery}\n\nKeep this private. It can reset your password once.\n`,
                      ],
                      { type: "text/plain" },
                    ),
                  );
                  const link = document.createElement("a");
                  link.href = url;
                  link.download = "datacenter-recovery-key.txt";
                  link.click();
                  URL.revokeObjectURL(url);
                }}
              >
                <DownloadSimple size={16} />
                下载
              </Button>
            </div>
            <Checkbox
              checked={saved}
              onCheckedChange={setSaved}
              label="我已保存恢复密钥"
            />
            <div className="modal-actions">
              <Button
                tone="primary"
                disabled={!saved}
                onClick={() => {
                  setRecoveryOpen(false);
                  setRecovery("");
                  setSaved(false);
                }}
              >
                完成
              </Button>
            </div>
          </div>
        ) : (
          <form
            className="account-form"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const values = new FormData(form);
              setBusy(true);
              setError("");
              try {
                const result = await post<{ recovery_key: string }>(
                  "/auth/recovery-key",
                  { current_password: values.get("password") },
                );
                form.reset();
                setRecovery(result.recovery_key);
                void security.refetch();
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {security.data?.has_recovery_key && (
              <p className="setting-hint">重新生成后，旧的恢复密钥立即失效。</p>
            )}
            <label>
              当前密码
              <PasswordInput
                type="password"
                name="password"
                aria-label="当前密码"
                placeholder="输入当前密码"
                autoComplete="current-password"
                required
                maxLength={1000}
              />
            </label>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="modal-actions">
              <Button tone="primary" type="submit" disabled={busy}>
                {busy ? "正在生成" : "生成并查看密钥"}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}

interface PublicProfile {
  slug: string;
  title: string;
  enabled: boolean;
  url: string;
}
export function PublicSettings() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const profile = useQuery({
    queryKey: ["public-profile"],
    queryFn: () => api<PublicProfile>("/settings/public-profile"),
  });
  const client = useQueryClient();
  const save = async (value: Partial<PublicProfile>) => {
    setBusy(true);
    try {
      const result = await patch<PublicProfile>(
        "/settings/public-profile",
        value,
      );
      client.setQueryData(["public-profile"], result);
      void client.invalidateQueries({ queryKey: ["public-gallery"] });
      toast("公开收藏页已更新");
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="setting-section">
      <h2>公开收藏页</h2>
      {profile.isPending ? (
        <div className="skeleton-row" />
      ) : profile.error ? (
        <ErrorState
          message={profile.error.message}
          retry={() => void profile.refetch()}
        />
      ) : (
        profile.data && (
          <div className="account-form">
            <Switch
              label="开放收藏页"
              checked={profile.data.enabled}
              disabled={busy}
              onCheckedChange={(enabled) => void save({ enabled })}
            />
            <p className="setting-hint">
              这里仅展示已开启“公开可见”并加入公开收藏页的资料。关闭收藏页后，单独的分享链接仍可访问。
            </p>
            <form
              className="account-form"
              key={profile.data.title}
              onSubmit={(e) => {
                e.preventDefault();
                void save({
                  title: String(
                    new FormData(e.currentTarget).get("title") || "",
                  ),
                });
              }}
            >
              <label>
                名称
                <input
                  name="title"
                  defaultValue={profile.data.title}
                  required
                  maxLength={100}
                />
              </label>
              <Button type="submit" disabled={busy}>
                保存名称
              </Button>
            </form>
            <div className="copy-link">
              <input
                aria-label="公开收藏页链接"
                value={profile.data.url}
                readOnly
                onFocus={(e) => e.target.select()}
              />
              <Button
                aria-label="复制收藏页链接"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(profile.data!.url);
                    toast("链接已复制");
                  } catch {
                    toast("请手动复制链接", true);
                  }
                }}
              >
                <Copy size={18} />
              </Button>
            </div>
            {profile.data.enabled && (
              <a
                className="text-link"
                href={profile.data.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                打开收藏页
                <ArrowSquareOut size={15} />
              </a>
            )}
          </div>
        )
      )}
    </section>
  );
}

export function ResetPassword() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const client = useQueryClient();
  return (
    <div className="reset-page">
      <Link to="/" className="reset-brand">
        <Logo />
      </Link>
      <div className="reset-card">
        <h1>{done ? "密码已重置" : "重置密码"}</h1>
        {done ? (
          <>
            <p className="setting-hint">
              请使用新密码登录，并重新生成一份恢复密钥。
            </p>
            <Link to="/" className="button primary">
              返回登录
            </Link>
          </>
        ) : (
          <>
            <form
              className="account-form"
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const values = new FormData(form);
                setError("");
                if (
                  values.get("new_password") !== values.get("confirm_password")
                ) {
                  setError("两次输入的新密码不同");
                  return;
                }
                setBusy(true);
                try {
                  await post("/auth/reset-password", {
                    username: values.get("username"),
                    recovery_key: values.get("recovery_key"),
                    new_password: values.get("new_password"),
                  });
                  form.reset();
                  client.clear();
                  await clearSharedDrafts().catch(() => {});
                  setDone(true);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <label>
                账号
                <input
                  name="username"
                  placeholder="你的登录用户名"
                  autoComplete="username"
                  required
                  maxLength={100}
                />
              </label>
              <label>
                恢复密钥
                <PasswordInput
                  type="password"
                  name="recovery_key"
                  aria-label="恢复密钥"
                  autoComplete="off"
                  required
                  maxLength={200}
                  placeholder="粘贴已保存的恢复密钥"
                />
              </label>
              <label>
                新密码
                <PasswordInput
                  type="password"
                  name="new_password"
                  aria-label="新密码"
                  autoComplete="new-password"
                  required
                  minLength={MIN_PASSWORD_LENGTH}
                  maxLength={256}
                  placeholder={`至少 ${MIN_PASSWORD_LENGTH} 个字符`}
                />
              </label>
              <label>
                确认新密码
                <PasswordInput
                  type="password"
                  name="confirm_password"
                  aria-label="确认新密码"
                  placeholder="再次输入新密码"
                  autoComplete="new-password"
                  required
                  minLength={MIN_PASSWORD_LENGTH}
                  maxLength={256}
                />
              </label>
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              <Button type="submit" tone="primary" disabled={busy}>
                {busy ? "正在重置" : "重置密码"}
              </Button>
            </form>
            <details className="host-recovery">
              <summary>没有恢复密钥？</summary>
              <p>在部署主机的项目目录执行，按提示设置新密码：</p>
              <code>
                docker compose exec api python -m app.manage reset-password
                --username admin
              </code>
            </details>
            <Link className="text-link" to="/">
              <ArrowLeft size={15} />
              返回登录
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
