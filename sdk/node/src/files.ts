import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { basename } from "node:path";
import { lookup } from "mime-types";
import { DataCenterError } from "./errors";
import type { FileInput } from "./types";

export interface FileReader {
  filename: string;
  mimeType: string;
  size: number;
  hash(
    signal?: AbortSignal,
    progress?: (bytes: number) => void,
  ): Promise<string>;
  read(start: number, length: number): Promise<Uint8Array>;
  close(): Promise<void>;
}

export async function openFile(input: FileInput): Promise<FileReader> {
  const source = typeof input === "string" ? { path: input } : input;
  const filename = basename(
    source.filename || ("path" in source ? source.path : "file"),
  );
  const mimeType =
    source.mimeType || lookup(filename) || "application/octet-stream";
  if ("path" in source) {
    const handle = await open(source.path, "r");
    const initial = await handle.stat();
    if (!initial.isFile() || initial.size === 0) {
      await handle.close();
      throw new DataCenterError("请选择非空的普通文件", {
        code: "INVALID_FILE",
      });
    }
    return {
      filename,
      mimeType,
      size: initial.size,
      async hash(signal, progress) {
        const hash = createHash("sha256");
        let transferred = 0;
        for await (const chunk of handle.createReadStream({
          autoClose: false,
          start: 0,
        })) {
          signal?.throwIfAborted();
          hash.update(chunk);
          transferred += chunk.length;
          progress?.(transferred);
        }
        const after = await handle.stat();
        if (after.size !== initial.size || after.mtimeMs !== initial.mtimeMs) {
          throw new DataCenterError("计算哈希时文件发生变化，请重新上传", {
            code: "FILE_CHANGED",
          });
        }
        return hash.digest("hex");
      },
      async read(start, length) {
        const bytes = Buffer.allocUnsafe(length);
        let offset = 0;
        while (offset < length) {
          const { bytesRead } = await handle.read(
            bytes,
            offset,
            length - offset,
            start + offset,
          );
          if (bytesRead === 0)
            throw new DataCenterError("读取时文件发生变化", {
              code: "FILE_CHANGED",
            });
          offset += bytesRead;
        }
        return bytes;
      },
      close: () => handle.close(),
    };
  }
  const data = source.data;
  const size = data instanceof Blob ? data.size : data.byteLength;
  if (size === 0)
    throw new DataCenterError("文件为空", { code: "INVALID_FILE" });
  return {
    filename,
    mimeType,
    size,
    async hash(signal, progress) {
      const hash = createHash("sha256");
      if (data instanceof Blob) {
        let transferred = 0;
        for await (const chunk of data.stream()) {
          signal?.throwIfAborted();
          hash.update(chunk);
          transferred += chunk.length;
          progress?.(transferred);
        }
      } else {
        for (let offset = 0; offset < data.byteLength; offset += 1024 * 1024) {
          signal?.throwIfAborted();
          const chunk = data.subarray(offset, offset + 1024 * 1024);
          hash.update(chunk);
          progress?.(offset + chunk.byteLength);
        }
      }
      return hash.digest("hex");
    },
    async read(start, length) {
      if (data instanceof Blob)
        return new Uint8Array(
          await data.slice(start, start + length).arrayBuffer(),
        );
      return data.subarray(start, start + length);
    },
    async close() {},
  };
}
