import { spawnSync } from "node:child_process";
import { list, routing } from "./client.mjs";
import { migrations } from "./release.mjs";

const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const id = /^[0-9a-f]{32}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}

export function target(zone, admin = "drop", prefix = "p-") {
  requireThat(zone?.includes(".") && zone.length <= 189 && zone.split(".").every((s) => label.test(s)) &&
    /[a-z]/.test(zone.split(".").at(-1)) && !zone.endsWith(".localhost") && label.test(admin) &&
    /^(?:[a-z0-9][a-z0-9-]{0,14})?$/.test(prefix), "Expected a dedicated Zone, admin label and preview prefix");
  return { zone, admin, prefix, host: admin + "." + zone };
}

export function cf(root, account, args) {
  const run = spawnSync("cf", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    timeout: 180000, env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: account, CI: "true" } });
  const op = args.slice(0, 3).join(" ");
  requireThat(run.status === 0, `cf ${op} failed. Verify identity, permissions and remote state before retrying.`);
  if (args[0] === "deploy") return;
  try { return JSON.parse(run.stdout); } catch { throw new Error(`Check the result of cf ${op} before retrying`); }
}

export function sql(run, db, statement, ...params) {
  requireThat(uuid.test(db), "Invalid D1 identifier");
  const result = run(["d1", "query", db, "--sql=" + statement, ...(params.length ? ["--params", ...params] : [])]);
  requireThat(Array.isArray(result) && result.length && result.every((r) => r.success && Array.isArray(r.results)),
    "Incomplete D1 query. Inspect database state.");
  return result.at(-1).results;
}

export function initialize(run, db, t) {
  // Only a newly created, checkpointed database can reach this function.
  for (const migration of migrations) sql(run, db, migration);
  const rows = sql(run, db, "SELECT key,value FROM settings");
  const current = Object.fromEntries(rows.map(({key, value}) => [key, value]));
  if (!current.base_domain) {
    sql(run, db, "UPDATE settings SET value=CASE key WHEN 'base_domain' THEN ? WHEN 'admin_subdomain' THEN ? WHEN 'preview_prefix' THEN ? END, updated_at=unixepoch()*1000 WHERE key IN ('base_domain','admin_subdomain','preview_prefix') AND EXISTS(SELECT 1 FROM settings WHERE key='base_domain' AND value='')",
      t.zone, t.admin, t.prefix);
  }
  verifyDatabase(run, db, t, false);
}

export function verifyDatabase(run, db, t, ready) {
  const rows = sql(run, db, `SELECT key,value, (SELECT username IS NOT NULL FROM administrator WHERE id=1) AS ready
    FROM settings JOIN policies ON policies.id=1 WHERE key IN ('base_domain','admin_subdomain','preview_prefix')`);
  const settings = Object.fromEntries(rows.map(({ key, value }) => [key, value]));
  requireThat(settings.base_domain === t.zone && settings.admin_subdomain === t.admin &&
    settings.preview_prefix === t.prefix && rows[0].ready === Number(ready),
    "Unexpected database, domain, preview prefix or owner state. Review docs/UPGRADE.md.");
}

export async function inspect(get, t) {
  const zones = await list(get, "/zones?status=active&name=" + t.zone, "name");
  const z = zones[0];
  requireThat(zones.length === 1 && z.name === t.zone && z.status === "active" && id.test(z.id) &&
    id.test(z.account?.id), "Cannot verify a unique active Zone and account");
  const a = "/accounts/" + z.account.id;
  const zone = "/zones/" + z.id;
  const [workers, dbs, buckets, dns, certs, {routes, domains}] = await Promise.all([
    list(get, a + "/workers/workers?per_page=100", "name"),
    list(get, a + "/d1/database?name=openhtml-db", "name"),
    list(get, a + "/r2/buckets", "name", "buckets"),
    list(get, zone + "/dns_records?per_page=100", "name"),
    list(get, zone + "/ssl/certificate_packs", "id"),
    routing(get, z.account.id, z.id),
  ]);
  const find = (rows, name) => {
    const matches = rows.filter((v) => v.name === name);
    requireThat(matches.length <= 1, "Ambiguous resource name " + name);
    return matches[0];
  };
  const worker = find(workers, "openhtml");
  const database = find(dbs, "openhtml-db");
  const bucket = find(buckets, "openhtml-sites");
  requireThat(!database || uuid.test(database.uuid), "Invalid D1 metadata");
  requireThat(!bucket || bucket.creation_date, "Invalid R2 metadata");
  if (bucket) {
    const path = a + "/r2/buckets/openhtml-sites/domains/";
    const [managed, custom] = await Promise.all([get(path + "managed"), get(path + "custom")]);
    requireThat(managed.result.enabled === false && Array.isArray(custom.result.domains) &&
      !custom.result.domains.length, "Verify the bucket is private before proceeding");
  }
  const hosts = [t.host, "*." + t.zone];
  requireThat(certs.some((c) => c.status === "active" && Array.isArray(c.hosts) && c.hosts.includes(hosts[1])),
    "Wait for an active wildcard certificate");
  requireThat(!domains.length && workers.every((w) => Array.isArray(w.references?.domains) &&
    w.references.domains.every((d) => d.zone_id !== z.id && typeof d.hostname === "string" &&
      !d.hostname.endsWith("." + t.zone))), "Custom domain conflict or incomplete Worker references");
  requireThat(routes.every((r) => worker && r.script === "openhtml" && hosts.some((h) => r.pattern === h + "/*")),
    "Conflicting Worker route. Use a dedicated Zone.");
  for (const record of dns) {
    if (record.type === "TXT" && !hosts.includes(record.name)) continue;
    requireThat(worker && hosts.includes(record.name) && record.type === "AAAA" && record.content === "100::" &&
      record.proxied === true, "Existing DNS record. Do not replace " + record.name);
  }
  const snapshot = {
    account: z.account.id, zoneId: z.id, db: database?.uuid, bucket: bucket?.creation_date,
    missingDns: hosts.filter((h) => !dns.some((r) => r.name === h)),
    missingRoutes: hosts.filter((h) => !routes.some((r) => r.pattern === h + "/*")),
    cron: true,
  };
  if (!worker) return snapshot;

  const script = a + "/workers/scripts/openhtml";
  const { result: { deployments } } = await get(script + "/deployments");
  const active = deployments?.[0]?.versions;
  requireThat(active?.length === 1 && active[0].percentage === 100 && uuid.test(active[0].version_id) &&
    typeof worker.id === "string" && /^[a-z0-9-]+$/.test(worker.id), "Unknown deployment or traffic split");
  const {result: current} = await get(a + "/workers/workers/" + worker.id + "/versions/" + active[0].version_id);
  const {result: {schedules}} = await get(script + "/schedules");
  requireThat(Array.isArray(schedules) && (schedules.length === 0 ||
    (schedules.length === 1 && schedules[0].cron === "17 * * * *")), "Custom or unknown schedule");
  const bindings = current.bindings?.filter((b) => b.type !== "secret_text");
  requireThat(snapshot.db && snapshot.bucket && bindings?.length === 3 &&
    bindings.some((b) => b.name === "BUCKET" && b.type === "r2_bucket" && b.bucket_name === "openhtml-sites") &&
    bindings.some((b) => b.name === "DB" && b.type === "d1" && (b.database_id ?? b.id) === snapshot.db) &&
    bindings.some((b) => b.name === "ASSETS" && b.type === "assets"),
    "Worker bindings do not match the expected D1 database, private bucket and assets");
  return { ...snapshot, deployed: active[0].version_id, cron: !!schedules.length };
}
