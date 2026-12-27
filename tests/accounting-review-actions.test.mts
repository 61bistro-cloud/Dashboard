import assert from "node:assert/strict";
import { test } from "node:test";
import { accountingReviewHarness } from "./helpers/accounting-review-db.mts";
test("the native document entry reads cached OCR, keeps the original and returns only an editable draft receipt", async () => {
  const h = await accountingReviewHarness(),
    file = h.file(),
    result = await h.native.createDocumentDraft({
      businessId: 1,
      fileId: file.id,
    });
  assert.equal(result.ok, true);
  assert.ok(result.value.id);
  assert.equal(h.ocr.calls, 0);
  assert.equal(h.state.receiptDraft[0].source.driveFileId, file.driveFileId);
  assert.equal(h.state.supplierPurchase[0].amount, 1000);
  assert.ok(!JSON.stringify(result).includes("ocrText"));
  assert.ok(h.invalidated.includes("/bank/review"));
});
test("native OCR uses the existing Drive integration only once and never overwrites an existing owner draft", async () => {
  const h = await accountingReviewHarness(),
    file = h.file();
  file.note = null;
  const result = await h.native.createDocumentDraft({
    businessId: 1,
    fileId: file.id,
  });
  assert.equal(result.ok, true);
  assert.equal(h.ocr.calls, 1);
  assert.equal(h.state.receiptDraft[0].payload.provider, "FRESHKET");
  const hash = h.state.receiptDraft[0].sourceHash;
  h.ocr.text = "Changed OCR";
  assert.equal(
    (await h.native.createDocumentDraft({ businessId: 1, fileId: file.id }))
      .value.id,
    result.value.id
  );
  assert.equal(h.ocr.calls, 1);
  assert.equal(h.state.receiptDraft[0].sourceHash, hash);
});
test("logout, staff and switched businesses fail before OCR; revoked access during OCR cannot persist even metadata", async () => {
  for (const change of [
    (h: any) => h.logout(),
    (h: any) => h.actor("staff", "STAFF"),
    (h: any) => h.select(2),
  ]) {
    const h = await accountingReviewHarness(),
      file = h.file();
    file.note = null;
    change(h);
    assert.equal(
      (await h.native.createDocumentDraft({ businessId: 1, fileId: file.id }))
        .ok,
      false
    );
    assert.equal(h.ocr.calls, 0);
    assert.equal(h.state.receiptDraft.length, 0);
  }
  const h = await accountingReviewHarness(),
    file = h.file();
  file.note = null;
  h.ocr.onRead = () => {
    h.state.user[0].role = "STAFF";
  };
  assert.equal(
    (await h.native.createDocumentDraft({ businessId: 1, fileId: file.id })).ok,
    false
  );
  assert.equal(file.note, null);
  assert.equal(h.state.receiptDraft.length, 0);
});
test("expense previews have no financial side effects and the native confirmation posts once through the owner-only entry", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(),
    input = await h.expense(r, "ADD_NEW"),
    { confirmed, ...preview } = input;
  const before = JSON.stringify(h.state.supplierPurchase),
    p = await h.native.previewDocumentExpense(preview);
  assert.equal(p.ok, true);
  assert.equal(p.value.outcome.deltaSatang, "50000");
  assert.equal(JSON.stringify(h.state.supplierPurchase), before);
  assert.equal(h.state.expenseRecognition.length, 0);
  h.actor("alice", "ACCOUNTANT");
  h.state.user[0].role = "ACCOUNTANT";
  assert.equal((await h.native.confirmDocumentExpense(input)).ok, false);
  assert.equal(JSON.stringify(h.state.supplierPurchase), before);
  h.actor("alice");
  h.state.user[0].role = "OWNER";
  assert.equal((await h.native.confirmDocumentExpense(input)).ok, true);
  assert.equal(h.state.supplierPurchase[0].amount, 1500);
  assert.equal((await h.native.confirmDocumentExpense(input)).ok, true);
  assert.equal(h.state.supplierPurchase[0].amount, 1500);
});
test("native reversals require the existing approval password and never echo or persist it", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(),
    input = await h.expense(r, "ADD_NEW");
  await h.native.confirmDocumentExpense(input);
  const reversal = {
    businessId: 1,
    id: input.id,
    expectedVersion: 1,
    reason: "Correction",
    password: "wrong-password",
  };
  assert.equal((await h.native.reverseDocumentExpense(reversal)).ok, false);
  assert.equal(h.state.supplierPurchase[0].amount, 1500);
  const done = await h.native.reverseDocumentExpense({
    ...reversal,
    password: "test-approval",
  });
  assert.equal(done.ok, true);
  assert.equal(h.state.supplierPurchase[0].amount, 1000);
  assert.ok(
    !JSON.stringify(h.state.accountingReviewAudit).includes("test-approval")
  );
});
test("native grouped evidence preview/confirmation changes metadata only and cannot spend the bank allocation twice", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(),
    input = await h.group([r]),
    { expectedHash, ...preview } = input,
    before = JSON.stringify(h.state.supplierPurchase);
  const p = await h.native.previewGroupedEvidence(preview);
  assert.equal(p.ok, true);
  assert.equal(h.state.evidenceMatchGroup.length, 0);
  assert.equal(p.value.previewHash, expectedHash);
  assert.equal((await h.native.confirmGroupedEvidence(input)).ok, true);
  assert.equal(h.state.evidenceMatchGroup.length, 1);
  assert.equal(JSON.stringify(h.state.supplierPurchase), before);
  const other = await h.draft();
  assert.equal(
    (await h.native.confirmGroupedEvidence(await h.group([other]))).ok,
    false
  );
  assert.equal(h.state.evidenceMatchGroup.length, 1);
});
test("the existing attachment removal entry atomically detaches a reviewed original and preserves the approved cost", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(),
    input = await h.expense(r, "ADD_NEW"),
    fileId = r.fileId,
    sourceHash = r.sourceHash;
  await h.native.confirmDocumentExpense(input);
  const removed = await h.attachments.removeAttachment(fileId);
  assert.equal(removed.ok, true);
  assert.equal(h.state.driveFile.length, 0);
  assert.equal(h.state.receiptDraft[0].fileId, null);
  assert.equal(h.state.receiptDraft[0].sourceHash, sourceHash);
  assert.equal(h.state.supplierPurchase[0].amount, 1500);
  assert.equal(h.state.expenseRecognition[0].status, "APPROVED");
});
test("explicit release of recognition preserves manually removed costs and deleted targets without resurrecting any financial row", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(),
    input = await h.expense(r, "ADD_NEW");
  await h.native.confirmDocumentExpense(input);
  h.state.supplierPurchase = h.state.supplierPurchase.filter(
    (p: any) => p.businessId !== 1
  );
  h.state.supplier = h.state.supplier.filter((p: any) => p.businessId !== 1);
  const before = JSON.stringify(h.state.supplierPurchase),
    result = await h.native.reverseDocumentExpense({
      businessId: 1,
      id: input.id,
      expectedVersion: 1,
      reason: "Owner removed the manual total",
      password: "test-approval",
      retainManualTotal: true,
    });
  assert.equal(result.ok, true);
  assert.equal(JSON.stringify(h.state.supplierPurchase), before);
  assert.equal(h.state.supplier.length, 1);
  assert.equal(h.state.costTargetState[0].allocatedSatang, 0n);
  assert.equal(h.state.expenseRecognition[0].status, "VOID");
  assert.equal(h.state.receiptDraft[0].status, "READY");
  assert.ok(
    h.state.accountingReviewAudit.some(
      (a: any) =>
        a.action === "EXPENSE_REVERSE" &&
        a.payload.details.retainManualTotal === true
    )
  );
});
