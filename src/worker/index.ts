import { visitor, visitHost } from "./auth/visitor";
import { commands } from "./routes/commands";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { collectExpired } from "./db/sites";
import { adminHost, domain, loadSettings, validSlug } from "./db/settings";
import type { AppEnv, Env } from "./env";
import { api } from "./routes/api";
import { gateway } from "./routes/deploy";
import { meta } from "./routes/meta";
import { notice, preview } from "./routes/preview";
import type { StorageAdapter } from "./storage/adapter";
import { R2Storage } from "./storage/r2";

export function createApp(
  storageFor: (env: Env) => StorageAdapter = (env) => new R2Storage(env.BUCKET),
  scanner?: import("./archive/scanner").Scanner,
) {
  const app = new Hono<AppEnv>();
  app.onError((error, c) => {
    const status = error instanceof HTTPException ? error.status : 500;
    const message = status === 500 ? "请求处理失败，请稍后重试" : error.message;
    if (status === 500) console.error("OpenHTML request failed", error.name);
    if (c.req.path === "/_deploy" && c.req.method === "POST") {
      const codes: Record<number, string> = {
        400: "INVALID_INPUT",
        403: "FORBIDDEN",
        404: "NOT_FOUND",
        409: "REVISION_CHANGED",
        410: "EXPIRED",
        413: "LIMIT_EXCEEDED",
        422: "CONTENT_REJECTED",
        423: "LOCKED",
        503: "SCAN_UNAVAILABLE",
      };
      const code =
        error instanceof HTTPException && typeof error.cause === "string" && /^[A-Z_]+$/.test(error.cause)
          ? error.cause
          : (codes[status] ?? "INTERNAL_ERROR");
      return c.json({ contract: 1, error: message, code }, status);
    }
    return c.req.path.startsWith("/api/") || c.req.header("Accept")?.includes("application/json")
      ? c.json({ error: message }, status)
      : c.text(message + "\n", status);
  });
  app.use("*", async (c, next) => {
    const url = new URL(c.req.url);
    const host = url.hostname;
    const local = host === "localhost" || host.endsWith(".localhost");
    if (!local && url.protocol !== "https:") {
      url.protocol = "https:";
      return c.redirect(url.href, 308);
    }
    const settings = await loadSettings(c.env.DB);
    c.set("settings", settings);
    c.set("url", url);
    if (scanner) c.set("scanner", scanner);
    c.set("storage", storageFor(c.env));

    const firstAdmin =
      !settings.base_domain &&
      !local &&
      host.startsWith(settings.admin_subdomain + ".") &&
      domain.safeParse(host.slice(settings.admin_subdomain.length + 1)).success;
    const admin = local ? host === "localhost" : firstAdmin || host === adminHost(settings);
    if (!admin) {
      const suffix = local ? ".localhost" : "." + settings.base_domain;
      const prefix = local ? "" : settings.preview_prefix;
      if (!host.endsWith(suffix) || !host.startsWith(prefix)) return notice(404);
      const slug = host.slice(prefix.length, -suffix.length);
      if (/^ohv-[a-f0-9]{32}$/.test(slug)) {
        const granted = await visitHost(c, slug);
        return granted instanceof Response ? granted : preview(c, granted.slug, granted);
      }
      return validSlug(slug, settings) ? preview(c, slug) : notice(404);
    }
    c.header("Cache-Control", "no-store");
    const origin = c.req.header("Origin");
    if (origin && origin !== url.origin && c.req.method !== "GET" && c.req.method !== "HEAD")
      return c.json({ error: "不允许跨域操作" }, 403);
    await next();
    // ASSETS returns its own Response. Apply the admin page policy after it resolves.
    c.header("X-Frame-Options", "DENY");
    c.header("X-Content-Type-Options", "nosniff");
    c.header(
      "Referrer-Policy",
      c.req.path.startsWith("/visitor/")
        ? "strict-origin"
        : c.req.path === "/"
          ? "same-origin"
          : "no-referrer",
    );
  });
  app.route("/visitor", visitor);
  app.route("/api", api);
  app.route("/", meta);
  app.route("/", commands);
  app.route("/", gateway);
  app.all("/api/*", (c) => c.json({ error: "未知接口" }, 404));
  app.get("*", (c) => c.env.ASSETS.fetch(c.req.raw));
  return app;
}

const app = createApp();
export default {
  fetch: app.fetch,
  async scheduled(_controller: unknown, env: Env) {
    await loadSettings(env.DB);
    await collectExpired(env.DB, new R2Storage(env.BUCKET));
  },
};
