import { sha256 } from "@noble/hashes/sha2.js";
self.onmessage = async (event: MessageEvent<File>) => {
  try {
    const file = event.data;
    const hash = sha256.create();
    const step = 4 * 1024 ** 2;
    for (let offset = 0; offset < file.size; offset += step) {
      hash.update(
        new Uint8Array(
          await file
            .slice(offset, Math.min(offset + step, file.size))
            .arrayBuffer(),
        ),
      );
      self.postMessage({ progress: Math.min(1, (offset + step) / file.size) });
    }
    self.postMessage({
      sha256: Array.from(hash.digest(), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join(""),
    });
  } catch {
    self.postMessage({ error: "无法读取源文件，请重新选择" });
  }
};
