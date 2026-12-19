import { MIB } from "../shared/constants";
import type { Site } from "../shared/types";

const byteLimit = 8 * MIB;
const fileLimit = 20;

// A cover can read the live site's files only. Do not forward credentials,
// follow redirects, or allow a stylesheet to point at a different origin.
export function coverFiles(site: Pick<Site, "url" | "current_version_id">, signal: AbortSignal) {
  const root = new URL(site.url);
  let expanded = 0;
  function account(value: string) {
    expanded += value.length;
    if (expanded > 16 * MIB) throw new Error("封面资源过大");
    return value;
  }
  const pending = new Map<string, Promise<Blob | null>>();
  let remaining = byteLimit;
  async function read(url: URL) {
    url.search = "";
    url.hash = "";
    url.searchParams.set("__openhtml_cover", site.current_version_id);
    const response = await fetch(url, {
      signal,
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
    });
    const size = Number(response.headers.get("Content-Length"));
    if (!response.ok || !response.body || size > remaining) {
      await response.body?.cancel();
      return null;
    }
    // Proxies can omit Content-Length or report the compressed size.
    const reader = response.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      remaining -= value.byteLength;
      if (remaining < 0) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return new Blob(chunks, { type: response.headers.get("Content-Type") ?? "" });
  }
  function file(path: string, base = root) {
    const url = URL.parse(path, base);
    if (!url || url.origin !== root.origin || url.protocol !== root.protocol || url.username || url.password)
      return null;
    let result = pending.get(url.pathname);
    if (!result && pending.size < fileLimit) {
      result = read(url);
      pending.set(url.pathname, result);
    }
    return result;
  }
  const images = new Map<Blob, Promise<string>>();
  async function inline(path: string, base = root) {
    if (/^data:(image|font)\//i.test(path) || path.startsWith("#")) return path;
    const blob = await file(path, base)?.catch(() => null);
    if (!blob || !/^(image|font)\//.test(blob.type)) return "";
    if (!images.has(blob))
      images.set(
        blob,
        new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => resolve("");
          reader.readAsDataURL(blob);
        }),
      );
    return images.get(blob)!;
  }
  async function styles(css: string, base = root) {
    const urls = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")\s]*))\s*\)/gi;
    const replacements = new Map<string, Promise<string>>();
    for (const [match, double, single, bare] of css.matchAll(urls)) {
      if (!replacements.has(match)) replacements.set(match, inline(double ?? single ?? bare!, base));
      if (replacements.size > 256) throw new Error("图片引用过多");
    }
    const ready = new Map<string, string>();
    for (const [match, result] of replacements) ready.set(match, "url(" + JSON.stringify(await result) + ")");
    return css.replace(urls, (token) => account(ready.get(token)!));
  }
  return { root, file, inline, styles, account };
}
