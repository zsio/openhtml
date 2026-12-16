import { HTTPException } from "hono/http-exception";
import { contentType, MIB } from "../../shared/constants";
import { badArchive } from "./sanitize";

export interface Limits {
  files: number;
  file: number;
  expanded: number;
  upload: number;
}
export function defaultLimits(mb: number): Limits {
  return { files: 500, file: 20 * MIB, expanded: 100 * MIB, upload: mb * MIB };
}
export function tooLarge(message = "超过上传或解包限制"): never {
  throw new HTTPException(413, { message });
}

export function checkResource(path: string, head: Uint8Array) {
  const parts = path.toLowerCase().split("/");
  const leaf = parts.at(-1)!;
  if (
    !leaf.includes(".") ||
    parts.length > 33 ||
    parts.some((p) => p.startsWith(".") && p !== ".well-known") ||
    /^(?:id_rsa|id_ed25519|credentials|secrets?)(?:\.|$)/.test(leaf) ||
    /\.(?:zip|gz|map|ts|yaml|yml)$/.test(leaf) ||
    contentType(path) === "application/octet-stream"
  )
    badArchive("包含敏感文件、嵌套压缩包或不支持的类型，请仅上传静态网页资源");
  const bytes = new TextDecoder().decode(head);
  if (
    bytes.startsWith("MZ") ||
    bytes.startsWith("\x7fELF") ||
    bytes.startsWith("PK\x03\x04") ||
    (head[0] === 31 && head[1] === 139) ||
    String.fromCharCode(...head.subarray(257, 262)) === "ustar" ||
    /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/.test(bytes)
  )
    badArchive("文件内容不符合静态资源要求");
  if (/\.(?:html?|js|css|json|svg|txt|csv|xml|md)$/.test(leaf) && head.includes(0))
    badArchive("文本资源包含二进制内容");
}
