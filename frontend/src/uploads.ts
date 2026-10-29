import Uppy from "@uppy/core";
import AwsS3 from "@uppy/aws-s3";
import { api, post } from "./api";
import type { Asset } from "./types";

interface UploadState {
  id: string;
  state: string;
  error: string | null;
  part_size: number;
  parts: { number: number; size: number; etag: string }[];
  asset: Asset | null;
}
const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const aborted = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", aborted);
      resolve();
    }, ms);
    signal?.addEventListener("abort", aborted, { once: true });
    if (signal?.aborted) aborted();
  });

function sourceHash(
  file: File,
  progress: (value: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./hash-worker.ts", import.meta.url), {
      type: "module",
    });
    const cleanup = () => {
      worker.terminate();
      signal?.removeEventListener("abort", abort);
    };
    const abort = () => {
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    };
    worker.onmessage = (
      event: MessageEvent<{
        sha256?: string;
        progress?: number;
        error?: string;
      }>,
    ) => {
      if (event.data.sha256) {
        cleanup();
        resolve(event.data.sha256);
      } else if (event.data.error) {
        cleanup();
        reject(new Error(event.data.error));
      } else if (event.data.progress !== undefined)
        progress(event.data.progress);
    };
    worker.onerror = () => {
      cleanup();
      reject(new Error("源文件校验未完成"));
    };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) {
      abort();
      return;
    }
    worker.postMessage(file);
  });
}

export async function uploadFile(
  file: File,
  progress: (amount: number, phase: string) => void,
  signal?: AbortSignal,
): Promise<Asset> {
  if (!file.size) throw new Error("文件为空");
  const sha256 = await sourceHash(
    file,
    (value) => progress(Math.round(value * 5), "校验源文件"),
    signal,
  );
  const fingerprint = `dc-upload:${file.name}:${sha256}`;
  let state: UploadState | null = null;
  const retained = localStorage.getItem(fingerprint);
  if (retained) {
    try {
      state = await api<UploadState>(`/uploads/${retained}`, { signal });
    } catch {
      localStorage.removeItem(fingerprint);
    }
  }
  if (!state || ["aborted", "failed"].includes(state.state)) {
    const created = await post<{ id: string; part_size: number }>("/uploads", {
      filename: file.name,
      mime_type: file.type || "application/octet-stream",
      size: file.size,
      sha256,
    });
    localStorage.setItem(fingerprint, created.id);
    state = {
      ...created,
      state: "uploading",
      error: null,
      parts: [],
      asset: null,
    };
  }
  if (state.state === "completed" && state.asset) {
    localStorage.removeItem(fingerprint);
    return state.asset;
  }
  const uploadId = state.id;
  if (state.state === "uploading") {
    const partSize = state.part_size;
    const uppy = new Uppy({
      autoProceed: false,
      restrictions: { maxNumberOfFiles: 1, maxFileSize: 20 * 1024 ** 3 },
      logger: { debug: () => {}, warn: () => {}, error: () => {} },
    });
    uppy.use(AwsS3, {
      shouldUseMultipart: true,
      limit: 1,
      getChunkSize: () => partSize,
      generateObjectKey: () => file.name,
      signRequest: async (request) => {
        const base = `${location.origin}/api/v1/uploads/${uploadId}`;
        const headers = { "X-DataCenter-Client": "web" };
        if (request.method === "PUT" && "partNumber" in request)
          return { url: `${base}/parts/${request.partNumber}`, headers };
        if (request.method === "GET")
          return { url: `${base}/s3-parts`, headers };
        if (request.method === "DELETE")
          return { url: `${base}/s3-pause`, headers };
        if (request.method === "POST" && "uploadId" in request)
          return { url: `${base}/s3-complete`, headers };
        return { url: `${base}/s3-init`, headers };
      },
    });
    const fileId = uppy.addFile({
      name: file.name,
      type: file.type || "application/octet-stream",
      data: file,
    });
    // Uppy reconciles durable server parts and owns chunking, retry and network recovery.
    uppy.setFileState(fileId, { s3Multipart: { uploadId, key: file.name } });
    uppy.on("upload-progress", (_file, value) =>
      progress(
        Math.min(
          95,
          5 +
            Math.round(
              (value.bytesUploaded / (value.bytesTotal || file.size)) * 90,
            ),
        ),
        "上传中",
      ),
    );
    let abortHandler: (() => void) | undefined;
    const aborted = new Promise<never>((_, reject) => {
      abortHandler = () => {
        uppy.pauseAll();
        reject(new DOMException("Aborted", "AbortError"));
      };
      signal?.addEventListener("abort", abortHandler, { once: true });
      if (signal?.aborted) abortHandler();
    });
    try {
      const result = await Promise.race([uppy.upload(), aborted]);
      if (result?.failed?.length)
        throw new Error(
          result.failed[0].error || "上传失败，可重新选择同一文件继续",
        );
      if (!result?.successful?.length) throw new Error("上传未完成");
    } finally {
      if (abortHandler) signal?.removeEventListener("abort", abortHandler);
      uppy.destroy();
    }
  }
  progress(96, "校验文件");
  const deadline = Date.now() + 3600000;
  while (Date.now() < deadline) {
    state = await api<UploadState>(`/uploads/${uploadId}`, { signal });
    if (state.state === "completed" && state.asset) {
      localStorage.removeItem(fingerprint);
      progress(100, "已归档");
      return state.asset;
    }
    if (state.state === "failed")
      throw new Error(state.error || "文件校验失败");
    await wait(1200, signal);
  }
  throw new Error("后台仍在校验，稍后重新选择同一文件可继续");
}
