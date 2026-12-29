import assert from "node:assert/strict";
import { test } from "node:test";
import { accountingReviewHarness } from "./helpers/accounting-review-db.mts";
const financial = (h: any) =>
  JSON.stringify({
    costs: h.state.supplierPurchase,
    fixed: h.state.fixedCost,
    bank: h.state.bankTransaction,
    pos: h.state.posBill,
  });
test("creating, editing and confirming receipt drafts never changes financial data; unknown OCR quantities stay empty", async () => {
  const h = await accountingReviewHarness(),
    before = financial(h),
    r = await h.draft();
  assert.equal(r.status, "READY");
  assert.equal(r.payload.items.length, 0);
  assert.equal(r.payload.vatSatang, null);
  assert.equal(r.payload.provider, "MAKRO");
  assert.equal(financial(h), before);
  const again = await h.run((tx: any) =>
    h.service.createReceiptDraft(tx, "alice", {
      businessId: 1,
      fileId: r.fileId,
    })
  );
  assert.equal(again.id, r.id);
  assert.equal(h.state.receiptDraft.length, 1);
});
test("link-existing recognizes proof without increasing actual costs, and exact retries cannot claim the cost twice", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(),
    before = financial(h),
    input = await h.expense(r);
  const done = await h.run((tx: any) =>
    h.service.recognizeReceiptExpense(tx, "alice", input)
  );
  assert.equal(done.replayed, false);
  assert.equal(financial(h), before);
  assert.equal(h.state.costTargetState[0].allocatedSatang, 50000n);
  assert.equal(
    (
      await h.run((tx: any) =>
        h.service.recognizeReceiptExpense(tx, "alice", input)
      )
    ).replayed,
    true
  );
  assert.equal(h.state.expenseRecognition.length, 1);
  const copy = await h.draft();
  h.state.driveFile.find((f: any) => f.id === copy.fileId).driveFileId =
    r.source.driveFileId;
  copy.source.driveFileId = r.source.driveFileId;
  copy.sourceHash = h.wire.accountingDigest(copy.source);
  copy.payloadHash = h.core.receiptPayloadHash(
    1,
    copy.id,
    copy.sourceHash,
    copy.payload
  );
  await assert.rejects(
    () =>
      h.run(async (tx: any) =>
        h.service.recognizeReceiptExpense(tx, "alice", await h.expense(copy))
      ),
    /errDuplicate/
  );
});
test("add-new posts the approved amount once into the existing P&L cost source and leaves every other tenant and POS untouched", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(),
    other = structuredClone(h.state.supplierPurchase[1]),
    input = await h.expense(r, "ADD_NEW");
  await Promise.all([
    h.run((tx: any) => h.service.recognizeReceiptExpense(tx, "alice", input)),
    h.run((tx: any) => h.service.recognizeReceiptExpense(tx, "alice", input)),
  ]);
  assert.equal(h.state.supplierPurchase[0].amount, 1500);
  assert.deepEqual(h.state.supplierPurchase[1], other);
  assert.equal(h.state.posBill.length, 0);
  assert.equal(h.state.expenseRecognition.length, 1);
  assert.notEqual(await h.data.actualExpenseRevision(h.db, 1, 10), null);
});
test("owner manual edits remain authoritative and require an explicit rebase before another recognition or reversal", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(),
    input = await h.expense(r, "ADD_NEW");
  await h.run((tx: any) =>
    h.service.recognizeReceiptExpense(tx, "alice", input)
  );
  h.state.supplierPurchase[0].amount = 200;
  const next = await h.draft(100),
    attempt = await h.expense(next, "ADD_NEW");
  await assert.rejects(
    () =>
      h.run((tx: any) =>
        h.service.recognizeReceiptExpense(tx, "alice", attempt)
      ),
    /errCostChanged/
  );
  await assert.rejects(
    () =>
      h.run((tx: any) =>
        h.service.reverseReceiptExpense(tx, "alice", {
          businessId: 1,
          id: input.id,
          expectedVersion: 1,
          reason: "Correction",
        })
      ),
    /errCostChanged/
  );
  assert.equal(h.state.supplierPurchase[0].amount, 200);
  const current = await h.data.readReviewCostTarget(h.db, 1, 10, "supplier", 1);
  await h.run((tx: any) =>
    h.service.rebaseExpenseTarget(tx, "alice", {
      businessId: 1,
      fiscalMonthId: 10,
      source: "supplier",
      sourceId: 1,
      expectedVersion: current.state.version,
      expectedHash: current.hash,
      reason: "Owner changed actual total",
      confirmed: true,
    })
  );
  await h.run(async (tx: any) =>
    h.service.recognizeReceiptExpense(
      tx,
      "alice",
      await h.expense(next, "ADD_NEW")
    )
  );
  assert.equal(h.state.supplierPurchase[0].amount, 300);
});
test("reversal subtracts only its own approved delta, preserves later expenses and does not restore an old aggregate", async () => {
  const h = await accountingReviewHarness(),
    a = await h.draft(300),
    one = await h.expense(a, "ADD_NEW");
  await h.run((tx: any) => h.service.recognizeReceiptExpense(tx, "alice", one));
  const b = await h.draft(200);
  await h.run(async (tx: any) =>
    h.service.recognizeReceiptExpense(
      tx,
      "alice",
      await h.expense(b, "ADD_NEW")
    )
  );
  await h.run((tx: any) =>
    h.service.reverseReceiptExpense(tx, "alice", {
      businessId: 1,
      id: one.id,
      expectedVersion: 1,
      reason: "Entered twice",
    })
  );
  assert.equal(h.state.supplierPurchase[0].amount, 1200);
  assert.equal(h.state.costTargetState[0].allocatedSatang, 20000n);
  assert.equal(
    h.state.receiptDraft.find((r: any) => r.id === a.id).status,
    "READY"
  );
  await assert.rejects(
    () =>
      h.run((tx: any) => h.service.recognizeReceiptExpense(tx, "alice", one)),
    /errStale/
  );
});
test("one payment proof and several invoices match once as a group without creating any expense", async () => {
  const h = await accountingReviewHarness(),
    slip = await h.draft(500, "SLIP"),
    a = await h.draft(200),
    b = await h.draft(300),
    before = financial(h),
    input = await h.group([slip, a, b]);
  await h.run((tx: any) => h.service.confirmEvidenceGroup(tx, "alice", input));
  assert.equal(h.state.evidenceDocumentAllocation.length, 3);
  assert.equal(h.state.evidenceBankAllocation.length, 1);
  assert.equal(financial(h), before);
  assert.equal(
    (
      await h.run((tx: any) =>
        h.service.confirmEvidenceGroup(tx, "alice", input)
      )
    ).replayed,
    true
  );
  await assert.rejects(
    () =>
      h.run(async (tx: any) =>
        h.service.recognizeReceiptExpense(
          tx,
          "alice",
          await h.expense(slip, "ADD_NEW")
        )
      ),
    /errUseInvoice/
  );
  await h.run(async (tx: any) =>
    h.service.recognizeReceiptExpense(
      tx,
      "alice",
      await h.expense(a, "LINK_EXISTING")
    )
  );
  await h.run(async (tx: any) =>
    h.service.recognizeReceiptExpense(
      tx,
      "alice",
      await h.expense(b, "LINK_EXISTING")
    )
  );
  assert.equal(h.state.supplierPurchase[0].amount, 1000);
});
test("partial payments support many bank rows and cannot exceed either bank or document remaining amounts", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(1000),
    one = await h.group([r], {
      documents: [
        {
          receiptId: r.id,
          receiptHash: r.payloadHash,
          role: "INVOICE",
          amountSatang: "50000",
        },
      ],
    });
  await h.run((tx: any) => h.service.confirmEvidenceGroup(tx, "alice", one));
  await assert.rejects(
    () =>
      h.run(async (tx: any) =>
        h.service.confirmEvidenceGroup(
          tx,
          "alice",
          await h.group([r], { documents: one.documents })
        )
      ),
    /errBankLimit/
  );
  h.state.bankTransaction.push({ ...h.state.bankTransaction[0], id: 3 });
  const bank = h.core.bankReviewFacts(h.state.bankTransaction.at(-1));
  const two = await h.group([r], {
    banks: [
      { bankTransactionId: 3, bankHash: bank.hash, amountSatang: "50000" },
    ],
    documents: one.documents,
  });
  await h.run((tx: any) => h.service.confirmEvidenceGroup(tx, "alice", two));
  assert.equal(h.state.evidenceMatchGroup.length, 2);
});
test("stale bank/document hashes and foreign tenant references cannot be confirmed", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(),
    input = await h.group([r]),
    before = financial(h);
  h.state.bankTransaction[0].withdraw = 501;
  await assert.rejects(
    () =>
      h.run((tx: any) => h.service.confirmEvidenceGroup(tx, "alice", input)),
    /errStale/
  );
  h.state.bankTransaction[0].withdraw = 500;
  const foreign = await h.group([r], {
    banks: [
      {
        bankTransactionId: 2,
        bankHash: h.core.bankReviewFacts(h.state.bankTransaction[1]).hash,
        amountSatang: "50000",
      },
    ],
  });
  await assert.rejects(
    () =>
      h.run((tx: any) => h.service.confirmEvidenceGroup(tx, "alice", foreign)),
    /errBank/
  );
  assert.equal(financial(h), before);
  assert.equal(h.state.evidenceMatchGroup.length, 0);
});
test("fresh owner permissions, membership, open periods and schema readiness gate every financial write", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(),
    input = await h.expense(r, "ADD_NEW"),
    before = financial(h);
  h.state.user[0].role = "ACCOUNTANT";
  await assert.rejects(
    () =>
      h.run((tx: any) => h.service.recognizeReceiptExpense(tx, "alice", input)),
    /errAccess/
  );
  h.state.user[0].role = "OWNER";
  h.state.links = [];
  await assert.rejects(
    () =>
      h.run((tx: any) => h.service.recognizeReceiptExpense(tx, "alice", input)),
    /errAccess/
  );
  h.state.links = [{ userId: "alice", businessId: 1 }];
  h.state.monthlyClosing.push({
    businessId: 1,
    fiscalMonthId: 10,
    status: "APPROVED",
  });
  await assert.rejects(
    () =>
      h.run((tx: any) => h.service.recognizeReceiptExpense(tx, "alice", input)),
    /errClosed/
  );
  h.state.monthlyClosing = [];
  h.setAvailable(4);
  await assert.rejects(
    () =>
      h.run((tx: any) => h.service.recognizeReceiptExpense(tx, "alice", input)),
    /errUnavailable/
  );
  assert.equal(financial(h), before);
});
test("an audit or projection failure rolls back costs, receipt status, allocation state and recognition atomically", async () => {
  for (const failed of [
    "supplierPurchase",
    "expenseRecognition",
    "receiptDraft",
    "accountingReviewAudit",
  ]) {
    const h = await accountingReviewHarness(),
      r = await h.draft(),
      input = await h.expense(r, "ADD_NEW"),
      before = financial(h);
    h.failNext(failed);
    await assert.rejects(
      () =>
        h.run((tx: any) =>
          h.service.recognizeReceiptExpense(tx, "alice", input)
        ),
      /Injected/
    );
    assert.equal(financial(h), before);
    assert.equal(h.state.expenseRecognition.length, 0);
    assert.equal(h.state.costTargetState.length, 0);
    assert.equal(h.state.receiptDraft[0].status, "READY");
  }
});
test("funding and POS settlement classifications create no revenue and deny attaching a manual-sale receipt", async () => {
  const h = await accountingReviewHarness();
  Object.assign(h.state.bankTransaction[0], { deposit: 500, withdraw: 0 });
  const facts = h.core.bankReviewFacts(h.state.bankTransaction[0]),
    before = financial(h);
  await h.run((tx: any) =>
    h.service.saveMovementReview(tx, "alice", {
      businessId: 1,
      bankTransactionId: 1,
      expectedVersion: 0,
      expectedBankHash: facts.hash,
      kind: "OWNER_FUNDING",
      remark: "Owner capital",
    })
  );
  await assert.rejects(
    () => h.data.reviewedBankSalesPermission(h.db, 1, 1),
    /errTransfer/
  );
  assert.equal(financial(h), before);
  h.state.revenueReceipt.push({
    businessId: 1,
    bankTransactionId: 1,
    voidedAt: null,
    id: crypto.randomUUID(),
  });
  await assert.rejects(
    () =>
      h.run((tx: any) =>
        h.service.saveMovementReview(tx, "alice", {
          businessId: 1,
          bankTransactionId: 1,
          expectedVersion: 1,
          expectedBankHash: facts.hash,
          kind: "POS_SETTLEMENT",
          remark: "POS",
        })
      ),
    /errSalesLinked/
  );
});
test("detaching an original retains its snapshot and approved expense while preventing another posting", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(),
    input = await h.expense(r, "ADD_NEW");
  await h.run((tx: any) =>
    h.service.recognizeReceiptExpense(tx, "alice", input)
  );
  const before = financial(h),
    sourceHash = r.sourceHash;
  await h.run((tx: any) =>
    h.service.detachReceiptOriginal(tx, 1, r.fileId, "alice")
  );
  assert.equal(financial(h), before);
  assert.equal(h.state.receiptDraft[0].fileId, null);
  assert.equal(h.state.receiptDraft[0].sourceHash, sourceHash);
  assert.equal(h.state.receiptDraft[0].status, "POSTED");
});
test("an identical uploaded file cannot post another cost; a shared static merchant QR alone never removes a legitimate second invoice", async () => {
  const h = await accountingReviewHarness(),
    first = h.file(),
    second = h.file();
  const hash = "c".repeat(64),
    qr = "d".repeat(64);
  for (const f of [first, second])
    f.note += `\nDOCUMENT_CONTENT_SHA256:${hash}\nDOCUMENT_QR_SHA256:${qr}`;
  const prepare = async (f: any) => {
    const created = await h.native.createDocumentDraft({
        businessId: 1,
        fileId: f.id,
      }),
      r = h.state.receiptDraft.find((x: any) => x.id === created.value.id);
    await h.run((tx: any) =>
      h.service.saveReceiptDraft(
        tx,
        "alice",
        h.contract.saveReceiptSchema.parse({
          businessId: 1,
          id: r.id,
          expectedVersion: 1,
          expectedSourceHash: r.sourceHash,
          payload: {
            ...r.payload,
            relevance: "BUSINESS",
            costGroup: "raw",
            purpose: "Ingredients",
          },
          ready: true,
        })
      )
    );
    return h.state.receiptDraft.find((x: any) => x.id === r.id);
  };
  const a = await prepare(first),
    b = await prepare(second);
  await h.run(async (tx: any) =>
    h.service.recognizeReceiptExpense(
      tx,
      "alice",
      await h.expense(a, "ADD_NEW")
    )
  );
  await assert.rejects(
    () =>
      h.run(async (tx: any) =>
        h.service.recognizeReceiptExpense(
          tx,
          "alice",
          await h.expense(b, "ADD_NEW")
        )
      ),
    /errDuplicate/
  );
  const third = h.file();
  third.note += `\nDOCUMENT_CONTENT_SHA256:${"e".repeat(64)}\nDOCUMENT_QR_SHA256:${qr}`;
  const c = await prepare(third);
  await h.run(async (tx: any) =>
    h.service.recognizeReceiptExpense(
      tx,
      "alice",
      await h.expense(c, "ADD_NEW")
    )
  );
  assert.equal(h.state.supplierPurchase[0].amount, 2000);
});
