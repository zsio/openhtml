import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getCookie, setCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type { AppContext, AppEnv } from "../env";
import { adminHost, previewUrl } from "../db/settings";
import { expired, findSite, type SiteRow } from "../db/sites";
import { equal, randomHex, randomId, sha256 } from "./crypto";

export const accessSchema = z.union([
  z
    .strictObject({
      mode: z.literal("password"),
      password: z.string().min(8).max(128).optional(),
      generate: z.literal(true).optional(),
    })
    .refine((v) => !(v.password && v.generate)),
  z.strictObject({ mode: z.literal("public"), confirm: z.literal(true) }),
]);
const encoder = new TextEncoder();
async function digest(password: string, salt = randomHex(16)) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const result = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: encoder.encode(salt), iterations: 100000, hash: "SHA-256" },
    key,
    256,
  );
  return salt + "." + btoa(String.fromCharCode(...new Uint8Array(result)));
}
export async function protection(c: AppContext, row: SiteRow | null, access: z.infer<typeof accessSchema>) {
  if (row?.admin_protected && c.var.principal.kind !== "admin")
    throw new HTTPException(403, { message: "访问保护仅管理员可更改" });
  const revision = (row?.auth_revision ?? 0) + 1;
  if (access.mode === "public")
    return { fields: { password_hash: null, auth_revision: revision, admin_protected: 0 } };
  const generate = access.generate || (!access.password && !row?.password_hash);
  const generated_password = generate ? randomId(14) : undefined;
  const password = generated_password ?? access.password;
  const password_hash = password ? await digest(password) : row!.password_hash;
  return {
    generated_password,
    fields: {
      password_hash,
      auth_revision: revision,
      admin_protected: Number(c.var.principal.kind === "admin"),
    },
  };
}

