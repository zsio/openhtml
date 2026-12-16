// cf 1.1.0 has no route list subcommand. Use the same authenticated GET
// helper as its CLI commands, without handling credentials in OpenHTML.
import { readFileSync } from "node:fs";

const [account, zone] = process.argv.slice(2);
if (![account, zone].every((id) => /^[a-f0-9]{32}$/.test(id ?? ""))) {
  throw new Error("Usage: node scripts/check-routes.mjs <account-id> <zone-id>");
}
const manifest = import.meta.resolve("cf/package.json");
if (JSON.parse(readFileSync(new URL(manifest), "utf8")).version !== "1.1.0") {
  throw new Error("Revalidate the cf route list client before upgrading cf.");
}
// Private, version-pinned export. Fail closed if the bundled module changes.
const { t: cfGet } = await import(new URL("./dist/raw-fetch-eCIsaMFG.mjs", manifest));

async function list(path, field) {
  let data;
  try {
    data = JSON.parse(await cfGet(path, { method: "GET", timeoutMs: 15000 }));
  } catch (error) {
    throw new Error(`cf GET ${path} failed (${error.statusCode ?? "client error"}). Check cf auth whoami.`);
  }
  const { result, result_info: page } = data;
  if (data.success !== true || !Array.isArray(result) || page?.total_pages > 1 ||
      page?.total_count > result.length || page?.cursors?.after ||
      result.some((item) => typeof item?.[field] !== "string" || !item[field])) {
    throw new Error(`Incomplete cf response for ${path}`);
  }
  return result;
}

const routes = await list(`/zones/${zone}/workers/routes`, "pattern");
const domains = await list(`/accounts/${account}/workers/domains?zone_id=${zone}`, "hostname");
console.log(JSON.stringify({
  routes: routes.map(({ pattern, script }) => ({ pattern, script })),
  domains: domains.map(({ hostname, service }) => ({ hostname, service })),
}, null, 2));
