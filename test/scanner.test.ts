import { test, expect } from "vitest";
import { inspect } from "../src/worker/archive/scanner";
import { MemoryStorage } from "../src/worker/storage/memory";
test("scanner times out, rejects stale verdicts and fails closed", async () => {
  const storage = new MemoryStorage();
  const args = [storage, "v1", "site/v1/", new Set(["index.html"]), 10] as const;
  await expect(inspect(async () => new Promise(() => {}), ...args)).rejects.toMatchObject({ status: 503 });
  await expect(inspect(async () => ({ version: "v2", verdict: "clean" }), ...args)).rejects.toMatchObject({
    status: 503,
  });
  await expect(
    inspect(async ({ version }) => ({ version, verdict: "rejected" }), ...args),
  ).rejects.toMatchObject({ status: 422 });
  await expect(
    inspect(async ({ version }) => ({ version, verdict: "clean" }), ...args),
  ).resolves.toBeUndefined();
});

import { bearer, client, fixture } from "./fixture";
let onScan: (() => Promise<void>) | undefined;
let verdict: "clean" | "rejected" | "stale" | "failure" = "clean";
const { request, storage, drain } = fixture(async ({ version, paths, read }) => {
  expect(paths).toEqual(["index.html"]);
  const file = await read("index.html");
  expect(file).toBeTruthy();
  await file?.body.cancel();
  await onScan?.();
  if (verdict === "failure") throw new Error("scanner down");
  if (verdict === "stale") return { version: "wrong", verdict: "clean" };
  return { version, verdict };
});
test("configured scanner sees staged content only, rejected replacements leave live version intact", async () => {
  const { update } = client(request);
  const live = await request("/scan", { method: "PUT", headers: bearer(), body: "original" });
  expect(live.status).toBe(200);
  for (const state of ["rejected", "stale", "failure"] as const) {
    verdict = state;
    const result = await update("scan", "sample");
    expect(result.status).toBe(state === "rejected" ? 422 : 503);
    await drain();
    expect(storage.objects.size).toBe(1);
    expect(await (await request("https://p-scan.example.com/")).text()).toBe("original");
  }
});

test("a clean verdict cannot overwrite a site suspended during scanning", async () => {
  verdict = "clean";
  const { command, update } = client(request);
  expect((await request("/review", { method: "PUT", headers: bearer(), body: "original" })).status).toBe(200);
  const site = (await (await command("sites.get", { slug: "review" })).json()).data;
  onScan = async () => {
    expect(
      (await command("sites.suspend", { site_id: site.site_id, if_revision: site.revision, enabled: true }))
        .status,
    ).toBe(200);
  };
  try {
    expect((await update("review", "other")).status).toBe(409);
  } finally {
    onScan = undefined;
  }
  await drain();
  expect(storage.objects.size).toBe(1);
  expect((await request("https://p-review.example.com")).status).toBe(404);
  const current = (await (await command("sites.get", { slug: "review" })).json()).data;
  expect(current.current_version_id).toBe(site.current_version_id);
});
