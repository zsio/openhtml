import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { bearer, fixture } from "./fixture";

const { request, db } = fixture();
let home: string;
let origin: string;
let redirect = false;
const server = createServer(async (req, res) => {
  if (redirect) {
    res.writeHead(302, { Location: origin + "/unexpected" }).end();
    return;
  }
  let body = "";
  for await (const part of req) body += part;
  const response = await request(origin + req.url, {
    method: req.method,
    headers: req.headers as Record<string, string>,
    body: body || undefined,
  });
  res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
});

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), "openhtml-skill-"));
  redirect = false;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No listener");
  origin = "http://localhost:" + address.port;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(home, { recursive: true, force: true });
});

async function device(args: string[], decision?: "approve" | "reject") {
  const child = spawn(process.execPath, ["skills/openhtml/scripts/device.mjs", ...args], {
    timeout: 12000,
    env: { ...process.env, HOME: home, NO_PROXY: "localhost", no_proxy: "localhost" },
  });
  let output = "";
  let approval: Promise<Response> | undefined;
  function receive(data: Buffer) {
    output += data.toString();
    const code = output.match(/\/activate ([A-Z2-9]{4}-[A-Z2-9]{4}) /)?.[1];
    if (decision && code && !approval)
      approval = request("/api/auth/device/" + code + "/" + decision, { method: "POST", headers: bearer() });
  }
  child.stdout.on("data", receive);
  child.stderr.on("data", receive);
  const status = await new Promise<number | null>((resolve) => child.on("close", resolve));
  if (decision) expect((await approval)?.status).toBe(200);
  expect(output).not.toMatch(/oh_dev_|[a-f0-9]{64}/);
  return { status, output: output.trim() };
}

test("unconfigured, unclaimed, invalid and redirected instances never initiate approval", async () => {
  expect((await device(["status"])).output).toBe("NEED_ADMIN_URL");
  for (const url of ["http://drop.example.com", origin + "/page", "https://user@drop.example.com"])
    expect((await device(["connect", url])).status).toBe(1);
  expect((await device(["status", origin])).output).toBe("NEEDS_PAIRING " + origin);
  await db().prepare("UPDATE administrator SET username=NULL,password_hash=NULL").run();
  expect((await device(["connect", origin])).output).toBe("SETUP " + origin + "/login");
  redirect = true;
  expect((await device(["connect", origin])).output).toBe("STATE_FAILED HTTP 302");
  expect(await db().prepare("SELECT count(*) n FROM device_codes").first("n")).toBe(0);
});

test("real curl pairs after approval, verifies reuse and refuses cross-instance or revoked access", async () => {
  const result = await device(["connect", origin], "approve");
  expect(result.status).toBe(0);
  expect(result.output).toContain("PAIRED " + origin);
  expect(await device(["connect", origin])).toEqual({ status: 0, output: "PAIRED " + origin });
  expect((await device(["status", "http://localhost:1"])).output).toBe("OTHER_INSTANCE");
  expect(await db().prepare("SELECT count(*) n FROM devices").first("n")).toBe(1);
  await db().prepare("DELETE FROM devices").run();
  expect(await device(["connect", origin])).toEqual({ status: 1, output: "AUTH_REQUIRED " + origin });
  expect(await db().prepare("SELECT count(*) n FROM device_codes").first("n")).toBe(0);
});

test("rejection leaves the device unpaired", async () => {
  expect((await device(["connect", origin], "reject")).output).toContain("DECLINED_OR_EXPIRED");
  expect((await device(["status"])).output).toBe("NEED_ADMIN_URL");
});
