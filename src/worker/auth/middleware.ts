import { createMiddleware } from "hono/factory";
import { getCookie, setCookie } from "hono/cookie";
import type { AppContext, AppEnv, Principal } from "../env";
import { initializeDomain } from "../db/settings";
import { equal, SESSION_SECONDS, sha256, verifySession } from "./crypto";

function local(url: URL) {
  return url.protocol === "http:" && url.hostname === "localhost";
}
function sessionName(url: URL) {
  return local(url) ? "openhtml_session" : "__Host-openhtml_session";
}
export function setSession(c: AppContext, value: string) {
  const url = c.var.url;
  setCookie(c, sessionName(url), value, {
    secure: !local(url),
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
    maxAge: value ? SESSION_SECONDS : 0,
  });
}

function credential(header: string) {
  const [type, data] = header.split(/\s+/);
  if (!data) return;
  if (type?.toLowerCase() === "bearer") return data;
  if (type?.toLowerCase() === "basic") {
    try {
      const pair = atob(data);
      const colon = pair.indexOf(":");
      if (colon >= 0) return pair.slice(colon + 1) || pair.slice(0, colon);
    } catch {
      return;
    }
  }
}
async function identify(c: AppContext): Promise<Principal | undefined> {
  const secret = c.env.ADMIN_TOKEN;
  const auth = c.req.header("Authorization");
  const url = c.var.url;
  if (auth) {
    const token = credential(auth);
    if (!token) return;
    if (secret && (await equal(token, secret))) return { kind: "admin" };
    const device = await c.env.DB.prepare(
      "UPDATE devices SET last_used_at = ? WHERE token_hash = ? RETURNING id, name",
    )
      .bind(Date.now(), await sha256(token))
      .first<{ id: string; name: string }>();
    if (device) return { kind: "device", ...device };
    return;
  }
  const cookie = getCookie(c, sessionName(url));
  if (!secret || !cookie || !(await verifySession(secret, url.origin, cookie))) return;
  if (!["GET", "HEAD"].includes(c.req.method) && c.req.header("Origin") !== url.origin) return;
  return { kind: "admin" };
}

export const authenticate = (adminOnly = false) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const principal = await identify(c);
    if (!principal) {
      if (c.req.path === "/_deploy" && c.req.method === "POST")
        return c.json({ contract: 1, code: "AUTH_REQUIRED", error: "请先登录或配对设备" }, 401);
      if (adminOnly) return c.json({ error: "请先登录管理台" }, 401);
      return c.text(
        `401 Unauthorized — OpenHTML
Check pairing with: test -f "$HOME/.config/openhtml/curlrc"
Never read or print that file. If present, retry with curl -K "$HOME/.config/openhtml/curlrc" -T demo.html
If missing or revoked, ask the user for their OpenHTML admin domain and pair on that trusted host:
curl -fsSL ${c.var.url.origin}/auth/setup | sh
`,
        401,
      );
    }
    if (adminOnly && principal.kind !== "admin") return c.json({ error: "此操作需要管理员权限" }, 403);
    if (!c.var.settings.base_domain && c.var.url.hostname !== "localhost") {
      if (principal.kind !== "admin") return c.text("请先在管理台登录以初始化根域名", 409);
      await initializeDomain(c);
    }
    c.set("principal", principal);
    await next();
  });
