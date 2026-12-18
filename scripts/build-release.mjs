import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { pack, sha } from "./ops/release.mjs";

const tag = "v" + JSON.parse(readFileSync("package.json")).version;
const data = pack(".", tag, process.argv.includes("--compatible-patch"));
mkdirSync("dist", { recursive: true });
const name = `dist/openhtml-${tag}.json.gz`;
writeFileSync(name, data);
console.log(sha(data), name);
