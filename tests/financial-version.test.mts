import assert from "node:assert/strict";
import { test } from "node:test";
import * as crypto from "node:crypto";
import * as finance from "../lib/financial-health.ts";
import * as revenue from "../lib/revenue.ts";
import { loadModules } from "./helpers/modules.mts";

async function version() {
  return loadModules("lib/financial-version.ts", {
    "node:crypto": crypto,
    "@/lib/financial-health": finance,
    "@/lib/revenue": revenue,
  });
}
const plan = () =>
  finance.financialPlanSchema.parse({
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
    openWeekdays: [1, 2, 3, 4, 5],
    closedDates: [],
    extraOpenDates: [],
    profitGoal: "18000",
    costsConfirmed: true,
  });
const cash = () =>
  finance.cashReviewSchema.parse({
    schemaVersion: 1,
    accounts: [{ accountId: 10, balance: "1000", checked: true }],
    physicalCash: "100",
    obligations: [],
    taxReserve: "100",
    workingBuffer: "200",
    assetsComplete: true,
    liabilitiesComplete: true,
    statementCoverageChecked: true,
  });

test("stored planning config is independently recomputed and rejects a changed amount, date or tenant", async () => {
  const m = await version(),
    p = plan(),
    c = finance.planContribution(p);
  const row: any = {
    businessId: 1,
    id: crypto.randomUUID(),
    version: 1,
    effectiveFrom: "2027-01-01",
    businessType: p.businessType,
    mode: p.mode,
    fixedSatang: c.fixed,
    contributionNumerator: c.numerator,
    contributionDenominator: c.denominator,
    profitGoalSatang: p.profitGoal,
    config: finance.planWire(p),
    payloadHash: m.planPayloadHash(1, "2027-01-01", p),
  };
  assert.equal(m.decodeFinancialPlan(row).contribution.fixed, 3_000_000n);
  for (const change of [
    { fixedSatang: 1n },
    { profitGoalSatang: 0n },
    { contributionNumerator: 10000n },
    { effectiveFrom: "2027-02-01" },
    { effectiveFrom: "2027-01-02" },
    { businessId: 2 },
    { payloadHash: "0".repeat(64) },
    { config: {} },
  ])
    assert.throws(
      () => m.decodeFinancialPlan({ ...row, ...change }),
      /finance.errStored/
    );
  assert.equal(row.fixedSatang, 3_000_000n);
});

test("cash history verifies the original account-role snapshot, reserves, source fingerprint and tenant", async () => {
  const m = await version(),
    review = cash(),
    snapshot = [{ accountId: 10, role: "asset" as const }];
  const a = finance.calculateReviewedCash(review, snapshot),
    hash = "a".repeat(64);
  const row: any = {
    businessId: 1,
    id: crypto.randomUUID(),
    version: 1,
    asOfDate: "2027-01-01",
    createdAt: new Date("2027-01-02T00:00:00Z"),
    inputFingerprint: hash,
    assetsSatang: a.assets,
    liabilitiesSatang: a.liabilities,
    taxReserveSatang: a.taxReserve,
    workingBufferSatang: a.workingBuffer,
    withdrawableSatang: a.withdrawable,
    shortfallSatang: a.shortfall,
    config: finance.toFinancialWire(review),
    accountSnapshot: snapshot,
    payloadHash: m.cashPayloadHash(1, "2027-01-01", hash, review, snapshot),
  };
  assert.equal(m.decodeCashReview(row).amount.withdrawable, 80000n);
  for (const change of [
    { withdrawableSatang: 80001n },
    { inputFingerprint: "b".repeat(64) },
    { inputFingerprint: "missing" },
    { businessId: 2 },
    { asOfDate: "2027-02-30" },
    { accountSnapshot: [{ accountId: 10, role: "debt" }] },
    { accountSnapshot: [] },
    { config: {} },
  ])
    assert.throws(
      () => m.decodeCashReview({ ...row, ...change }),
      /finance.errStored|finance.errAccounts/
    );
  assert.equal(row.withdrawableSatang, 80000n);
});

test("cash availability withholds amounts for an older day, changed inputs, missing review, future period or corrupt projection", async () => {
  const m = await version(),
    review = cash(),
    snapshot = [{ accountId: 10, role: "asset" as const }];
  const a = finance.calculateReviewedCash(review, snapshot),
    hash = "a".repeat(64);
  const row: any = {
    businessId: 1,
    id: crypto.randomUUID(),
    version: 1,
    asOfDate: "2027-01-01",
    createdAt: new Date("2027-01-01T10:00:00Z"),
    inputFingerprint: hash,
    assetsSatang: a.assets,
    liabilitiesSatang: a.liabilities,
    taxReserveSatang: a.taxReserve,
    workingBufferSatang: a.workingBuffer,
    withdrawableSatang: a.withdrawable,
    shortfallSatang: a.shortfall,
    config: finance.toFinancialWire(review),
    accountSnapshot: snapshot,
    payloadHash: m.cashPayloadHash(1, "2027-01-01", hash, review, snapshot),
  };
  for (const [record, date, current, reason] of [
    [row, "2027-01-02", hash, "date"],
    [row, "2027-01-01", "b".repeat(64), "changed"],
    [row, "2027-01-01", null, "inputs"],
    [null, "2027-01-01", hash, "missing"],
    [row, null, hash, "future"],
    [{ ...row, withdrawableSatang: 1n }, "2027-01-01", hash, "stored"],
  ] as const) {
    const status = m.cashReviewAvailability(record, date, current);
    assert.equal(status.status, "unavailable");
    assert.equal(status.reason, reason);
    assert.ok(!("amount" in status));
  }
  const ready = m.cashReviewAvailability(row, "2027-01-01", hash);
  assert.equal(ready.status, "ready");
  assert.equal(ready.amount.withdrawable, 80000n);
});
