import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
  worker: {
    name: "openhtml",
    entrypoint: "./src/worker/index.ts",
    compatibilityDate: "2026-12-01",
    workersDev: false,
    assets: { runWorkerFirst: true, notFoundHandling: "single-page-application" },
    env: {
      BUCKET: bindings.r2({ name: "openhtml-sites" }),
      DB: bindings.d1({ name: "openhtml-db" }),
      ASSETS: bindings.assets(),
      ADMIN_TOKEN: bindings.secret(),
    },
    triggers: [triggers.scheduled({ schedule: "17 * * * *" })],
  },
});
