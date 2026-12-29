import assert from "node:assert/strict";
import { test } from "node:test";
import * as crypto from "node:crypto";
import { loadModules } from "./helpers/modules.mts";
import { foodstoryLedgerHarness } from "./helpers/foodstory-ledger-db.mts";
async function fixture() {
  const h = await foodstoryLedgerHarness();
  await h.setup();
  const profileEnv = {
      ...h.env,
      FOODSTORY_CONNECTIONS_JSON: JSON.stringify(h.profiles),
    },
    network: any[] = [],
    queries: any[] = [];
  const connectionFind = h.db.foodstoryConnection.findMany;
  h.db.foodstoryConnection.findMany = async (q: any) => {
    queries.push(q);
    return connectionFind({ ...q, where: { status: "ACTIVE", businessId: 1 } });
  };
  const m = await loadModules("lib/foodstory-scheduler.ts", {
    ...h.moduleDeps,
    "@/lib/foodstory-service": h.service,
    "@/lib/foodstory-fetch": {
      fetchFoodstoryJob: async (job: any, profile: any) => {
        network.push({ job, profile });
        return {
          kind: "FOUND",
          payload: await h.f.parse(),
          otherReportDates: [],
        };
      },
    },
  });
  return {
    ...h,
    profileEnv,
    network,
    scheduleQueries: queries,
    scheduler: m,
    process: () => m.processFoodstorySchedule(h.db, profileEnv, () => h.now),
  };
}
test("disabled scheduler returns before any database read or provider I/O", async () => {
  const h = await fixture();
  h.profileEnv.FOODSTORY_SYNC_ENABLED = "0";
  h.db.foodstoryConnection.findMany = async () => {
    throw Error("must not query");
  };
  const result = await h.process();
  assert.equal(result.enabled, false);
  assert.equal(result.processed, 0);
  assert.equal(h.network.length, 0);
});
test("bounded scheduled import uses the verified business/account/branch and current activated owner", async () => {
  const h = await fixture(),
    result = await h.process();
  assert.equal(result.committed, 1);
  assert.equal(h.network.length, 1);
  assert.equal(h.state.posBill[0].netAmount, 100.25);
  assert.equal(h.network[0].job.businessId, 1);
  assert.equal(h.network[0].job.actorId, "alice");
  assert.equal(h.network[0].profile.sourceAccountId, "provider-account-A");
  assert.equal(h.scheduleQueries[0].take, 5);
  assert.equal(h.scheduleQueries[0].where.OR[0].branchRef, "FS200001");
  const repeated = await h.process();
  assert.equal(repeated.committed, 1);
  assert.equal(h.state.posBill.length, 1);
  assert.equal(h.state.foodstorySyncRun.at(-1).rowsUnchanged, 1);
});
test("a revoked activated owner cannot cause scheduled network reads or financial writes", async () => {
  const h = await fixture();
  h.state.user.find((u: any) => u.id === "alice").role = "ACCOUNTANT";
  const result = await h.process();
  assert.equal(result.failed, 1);
  assert.equal(h.network.length, 0);
  assert.equal(h.state.posBill.length, 0);
});
test("cron entry requires its exact configured token, has no default secret and reduces failures to safe responses", async () => {
  for (const [secret, auth, expected] of [
    [undefined, undefined, 401],
    [undefined, "Bearer token", 401],
    ["token", "Bearer wrong", 401],
    ["token", "Bearer token", 200],
  ] as const) {
    let called = 0;
    const env = { CRON_SECRET: secret };
    const route = await loadModules(
      "app/api/foodstory/sync/route.ts",
      {
        "node:crypto": crypto,
        "@/lib/prisma": { prisma: {} },
        "@/lib/foodstory-scheduler": {
          processFoodstorySchedule: async () => {
            called++;
            return { enabled: false, processed: 0, committed: 0 };
          },
        },
        "@/lib/revenue-action-server": { REVENUE_VIEWS: [] },
        "next/cache": { revalidatePath: () => {} },
      },
      { process: { env } }
    );
    const result = await route.GET(
      new Request("https://example.test/api/foodstory/sync", {
        headers: auth ? { authorization: auth } : {},
      })
    );
    assert.equal(result.status, expected);
    assert.equal(called, expected === 200 ? 1 : 0);
  }
});
