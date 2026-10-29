import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { viteStaticCopy } from "vite-plugin-static-copy";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
const pdfjsDirectory = dirname(
  createRequire(import.meta.url).resolve("pdfjs-dist/package.json"),
);
export default defineConfig({
  plugins: [
    react(),
    viteStaticCopy({
      targets: ["cmaps", "standard_fonts", "wasm"].map((folder) => ({
        src: join(pdfjsDirectory, folder),
        dest: "pdfjs",
      })),
    }),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "prompt",
      injectRegister: false,
      manifest: false,
      injectManifest: {
        globPatterns: [
          "assets/*.{js,css,woff2}",
          "icon*.{svg,png}",
          "favicon.png",
          "maskable-icon-512.png",
          "apple-touch-icon.png",
          "brand/goose-mark-v1.webp",
          "offline.html",
        ],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
      },
    }),
  ],
  server: { proxy: { "/api": "http://127.0.0.1:8922" } },
  build: { chunkSizeWarningLimit: 900 },
});
