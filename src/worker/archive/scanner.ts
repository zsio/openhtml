import { HTTPException } from "hono/http-exception";
import type { StorageAdapter } from "../storage/adapter";

export type Scanner = (input: {
  version: string;
  paths: readonly string[];
  read: (path: string) => ReturnType<StorageAdapter["get"]>;
  signal: AbortSignal;
}) => Promise<{ version: string; verdict: "clean" | "rejected" }>;

// A configured scanner is mandatory. Never expose the bucket or write access.
export async function inspect(
  scanner: Scanner,
  storage: StorageAdapter,
  version: string,
  prefix: string,
  paths: Set<string>,
  timeout = 15000,
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      scanner({
        version,
        paths: [...paths],
        read: (path) => {
          if (!paths.has(path)) throw new Error("outside staged content");
          return storage.get(prefix + path);
        },
        signal: controller.signal,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), timeout);
      }),
    ]);
    if (result.version !== version) throw new Error("stale verdict");
    if (result.verdict === "rejected") throw new HTTPException(422, { message: "安全扫描未通过，未发布" });
    if (result.verdict !== "clean") throw new Error("invalid verdict");
  } catch (error) {
    if (error instanceof HTTPException && error.status === 422) throw error;
    throw new HTTPException(503, { message: "安全扫描不可用，未发布" });
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
