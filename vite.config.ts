import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Optional deployment-only guard. Never send the IP to the client.
const setupIP = process.env.OPENHTML_SETUP_IP;
if (setupIP !== undefined && !isIP(setupIP)) throw new Error("Invalid OPENHTML_SETUP_IP");
const setupHash = setupIP ? createHash("sha256").update(setupIP).digest("hex") : "";

export default defineConfig({
  define: { "import.meta.env.OPENHTML_SETUP_IP_HASH": JSON.stringify(setupHash) },
  plugins: [react(), tailwindcss(), cloudflare()],
});
