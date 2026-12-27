import assert from "node:assert/strict";
import { test } from "node:test";
import { financeHarness } from "./helpers/finance-db.mts";
const snapshot = (value: unknown) =>
  JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? String(v) : v));

test("publishing creates one version and matching audit without editing actual financial sources", async () => {
  const h = await financeHarness(),
    input = h.plan();
  const actual = snapshot({
    pos: h.state.posBill,
    bank: h.state.bankTransaction,
    costs: h.state.fixedCost,
    purchases: h.state.supplierPurchase,
  });
  const result = await h.publish(input);
  assert.equal(result.version, 1);
  assert.equal(h.state.financialPlanVersion.length, 1);
  assert.equal(h.state.financialAudit.length, 1);
  const row = h.state.financialPlanVersion[0],
    audit = h.state.financialAudit[0];
  assert.equal(h.version.decodeFinancialPlan(row).contribution.fixed, 3000000n);
  assert.equal(audit.targetId, row.id);
  assert.equal(audit.planVersionId, row.id);
  assert.equal(audit.businessId, 1);
  assert.equal(
    snapshot({
      pos: h.state.posBill,
      bank: h.state.bankTransaction,
      costs: h.state.fixedCost,
      purchases: h.state.supplierPurchase,
    }),
    actual
  );
  assert.equal(h.writes(), 0);
});

test("plan retries are idempotent, reused requests reject new amounts, and stale tabs cannot replace history", async () => {
  const h = await financeHarness(),
    input = h.plan();
  const first = await h.publish(input);
  assert.deepEqual(await h.publish(input), first);
  assert.equal(h.state.financialAudit.length, 1);
  await assert.rejects(
    () => h.publish({ ...input, config: { ...input.config, profitGoal: "1" } }),
    /finance.errRequest/
  );
  await assert.rejects(() => h.publish(h.plan()), /finance.errStale/);
  const prior = snapshot(h.state.financialPlanVersion[0]);
  await h.publish(h.plan({ expectedVersion: 1 }));
  assert.equal(h.state.financialPlanVersion.length, 2);
  assert.equal(snapshot(h.state.financialPlanVersion[0]), prior);
});

test("staff and foreign-business actors cannot publish even when the service is called directly", async () => {
  const h = await financeHarness();
  await assert.rejects(() => h.publish(h.plan(), "staff"), /finance.errAccess/);
  await assert.rejects(
    () => h.publish(h.plan({ businessId: 2 }), "alice"),
    /finance.errAccess/
  );
  assert.equal(h.state.financialPlanVersion.length, 0);
  assert.equal(h.state.financialAudit.length, 0);
});

test("an already-started planning period requires an explicit owner decision and a configured month", async () => {
  const h = await financeHarness();
  await assert.rejects(
    () => h.publish(h.plan({ effectiveFrom: "2026-12-01" })),
    /finance.errHistorical/
  );
  h.state.user.find((u: any) => u.id === "bob").role = "ACCOUNTANT";
  await assert.rejects(
    () =>
      h.publish(
        h.plan({
          businessId: 2,
          effectiveFrom: "2026-12-01",
          allowHistorical: true,
        }),
        "bob"
      ),
    /finance.errOwner/
  );
  await h.publish(
    h.plan({ effectiveFrom: "2026-12-01", allowHistorical: true })
  );
  await assert.rejects(
    () =>
      h.publish(h.plan({ expectedVersion: 1, effectiveFrom: "2028-01-01" })),
    /finance.errMonth/
  );
});

test("closed affected periods block new plans, while another tenant's closing does not", async () => {
  const h = await financeHarness();
  h.state.monthlyClosing.push({
    id: 1,
    businessId: 1,
    fiscalMonthId: 10,
    status: "CLOSED",
  });
  await assert.rejects(() => h.publish(h.plan()), /finance.errClosed/);
  h.state.monthlyClosing[0].businessId = 2;
  await h.publish(h.plan());
  assert.equal(h.state.financialPlanVersion.length, 1);
});

test("plan and cash insertions roll back completely if the audit write fails", async () => {
  const h = await financeHarness();
  h.failAudit();
  await assert.rejects(() => h.publish(h.plan()), /audit write failure/);
  assert.equal(h.state.financialPlanVersion.length, 0);
  assert.equal(h.state.financialAudit.length, 0);
  h.failAudit();
  await assert.rejects(() => h.confirm(h.cash()), /audit write failure/);
  assert.equal(h.state.cashPositionReview.length, 0);
  assert.equal(h.state.financialAudit.length, 0);
});

test("cash confirmation records owner balances, reserves and original roles once, without posting an expense", async () => {
  const h = await financeHarness(),
    input = h.cash();
  const before = snapshot({
    pos: h.state.posBill,
    bank: h.state.bankTransaction,
    costs: h.state.fixedCost,
  });
  const result = await h.confirm(input);
  assert.equal(result.version, 1);
  const row = h.state.cashPositionReview[0];
  assert.equal(row.assetsSatang, 110000n);
  assert.equal(row.withdrawableSatang, 80000n);
  assert.equal(h.version.decodeCashReview(row).amount.withdrawable, 80000n);
  assert.equal(h.state.financialAudit[0].cashReviewId, row.id);
  assert.deepEqual(await h.confirm(input), result);
  assert.equal(h.state.cashPositionReview.length, 1);
  assert.equal(h.state.financialAudit.length, 1);
  assert.equal(
    snapshot({
      pos: h.state.posBill,
      bank: h.state.bankTransaction,
      costs: h.state.fixedCost,
    }),
    before
  );
  assert.equal(h.writes(), 0);
});

test("cash rejects accountant/staff/foreign scope, a mismatched rendered month, changed inputs and stale versions", async () => {
  const h = await financeHarness();
  h.state.user.find((u: any) => u.id === "bob").role = "ACCOUNTANT";
  await assert.rejects(
    () => h.confirm(h.cash({ businessId: 2 }), "bob"),
    /finance.errAccess/
  );
  await assert.rejects(() => h.confirm(h.cash(), "staff"), /finance.errAccess/);
  await assert.rejects(
    () => h.confirm(h.cash({ businessId: 2 }), "alice"),
    /finance.errAccess/
  );
  await assert.rejects(
    () => h.confirm(h.cash({ fiscalMonthId: 9 })),
    /finance.errMonth/
  );
  await assert.rejects(
    () => h.confirm(h.cash({ asOfDate: "2027-01-03" })),
    /finance.errDate/
  );
  await assert.rejects(
    () => h.confirm(h.cash({ inputFingerprint: "b".repeat(64) })),
    /finance.errStale/
  );
  await h.confirm(h.cash());
  await assert.rejects(() => h.confirm(h.cash()), /finance.errStale/);
  assert.equal(h.state.cashPositionReview.length, 1);
  assert.equal(h.state.financialAudit.length, 1);
});
