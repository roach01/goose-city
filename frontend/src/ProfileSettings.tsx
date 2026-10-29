import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, Check } from "@phosphor-icons/react";
import { api, patch } from "./api";
import type { AccountUser } from "./types";
import { Avatar, Button, ErrorState, PasswordInput, useToast } from "./ui";

export default function ProfileSettings() {
  const client = useQueryClient();
  const toast = useToast();
  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api<AccountUser>("/auth/me"),
  });
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (me.data) {
      setName(me.data.display_name);
      setUsername(me.data.username);
    }
  }, [me.data?.username, me.data?.display_name]);
  const updateUser = (user: AccountUser) => {
    client.setQueryData(["me"], user);
    localStorage.setItem("dc-last-username", user.username);
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      updateUser(
        await patch<AccountUser>("/auth/profile", {
          username: username.trim(),
          display_name: name,
          ...(username.trim() !== me.data?.username
            ? { current_password: password }
            : {}),
        }),
      );
      setPassword("");
      toast("个人资料已保存");
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (me.isPending) return <div className="skeleton-row" />;
  if (me.error || !me.data)
    return (
      <ErrorState
        message={me.error?.message || "个人资料暂时无法读取"}
        retry={() => void me.refetch()}
      />
    );
  return (
    <section className="setting-section profile-settings">
      <h2>个人资料</h2>
      <div className="profile-avatar-row">
        <Avatar user={me.data} large />
        <div>
          <Button disabled={uploading} onClick={() => file.current?.click()}>
            <Camera size={17} />
            {uploading ? "正在上传" : "更换头像"}
          </Button>
          <p>PNG、JPEG、WebP 或 GIF，最多 5 MiB</p>
          {me.data.avatar_url && (
            <button
              className="text-link"
              disabled={uploading}
              onClick={async () => {
                setUploading(true);
                try {
                  updateUser(
                    await api<AccountUser>("/auth/avatar", {
                      method: "DELETE",
                    }),
                  );
                  toast("已移除头像");
                } catch (e) {
                  toast((e as Error).message, true);
                } finally {
                  setUploading(false);
                }
              }}
            >
              移除头像
            </button>
          )}
        </div>
      </div>
      <input
        ref={file}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
        className="sr-only"
        aria-label="选择头像图片"
        onChange={async (event) => {
          const selected = event.target.files?.[0];
          if (!selected) return;
          event.target.value = "";
          if (selected.size > 5 * 1024 ** 2) {
            toast("头像请使用 5 MiB 以内的图片", true);
            return;
          }
          setUploading(true);
          try {
            const body = new FormData();
            body.append("file", selected);
            updateUser(
              await api<AccountUser>("/auth/avatar", { method: "POST", body }),
            );
            toast("头像已更新");
          } catch (e) {
            toast((e as Error).message, true);
          } finally {
            setUploading(false);
          }
        }}
      />
      <form className="account-form" onSubmit={save}>
        <label>
          昵称
          <input
            value={name}
            maxLength={80}
            placeholder="你希望显示的名字"
            onChange={(event) => setName(event.target.value)}
            autoComplete="nickname"
          />
        </label>
        <label>
          用户名
          <input
            value={username}
            minLength={2}
            maxLength={64}
            required
            placeholder="你的登录用户名"
            autoComplete="username"
            onChange={(event) => setUsername(event.target.value)}
          />
        </label>
        {username.trim() !== me.data.username && (
          <label>
            当前密码
            <PasswordInput
              aria-label="当前密码"
              required
              autoComplete="current-password"
              value={password}
              placeholder="验证当前密码后修改用户名"
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" tone="primary" disabled={busy || uploading}>
          <Check size={17} />
          {busy ? "正在保存" : "保存资料"}
        </Button>
      </form>
    </section>
  );
}
