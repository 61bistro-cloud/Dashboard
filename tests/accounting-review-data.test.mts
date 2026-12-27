import assert from "node:assert/strict";
import { test } from "node:test";
import { accountingReviewHarness } from "./helpers/accounting-review-db.mts";
import { loadModules } from "./helpers/modules.mts";
import * as financialHealth from "../lib/financial-health.ts";
test("the native workspace lists only tenant-scoped metadata; full OCR and payloads are read only in an authorized document detail", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(),
    file = h.file();
  const result = await h.native.loadReviewWorkspace({
    businessId: 1,
    fiscalMonthId: 10,
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.banks.length, 1);
  assert.equal(result.value.files.length, 2);
  assert.equal(result.value.documents.length, 1);
  assert.ok(!JSON.stringify(result.value).includes("ocrText"));
  assert.ok(!JSON.stringify(result.value).includes("sourceHash"));
  const detail = await h.native.loadDocumentDetail({ businessId: 1, id: r.id });
  assert.equal(detail.ok, true);
  assert.equal(detail.value.original.available, true);
  assert.ok(detail.value.original.text.includes("Makro"));
  assert.equal(detail.value.targets.length, 1);
  h.select(2);
  assert.equal(
    (await h.native.loadDocumentDetail({ businessId: 1, id: r.id })).ok,
    false
  );
  assert.equal(
    (await h.native.loadDocumentDetail({ businessId: 2, id: r.id })).ok,
    false
  );
});
test("missing review schema is unavailable rather than zero-cost or a guessed successful match", async () => {
  const h = await accountingReviewHarness();
  h.setAvailable(0);
  const result = await h.native.loadReviewWorkspace({
    businessId: 1,
    fiscalMonthId: 10,
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.available, false);
  assert.equal(await h.data.actualExpenseRevision(h.db, 1, 10), null);
  h.setAvailable(4);
  await assert.rejects(
    () => h.data.actualExpenseRevision(h.db, 1, 10),
    /Inputs/
  );
});
test("group history becomes stale after a bank edit or removal but retains its original payment and documents", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(),
    input = await h.group([r]);
  await h.native.confirmGroupedEvidence(input);
  let result = await h.native.loadReviewWorkspace({
    businessId: 1,
    fiscalMonthId: 10,
  });
  assert.equal(result.value.groups[0].stale, false);
  assert.equal(result.value.groups[0].cashSatang, "50000");
  h.state.bankTransaction[0].description = "Owner updated bank text";
  result = await h.native.loadReviewWorkspace({
    businessId: 1,
    fiscalMonthId: 10,
  });
  assert.equal(result.value.groups[0].stale, true);
  assert.equal(result.value.groups[0].documentCount, 1);
  assert.equal(result.value.groups[0].cashSatang, "50000");
  h.state.bankTransaction = h.state.bankTransaction.filter(
    (b: any) => b.id !== 1
  );
  h.state.evidenceBankAllocation = [];
  result = await h.native.loadReviewWorkspace({
    businessId: 1,
    fiscalMonthId: 10,
  });
  assert.equal(result.value.groups[0].stale, true);
  assert.equal(result.value.groups[0].bankCount, 1);
  assert.equal(h.state.supplierPurchase[0].amount, 1000);
});
test("cost target hashes bind current manual values, allocated proof and version; the actual expense revision changes on reversal", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(),
    input = await h.expense(r),
    before = (await h.data.getReviewCostTargets(h.db, 1, 10))[0];
  await h.native.confirmDocumentExpense(input);
  const after = (await h.data.getReviewCostTargets(h.db, 1, 10))[0];
  assert.equal(before.amountSatang, after.amountSatang);
  assert.notEqual(before.hash, after.hash);
  assert.equal(after.allocatedSatang, "50000");
  const revision = await h.data.actualExpenseRevision(h.db, 1, 10);
  await h.native.reverseDocumentExpense({
    businessId: 1,
    id: input.id,
    expectedVersion: 1,
    reason: "Correction",
    password: "test-approval",
  });
  assert.notEqual(await h.data.actualExpenseRevision(h.db, 1, 10), revision);
  assert.equal(h.state.supplierPurchase[0].amount, 1000);
});
test("new actual-expense revisions invalidate the native cash input fingerprint even when link-existing leaves manual cost totals unchanged", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(),
    now = new Date("2027-01-10T12:00:00Z");
  const m = await loadModules("lib/financial-data.ts", {
    ...h.moduleDeps,
    ...h.deps,
    "@/lib/financial-health": financialHealth,
    "@/lib/manual-cost-data": {
      getManualCostData: async () => ({
        revision: "unchanged-manual-cost-revision",
        payrollRevision: "unchanged-payroll",
      }),
    },
  });
  h.setAvailable(0);
  const legacy = (await m.getCashReviewInputs(1, "2027-01-02", h.db, now))
    .fingerprint;
  h.setAvailable(8);
  const empty = (await m.getCashReviewInputs(1, "2027-01-02", h.db, now))
    .fingerprint;
  assert.equal(empty, legacy);
  const input = await h.expense(r);
  await h.native.confirmDocumentExpense(input);
  const current = (await m.getCashReviewInputs(1, "2027-01-02", h.db, now))
    .fingerprint;
  assert.notEqual(current, legacy);
  assert.equal(h.state.supplierPurchase[0].amount, 1000);
});
