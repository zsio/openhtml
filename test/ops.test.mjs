import { afterEach, expect, test, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { gzipSync } from "node:zlib";
import { list } from "../scripts/ops/client.mjs";
import { inspect, target } from "../scripts/ops/cloudflare.mjs";
import { live, manage, status } from "../scripts/ops/manage.mjs";
import { compare, release, sha, unpack, version } from "../scripts/ops/release.mjs";

const t = target("example.com", "desk", "s-");
const hosts = [t.host, "*.example.com"];
const date = "2026-12-18T01:00:00Z";
const db = "12345678-abcd-1234-0000-111111111111";
const account = "a".repeat(32);
const zoneId = "b".repeat(32);
afterEach(() => vi.unstubAllGlobals());

function fixture() {
  const database = new DatabaseSync(":memory:");
  const state = {account, zoneId, missingDns: [...hosts], missingRoutes: [...hosts], cron: true};
  let tag, n = 0;
  const commands = [];
  const io = {
    inspect: async () => structuredClone(state),
    read: async () => ({tag, state: database.prepare("SELECT username FROM administrator").get().username ? "ready" : "setup"}),
    stage: (pkg, config) => { expect(config.db).toBe(db); expect(config.host).toBe(t.host); },
    latest: "v0.1.0", compatible: true,
    release: async (pin) => ({tag: pin ?? io.latest, digest: sha(pin ?? io.latest),
      load: async () => ({compatiblePatch: io.compatible})}),
    log: () => {},
    save: (data) => { io.saved = structuredClone(data); },
    run(args) {
      commands.push(args);
      if (args[0] === "r2") {
        state.bucket = date;
        return {name: "openhtml-sites", creation_date: date};
      }
      if (args[0] === "d1" && args[1] === "create") {
        state.db = db;
        return {name: "openhtml-db", uuid: db};
      }
      if (args[0] === "d1") {
        const statement = args[3].slice(6);
        if (statement.startsWith("SELECT") || args[4] === "--params")
          return [{success: true, results: database.prepare(statement).all(...args.slice(5))}];
        database.exec(statement);
        return [{success: true, results: []}];
      }
      if (args[0] === "deploy") {
        expect(args).toContain("--no-provision");
        if (!args.includes("--dry-run")) {
          tag = args[4];
          state.deployed = "worker-" + ++n;
          state.missingRoutes = [];
        }
        return;
      }
      if (args[0] === "dns") {
        const record = JSON.parse(args.at(-1));
        expect(record.proxied).toBe(true);
        expect(state.missingDns).toContain(record.name);
        state.missingDns = state.missingDns.filter((h) => h !== record.name);
        return;
      }
      throw new Error("Unexpected command");
    },
  };
  const invoke = (action, options = {}) => manage(action, t, options, io);
  async function apply(action, options = {}) {
    const {plan} = await invoke(action, options);
    expect(plan).toMatch(/^[0-9a-f]{16}$/);
    return invoke(action, {...options, apply: plan});
  }
  async function installed() {
    await apply("setup");
    await apply("setup", {ownerReady: true});
    database.exec("UPDATE administrator SET username='owner',password_hash='fixture'");
    commands.length = 0;
  }
  return {io, invoke, apply, installed, commands, state, database};
}

test("setup plans are read-only, resume with the same D1 and wait for the owner before exposure", async () => {
  const {invoke, apply, commands, database} = fixture();
  expect((await invoke("setup")).create).toHaveLength(2);
  await expect(invoke("setup", {apply: "wrong"})).rejects.toThrow("Plan changed");
  expect(commands).toHaveLength(0);
  expect((await apply("setup")).result).toBe("OWNER_REQUIRED");
  expect(commands.at(-1)).toContain("--dry-run");
  expect(commands.some(([command]) => command === "dns")).toBe(false);
  expect(database.prepare("SELECT value FROM settings WHERE key='preview_prefix'").get().value).toBe("s-");
  expect((await apply("setup", {ownerReady: true})).result).toBe("CREATE_OWNER");
  expect((await invoke("setup")).result).toBe("EXISTING");
  expect(commands.filter((args) => args.includes("create"))).toHaveLength(4);
});

test("resumes interrupted provisioning and DNS without duplicating storage or deploying twice", async () => {
  const {io, apply, commands} = fixture();
  const run = io.run;
  const fail = (step) => { io.run = (args) => { if (args[0] === step) throw new Error(step); return run(args); }; };
  fail("r2");
  await expect(apply("setup")).rejects.toThrow("r2");
  expect(io.saved.db).toBe(db);
  fail("dns");
  await expect(apply("setup", {ownerReady: true})).rejects.toThrow("dns");
  io.run = run;
  expect((await apply("setup", {ownerReady: true})).state).toBe("setup");
  expect(commands.filter((a) => a[0] === "d1" && a[1] === "create")).toHaveLength(1);
  expect(commands.filter((a) => a[0] === "deploy" && !a.includes("--dry-run"))).toHaveLength(1);
});

test("never adopts storage by name, or writes after preflight drift", async () => {
  const {state, invoke, commands} = fixture();
  const {plan} = await invoke("setup");
  state.db = db;
  await expect(invoke("setup", {apply: plan})).rejects.toThrow("Existing storage");
  expect(commands).toHaveLength(0);
});

test("status needs no cf and upgrade preserves credentials, pages and user settings", async () => {
  const {io, invoke, installed, apply, commands, database} = fixture();
  await installed();
  database.exec("UPDATE settings SET value='30d' WHERE key='default_ttl'");
  io.latest = "v0.2.0";
  expect((await invoke("status")).update).toBe("available");
  expect(commands).toHaveLength(0);
  expect((await apply("upgrade")).tag).toBe("v0.2.0");
  expect(commands.every((a) => a[0] === "deploy" || a[3].startsWith("--sql=SELECT"))).toBe(true);
  expect(database.prepare("SELECT value FROM settings WHERE key='default_ttl'").get().value).toBe("30d");
  expect((await invoke("upgrade")).result).toBe("CURRENT");
  io.latest = "v0.1.0";
  await expect(invoke("upgrade")).rejects.toThrow("downgrade");
});

test("unattended patches require the same deployment, minor version, schema and explicit compatibility", async () => {
  const {io, invoke, installed, commands, state} = fixture();
  await installed();
  io.latest = "v0.2.0";
  await expect(invoke("auto")).rejects.toThrow("review");
  io.latest = "v0.1.1";
  io.compatible = false;
  await expect(invoke("auto")).rejects.toThrow("review");
  io.compatible = true;
  const release = io.release;
  io.release = async () => ({tag: io.latest, load: () => { throw new Error("migration"); }});
  await expect(invoke("auto")).rejects.toThrow("migration");
  expect(commands.every((a) => a[0] === "d1" && a[3].startsWith("--sql=SELECT"))).toBe(true);
  io.release = release;
  expect((await invoke("auto")).result).toBe("VERIFIED");
  state.deployed = "changed";
  await expect(invoke("auto")).rejects.toThrow("unchanged");
});

test("repair pins the original version and only adds missing records", async () => {
  const {io, invoke, installed, apply, commands, state} = fixture();
  await installed();
  io.latest = "v0.2.0";
  state.missingDns = [t.host];
  await expect(invoke("auto")).rejects.toThrow("missing");
  expect((await apply("repair")).tag).toBe("v0.1.0");
  expect(commands.filter((a) => a[0] !== "d1").map((a) => a[0])).toEqual(["dns"]);
  state.missingRoutes = [hosts[1]];
  expect((await apply("repair")).tag).toBe("v0.1.0");
  state.bucket = "replacement";
  await expect(invoke("repair")).rejects.toThrow("identity");
});

test("preflight rejects incomplete pages, conflicts and inactive wildcard certificates", async () => {
  const response = (result) => ({result});
  const data = {
    zones: [{id: zoneId, name: t.zone, account: {id: account}, status: "active"}],
    workers: [], database: [], buckets: {buckets: []}, dns_records: [], routes: [], domains: [],
    certificate_packs: [{id: "certificate", hosts: [hosts[1]], status: "active"}],
  };
  const get = async (path) => response(data[path.split("?")[0].split("/").at(-1)]);
  expect((await inspect(get, t)).missingRoutes).toEqual(hosts);
  for (const [key, value] of Object.entries({
    workers: [{name: "other"}], dns_records: [{name: "www.example.com", proxied: true}],
    routes: [{pattern: "*.example.com/*", script: "another"}], domains: [{hostname: t.host}],
    certificate_packs: [{id: "cert", hosts: [t.host], status: "active"}],
  })) {
    const old = data[key];
    data[key] = value;
    await expect(inspect(get, t)).rejects.toThrow();
    data[key] = old;
  }
  await expect(list(async () => ({result: [], result_info: {total_count: 1}}), "/test", "name")).rejects.toThrow();
  const page = async (url) => ({result: [{name: url}], result_info: {page: url.includes("?") ? 2 : 1, total_count: 2}});
  expect(await list(page, "/test", "name")).toHaveLength(2);
});

test("refuses non-stable releases, corrupted bundles and incompatible migrations", async () => {
  for (const v of ["v1.0.0-alpha", "v1.01.0", "main", "v0.1.0/../../"]) expect(() => version(v)).toThrow();
  expect(compare("v1.10.0", "v1.9.1")).toBeGreaterThan(0);
  expect(status({tag: null}, "v1.0.0").update).toBe("legacy");
  const data = gzipSync(JSON.stringify({tag: "v1.0.0", format: 1, schema: "new"}));
  expect(() => unpack(data, "v1.0.0", "")).toThrow("digest");
  expect(() => unpack(data, "v1.0.0", "sha256:" + sha(data))).toThrow("migrations");
  vi.stubGlobal("fetch", async (url) => ({ok: true, url, body: [Buffer.from(JSON.stringify({
    tag_name: "v0.1.0", prerelease: true, draft: false,
  }))]}));
  await expect(release()).rejects.toThrow("stable");
});

test("status uses the admin origin only and treats only the known legacy 404 as unversioned", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({state: "ready"}))
    .mockResolvedValueOnce(Response.json({error: "未知接口"}, {status: 404}))
    .mockResolvedValueOnce(Response.json({state: "ready"}))
    .mockResolvedValueOnce(new Response("not found", {status: 404}));
  vi.stubGlobal("fetch", fetch);
  expect((await live(t)).tag).toBeNull();
  await expect(live(t)).rejects.toThrow();
  expect(fetch.mock.calls.every(([url, init]) => url.startsWith("https://desk.example.com/") &&
    init.redirect === "error")).toBe(true);
  expect(() => target("example.org/fake")).toThrow();
});

