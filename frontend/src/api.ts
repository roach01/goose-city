import type { Asset } from "./types";
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (
    init.body &&
    !(init.body instanceof FormData) &&
    !(init.body instanceof Blob) &&
    !headers.has("Content-Type")
  )
    headers.set("Content-Type", "application/json");
  if (init.method && init.method !== "GET")
    headers.set("X-DataCenter-Client", "web");
  const response = await fetch(`/api/v1${path}`, {
    ...init,
    headers,
    credentials: "same-origin",
  });
  if (!response.ok) {
    let message = `请求失败 (${response.status})`;
    try {
      const value = await response.json();
      message =
        typeof value.detail === "string"
          ? value.detail
          : Array.isArray(value.detail)
            ? value.detail.map((e: { msg: string }) => e.msg).join("；")
            : message;
    } catch {
      /* non-JSON gateway response */
    }
    throw new ApiError(message, response.status);
  }
  return response.json();
}
export const post = <T>(path: string, value: unknown = {}) =>
  api<T>(path, { method: "POST", body: JSON.stringify(value) });
export const patch = <T>(path: string, value: unknown) =>
  api<T>(path, { method: "PATCH", body: JSON.stringify(value) });
export async function uploadFile(
  file: File,
  progress: (amount: number, phase: string) => void,
  signal?: AbortSignal,
): Promise<Asset> {
  return (await import("./uploads")).uploadFile(file, progress, signal);
}
