import type { D1Database } from "@cloudflare/workers-types";
import schema from "../../../migrations/0001_init.sql?raw";
import versions from "../../../migrations/0002_versions.sql?raw";
import accounts from "../../../migrations/0003_accounts.sql?raw";

export function statements(sql: string) {
  return sql
    .replace(/^--.*$/gm, "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function bootstrap(db: D1Database) {
  await db.batch([schema, versions, accounts].flatMap(statements).map((statement) => db.prepare(statement)));
}