test("a new installer cannot bypass the previous migration fingerprint or plan", async () => {
  const {io, invoke, installed, commands} = fixture();
  await installed();
  io.latest = "v0.1.1";
  const {plan} = await invoke("upgrade");
  io.latest = "v0.1.2";
  await expect(invoke("upgrade", {apply: plan})).rejects.toThrow("Plan changed");
  io.saved.schema = "previous";
  await expect(invoke("auto")).rejects.toThrow("migration");
  expect(commands.every((a) => a[0] === "d1" && a[3].startsWith("--sql=SELECT"))).toBe(true);
});

test("legacy deployments can only be upgraded explicitly after a database ownership check", async () => {
  const {io, invoke, apply, installed, database} = fixture();
  await installed();
  io.saved = undefined;
  const read = io.read;
  let legacy = true;
  io.read = async () => legacy ? {state: "ready", tag: null} : read();
  await expect(invoke("auto")).rejects.toThrow("unchanged");
  database.exec("UPDATE settings SET value='other.org' WHERE key='base_domain'");
  await expect(invoke("upgrade")).rejects.toThrow("Unexpected database");
  database.exec("UPDATE settings SET value='example.com' WHERE key='base_domain'");
  const run = io.run;
  io.run = (args) => {
    if (args[0] === "deploy" && !args.includes("--dry-run")) legacy = false;
    return run(args);
  };
  expect((await apply("upgrade")).result).toBe("VERIFIED");
});
