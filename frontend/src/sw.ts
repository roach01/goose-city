/// <reference lib="webworker" />
import { clientsClaim, setCacheNameDetails } from "workbox-core";
import {
  cleanupOutdatedCaches,
  matchPrecache,
  precacheAndRoute,
} from "workbox-precaching";
import { registerRoute, setCatchHandler } from "workbox-routing";
import { NetworkOnly } from "workbox-strategies";
import { saveSharedDraft } from "./share-store";

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

setCacheNameDetails({ prefix: "datacenter", suffix: "pwa-v2" });
// Only public build assets and the static offline page are precached.
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
clientsClaim();

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") void self.skipWaiting();
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith("datacenter-shell-"))
            .map((name) => caches.delete(name)),
        ),
      ),
  );
});

registerRoute(
  ({ url }) =>
    url.origin === self.location.origin && url.pathname.startsWith("/api/"),
  new NetworkOnly(),
);
registerRoute(
  ({ request, url }) =>
    request.mode === "navigate" && url.origin === self.location.origin,
  new NetworkOnly({
    plugins: [
      {
        async fetchDidSucceed({ response }) {
          if (response.status >= 500) throw new Error("Origin unavailable");
          return response;
        },
      },
    ],
  }),
);
setCatchHandler(async ({ request }) => {
  if (request.mode === "navigate") {
    const fallback = await matchPrecache("/offline.html");
    if (fallback) return fallback;
  }
  return Response.error();
});

// Android shares open a reviewable draft; they never upload in the background.
registerRoute(
  ({ url }) =>
    url.origin === self.location.origin && url.pathname === "/share-target",
  async ({ request }) => {
    try {
      const data = await request.formData();
      const text = (name: string) => {
        const value = data.get(name);
        return typeof value === "string" ? value.slice(0, 100_000) : "";
      };
      const files = data
        .getAll("files")
        .filter(
          (entry): entry is File => entry instanceof File && entry.size > 0,
        );
      if (
        files.length > 200 ||
        files.some((file) => file.size > 20 * 1024 ** 3)
      ) {
        return Response.redirect(
          new URL("/?share_error=too_large", self.location.origin),
          303,
        );
      }
      const id = await saveSharedDraft({
        title: text("title"),
        text: text("text"),
        url: text("url"),
        files,
        createdAt: Date.now(),
      });
      return Response.redirect(
        new URL(`/?share_id=${id}`, self.location.origin),
        303,
      );
    } catch {
      return Response.redirect(
        new URL("/?share_error=storage", self.location.origin),
        303,
      );
    }
  },
  "POST",
);
