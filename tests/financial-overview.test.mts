import assert from "node:assert/strict";
import { test } from "node:test";
import * as crypto from "node:crypto";
import * as core from "../lib/financial-health.ts";
import * as revenue from "../lib/revenue.ts";
import { calendarMonthBounds } from "../lib/calendar.ts";
import { loadModules } from "./helpers/modules.mts";

async function harness() {
  const db = {},
    calls = { sales: 0, inputs: 0 };
  const shared = {
    "node:crypto": crypto,
    "@/lib/financial-health": core,
    "@/lib/revenue": revenue,
  };
  const version = await loadModules("lib/financial-version.ts", shared);
  const realData = await loadModules("lib/financial-data.ts", {
    ...shared,
    "@/lib/financial-version": version,
    "@/lib/prisma": { prisma: db },
    "@/lib/manual-cost-data": {
      getManualCostData: async () => {
        throw Error("unexpected reader");
      },
    },
  });
  const plan = core.financialPlanSchema.parse({
    schemaVersion: 1,
    businessType: "OTHER",
    mode: "PERCENT",
    fixed: [
      {
        id: crypto.randomUUID(),
        name: "Fixed",
        group: "admin",
        amount: "30000",
      },
    ],
    rates: [
      {
        id: crypto.randomUUID(),
        name: "Variable",
        group: "raw",
        percent: "40",
      },
    ],
    menus: [],
    openWeekdays: [0, 1, 2, 3, 4, 5, 6],
    closedDates: [],
    extraOpenDates: [],
    profitGoal: "18000",
    costsConfirmed: true,
  });
  const c = core.planContribution(plan),
    fingerprint = "a".repeat(64);
  const review = core.cashReviewSchema.parse({
    schemaVersion: 1,
    accounts: [],
    physicalCash: "1000",
    obligations: [],
    taxReserve: "100",
    workingBuffer: "100",
    assetsComplete: true,
    liabilitiesComplete: true,
    statementCoverageChecked: true,
  });
  const a = core.calculateReviewedCash(review, []);
  const cashRow = (date = "2027-01-02") => ({
    businessId: 1,
    id: crypto.randomUUID(),
    version: 1,
    asOfDate: date,
    createdAt: new Date(`${date}T00:00:00+07:00`),
    inputFingerprint: fingerprint,
    assetsSatang: a.assets,
    liabilitiesSatang: a.liabilities,
    taxReserveSatang: a.taxReserve,
    workingBufferSatang: a.workingBuffer,
    withdrawableSatang: a.withdrawable,
    shortfallSatang: a.shortfall,
    config: core.toFinancialWire(review),
    accountSnapshot: [],
    payloadHash: version.cashPayloadHash(1, date, fingerprint, review, []),
  });
  const state: any = {
    available: true,
    inputFingerprint: fingerprint,
    inputFailure: null,
    salesFailure: null,
    rules: [],
    coverage: {
      available: true,
      connected: false,
      complete: true,
      missingReports: [],
      waitingReports: [],
      reviewReports: [],
    },
    versions: {
      available: true,
      bounds: calendarMonthBounds({ calendarYear: 2027, calendarMonth: 1 }),
      asOfDate: "2027-01-02",
      effectivePlan: {
        businessId: 1,
        id: crypto.randomUUID(),
        version: 1,
        effectiveFrom: "2027-01-01",
        businessType: plan.businessType,
        mode: plan.mode,
        fixedSatang: c.fixed,
        contributionNumerator: c.numerator,
        contributionDenominator: c.denominator,
        profitGoalSatang: plan.profitGoal,
        config: core.planWire(plan),
        payloadHash: version.planPayloadHash(1, "2027-01-01", plan),
      },
      cash: cashRow(),
    },
    rows: [
      { date: "2027-01-01", net: 500 },
      { date: "2027-01-02", net: 100 },
    ],
  };
  const m = await loadModules("lib/financial-overview.ts", {
    ...shared,
    "@/lib/foodstory-coverage": {
      getFoodstoryCoverage: async () => state.coverage,
    },
    "@/lib/prisma": { prisma: db },
    "@/lib/financial-version": version,
    "@/lib/financial-data": {
      legacyFinancialSatang: realData.legacyFinancialSatang,
      getFinancialVersions: async (bid: number) => {
        assert.equal(bid, 1);
        return state.available ? state.versions : { available: false };
      },
      getCashReviewInputs: async (bid: number) => {
        assert.equal(bid, 1);
        calls.inputs++;
        if (state.inputFailure) throw state.inputFailure;
        return { fingerprint: state.inputFingerprint };
      },
    },
    "@/lib/revenue-data": {
      getRevenueDays: async (bid: number, from: string, to: string) => {
        assert.equal(bid, 1);
        assert.equal(from, state.versions.bounds.start);
        assert.equal(to, state.versions.asOfDate);
        calls.sales++;
        if (state.salesFailure) throw state.salesFailure;
        return { rules: state.rules, rows: state.rows };
      },
    },
  });
  return { m, state, calls, cashRow };
}
const month = { calendarYear: 2027, calendarMonth: 1 },
  now = new Date("2027-01-02T08:00:00Z");

