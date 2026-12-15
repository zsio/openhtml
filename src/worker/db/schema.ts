import type { D1Database } from "@cloudflare/workers-types";
import schema from "../../../migrations/0001_init.sql?raw";

// D1.exec splits on newlines. Prepare complete statements instead, only on a fresh DB.
export async function bootstrap(db: D1Database) {
  const sql = schema
    .replace(/^--.*$/gm, "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  await db.batch(sql.map((statement) => db.prepare(statement)));
}
