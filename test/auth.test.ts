import { pbkdf2Sync } from "node:crypto";
import { describe, expect, test } from "vitest";
import { admin, bearer, fixture, origin } from "./fixture";
import { passwordHash, sha256, verifyPassword } from "../src/worker/auth/crypto";
import { loadSettings } from "../src/worker/db/settings";

const { request, db, device } = fixture();
const login = (token = admin, host = origin) =>
  request(host + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: host },
    body: JSON.stringify({ username: "owner", password: token }),
  });

describe("admin authentication", () => {
  test("only the admin origin reports the installed version without credentials", async () => {
    const { version } = await import("../package.json");
    const response = await request("/api/version");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ name: "openhtml", version });
    expect((await request("https://p-missing.example.com/api/version")).status).toBe(404);
  });

  test("new admin hashes fit Workers limits and legacy local accounts still verify", async () => {
    const hash = await passwordHash(admin);
    const [rounds, salt, digest] = hash.split(".");
    expect(rounds).toBe("100000");
    expect(digest).toBe(pbkdf2Sync(admin, salt!, 100000, 32, "sha256").toString("hex"));
    const legacy = salt + "." + pbkdf2Sync(admin, salt!, 600000, 32, "sha256").toString("hex");
    expect(await verifyPassword(admin, legacy)).toBe(true);
    expect(await verifyPassword("wrong", hash)).toBe(false);
  });
  test("401 explains curl -K, no credential inspection, and pairing", async () => {
    const res = await request("/_deploy", { method: "PUT", body: "demo" });
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toMatch(/text\/plain/);
    const hint = await res.text();
    expect(hint).toContain('test -f "$HOME/.config/openhtml/curlrc"');
    expect(hint).toContain('curl -q -K "$HOME/.config/openhtml/curlrc"');
    expect(hint).toContain('{"action":"capabilities"}');
    expect(hint).not.toContain("-T demo.html");
    expect(hint).toContain("ask the user");
    expect(hint).toContain("https://drop.example.com/auth/setup | sh");
    expect(hint).not.toContain(admin);
    expect((await request("/", { method: "PUT", headers: { Authorization: "Basic ???" } })).status).toBe(401);
  });

  test("HTTP Basic password and bearer credentials, no device access to management", async () => {
    await device("agent");
    for (const token of ["agent"]) {
      const Authorization = "Basic " + btoa("openhtml:" + token);
      expect(
        (await request("/_deploy", { method: "PUT", headers: { Authorization }, body: "site" })).status,
      ).toBe(200);
    }
    expect((await request("/api/settings", { headers: bearer("agent") })).status).toBe(403);
    expect((await request("/api/devices", { headers: bearer() })).status).toBe(200);
    expect((await login("agent")).status).toBe(401);
  });

  test("host-only opaque sessions reject sibling-origin mutations and forged cookies", async () => {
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

  test("authenticated session upload also initializes a routable domain", async () => {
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
  test("custom HTTPS domain is used for setup, pairing, capabilities and anonymous previews", async () => {
    const host = "https://studio.team.test";
    await db().prepare(
      "UPDATE settings SET value=CASE key WHEN 'base_domain' THEN 'team.test' WHEN 'admin_subdomain' THEN 'studio' ELSE 'share-' END WHERE key IN ('base_domain','admin_subdomain','preview_prefix')",
    ).run();
    const script = await (await request(host + "/auth/setup")).text();
    expect(script).toContain("base='" + host + "'");
    const instructions = await (await request(host + "/llms.txt")).text();
    expect(instructions).toContain("device.mjs status " + host);
    expect(instructions).not.toContain("localhost");
    expect((await request(origin + "/api/auth/state")).status).toBe(404);

    const started = await request(host + "/api/auth/device/start", {
      method: "POST",
      body: new URLSearchParams({ name: "Agent" }),
    });
    const { code, secret } = (await started.json()) as { code: string; secret: string };
    const session = await login(admin, host);
    const approval = await request(host + "/api/auth/device/" + code + "/approve", {
      method: "POST",
      headers: { Origin: host, Cookie: session.headers.get("set-cookie")!.split(";")[0]! },
    });
    expect(approval.status).toBe(200);
    const result = await request(host + "/api/auth/device/poll", {
      method: "POST",
      body: new URLSearchParams({ secret }),
    });
    const headers = bearer(await result.text());
    const check = await request(host + "/_deploy", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "capabilities" }),
    });
    expect(await check.json()).toMatchObject({ contract: 1, action: "capabilities", data: { role: "device" } });
    const preview = await request(host + "/_deploy", { method: "PUT", headers, body: "hello" });
    const url = (await preview.text()).trim();
    expect(url).toMatch(/^https:\/\/share-[a-z2-9]{6}\.team\.test$/);
    expect(await (await request(url)).text()).toBe("hello");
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

describe("account lifecycle", () => {
  const post = (path: string, body: object, headers: Record<string, string> = {}) =>
    request("/api/" + path, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const state = async () => (await request("/api/auth/state")).json();
  const setup = { username: "new-owner", password: "long test password" };
  test("first account needs only username and password and is created once under contention", async () => {
    await db().prepare("UPDATE administrator SET username=NULL,password_hash=NULL,revision=0").run();
    expect(await state()).toEqual({ state: "setup" });
    expect((await post("auth/setup", { ...setup, code: "obsolete" })).status).toBe(400);
    expect((await post("auth/setup", { ...setup, password: "short" })).status).toBe(400);
    expect((await post("auth/setup", setup, { Origin: "https://p-demo.example.com" })).status).toBe(403);
    const results = await Promise.all([post("auth/setup", setup), post("auth/setup", setup)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const cookie = results
      .find((r) => r.ok)!
      .headers.get("set-cookie")!
      .split(";")[0]!;
    expect((await request("/api/auth/session", { headers: { Cookie: cookie } })).status).toBe(200);
    expect((await post("auth/setup", { ...setup, username: "replacement" })).status).toBe(409);
    expect(await state()).toEqual({ state: "ready" });
    const row = await db().prepare("SELECT * FROM administrator").first();
    expect(row).toMatchObject({ username: setup.username, revision: 1 });
    expect(JSON.stringify(row)).not.toContain(setup.password);
    expect((await post("auth/login", { username: setup.username, password: setup.password })).status).toBe(
      200,
    );
  });
  test("an existing unclaimed account with legacy setup data can be initialized directly", async () => {
    await db()
      .prepare(
        "UPDATE administrator SET username=NULL,password_hash=NULL,setup_hash='obsolete',setup_expires_at=1,revision=0",
      )
      .run();
    expect(await state()).toEqual({ state: "setup" });
    expect((await post("auth/setup", setup)).status).toBe(200);
    expect(
      await db().prepare("SELECT username,setup_hash,setup_expires_at FROM administrator").first(),
    ).toEqual({ username: setup.username, setup_hash: null, setup_expires_at: null });
  });
  test("the network can change between first visit, account creation and login", async () => {
    await db().prepare("UPDATE administrator SET username=NULL,password_hash=NULL,revision=0").run();
    const headers = { "CF-Connecting-IP": "192.0.2.20" };
    expect(await (await request("/api/auth/state", { headers })).json()).toEqual({ state: "setup" });
    expect((await post("auth/setup", setup, { "CF-Connecting-IP": "2001:db8::1" })).status).toBe(200);
    expect(await state()).toEqual({ state: "ready" });
    expect((await post("auth/login", setup, headers)).status).toBe(200);
  });
  test("older local databases get the account schema on first visit", async () => {
    await db().prepare("DROP TABLE admin_sessions").run();
    await db().prepare("DROP TABLE administrator").run();
    const response = await request("http://localhost:5173/api/auth/state");
    expect(await response.json()).toEqual({ state: "setup" });
    const created = await post("auth/setup", setup);
    expect(created.status).toBe(200);
  });

  test("passwords never work as API keys and session tokens never work as bearer credentials", async () => {
    expect((await post("auth/login", { token: admin })).status).toBe(400);
    expect((await post("auth/login", { username: "wrong", password: admin })).status).toBe(401);
    for (const Authorization of [
      "Bearer " + admin,
      "Basic " + btoa("owner:" + admin),
      "Bearer " + "a".repeat(64),
    ]) {
      expect((await request("/api/devices", { headers: { Authorization } })).status).toBe(401);
      expect(
        (await request("/_deploy", { method: "PUT", headers: { Authorization }, body: "site" })).status,
      ).toBe(401);
    }
    const cookie = (await login()).headers.get("set-cookie")!.split(";")[0]!;
    const headers = { Cookie: cookie, Origin: origin };
    await post("auth/logout", {}, headers);
    expect((await request("/api/auth/session", { headers })).status).toBe(401);
  });
  test("manual Key is scoped, shown once, renameable, independent of password changes, and revocable", async () => {
    const conn = await login();
    const headers = { Cookie: conn.headers.get("set-cookie")!.split(";")[0]!, Origin: origin };
    expect((await post("devices", { name: "    " }, headers)).status).toBe(400);
    const created = await post("devices", { name: "Reports" }, headers);
    expect(created.headers.get("Cache-Control")).toContain("no-store");
    const { id, token } = await created.json();
    expect(token).toMatch(/^oh_dev_[a-f0-9]{64}$/);
    const row = await db().prepare("SELECT * FROM devices WHERE id=?").bind(id).first();
    expect(row?.token_hash).toBe(await sha256(token));
    expect(JSON.stringify(row)).not.toContain(token);
    expect((await post("devices", { name: "other" }, bearer(token))).status).toBe(403);
    expect((await login(token)).status).toBe(401);
    const path = "/api/devices/" + id;
    expect(
      (
        await request(path, {
          method: "PATCH",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Renamed" }),
        })
      ).status,
    ).toBe(200);
    const list = await (await request("/api/devices", { headers })).text();
    expect(list).toContain("Renamed");
    expect(list).not.toContain(token);
    const password = "a new long password";
    expect((await post("auth/password", { current: "wrong", password }, headers)).status).toBe(400);
    expect((await post("auth/password", { current: admin, password }, headers)).status).toBe(200);
    for (const h of [headers, bearer()])
      expect((await request("/api/auth/session", { headers: h })).status).toBe(401);
    expect((await login()).status).toBe(401);
    const renewed = await login(password);
    const push = () => request("/_deploy", { method: "PUT", headers: bearer(token), body: "demo" });
    expect((await push()).status).toBe(200);
    expect(
      (
        await request(path, {
          method: "DELETE",
          headers: { Origin: origin, Cookie: renewed.headers.get("set-cookie")!.split(";")[0]! },
        })
      ).status,
    ).toBe(200);
    expect((await push()).status).toBe(401);
  });
  test("rejection invalidates polling and approval", async () => {
    const res = await request("/api/auth/device/start", {
      method: "POST",
      body: new URLSearchParams({ name: "Laptop" }),
    });
    const { secret, code } = await res.json();
    const decision = (action: string) => post("auth/device/" + code + "/" + action, {}, bearer());
    expect((await decision("reject")).status).toBe(200);
    expect((await decision("approve")).status).toBe(410);
    expect(
      (await request("/api/auth/device/poll", { method: "POST", body: new URLSearchParams({ secret }) }))
        .status,
    ).toBe(410);
    const instructions = await (await request("/llms.txt")).text();
    expect(instructions.split("\n")).toContain("npx skills add zsio/openhtml");
  });
  test("throttles repeated sign-in attempts", async () => {
    for (let i = 0; i < 10; i++) expect((await login("incorrect")).status).toBe(401);
    expect((await login()).status).toBe(429);
  });
});
