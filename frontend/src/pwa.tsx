import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { toast as notify } from "sonner";
import { Modal, useToast } from "./ui";
import { expireSharedDrafts } from "./share-store";

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const PwaContext = createContext({
  installed: false,
  needRefresh: false,
  install: () => {},
  update: () => {},
});
export const usePwa = () => useContext(PwaContext);

export function PwaProvider({ children }: { children: ReactNode }) {
  const [installed, setInstalled] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const installPrompt = useRef<InstallPrompt | null>(null);
  const toast = useToast();
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    immediate: true,
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      window.setInterval(
        () => {
          if (navigator.onLine) void registration.update().catch(() => {});
        },
        60 * 60 * 1000,
      );
    },
  });
  useEffect(() => {
    if (!needRefresh) return;
    notify("有新版本可用", {
      id: "datacenter-update",
      duration: Infinity,
      action: {
        label: "更新",
        onClick: () => {
          void updateServiceWorker(true);
        },
      },
    });
    return () => {
      notify.dismiss("datacenter-update");
    };
  }, [needRefresh, updateServiceWorker]);
  useEffect(() => {
    void expireSharedDrafts().catch(() => {});
    const display = window.matchMedia("(display-mode: standalone)");
    const syncInstalled = () =>
      setInstalled(
        display.matches ||
          !!(navigator as Navigator & { standalone?: boolean }).standalone,
      );
    const beforeInstall = (event: Event) => {
      event.preventDefault();
      installPrompt.current = event as InstallPrompt;
    };
    const appInstalled = () => {
      installPrompt.current = null;
      setInstalled(true);
      setGuideOpen(false);
    };
    syncInstalled();
    display.addEventListener("change", syncInstalled);
    window.addEventListener("beforeinstallprompt", beforeInstall);
    window.addEventListener("appinstalled", appInstalled);
    return () => {
      display.removeEventListener("change", syncInstalled);
      window.removeEventListener("beforeinstallprompt", beforeInstall);
      window.removeEventListener("appinstalled", appInstalled);
    };
  }, []);
  const install = async () => {
    const prompt = installPrompt.current;
    if (!prompt) {
      setGuideOpen(true);
      return;
    }
    try {
      await prompt.prompt();
      await prompt.userChoice;
      installPrompt.current = null;
    } catch {
      setGuideOpen(true);
    }
  };
  const update = async () => {
    try {
      await updateServiceWorker(true);
    } catch {
      toast("更新暂时未完成，请稍后重试", true);
    }
  };
  const apple =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return (
    <PwaContext.Provider value={{ installed, needRefresh, install, update }}>
      {children}
      <Modal open={guideOpen} onOpenChange={setGuideOpen} title="安装鹅城">
        <div className="install-guide">
          <img src="/icon-192.png" width="64" height="64" alt="" />
          <p>
            {apple
              ? "在 Safari 中打开，点击分享，再选择“添加到主屏幕”。"
              : "在浏览器菜单中选择“安装应用”或“添加到主屏幕”。"}
          </p>
        </div>
      </Modal>
    </PwaContext.Provider>
  );
}
