import {
  useEffect,
  useState,
  useRef,
  useCallback,
  lazy,
  Suspense,
} from "react";
import {
  Routes,
  Route,
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { loginSchema, type LoginValues } from "./validation";
import {
  MagnifyingGlass,
  SquaresFour,
  BookmarkSimple,
  Star,
  Clock,
  Plus,
  FolderSimple,
  Sparkle,
  GearSix,
  ArrowRight,
  SignOut,
  Trash,
  List,
  CheckCircle,
  DownloadSimple,
  ArrowClockwise,
  Globe,
  Hash,
  ChartBar,
  Quotes,
} from "@phosphor-icons/react";
import { api, post, ApiError } from "./api";
import { usePwa } from "./pwa";
import {
  readSharedDraft,
  removeSharedDraft,
  clearSharedDrafts,
} from "./share-store";
import type { AccountUser, Collection, Facets, Item } from "./types";
import { platformName, formatBytes } from "./types";
import {
  Button,
  Logo,
  Menu,
  MenuItem,
  MenuSeparator,
  PlatformIcon,
  Modal,
  useToast,
  ErrorState,
  Avatar,
  PasswordInput,
  Checkbox,
} from "./ui";
import Library from "./Library";
import { ImportModal, CollectionModal } from "./Modals";
const Reader = lazy(() => import("./Reader"));
const Insights = lazy(() => import("./Insights"));
const ExcerptCollection = lazy(() => import("./ExcerptCollection"));
const Settings = lazy(() => import("./Settings"));
const PublicGallery = lazy(() =>
  import("./Public").then((mod) => ({ default: mod.PublicGallery })),
);
const PublicReader = lazy(() =>
  import("./Public").then((mod) => ({ default: mod.PublicReader })),
);
const ResetPassword = lazy(() =>
  import("./Account").then((mod) => ({ default: mod.ResetPassword })),
);

export default function App() {
  return (
    <Suspense
      fallback={
        <div className="boot">
          <Logo />
          <span className="loading-line" />
        </div>
      }
    >
      <Routes>
        <Route path="/public" element={<PublicGallery />} />
        <Route path="/public/:slug" element={<PublicGallery />} />
        <Route path="/s/:token" element={<PublicReader />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/*" element={<PrivateApp />} />
      </Routes>
    </Suspense>
  );
}

function PrivateApp() {
  const user = useQuery({
    queryKey: ["me"],
    queryFn: () => api<AccountUser>("/auth/me"),
    retry: false,
  });
  const client = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const [importOpen, setImportOpen] = useState(false);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [shareValue, setShareValue] = useState("");
  const [shareTitle, setShareTitle] = useState("");
  const [shareFiles, setShareFiles] = useState<File[]>([]);
  const [shareContext, setShareContext] = useState<{
    text: string;
    url: string;
  } | null>(null);
  const pendingShare = useRef<string | null>(null);
  const pwa = usePwa();
  const [theme, setTheme] = useState(
    () => localStorage.getItem("dc-theme") || "light",
  );
  const toast = useToast();
  const facets = useQuery({
    queryKey: ["facets"],
    queryFn: () => api<Facets>("/facets"),
    enabled: !!user.data,
  });
  const collections = useQuery({
    queryKey: ["collections"],
    queryFn: () => api<Collection[]>("/collections"),
    enabled: !!user.data,
  });
  const section = params.get("section") || "all";
  const collectionId = params.get("collection_id");
  const platform = params.get("platform");
  const isLibrary = location.pathname === "/";
  const refresh = useCallback(() => {
    client.invalidateQueries({ queryKey: ["items"] });
    client.invalidateQueries({ queryKey: ["facets"] });
    client.invalidateQueries({ queryKey: ["collections"] });
    client.invalidateQueries({ queryKey: ["analytics"] });
    client.invalidateQueries({ queryKey: ["tag-index"] });
    client.invalidateQueries({ queryKey: ["excerpts"] });
  }, [client]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("dc-theme", theme);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", theme === "dark" ? "#161c19" : "#f7f8f6");
  }, [theme]);
  useEffect(() => {
    setMobileNav(false);
  }, [location]);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen((v) => !v);
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "n") {
        event.preventDefault();
        setImportOpen(true);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  useEffect(() => {
    if (!user.data) return;
    let active = true;
    const shareId = params.get("share_id");
    if (shareId) {
      void readSharedDraft(shareId)
        .then((draft) => {
          if (!active) return;
          if (!draft) toast("分享已过期，请重新分享", true);
          else {
            pendingShare.current = shareId;
            setShareTitle(draft.title);
            setShareValue(draft.url || draft.text);
            setShareFiles(draft.files);
            setShareContext({ text: draft.text, url: draft.url });
            setImportOpen(true);
          }
          navigate("/", { replace: true });
        })
        .catch(() => {
          if (!active) return;
          toast("无法读取分享，请重新选择文件", true);
          navigate("/", { replace: true });
        });
      return () => {
        active = false;
      };
    }
    if (params.has("share_error")) {
      toast(
        params.get("share_error") === "too_large"
          ? "一次最多分享 200 个文件，单个文件上限 20 GiB"
          : "分享暂存失败，请通过添加资料选择原文件",
        true,
      );
      navigate("/", { replace: true });
    }
    if (params.get("action") === "add") {
      setImportOpen(true);
      navigate("/", { replace: true });
    }
    const shared = params.get("share_url") || params.get("share_text");
    if (shared) {
      setShareValue(shared);
      setShareTitle(params.get("share_title") || "");
      setShareContext({
        text: params.get("share_url") ? params.get("share_text") || "" : "",
        url: params.get("share_url") || "",
      });
      setImportOpen(true);
      navigate("/", { replace: true });
    }
    const nativeShare = (event: Event) => {
      setShareValue((event as CustomEvent<string>).detail);
      setImportOpen(true);
    };
    window.addEventListener("datacenter-share", nativeShare);
    return () => window.removeEventListener("datacenter-share", nativeShare);
  }, [params, navigate, user.data, toast]);
  if (user.isPending)
    return (
      <div className="boot">
        <Logo />
        <span className="loading-line" />
      </div>
    );
  if (
    !user.data &&
    user.error &&
    (!(user.error instanceof ApiError) || user.error.status !== 401)
  )
    return (
      <div className="connection-error">
        <Logo />
        <ErrorState
          message="暂时无法连接资料库"
          retry={() => void user.refetch()}
        />
      </div>
    );
  if (!user.data)
    return (
      <Login onSuccess={() => client.invalidateQueries({ queryKey: ["me"] })} />
    );
  const logout = async () => {
    try {
      await post("/auth/logout");
      await clearSharedDrafts().catch(() => {});
      client.clear();
      navigate("/");
      client.invalidateQueries({ queryKey: ["me"] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const seed = async () => {
    try {
      await post("/demo");
      refresh();
      toast("示例资料已加入资料库");
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  return (
    <div
      className={`app ${location.pathname.startsWith("/item/") ? "reading" : ""}`}
    >
      {mobileNav && (
        <button
          className="nav-scrim"
          aria-label="收起导航"
          onClick={() => setMobileNav(false)}
        />
      )}
      <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
        <Link to="/" className="brand-link" aria-label="鹅城首页">
          <Logo />
        </Link>
        <button className="sidebar-search" onClick={() => setSearchOpen(true)}>
          <MagnifyingGlass size={18} />
          <span>搜索</span>
          <kbd>⌘ K</kbd>
        </button>
        <nav className="primary-nav" aria-label="资料导航">
          {[
            {
              id: "all",
              name: "全部资料",
              icon: SquaresFour,
              count: facets.data?.total,
            },
            {
              id: "unread",
              name: "稍后阅读",
              icon: BookmarkSimple,
              count: facets.data?.unread,
            },
            {
              id: "favorites",
              name: "收藏",
              icon: Star,
              count: facets.data?.favorites,
            },
            { id: "recent", name: "最近添加", icon: Clock },
          ].map(({ id, name, icon: Icon, count }) => (
            <Link
              key={id}
              to={id === "all" ? "/" : `/?section=${id}`}
              className={`nav-item ${isLibrary && section === id && !collectionId && !platform ? "active" : ""}`}
            >
              <Icon
                size={19}
                weight={
                  isLibrary && section === id && !collectionId && !platform
                    ? "fill"
                    : "regular"
                }
              />
              <span>{name}</span>
              {count !== undefined && (
                <span className="nav-count">{count}</span>
              )}
            </Link>
          ))}
        </nav>
        <nav className="discovery-nav" aria-label="探索资料">
          <Link
            to="/excerpts"
            className={`nav-item ${location.pathname === "/excerpts" ? "active" : ""}`}
          >
            <Quotes size={19} />
            <span>摘录集锦</span>
          </Link>
          <Link
            to="/tags"
            className={`nav-item ${location.pathname === "/tags" ? "active" : ""}`}
          >
            <Hash size={19} />
            <span>标签</span>
          </Link>
          <Link
            to="/insights"
            className={`nav-item ${location.pathname === "/insights" ? "active" : ""}`}
          >
            <ChartBar size={19} />
            <span>数据概览</span>
          </Link>
        </nav>
        <div className="nav-section-head">
          <span>合集</span>
          <button
            className="icon-button"
            aria-label="新建合集"
            onClick={() => setCollectionOpen(true)}
          >
            <Plus size={16} />
          </button>
        </div>
        <nav className="collection-nav" aria-label="合集">
          {collections.data?.map((c) => (
            <Link
              key={c.id}
              to={`/?collection_id=${c.id}`}
              className={`nav-item ${isLibrary && collectionId === c.id ? "active" : ""}`}
            >
              <span className={`collection-icon ${c.color}`}>
                {c.filters ? <Sparkle size={17} /> : <FolderSimple size={17} />}
              </span>
              <span className="truncate">{c.name}</span>
              <span className="nav-count">{c.count}</span>
            </Link>
          ))}
          {!collections.data?.length && (
            <button
              className="nav-item muted"
              onClick={() => setCollectionOpen(true)}
            >
              <Plus size={17} />
              <span>新建合集</span>
            </button>
          )}
        </nav>
        {!!facets.data?.platforms.length && (
          <>
            <div className="nav-section-head">
              <span>来源</span>
            </div>
            <nav className="source-nav" aria-label="来源">
              {facets.data.platforms.slice(0, 12).map((source) => (
                <Link
                  key={source.name}
                  to={`/?platform=${encodeURIComponent(source.name)}`}
                  className={`nav-item ${isLibrary && platform === source.name ? "active" : ""}`}
                >
                  <PlatformIcon platform={source.name} size={18} />
                  <span className="truncate">{platformName(source.name)}</span>
                  <span className="nav-count">{source.count}</span>
                </Link>
              ))}
            </nav>
          </>
        )}
        <div className="sidebar-bottom">
          <button
            className="nav-item add-sidebar"
            onClick={() => {
              setShareValue("");
              setImportOpen(true);
            }}
          >
            <Plus size={19} />
            <span>添加资料</span>
            <kbd>⌘ N</kbd>
          </button>
          <Link
            className={`nav-item ${section === "trash" && isLibrary ? "active" : ""}`}
            to="/?section=trash"
          >
            <Trash size={18} />
            <span>回收站</span>
          </Link>
          <div className="account">
            <button
              className="avatar-button"
              aria-label="设置头像"
              onClick={() => navigate("/settings?tab=profile")}
            >
              <Avatar user={user.data} />
            </button>
            <button
              className="account-name"
              onClick={() => navigate("/settings?tab=profile")}
            >
              <strong>{user.data.display_name || user.data.username}</strong>
              <span>{formatBytes(facets.data?.storage_bytes || 0)}</span>
            </button>
            <Menu label="账号菜单">
              {!pwa.installed && (
                <MenuItem onSelect={pwa.install}>
                  <DownloadSimple />
                  安装应用
                </MenuItem>
              )}
              {pwa.needRefresh && (
                <MenuItem onSelect={pwa.update}>
                  <ArrowClockwise />
                  更新应用
                </MenuItem>
              )}
              <MenuItem onSelect={() => navigate("/settings?tab=profile")}>
                个人资料
              </MenuItem>
              <MenuItem onSelect={() => navigate("/public")}>
                <Globe size={17} />
                公开收藏
              </MenuItem>
              <MenuItem onSelect={() => navigate("/settings")}>
                <GearSix />
                设置
              </MenuItem>
              <MenuItem
                onSelect={() => setTheme(theme === "dark" ? "light" : "dark")}
              >
                {theme === "dark" ? "浅色外观" : "深色外观"}
              </MenuItem>
              <MenuItem onSelect={seed}>查看示例资料</MenuItem>
              <MenuSeparator />
              <MenuItem onSelect={logout}>
                <SignOut />
                退出登录
              </MenuItem>
            </Menu>
          </div>
        </div>
      </aside>
      <main className="main">
        <div className="mobile-bar">
          <button
            className="icon-button"
            aria-label="打开导航"
            onClick={() => setMobileNav(true)}
          >
            <List />
          </button>
          <Logo />
          <button
            className="icon-button"
            aria-label="添加资料"
            onClick={() => setImportOpen(true)}
          >
            <Plus />
          </button>
        </div>
        <Suspense
          fallback={
            <div className="reader-skeleton">
              <div />
              <p />
              <p />
            </div>
          }
        >
          <Routes>
            <Route path="/excerpts" element={<ExcerptCollection />} />
            <Route
              path="/insights"
              element={<Insights onAdd={() => setImportOpen(true)} />}
            />
            <Route
              path="/tags"
              element={
                <Library
                  tagBrowser
                  collections={collections.data || []}
                  facets={facets.data}
                  onAdd={() => {
                    setShareValue("");
                    setImportOpen(true);
                  }}
                  onSeed={seed}
                  onRefresh={refresh}
                />
              }
            />
            <Route
              path="/"
              element={
                <Library
                  collections={collections.data || []}
                  facets={facets.data}
                  onAdd={() => {
                    setShareValue("");
                    setImportOpen(true);
                  }}
                  onSeed={seed}
                  onRefresh={refresh}
                />
              }
            />
            <Route
              path="/item/:id"
              element={
                <Reader
                  collections={collections.data || []}
                  onRefresh={refresh}
                />
              }
            />
            <Route
              path="/settings"
              element={<Settings theme={theme} onThemeChange={setTheme} />}
            />
            <Route
              path="*"
              element={
                <div className="empty">
                  <h1>页面不存在</h1>
                  <Link to="/">返回资料库</Link>
                </div>
              }
            />
          </Routes>
        </Suspense>
      </main>
      <ImportModal
        open={importOpen}
        onOpenChange={(open) => {
          setImportOpen(open);
          if (!open) {
            if (pendingShare.current)
              void removeSharedDraft(pendingShare.current).catch(() => {});
            pendingShare.current = null;
            setShareFiles([]);
            setShareTitle("");
            setShareValue("");
            setShareContext(null);
          }
        }}
        initialValue={shareValue}
        initialTitle={shareTitle}
        initialFiles={shareFiles}
        initialContext={shareContext}
        collections={collections.data || []}
        onComplete={(id) => {
          refresh();
          setImportOpen(false);
          if (pendingShare.current)
            void removeSharedDraft(pendingShare.current).catch(() => {});
          pendingShare.current = null;
          setShareFiles([]);
          setShareTitle("");
          setShareValue("");
          setShareContext(null);
          if (id) navigate(`/item/${id}`);
        }}
      />
      <CollectionModal
        open={collectionOpen}
        onOpenChange={setCollectionOpen}
        onComplete={refresh}
      />
      <GlobalSearch open={searchOpen} onOpenChange={setSearchOpen} />
    </div>
  );
}

function Login({ onSuccess }: { onSuccess: () => void }) {
  const form = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      username: localStorage.getItem("dc-last-username") || "admin",
      password: "",
      remember: true,
    },
  });
  const busy = form.formState.isSubmitting;
  const error =
    form.formState.errors.root?.message ||
    form.formState.errors.username?.message ||
    form.formState.errors.password?.message;
  const submit = form.handleSubmit(async (values) => {
    try {
      await post("/auth/login", values);
      if (values.remember)
        localStorage.setItem("dc-last-username", values.username);
      else localStorage.removeItem("dc-last-username");
      onSuccess();
    } catch (error) {
      form.setError("root", { message: (error as Error).message });
    }
  });
  return (
    <div className="login-page">
      <Link to="/" className="login-brand">
        <Logo />
      </Link>
      <div className="login-composition">
        <div className="login-art goose-login-art" aria-hidden="true">
          <img src="/brand/goose-mark-v1.webp" alt="" />
        </div>
        <form className="login-form" onSubmit={submit}>
          <h1>回到鹅城</h1>
          <label>
            账号
            <input
              autoComplete="username"
              placeholder="你的登录用户名"
              aria-invalid={!!form.formState.errors.username}
              {...form.register("username")}
              required
            />
          </label>
          <label>
            密码
            <PasswordInput
              aria-label="密码"
              placeholder="输入登录密码"
              autoComplete="current-password"
              {...form.register("password")}
              required
            />
          </label>
          <Checkbox
            checked={form.watch("remember")}
            onCheckedChange={(value) => form.setValue("remember", value)}
            label="保持登录"
          />
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" tone="primary" disabled={busy}>
            {busy ? "正在登录" : "登录"}
            <ArrowRight size={17} />
          </Button>
          <Link to="/reset-password" className="forgot-password">
            忘记密码？
          </Link>
        </form>
      </div>
    </div>
  );
}

function GlobalSearch({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const [value, setValue] = useState("");
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  useEffect(() => {
    const timer = setTimeout(() => setQuery(value), 250);
    return () => clearTimeout(timer);
  }, [value]);
  const results = useQuery({
    queryKey: ["quick-search", query],
    queryFn: () =>
      api<{ items: Item[]; total: number }>(
        `/items?q=${encodeURIComponent(query)}&limit=8`,
      ),
    enabled: open && query.trim().length > 0,
  });
  const close = (url: string) => {
    onOpenChange(false);
    navigate(url);
    setValue("");
  };
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="搜索">
      <div className="command-search">
        <MagnifyingGlass />
        <input
          ref={input}
          autoFocus
          placeholder="搜索标题、正文、笔记…"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && value.trim())
              close(`/?q=${encodeURIComponent(value)}`);
          }}
        />
        <kbd>↵</kbd>
      </div>
      <div className="command-results">
        {!query && (
          <div className="shortcut-hint">
            <span>搜索全部资料</span>
            <span>包含正文与 OCR 文字</span>
          </div>
        )}
        {results.isPending && query && <div className="skeleton-row" />}
        {results.data?.items.map((item) => (
          <button key={item.id} onClick={() => close(`/item/${item.id}`)}>
            <span className="search-type">
              <CheckCircle size={18} />
            </span>
            <span>
              <strong>{item.title}</strong>
              <small>{platformName(item.platform)}</small>
            </span>
            <ArrowRight size={16} />
          </button>
        ))}
        {results.data?.total === 0 && (
          <p className="empty-small">没有找到相关资料</p>
        )}
        {!!results.data?.total && (
          <button
            className="search-all"
            onClick={() => close(`/?q=${encodeURIComponent(value)}`)}
          >
            查看全部 {results.data.total} 条结果
            <ArrowRight size={16} />
          </button>
        )}
        {results.error && <p className="form-error">{results.error.message}</p>}
      </div>
    </Modal>
  );
}
