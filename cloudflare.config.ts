import { bindings, defineConfig, triggers } from "@cloudflare/config/public";

export default defineConfig({
  worker: {
    name: "openhtml",
    entrypoint: "./src/worker/index.ts",
    compatibilityDate: "2026-12-01",
    // macOS bsdtar pads gzip output on pipes. Validate ISIZE and TAR termination in the reader.
    compatibilityFlags: ["no_strict_compression_checks"],
    workersDev: false,
    assets: { runWorkerFirst: true, notFoundHandling: "single-page-application" },
    env: {
      BUCKET: bindings.r2({ name: "openhtml-sites" }),
      DB: bindings.d1({ name: "openhtml-db" }),
      ASSETS: bindings.assets(),
    },
    triggers: [triggers.scheduled({ schedule: "17 * * * *" })],
  },
});
