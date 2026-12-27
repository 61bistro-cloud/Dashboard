import assert from "node:assert/strict";
import { test } from "node:test";
import { foodstoryLedgerHarness } from "./helpers/foodstory-ledger-db.mts";
import { loadModules } from "./helpers/modules.mts";
async function fixture() {
  const h = await foodstoryLedgerHarness();
  await h.create();
  const { job } = await h.begin();
  const bundle = h.f.bundle(),
    files = new Map(bundle.files.map((f: any) => [f.key, f]));
  const calls: any[] = [];
  let listing = bundle.files
    .filter((f: any) => !f.key.includes("catalogs/"))
    .map((f: any) => ({
      key: f.key,
      size: f.bytes.byteLength,
      version: "synthetic-version",
    }));
  const source = {
    concurrency: 1,
    listRevenue: async () => listing,
    readObject: async (object: any) => {
      calls.push(object.key);
      return files.get(object.key);
    },
    readCatalog: async (name: string) => {
      const key = h.f.scope.prefix + "/catalogs/" + name + ".csv";
      calls.push(key);
      return files.get(key) ?? null;
    },
  };
  const deps = {
    ...h.moduleDeps,
    "@/lib/foodstory-transport": {
      withFoodstoryReadSource: async (
        profile: any,
        env: any,
        operation: any,
        mode: any
      ) => {
        calls.push({ profile: profile.id, mode });
        return operation(source);
      },
    },
  };
  const m = await loadModules("lib/foodstory-fetch.ts", deps);
  return {
    h,
    job,
    files,
    calls,
    source,
    m,
    profile: h.profiles[0],
    list: (value: any) => {
      listing = value;
    },
    fetch: (deadline?: number) =>
      m.fetchFoodstoryJob(job, h.profiles[0], h.env, deadline),
  };
}
test("authorized probe fetches only the selected scoped files and catalogs, preserving invoice net and discovery", async () => {
  const f = await fixture(),
    result = await f.fetch();
  assert.equal(result.kind, "FOUND");
  assert.equal(result.payload.totalRevenueSatang, "10025");
  assert.equal(f.calls[0].mode, "PROBE");
  assert.equal(result.payload.catalogComplete, false);
  assert.ok(
    f.calls
      .filter((c) => typeof c === "string")
      .every((k) => k.startsWith("restaurant-A/"))
  );
});
test("incomplete revenue or absent catalog remains missing with no invented empty payload", async () => {
  const f = await fixture();
  f.list([]);
  let result = await f.fetch();
  assert.equal(result.kind, "MISSING");
  assert.equal(result.payload, undefined);
  const g = await fixture();
  g.files.delete("restaurant-A/catalogs/branch.csv");
  result = await g.fetch();
  assert.equal(result.kind, "MISSING");
  assert.equal(result.errorCode, "foodstory.errMissingCatalog");
});
test("cross-business/account profile changes fail before opening any source connection", async () => {
  const f = await fixture();
  await assert.rejects(
    () =>
      f.m.fetchFoodstoryJob(f.job, { ...f.profile, businessId: 2 }, f.h.env),
    /errScope/
  );
  assert.equal(f.calls.length, 0);
});
test("provider errors are reduced to safe codes and a deadline prevents opening another connection", async () => {
  const f = await fixture();
  f.source.listRevenue = async () => {
    throw Error("secret host and private credential details");
  };
  const error = await f.fetch();
  assert.equal(error.kind, "FAILED");
  assert.equal(error.errorCode, "foodstory.errTransportUnavailable");
  assert.doesNotMatch(JSON.stringify(error), /secret host|credential/);
  const g = await fixture(),
    expired = await g.fetch(0);
  assert.equal(expired.kind, "FAILED");
  assert.equal(expired.errorCode, "foodstory.errTransportTimeout");
  assert.equal(g.calls.length, 0);
});
test("a missing expected day still surfaces scoped vendor backfill dates for the scheduler", async () => {
  const f = await fixture();
  f.list(
    ["invoice", "invoice-item", "invoice-item-option", "payment-method"].map(
      (name) => ({
        key: `restaurant-A/FS200001/20270102/invoice.v1/20261231_FS200001_${name}.csv`,
        size: 1,
        version: "backfill",
      })
    )
  );
  const result = await f.fetch();
  assert.equal(result.kind, "MISSING");
  assert.deepEqual(Array.from(result.otherReportDates), ["2026-12-31"]);
});
