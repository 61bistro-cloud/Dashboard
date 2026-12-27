import assert from "node:assert/strict";
import { test } from "node:test";
import { loadModules } from "./helpers/modules.mts";
import { foodstoryLedgerHarness } from "./helpers/foodstory-ledger-db.mts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createUi } from "../lib/i18n/core.ts";
async function fixture() {
  const h = await foodstoryLedgerHarness(),
    m = await loadModules("lib/foodstory-coverage.ts", h.moduleDeps);
  return {
    ...h,
    coverage: (from = "2027-01-01", to = from) =>
      m.getFoodstoryCoverage(
        h.db,
        1,
        from,
        to,
        new Date("2027-01-04T05:00:00Z")
      ),
  };
}
test("unconnected or explicitly manual sales keep their existing completeness without source-report reads", async () => {
  const h = await fixture();
  assert.equal((await h.coverage()).complete, true);
  await h.setup();
  h.state.revenueSourceRule.push({
    businessId: 1,
    fiscalMonthId: 10,
    source: "MANUAL",
    updatedAt: h.now,
  });
  assert.equal((await h.coverage()).complete, true);
});
test("a business day needs both closing-calendar reports; missing or not-yet-due reports are never zero sales", async () => {
  const h = await fixture();
  await h.setup();
  await h.finish((await h.begin("SYNC")).job);
  let result = await h.coverage();
  assert.equal(result.complete, false);
  assert.deepEqual(Array.from(result.missingReports), ["2027-01-02"]);
  h.state.foodstorySyncRun.push({
    ...h.state.foodstorySyncRun.at(-1),
    id: "another",
    reportDate: "2027-01-02",
  });
  result = await h.coverage();
  assert.equal(result.complete, true);
  const current = await h.coverage("2027-01-03");
  assert.deepEqual(Array.from(current.waitingReports), ["2027-01-04"]);
});
test("a newer changed report pending review invalidates completeness but does not alter recorded sales", async () => {
  const h = await fixture();
  await h.setup();
  await h.finish((await h.begin("SYNC")).job);
  const original = h.state.foodstorySyncRun.at(-1);
  h.state.foodstorySyncRun.push({
    ...original,
    id: "other-day",
    reportDate: "2027-01-02",
  });
  h.state.foodstorySyncRun.push({
    ...original,
    id: "review",
    status: "REVIEW",
    finishedAt: new Date(h.now.getTime() + 1000),
    rowsReview: 1,
  });
  const coverage = await h.coverage();
  assert.equal(coverage.complete, false);
  assert.deepEqual(Array.from(coverage.reviewReports), ["2027-01-01"]);
  assert.equal(h.state.posBill[0].netAmount, 100.25);
});
test("missing required source schema is unavailable and preserves every actual sales row", async () => {
  const h = await fixture();
  await h.setup();
  await h.finish((await h.begin("SYNC")).job);
  h.db.foodstoryConnection.findMany = async () => {
    throw Object.assign(Error("missing"), { code: "P2021" });
  };
  const result = await h.coverage();
  assert.equal(result.available, false);
  assert.equal(result.complete, false);
  assert.equal(h.state.posBill[0].netAmount, 100.25);
});
test("coverage notice checks current tenant before reads and gives only owners/accountants a configuration link", async () => {
  for (const role of ["OWNER", "ACCOUNTANT", "STAFF"]) {
    let businessId = 1,
      calls = 0;
    const m = await loadModules("components/foodstory-coverage-notice.tsx", {
      "@/auth": { auth: async () => ({ user: { role } }) },
      "@/lib/business": {
        getCurrentBusiness: async () => ({ id: businessId }),
      },
      "@/lib/prisma": { prisma: {} },
      "@/lib/i18n/server": {
        getUi: async () => ({ ui: createUi("en"), uiLocale: "en" }),
      },
      "@/lib/foodstory-coverage": {
        getFoodstoryCoverage: async () => {
          calls++;
          return { available: true, connected: true, complete: false };
        },
      },
      "@/lib/financial-health": await import("../lib/financial-health.ts"),
      "next/link": {
        default: ({ children, ...props }: any) =>
          createElement("a", props, children),
      },
    });
    const html = renderToStaticMarkup(
      await m.FoodstoryCoverageNotice({
        businessId: 1,
        from: "2026-10-01",
        to: "2026-10-31",
      })
    );
    assert.equal(calls, 1);
    assert.match(html, /reports are incomplete/);
    assert.equal(
      html.includes('href="/pos-sales/foodstory"'),
      role !== "STAFF"
    );
    businessId = 2;
    assert.equal(
      await m.FoodstoryCoverageNotice({
        businessId: 1,
        from: "2026-10-01",
        to: "2026-10-31",
      }),
      null
    );
    assert.equal(calls, 1);
  }
});