test("overview keeps planned sales targets and confirmed usable cash independent", async () => {
  const h = await harness(),
    view = await h.m.getFinancialOverview(1, month, {}, now);
  assert.equal(view.planStatus, "ready");
  assert.equal(view.targets.actual, 60000n);
  assert.equal(view.targets.target, 8000000n);
  assert.equal(view.cash.status, "ready");
  assert.equal(view.cash.amount.withdrawable, 80000n);
  h.state.versions.effectivePlan = null;
  const noPlan = await h.m.getFinancialOverview(1, month, {}, now);
  assert.equal(noPlan.planStatus, "missing");
  assert.equal(noPlan.targets, null);
  assert.equal(noPlan.cash.amount.withdrawable, 80000n);
});

test("an older cash date stays unavailable without reading or exposing an old balance as current", async () => {
  const h = await harness();
  h.state.versions.cash = h.cashRow("2027-01-01");
  const view = await h.m.getFinancialOverview(1, month, {}, now);
  assert.equal(view.cash.reason, "date");
  assert.ok(!("amount" in view.cash));
  assert.equal(h.calls.inputs, 0);
  h.state.versions.cash = h.cashRow();
  h.state.inputFingerprint = "b".repeat(64);
  const changed = await h.m.getFinancialOverview(1, month, {}, now);
  assert.equal(changed.cash.reason, "changed");
  assert.ok(!("amount" in changed.cash));
});

test("missing schema/future periods and unreadable source data cannot produce cash zero or a future actual sale", async () => {
  const h = await harness();
  h.state.available = false;
  assert.equal(
    (await h.m.getFinancialOverview(1, month, {}, now)).available,
    false
  );
  assert.equal(h.calls.sales + h.calls.inputs, 0);
  h.state.available = true;
  h.state.versions.asOfDate = null;
  h.state.versions.bounds = calendarMonthBounds({
    calendarYear: 2027,
    calendarMonth: 2,
  });
  const future = await h.m.getFinancialOverview(
    1,
    { calendarYear: 2027, calendarMonth: 2 },
    {},
    now
  );
  assert.equal(future.targets.actual, 0n);
  assert.equal(future.targets.phase, "future");
  assert.equal(future.cash.reason, "future");
  assert.equal(h.calls.sales + h.calls.inputs, 0);
});

test("stored-plan errors and domain input limits remain explicit, while unexpected database failures are not hidden", async () => {
  const h = await harness();
  h.state.versions.effectivePlan.fixedSatang = 1n;
  h.state.inputFailure = new Error("finance.errLimit");
  const limited = await h.m.getFinancialOverview(1, month, {}, now);
  assert.equal(limited.planStatus, "stored");
  assert.equal(limited.targets, null);
  assert.equal(limited.cash.reason, "inputs");
  assert.ok(!("amount" in limited.cash));
  h.state.inputFailure = new Error("unexpected database outage");
  await assert.rejects(
    () => h.m.getFinancialOverview(1, month, {}, now),
    /unexpected database outage/
  );
});

test("early New Year POS planning uses its prior business day while cash and manual sales retain the Bangkok date", async () => {
  const h = await harness(),
    early = new Date("2026-12-31T20:30:00Z");
  h.state.versions.asOfDate = "2027-01-01";
  h.state.versions.cash = h.cashRow("2027-01-01");
  const pos = await h.m.getFinancialOverview(1, month, {}, early);
  assert.equal(pos.targets.today, "2026-12-31");
  assert.equal(pos.targets.phase, "future");
  assert.equal(pos.targets.actual, 0n);
  assert.equal(pos.cash.status, "ready");
  h.state.rules = [
    {
      fiscalMonthId: 10,
      source: "MANUAL",
      updatedAt: new Date("2026-12-01Z"),
      fiscalMonth: { calendarYear: 2027, calendarMonth: 1 },
    },
  ];
  const manual = await h.m.getFinancialOverview(1, month, {}, early);
  assert.equal(manual.targets.today, "2027-01-01");
  assert.equal(manual.targets.actual, 50000n);
  assert.equal(manual.cash.amount.withdrawable, 80000n);
});

test("invalid legacy sales keep targets unavailable without hiding an independent valid cash review", async () => {
  const h = await harness();
  for (const rows of [
    [{ date: "2027-01-01", net: 0.001 }],
    [{ date: "2027-01-01-invalid", net: 100 }],
  ]) {
    h.state.rows = rows;
    const view = await h.m.getFinancialOverview(1, month, {}, now);
    assert.equal(view.planStatus, "sales");
    assert.equal(view.targets, null);
    assert.equal(view.cash.status, "ready");
    assert.equal(view.cash.amount.withdrawable, 80000n);
  }
  h.state.salesFailure = new Error("unexpected sales database outage");
  await assert.rejects(
    () => h.m.getFinancialOverview(1, month, {}, now),
    /unexpected sales database outage/
  );
});
