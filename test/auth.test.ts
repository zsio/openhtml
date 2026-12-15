import { describe, expect, test } from "vitest";
import { admin, bearer, fixture, origin } from "./fixture";
import { sha256 } from "../src/worker/auth/crypto";
import { loadSettings } from "../src/worker/db/settings";

const { request, db, device } = fixture();
const login = (token = admin, host = origin) =>
  request(host + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: host },
    body: JSON.stringify({ token }),
  });

describe("admin authentication", () => {
  test("401 explains curl -K, no credential inspection, and pairing", async () => {
    const res = await request("/_deploy", { method: "PUT", body: "demo" });
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toMatch(/text\/plain/);
    const hint = await res.text();
    expect(hint).toContain('test -f "$HOME/.config/openhtml/curlrc"');
    expect(hint).toContain('curl -K "$HOME/.config/openhtml/curlrc"');
    expect(hint).toContain("ask the user");
    expect(hint).toContain("https://drop.example.com/auth/setup | sh");
    expect(hint).not.toContain(admin);
    expect((await request("/", { method: "PUT", headers: { Authorization: "Basic ???" } })).status).toBe(401);
  });

  test("HTTP Basic password and bearer credentials, no device access to management", async () => {
    await device("agent");
    for (const token of [admin, "agent"]) {
      const Authorization = "Basic " + btoa("openhtml:" + token);
      expect(
        (await request("/_deploy", { method: "PUT", headers: { Authorization }, body: "site" })).status,
      ).toBe(200);
    }
    expect((await request("/api/settings", { headers: bearer("agent") })).status).toBe(403);
    expect((await request("/api/devices", { headers: bearer() })).status).toBe(200);
    expect((await login("agent")).status).toBe(401);
  });

  test("host-only signed sessions reject sibling-origin mutations and forged cookies", async () => {
    const result = await login();
    const header = result.headers.get("set-cookie")!;
    expect(header).toMatch(/^__Host-openhtml_session=/);
    for (const part of ["Path=/", "HttpOnly", "SameSite=Lax", "Secure"]) expect(header).toContain(part);
    expect(header).not.toMatch(/Domain=/i);
    expect(header).not.toContain(admin);
    const Cookie = header.split(";")[0]!;
    expect((await request("/api/settings", { headers: { Cookie } })).status).toBe(200);
    expect((await request("/api/settings", { headers: { Cookie: Cookie + "f" } })).status).toBe(401);
    expect(
      (await request("/api/settings", { headers: { Cookie: Cookie.replace("__Host-", "") } })).status,
    ).toBe(401);
    for (const Origin of ["https://p-demo.example.com", "null"]) {
      const res = await request("/_deploy", { method: "PUT", headers: { Origin, Cookie }, body: "blocked" });
      expect(res.status).toBe(403);
    }
    const logout = await request("/api/auth/logout", { method: "POST", headers: { Origin: origin, Cookie } });
    expect(logout.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await login(admin, "http://localhost:5173")).headers.get("set-cookie")).toMatch(
      /^openhtml_session=/,
    );
  });

  test("only an authenticated login initializes the domain", async () => {
    await db().prepare("UPDATE settings SET value='' WHERE key='base_domain'").run();
    expect((await login("wrong")).status).toBe(401);
    expect((await loadSettings(db())).base_domain).toBe("");
    expect((await login()).status).toBe(200);
    expect((await loadSettings(db())).base_domain).toBe("example.com");
    expect((await login(admin, "https://drop.elsewhere.test")).status).toBe(404);
  });

  test("first master-token upload also initializes a routable domain", async () => {
    await db().prepare("UPDATE settings SET value='' WHERE key='base_domain'").run();
    await request("https://drop.unrelated.test/llms.txt");
    expect((await loadSettings(db())).base_domain).toBe("");
    const url = await request("/demo", { method: "PUT", headers: bearer(), body: "first" });
    expect(await url.text()).toBe("https://p-demo.example.com\n");
    expect(await (await request("https://p-demo.example.com")).text()).toBe("first");
  });
});

describe("device authorization", () => {
  const start = async () => {
    const res = await request("/api/auth/device/start", {
      method: "POST",
      body: new URLSearchParams({ name: "Studio", system: "macOS" }),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as { code: string; secret: string };
  };
  const poll = (secret: string) =>
    request("/api/auth/device/poll", {
      method: "POST",
      body: new URLSearchParams({ secret }),
    });
  const approve = (code: string) =>
    request("/api/auth/device/" + code + "/approve", { method: "POST", headers: bearer() });

  test("requires the private poll secret, issues once, stores a hash, revokes immediately", async () => {
    const { code, secret } = await start();
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect((await poll(code)).status).toBe(400);
    expect((await poll(secret)).status).toBe(202);
    const endpoint = "/api/auth/device/" + code;
    expect((await request(endpoint + "/approve", { method: "POST" })).status).toBe(401);
    const info = await (await request(endpoint, { headers: bearer() })).json();
    expect(info).toMatchObject({ code, name: "Studio", system: "macOS" });
    expect(JSON.stringify(info)).not.toContain(secret);
    expect((await approve(code)).status).toBe(200);
    const both = await Promise.all([poll(secret), poll(secret)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 410]);
    const token = await both.find((r) => r.ok)!.text();
    expect(token).toMatch(/^oh_dev_[a-f0-9]{64}$/);
    expect((await poll(secret)).status).toBe(410);
    const row = await db().prepare("SELECT * FROM devices").first<{ id: string; token_hash: string }>();
    expect(row!.token_hash).toBe(await sha256(token));
    expect(JSON.stringify(row)).not.toContain(token);
    const push = () => request("/_deploy", { method: "PUT", headers: bearer(token), body: "device" });
    expect((await push()).status).toBe(200);
    const list = await (await request("/api/devices", { headers: bearer() })).text();
    expect(list).not.toContain(row!.token_hash);
    expect(list).not.toContain(token);
    expect(JSON.parse(list)[0].last_used_at).toBeGreaterThan(0);
    expect((await request("/api/devices/" + row!.id, { method: "DELETE", headers: bearer() })).status).toBe(
      200,
    );
    expect((await push()).status).toBe(401);
  });
  test("approval window is ten minutes and expired codes cannot be used", async () => {
    const { secret, code } = await start();
    const window = await db()
      .prepare("SELECT expires_at - created_at AS duration FROM device_codes")
      .first("duration");
    expect(window).toBe(600000);
    await db().prepare("UPDATE device_codes SET expires_at=0").run();
    expect((await approve(code)).status).toBe(410);
    expect((await poll(secret)).status).toBe(410);
  });
});
