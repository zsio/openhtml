// cf workers list omits zone routes. Use the installed CLI's authenticated
// GET client until cf exposes both lists as read-only commands.
import { execFileSync } from "node:child_process";
import { readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [account, zone] = process.argv.slice(2);
if (![account, zone].every((id) => /^[a-f0-9]{32}$/.test(id ?? ""))) {
  throw new Error("Usage: node scripts/check-routes.mjs <account-id> <zone-id>");
}

const root = join(execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim(), "cf");
const executable = execFileSync("sh", ["-c", "command -v cf"], { encoding: "utf8" }).trim();
if (realpathSync(executable) !== realpathSync(join(root, "bin", "cf"))) {
  throw new Error("The active cf differs from the global npm installation. Check PATH.");
}

// Bundle filenames change between releases. Require named helpers and fail
// closed if the CLI changes its interface. Never read credentials ourselves.
async function helper(prefix, name) {
  const dist = join(root, "dist");
  for (const file of readdirSync(dist)) {
    if (!file.startsWith(prefix) || !file.endsWith(".mjs")) continue;
    const module = await import(pathToFileURL(join(dist, file)));
    if (typeof module[name] === "function") return module[name];
  }
  throw new Error(`Installed cf lacks ${name}. Stop deployment and check cf cli search.`);
}

const resolveProfile = await helper("oauth-", "resolveProfile");
const createCommandClient = await helper("auth-", "createCommandClient");
resolveProfile(process.env.CLOUDFLARE_AUTH_PROFILE);
const client = await createCommandClient({});

async function list(path, field) {
  let data;
  try {
    const response = await client.fetch(client.baseUrl + path, { method: "GET" }, { timeoutInSeconds: 15 });
    if (!response.ok) throw Object.assign(new Error(), { statusCode: response.status });
    data = await response.json();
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
