import { contentType } from "../../shared/constants";
import { directory, expired, findSite, removeSite } from "../db/sites";
import type { AppContext } from "../env";

export function notice(status: 404 | 410) {
  const message = status === 410 ? "站点已过期" : "找不到这个页面";
  return new Response(
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${status} · ${message}</title><style>body{display:grid;place-content:center;text-align:center;min-height:100svh;margin:0;background:#F8FAFC;color:#334155;font:16px system-ui}strong{font-size:56px;letter-spacing:-2px;color:#0f172a}small{color:#64748b}</style><strong>${status}</strong><p>${message}</p><small>OpenHTML</small></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
      },
    },
  );
}

export async function preview(c: AppContext, slug: string) {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") return notice(404);
  const row = await findSite(c.env.DB, slug);
  if (!row) return notice(404);
  if (expired(row)) {
    c.executionCtx.waitUntil(removeSite(c.env.DB, c.var.storage, row, "expired"));
    return notice(410);
  }
  let path;
  try {
    path = decodeURIComponent(c.var.url.pathname).replace(/^\/+|\/+$/g, "");
  } catch {
    return notice(404);
  }
  if (/[\\\x00-\x1f]/.test(path) || path.split("/").some((s) => s === ".." || s === ".")) return notice(404);
  const prefix = directory(row) + row.root;
  if (new TextEncoder().encode(prefix + path + "/index.html").length > 1024) return notice(404);
  const candidates = path ? [path, path + "/index.html"] : ["index.html"];
  const accept = c.req.header("Accept") ?? "";
  if (path && !path.split("/").at(-1)!.includes(".") && /text\/html|\*\/\*/i.test(accept))
    candidates.push("index.html");
  for (const candidate of candidates) {
    const file = await c.var.storage.get(prefix + candidate);
    if (!file) continue;
    const type = contentType(candidate);
    const headers = new Headers({
      "Content-Type": type,
      ETag: file.etag,
      "Cache-Control": type.startsWith("text/html") ? "no-cache" : "public, max-age=3600",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
      Vary: "Accept",
    });
    const cached = c.req
      .header("If-None-Match")
      ?.split(",")
      .some((v) => {
        const tag = v.trim().replace(/^W\//, "");
        return tag === "*" || tag === file.etag;
      });
    if (cached || c.req.method === "HEAD") await file.body.cancel();
    if (cached) return new Response(null, { status: 304, headers });
    headers.set("Content-Length", String(file.size));
    return new Response(c.req.method === "HEAD" ? null : file.body, { headers });
  }
  return notice(404);
}
