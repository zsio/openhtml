import { HTTPException } from "hono/http-exception";

export function badArchive(message = "压缩包损坏或格式不受支持"): never {
  throw new HTTPException(400, { message });
}

export function cleanPath(path: string) {
  if (/^(?:\/|[a-z]:)|[\\\u0000-\u001f\u007f]/i.test(path)) badArchive("归档路径不安全");
  const parts = path.split("/").filter((p) => p && p !== ".");
  if (parts.includes("..")) badArchive("归档路径不允许 ..");
  if (parts.some((p) => p === "__MACOSX" || p === ".DS_Store" || p.startsWith("._"))) return null;
  const file = parts.join("/");
  if (new TextEncoder().encode(file).length > 900) badArchive("文件路径过长");
  return file || null;
}

// Keep physical keys immutable. Removing a common directory is a metadata operation.
export function commonRoot(paths: Set<string>) {
  const first = paths.values().next().value;
  if (!first) badArchive("没有可发布的文件");
  const slash = first.indexOf("/");
  if (slash < 0 || paths.has("index.html")) return "";
  const root = first.slice(0, slash + 1);
  for (const path of paths) if (!path.startsWith(root)) return "";
  return root;
}
