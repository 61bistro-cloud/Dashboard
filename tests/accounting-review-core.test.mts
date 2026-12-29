import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { accountingReviewHarness } from "./helpers/accounting-review-db.mts";
import { writeEvidenceOcr } from "../lib/evidence-match.ts";
import {
  receiptProblems,
  receiptReviewProblems,
  receiptExpenseSatang,
  evidenceGroupTotals,
  assertMovementDirection,
} from "../lib/accounting-review-contract.ts";
test("Makro/Freshket/Shopee/cash/wallet OCR drafts preserve literal item fields and never invent missing quantities or VAT", async () => {
  const h = await accountingReviewHarness();
  for (const [name, provider] of [
    ["Makro", "MAKRO"],
    ["Freshket", "FRESHKET"],
    ["Shopee", "SHOPEE"],
    ["TrueWallet", "TRUEWALLET"],
    ["ร้านทั่วไป", "GENERAL"],
  ]) {
    const f = h.file();
    f.note = writeEvidenceOcr(
      null,
      `ใบเสร็จ ${name}\n01/01/2027\n1234567890123 Chicken 2 kg 100.00 200.00\nยอดก่อนภาษี 200.00\nยอดชำระ 200.00`
    );
    const p = h.core.receiptSeed(f);
    assert.equal(p.provider, provider);
    assert.equal(p.items.length, 1);
    assert.equal(p.items[0].quantity, "2");
    assert.equal(p.items[0].unit, "kg");
    assert.equal(p.items[0].amountSatang, "20000");
    assert.equal(p.vatSatang, null);
    assert.equal(p.discountSatang, null);
    assert.equal(p.merchantTaxId, null);
    assert.equal(p.relevance, "UNKNOWN");
    assert.ok(receiptProblems(p).includes("business_relevance"));
  }
  const cash = h.core.receiptSeed(h.file());
  cash.provider = "CASH";
  assert.equal(h.contract.receiptPayloadSchema.parse(cash).provider, "CASH");
  const slip = h.file(500, "SLIP"),
    p = h.core.receiptSeed(slip);
  assert.equal(p.kind, "PAYMENT_PROOF");
  assert.equal(p.items.length, 0);
  assert.equal(p.vatSatang, null);
});
test("receipt arithmetic catches inconsistent totals and item prices; recoverable VAT requires explicit confirmed tax-invoice treatment", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(107),
    p = structuredClone(r.payload);
  p.subtotalSatang = "10000";
  p.discountSatang = "0";
  p.vatSatang = "700";
  assert.deepEqual(receiptProblems(p), []);
  assert.equal(receiptExpenseSatang(p), 10700n);
  p.vatTreatment = "RECOVERABLE";
  assert.throws(() => h.contract.receiptPayloadSchema.parse(p));
  p.taxInvoiceConfirmed = true;
  p.merchantTaxId = "1234567890123";
  p.reference = "INV-01";
  assert.equal(receiptExpenseSatang(p), 10000n);
  p.grossSatang = "10600";
  assert.ok(receiptProblems(p).includes("total_mismatch"));
  assert.throws(() => receiptExpenseSatang(p), /Incomplete/);
  p.grossSatang = "10700";
  p.items = [
    {
      id: randomUUID(),
      description: "Chicken",
      quantity: "2",
      unit: "kg",
      unitPriceSatang: "10000",
      amountSatang: "10000",
      discountSatang: null,
      costGroup: "raw",
      confidence: "MEDIUM",
      quote: "Chicken 2 kg 100.00 100.00",
    },
  ];
  assert.ok(receiptProblems(p).includes("line_amount_mismatch"));
  p.items[0].discountSatang = "10000";
  assert.deepEqual(receiptProblems(p), []);
});
test("document kind, currency, relevance and payment purpose are reviewed rather than turning a wallet top-up or credit note into expense", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(),
    p = structuredClone(r.payload);
  for (const kind of ["CREDIT_NOTE", "SALE", "UNKNOWN"]) {
    p.kind = kind;
    assert.throws(() => receiptExpenseSatang(p), /Incomplete/);
  }
  p.kind = "SALE";
  assert.deepEqual(receiptReviewProblems(p), []);
  p.kind = "PAYMENT_PROOF";
  p.purpose = "";
  assert.ok(receiptProblems(p).includes("purpose"));
  p.purpose = "Owner top up";
  p.relevance = "PERSONAL";
  assert.throws(() => receiptExpenseSatang(p), /Incomplete/);
  assert.equal(
    h.contract.receiptPayloadSchema.safeParse({ ...p, currency: "USD" })
      .success,
    false
  );
});
test("invoice and proof budgets are separate, with explicit fee/withholding differences and no double counting", () => {
  const bank = {
      bankTransactionId: 1,
      bankHash: "a".repeat(64),
      amountSatang: "95000",
    },
    doc = (amount: string, role: "INVOICE" | "PAYMENT_PROOF") => ({
      receiptId: randomUUID(),
      receiptHash: "b".repeat(64),
      role,
      amountSatang: amount,
    });
  assert.deepEqual(
    evidenceGroupTotals({
      banks: [bank],
      documents: [doc("100000", "INVOICE"), doc("95000", "PAYMENT_PROOF")],
      adjustments: [
        { kind: "FEE", amountSatang: "5000", reason: "Platform deduction" },
      ],
    }),
    { cash: 95000n, invoice: 100000n, proof: 95000n, adjustment: 5000n }
  );
  assert.throws(
    () =>
      evidenceGroupTotals({
        banks: [bank],
        documents: [doc("100000", "INVOICE")],
        adjustments: [],
      }),
    /InvoiceTotal/
  );
  assert.throws(
    () =>
      evidenceGroupTotals({
        banks: [bank],
        documents: [doc("95001", "PAYMENT_PROOF")],
        adjustments: [],
      }),
    /ProofTotal/
  );
});
test("preview schemas preserve duplicate-allocation checks without requiring approval-only fields", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft(),
    group = await h.group([r]),
    { expectedHash, ...preview } = group;
  assert.equal(
    h.contract.evidenceGroupPreviewSchema.safeParse(preview).success,
    true
  );
  assert.equal(
    h.contract.evidenceGroupPreviewSchema.safeParse({
      ...preview,
      banks: [...preview.banks, ...preview.banks],
    }).success,
    false
  );
  const expense = await h.expense(r),
    { confirmed, ...costPreview } = expense;
  assert.equal(
    h.contract.recognizeExpensePreviewSchema.safeParse(costPreview).success,
    true
  );
  assert.equal(
    h.contract.recognizeExpensePreviewSchema.safeParse({
      ...costPreview,
      targets: [...costPreview.targets, ...costPreview.targets],
    }).success,
    false
  );
});
test("movement directions separate capital, settlements, transfers, refunds and actual sales without recognizing any P&L", () => {
  for (const kind of [
    "OWNER_FUNDING",
    "POS_SETTLEMENT",
    "SALES_RECEIPT",
    "SUPPLIER_REFUND",
    "DEBT_RECEIPT",
  ] as const) {
    assertMovementDirection(kind, "IN");
    assert.throws(() => assertMovementDirection(kind, "OUT"), /Direction/);
  }
  for (const kind of [
    "OWNER_WITHDRAWAL",
    "OPERATING_PAYMENT",
    "TAX_PAYMENT",
    "ASSET_PURCHASE",
    "DEBT_REPAYMENT",
    "CUSTOMER_REFUND",
  ] as const) {
    assertMovementDirection(kind, "OUT");
    assert.throws(() => assertMovementDirection(kind, "IN"), /Direction/);
  }
  assertMovementDirection("INTERNAL_TRANSFER", "IN");
  assertMovementDirection("INTERNAL_TRANSFER", "OUT");
});
test("stored payloads bind their source, tenant and original; changed or foreign snapshots cannot become plausible expense drafts", async () => {
  const h = await accountingReviewHarness(),
    r = await h.draft();
  const changed = structuredClone(r);
  changed.payload.grossSatang = "1";
  assert.throws(() => h.core.decodeReceipt(changed), /Stored/);
  const foreign = structuredClone(r);
  foreign.source.businessId = 2;
  foreign.sourceHash = h.wire.accountingDigest(foreign.source);
  foreign.payloadHash = h.core.receiptPayloadHash(
    1,
    foreign.id,
    foreign.sourceHash,
    foreign.payload
  );
  assert.throws(() => h.core.decodeReceipt(foreign), /Stored/);
  const unsafe = structuredClone(r);
  unsafe.source.webViewLink = "javascript:alert(1)";
  unsafe.sourceHash = h.wire.accountingDigest(unsafe.source);
  unsafe.payloadHash = h.core.receiptPayloadHash(
    1,
    unsafe.id,
    unsafe.sourceHash,
    unsafe.payload
  );
  assert.throws(() => h.core.decodeReceipt(unsafe), /Stored/);
  const missing = h.core.receiptSeed({ ...h.file(), note: null });
  assert.equal(missing.documentDate, null);
  assert.equal(missing.grossSatang, null);
  assert.deepEqual(missing.items, []);
});
