import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [target, ...args] = process.argv.slice(2);
const local = target === "--local";
if (args.length || (!local && !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(target ?? ""))) {
  throw new Error("Usage: node scripts/init-admin.mjs <D1-UUID>|--local");
}
const code = randomBytes(18).toString("base64url");
const digest = createHash("sha256").update(code).digest("hex");
const file = join(mkdtempSync(join(tmpdir(), "openhtml-setup-")), "code.txt");
const body = {
  sql: `UPDATE administrator SET setup_hash=?, setup_expires_at=(unixepoch()+1800)*1000
        WHERE id=1 AND username IS NULL AND (setup_expires_at IS NULL OR setup_expires_at<=unixepoch()*1000)
        RETURNING id`,
  params: [digest],
};
async function seedLocal() {
  const { Miniflare } = await import("miniflare");
  const { default: config } = await import("../cloudflare.config.ts");
  const runtime = new Miniflare({
    cf: false,
    enableDevRegistry: false,
    resourcePersistencePath: resolve(".cloudflare/state/v3"),
    workers: [
      {
        config: {
          name: config.worker.name,
          compatibilityDate: config.worker.compatibilityDate,
          manifest: {
            mainModule: "init.mjs",
            modulesRoot: process.cwd(),
            modules: { "init.mjs": { type: "esm", contents: "export default {}" } },
          },
          env: { DB: config.worker.env.DB },
        },
      },
    ],
  });
  try {
    const db = await runtime.getD1Database("DB");
    const schema = readFileSync(new URL("../migrations/0003_accounts.sql", import.meta.url), "utf8");
    await db.batch(
      schema
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => db.prepare(s)),
    );
    return await db
      .prepare(body.sql)
      .bind(...body.params)
      .first("id");
  } finally {
    await runtime.dispose();
  }
}
function seedRemote() {
  const result = spawnSync("pnpm", ["exec", "cf", "d1", "query", target, "--body", JSON.stringify(body)], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    timeout: 60000,
  });
  if (result.status !== 0) throw new Error("D1 query failed. Check migration 0003 and cf profile.");
  return JSON.parse(result.stdout)[0]?.results?.[0]?.id;
}
if ((local ? await seedLocal() : seedRemote()) !== 1)
  throw new Error("Account exists or an unexpired setup code is already pending.");
writeFileSync(file, code + "\n", { mode: 0o600, flag: "wx" });
console.log("Open /login and enter the setup code within 30 minutes. Private file:", file);
