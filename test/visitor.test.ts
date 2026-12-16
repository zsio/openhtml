import { expect, test, vi } from "vitest";
import { client, fixture, origin } from "./fixture";
const { request, storage } = fixture();
const { command, upload, update } = client(request);
async function create() {
  const prep = await command("publish.prepare", {
    slug: "report",
    changes: { access: { mode: "password" } },
  });
  const { upload_id, generated_password } = (await prep.json()).data;
  expect(generated_password).toHaveLength(14);
  const response = await upload(upload_id, "confidential");
  expect(response.status).toBe(200);
  const site = (await response.json()).data.site;
  expect(JSON.stringify(site)).not.toContain(generated_password);
  expect(JSON.stringify(await (await command("publish.status", { upload_id })).json())).not.toContain(
    generated_password,
  );
  return { site, password: generated_password };
}
async function verify(password: string, history = "") {
  return request("/visitor/report", {
    method: "POST",
    headers: { Accept: "application/json", Origin: origin },
    body: new URLSearchParams({ password, history, path: "/data" }),
  });
}
async function open(password: string, history = "") {
  const result = await verify(password, history);
  expect(result.status).toBe(200);
  const { endpoint, ticket } = await result.json();
  const post = () =>
    request(endpoint, {
      method: "POST",
      headers: { origin, "Content-Length": String(ticket.length + 8) },
      body: new URLSearchParams({ ticket }),
    });
  const exchange = await post();
  expect(exchange.status).toBe(303);
  expect((await post()).status).toBe(401);
  const cookie = exchange.headers.get("set-cookie")!;
  expect(cookie).toMatch(/HttpOnly/);
  const url = new URL(endpoint).origin;
  expect((await request(url)).status).toBe(401);
  return () => request(url, { headers: { Cookie: cookie.split(";")[0]! } });
}
test("private reads authorize before storage; access changes revoke all sessions", async () => {
  const { site, password } = await create();
  const spy = vi.spyOn(storage, "get");
  for (const path of ["/", "/data.json", "/app.js", "/image.png", "/route"]) {
    for (const method of ["GET", "HEAD"]) {
      expect(
        (await request("https://p-report.example.com" + path, { method, headers: { "If-None-Match": "*" } }))
          .status,
      ).toBe(401);
    }
  }
  expect(spy).not.toHaveBeenCalled();
  expect((await verify("badpassword")).status).toBe(401);
  const view = await open(password);
  const page = await view();
  expect(page.headers.get("cache-control")).toContain("no-store");
  expect(await page.text()).toBe("confidential");
  const reset = await command("access.set", {
    site_id: site.site_id,
    if_revision: site.revision,
    access: { mode: "password", password: "new password" },
  });
  expect(reset.status).toBe(200);
  expect((await view()).status).toBe(401);
  expect((await verify(password)).status).toBe(401);
  expect((await verify("new password")).status).toBe(200);
});
test("replacement inherits protection and history requires an independent grant", async () => {
  const { site, password } = await create();
  const old = await open(password);
  expect((await update("report", "new")).status).toBe(200);
  expect((await old()).status).toBe(401);
  const view = await open(password);
  expect(await (await view()).text()).toBe("new");
  const response = await command("versions.preview", {
    site_id: site.site_id,
    version_id: site.current_version_id,
  });
  const { history } = (await response.json()).data;
  expect((await verify("wrong", history)).status).toBe(401);
  const previous = await open(password, history);
  expect(await (await previous()).text()).toBe("confidential");
  expect((await verify(password, history)).status).toBe(404);
});
test("suspension and explicit revocation invalidate prior grants", async () => {
  const { site, password } = await create();
  const view = await open(password);
  const revoke = await command("access.revoke", { site_id: site.site_id, if_revision: site.revision });
  const next = (await revoke.json()).data.site;
  expect((await view()).status).toBe(401);
  const active = await open(password);
  const suspension = await command("sites.suspend", {
    site_id: site.site_id,
    if_revision: next.revision,
    enabled: true,
  });
  expect(suspension.status).toBe(200);
  expect((await active()).status).toBe(401);
  expect((await verify(password)).status).toBe(404);
});
test("public to private, throttling, password inheritance, closing and reopening", async () => {
  const prep = await command("publish.prepare", { slug: "report" });
  const result = await upload((await prep.json()).data.upload_id, "<title>季度报告</title>demo");
  let site = (await result.json()).data.site;
  expect(site.title).toBe("季度报告");
  const change = async (access: object) => {
    const result = await command("access.set", { site_id: site.site_id, if_revision: site.revision, access });
    const data = (await result.json()).data;
    site = data.site;
    return data.generated_password;
  };
  const password = await change({ mode: "password" });
  expect(await change({ mode: "password" })).toBeUndefined();
  expect((await verify(password)).status).toBe(200);
  await change({ mode: "public", confirm: true });
  expect((await request(site.url)).status).toBe(200);
  expect(await change({ mode: "password" })).not.toBe(password);
  expect((await verify(password)).status).toBe(401);
  for (let i = 0; i < 7; i++) expect((await verify("wrong")).status).toBe(401);
  expect((await verify("wrong")).status).toBe(429);
});
test("a different site's grant and session cannot authorize this host", async () => {
  const first = await create();
  const second = (
    await (
      await command("publish.prepare", { slug: "second", changes: { access: { mode: "password" } } })
    ).json()
  ).data;
  await upload(second.upload_id, "second");
  const a = await (await verify(first.password)).json();
  const b = await (
    await request("/visitor/second", {
      method: "POST",
      headers: { Accept: "application/json", Origin: origin },
      body: new URLSearchParams({ password: second.generated_password }),
    })
  ).json();
  const exchange = async (endpoint: string, ticket: string) =>
    request(endpoint, {
      method: "POST",
      headers: { Origin: origin, "Content-Length": "80" },
      body: new URLSearchParams({ ticket, path: "/report?q=1" }),
    });
  expect((await exchange(a.endpoint, b.ticket)).status).toBe(401);
  const grant = await exchange(a.endpoint, a.ticket);
  expect(grant.headers.get("location")).toBe("/report?q=1");
  await exchange(b.endpoint, b.ticket);
  const cookie = grant.headers.get("set-cookie")!.split(";")[0]!;
  expect((await request(new URL(b.endpoint).origin, { headers: { cookie } })).status).toBe(401);
});