export function adminOrigin(c: AppContext) {
  const u = c.var.url;
  return u.hostname.endsWith(".localhost") || u.hostname === "localhost"
    ? u.protocol + "//localhost" + u.host.slice(u.hostname.length)
    : "https://" + adminHost(c.var.settings);
}
function escape(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
function safePath(path: string) {
  return /^\/(?!\/)/.test(path) && !/[\\\x00-\x1f]/.test(path) && path.length <= 2048 ? path : "/";
}
export function challenge(c: AppContext, row: SiteRow) {
  const url = new URL("/visitor/" + row.slug, adminOrigin(c));
  url.searchParams.set("path", safePath(c.var.url.pathname + c.var.url.search));
  const headers = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
  };
  if (
    c.req.method === "GET" &&
    (c.req.header("Sec-Fetch-Mode") === "navigate" || c.req.header("Accept")?.includes("text/html"))
  )
    return new Response(null, { status: 303, headers: { ...headers, Location: url.href } });
  return new Response(null, { status: 401, headers });
}
function screen(c: AppContext, row: SiteRow, path: string, history: string, error = false) {
  c.header(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  );
  return c.html(
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>访问验证 · OpenHTML</title>
 <style>
 *{box-sizing:border-box}
 body{margin:0;font:15px/1.55 "Avenir Next","PingFang SC","Microsoft YaHei",sans-serif;background:#f8fafc;color:#334155;display:grid;place-items:center;min-height:100svh}
 form{width:min(91vw,410px);padding:clamp(24px,6vw,38px);background:white;border:1px solid #e2e8f0;border-radius:18px;box-shadow:0 10px 38px #1939700b}
 strong{display:flex;align-items:center;gap:9px;letter-spacing:-.6px;font-size:21px;color:#121f36}
 h1{font-size:23px;color:#121f36;margin:28px 0 4px}
 label{display:block;font-weight:600;font-size:14px}
 input,button{font-family:inherit;font-size:16px;width:100%;height:46px;padding:0 12px;border:1px solid #dce3ec;border-radius:9px;margin-top:8px}
 input:focus{outline:none;border-color:#7896ff;box-shadow:0 0 0 3px #edf2ff}
 button{background:#255ce6;color:white;cursor:pointer;font-size:15px;font-weight:600;border:0;margin-top:20px}
 button:hover{background:#204fcf}
 p{overflow-wrap:anywhere;font-size:14px;color:#64748b;margin:0 0 24px}
 p[role=alert]{color:#c21e39;margin:8px 0 0}
 </style>
 <form method="post" action="/visitor/${row.slug}">
 <strong><svg aria-hidden="true" width="36" height="28" viewBox="0 0 176 136"><path d="M1 40 175 1 62 73Z" fill="#538dff"/><path d="m62 73 113-72L76 132Z" fill="#b4dbff"/><path d="m76 132 8-48 41 17Z" fill="#173c9b"/><path d="M84 84 175 1l-31 121Z" fill="#2256e3"/></svg>OpenHTML</strong>
 <h1>此网页需要密码</h1><p>请输入分享者为 ${escape(row.slug)} 设置的访问密码。</p>
 <input type="hidden" name="path" value="${escape(path)}"><input type="hidden" name="history" value="${escape(history)}">
 <label>访问密码<input autofocus required type="password" name="password" maxlength="128" placeholder="输入访问密码" autocomplete="off"></label>
 ${error ? '<p role="alert">密码不正确，请重新输入。</p>' : ""}<button>访问网页</button></form></html>`,
    error ? 401 : 200,
  );
}

export async function issue(
  c: AppContext,
  row: SiteRow,
  version: string,
  actor: string | null,
  pending = false,
) {
  const ticket = randomHex();
  const host = (pending ? "pending-" : "ohv-") + randomHex(16);
  const origin = previewUrl(host, c.var.settings, c.var.url);
  if (origin === adminOrigin(c) || (await findSite(c.env.DB, host)))
    throw new HTTPException(409, { message: "请重新验证" });
  await c.env.DB.prepare(
    "INSERT INTO visits(host,site_id,version,auth_revision,ticket_hash,history_actor,expires_at) VALUES(?,?,?,?,?,?,?)",
  )
    .bind(host, row.site_id, version, row.auth_revision, await sha256(ticket), actor, Date.now() + 60000)
    .run();
  return { ticket, origin };
}
interface Visit extends SiteRow {
  history_actor: string | null;
  ticket_hash: string | null;
  cookie_hash: string | null;
  visit_version: string;
  visit_root: string;
}
async function visit(c: AppContext, column: "host" | "ticket_hash", value: string) {
  return c.env.DB.prepare(
    `SELECT s.*,p.*,v.history_actor,v.ticket_hash,v.cookie_hash,v.version AS visit_version,h.root AS visit_root
 FROM visits v JOIN profiles p ON p.site_id=v.site_id JOIN sites s ON s.slug=p.slug JOIN versions h ON h.version=v.version AND h.site_id=v.site_id
 WHERE v.${column}=? AND ${column === "ticket_hash" ? "v.host LIKE 'pending-%'" : "v.host LIKE 'ohv-%'"} AND v.expires_at>? AND v.auth_revision=p.auth_revision AND p.suspended=0
 AND ((v.history_actor IS NULL AND v.version=s.version AND p.password_hash IS NOT NULL)
 OR v.history_actor='admin' OR (v.history_actor='device:'||s.owner_id AND s.owner_id IN (SELECT id FROM devices)))`,
  )
    .bind(value, Date.now())
    .first<Visit>();
}
export const visitor = new Hono<AppEnv>()
  .use("*", bodyLimit({ maxSize: 4096 }))
  .on(["GET", "POST"], "/:slug", async (c) => {
    const row = await findSite(c.env.DB, c.req.param("slug")!);
    if (!row || row.suspended || expired(row)) return c.notFound();
    const post = c.req.method === "POST";
    const form = post ? await c.req.parseBody() : {};
    const path = safePath(String(form.path ?? c.req.query("path") ?? "/"));
    const history = String(form.history ?? "");
    const prior = history ? await visit(c, "ticket_hash", await sha256(history)) : null;
    if (history && (!prior?.history_actor || prior.site_id !== row.site_id)) return c.notFound();
    if (!history && !row.password_hash) return c.notFound();
    if (row.password_hash) {
      if (!post || typeof form.password !== "string") return screen(c, row, path, history);
      const now = Date.now();
      const bucket = await sha256(row.site_id + ":" + (c.req.header("CF-Connecting-IP") ?? "local"));
      const attempts = await c.env.DB.prepare(
        `INSERT INTO attempts VALUES(?,1,?)
   ON CONFLICT(bucket) DO UPDATE SET failures=CASE WHEN expires_at<=?3 THEN 1 ELSE failures+1 END,
    expires_at=CASE WHEN expires_at<=?3 THEN excluded.expires_at ELSE expires_at END RETURNING failures`,
      )
        .bind(bucket, now + 60000, now)
        .first<number>("failures");
      if (!attempts || attempts > 8) return c.text("尝试过于频繁，请稍后再试", 429, { "Retry-After": "60" });
      const hash = await digest(form.password, row.password_hash.split(".")[0]!);
      if (!(await equal(hash, row.password_hash))) return screen(c, row, path, history, true);
      await c.env.DB.prepare("DELETE FROM attempts WHERE bucket=?").bind(bucket).run();
    }
    if (prior) {
      const used = await c.env.DB.prepare("DELETE FROM visits WHERE ticket_hash=? AND expires_at>?")
        .bind(prior.ticket_hash, Date.now())
        .run();
      if (!used.meta.changes) return c.notFound();
    }
    const { ticket, origin } = await issue(
      c,
      row,
      prior?.visit_version ?? row.version,
      prior?.history_actor ?? null,
    );
    const endpoint = origin + "/_visit";
    if (c.req.header("Accept") === "application/json") return c.json({ ticket, endpoint, path });
    const nonce = randomHex(16);
    c.header(
      "Content-Security-Policy",
      `default-src 'none'; script-src 'nonce-${nonce}'; form-action ${origin}; frame-ancestors 'none'; base-uri 'none'`,
    );
    return c.html(
      `<!doctype html><meta charset="utf-8"><title>正在打开网页</title><form action="${escape(endpoint)}" method="post"><input type="hidden" name="ticket" value="${ticket}"><input type="hidden" name="path" value="${escape(path)}"><button>继续访问</button></form><script nonce="${nonce}">document.forms[0].submit()</script>`,
    );
  });

export async function visitHost(c: AppContext, host: string): Promise<Response | SiteRow> {
  const row = await visit(c, "host", host);
  const denied = () =>
    new Response(
      c.req.method === "GET" && c.req.header("Sec-Fetch-Mode") === "navigate"
        ? '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>访问已失效</title><h1>访问已失效</h1><p>请重新打开发布者提供的原始分享链接。</p></html>'
        : null,
      {
        status: 401,
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "text/html; charset=utf-8",
          "X-Robots-Tag": "noindex, nofollow",
          "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
        },
      },
    );
  if (!row || expired(row)) return denied();
  const local = c.var.url.protocol === "http:";
  const name = local ? "oh_visit" : "__Host-oh_visit";
  if (c.req.method === "POST" && c.req.path === "/_visit") {
    const origin = c.req.header("Origin");
    if (origin && origin !== adminOrigin(c)) return denied();
    if (!row.ticket_hash || !(Number(c.req.header("Content-Length")) <= 8192)) return denied();
    const form = await c.req.parseBody();
    if (typeof form.ticket !== "string") return denied();
    const token = randomHex();
    const seconds = row.history_actor ? 600 : 3600;
    const result = await c.env.DB.prepare(
      "UPDATE visits SET ticket_hash=NULL,cookie_hash=?,expires_at=? WHERE host=? AND ticket_hash=? AND expires_at>?",
    )
      .bind(await sha256(token), Date.now() + seconds * 1000, host, await sha256(form.ticket), Date.now())
      .run();
    if (!result.meta.changes) return denied();
    setCookie(c, name, token, {
      httpOnly: true,
      secure: !local,
      sameSite: "Lax",
      path: "/",
      maxAge: seconds,
    });
    c.header("Cache-Control", "no-store");
    return c.redirect(safePath(String(form.path ?? "/")), 303);
  }
  const token = getCookie(c, name);
  if (!token || !row.cookie_hash || !(await equal(await sha256(token), row.cookie_hash))) return denied();
  return { ...row, version: row.visit_version, root: row.visit_root };
}
