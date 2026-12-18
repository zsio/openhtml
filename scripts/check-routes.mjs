import { connect, routing } from "./ops/client.mjs";

const [account, zone] = process.argv.slice(2);
if (![account, zone].every((id) => /^[a-f0-9]{32}$/.test(id ?? ""))) {
  throw new Error("Usage: node scripts/check-routes.mjs <account-id> <zone-id>");
}

console.log(JSON.stringify(await routing(await connect(), account, zone), null, 2));
