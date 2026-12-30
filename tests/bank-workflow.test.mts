import assert from "node:assert/strict";
import { test } from "node:test";
import * as crypto from "node:crypto";
import {
  bankWorkflowHarness,
  statementFixture,
} from "./helpers/bank-workflow.mts";
const ok = (r: any) => {
  assert.equal(r.ok, true, r.message);
  return r;
};
test("statement rows and opening balance roll back together when opening persistence fails", async () => {
  const h = await bankWorkflowHarness();
  h.control.failOpening = true;
  const result = await h.bank.importStatementRows(await h.prepared("KTB"));
  assert.equal(result.ok, false);
  assert.equal(
    h.state.bankTransaction.length,
    0,
    "A failed import must not leave rows behind"
  );
  assert.equal(h.state.accountOpening.length, 0);
});
test("concurrent identical imports commit one set of rows and replay without duplicate financial data", async () => {
  const h = await bankWorkflowHarness(),
    input = await h.prepared("KTB");
  const result = await Promise.all([
    h.bank.importStatementRows(input),
    h.bank.importStatementRows(input),
  ]);
  for (const r of result) ok(r);
  assert.equal(h.state.bankTransaction.length, 237);
  assert.equal(
    result.reduce((n, r) => n + r.inserted, 0),
    237
  );
  assert.equal((await h.bank.importStatementRows(input)).inserted, 0);
});
test("a database serialization conflict rolls back the entire import and supports a safe owner retry", async () => {
  const h = await bankWorkflowHarness(),
    input = await h.prepared("KTB"),
    upsert = h.db.accountOpening.upsert;
  h.db.accountOpening.upsert = async () => {
    throw Object.assign(new Error("Synthetic internal database detail"), {
      code: "P2034",
    });
  };
  const failed = await h.bank.importStatementRows(input);
  assert.equal(failed.ok, false);
  assert.equal(failed.message, "revenue.errStale");
  assert.equal(failed.inserted, 0);
  assert.equal(h.state.bankTransaction.length, 0);
  assert.equal(h.state.accountOpening.length, 0);
  h.db.accountOpening.upsert = upsert;
  assert.equal(ok(await h.bank.importStatementRows(input)).inserted, 237);
  assert.equal(ok(await h.bank.importStatementRows(input)).inserted, 0);
});
test("two native statement imports preserve scoped dates, balances and category-owned reconciliation budgets", async () => {
  const h = await bankWorkflowHarness();
  for (const [bid, bank] of [
    [1, "KTB"],
    [2, "BAY"],
  ] as const) {
    h.selectActor(bid);
    const preview = ok(await h.bank.parseStatementPdf(h.form(bank)));
    assert.equal(preview.preview.length, bid === 1 ? 237 : 93);
    ok(await h.bank.importStatementRows(await h.prepared(bank)));
    const fixture = statementFixture(bank),
      ledger = await h.calc.getBankMonth(9, bid * 10, bid);
    assert.equal(ledger.rows.length, fixture.rows.length);
    assert.equal(
      Math.round(ledger.closing * 100),
      Math.round(fixture.closingBalance * 100)
    );
    assert.equal(Math.round(ledger.outflow * 100), fixture.withdrawSatang);
    assert.equal(Math.round(ledger.inflow * 100), fixture.depositSatang);
  }
  assert.equal(
    h.state.bankTransaction.filter((r: any) => r.businessId === 1).length,
    237
  );
  assert.equal(
    h.state.bankTransaction.filter((r: any) => r.businessId === 2).length,
    93
  );
});

test("a stale opening preview cannot overwrite a later owner change or leave partially imported rows", async () => {
  const h = await bankWorkflowHarness(),
    input = await h.prepared("KTB");
  await h.bank.setOpeningBalance({
    accountId: 10,
    fiscalMonthId: 9,
    amount: 777.25,
  });
  const failed = await h.bank.importStatementRows(input);
  assert.equal(failed.ok, false);
  assert.equal(failed.message, "bank.errOpeningStale");
  assert.equal(h.state.bankTransaction.length, 0);
  assert.equal(h.state.accountOpening[0].amount, 777.25);
  const preview = ok(await h.bank.parseStatementPdf(h.form("KTB")));
  assert.equal(preview.currentOpeningBalance, 777.25);
  assert.notEqual(preview.openingRevision, input.openingRevision);
  ok(await h.bank.importStatementRows({ ...input, setOpening: false }));
  assert.equal(h.state.accountOpening[0].amount, 777.25);
});
test("closed periods, unsupported accounts, foreign categories, switched businesses and freshly revoked roles fail before writes", async () => {
  for (const scenario of [
    "closed",
    "unsupported",
    "foreign-category",
    "switched",
    "revoked",
    "inactive",
  ]) {
    const h = await bankWorkflowHarness(),
      input = await h.prepared("KTB");
    if (scenario === "closed")
      h.state.monthlyClosing.push({
        businessId: 1,
        fiscalMonthId: 9,
        status: "CLOSED",
      });
    if (scenario === "unsupported") h.state.bankAccount[0].code = "CASH";
    if (scenario === "foreign-category") input.rows[0].categoryId = 201;
    if (scenario === "switched") h.selectActor(2);
    if (scenario === "revoked") h.state.user[0].role = "STAFF";
    if (scenario === "inactive") h.state.bankAccount[0].active = false;
    assert.equal((await h.bank.importStatementRows(input)).ok, false, scenario);
    assert.equal(h.state.bankTransaction.length, 0, scenario);
    assert.equal(h.state.accountOpening.length, 0, scenario);
  }
});
test("malformed amounts, one-sided zero entries and invalid times never become silent zero-money imports", async () => {
  for (const extra of [
    { deposit: "oops", withdraw: 10 },
    { deposit: 10, withdraw: 10 },
    { deposit: 0, withdraw: 0 },
    { deposit: 1.001, withdraw: 0 },
    { deposit: "1,23", withdraw: 0 },
    { deposit: 1, withdraw: 0, time: "25:00" },
    { deposit: 1, withdraw: 0, balance: Infinity },
    { deposit: 1, withdraw: 0, date: "2026-12-32" },
  ]) {
    const h = await bankWorkflowHarness(),
      input = await h.prepared("KTB");
    input.rows = [{ ...input.rows[0], ...extra }];
    assert.equal(
      (await h.bank.importStatementRows(input)).ok,
      false,
      JSON.stringify(extra)
    );
    assert.equal(h.state.bankTransaction.length, 0);
    assert.equal(h.state.accountOpening.length, 0);
  }
});
test("legitimate same-minute equal-amount receipts retain different running balances while exact repeats remain duplicates", async () => {
  const h = await bankWorkflowHarness(),
    input = await h.prepared("KTB");
  const row = {
    ...input.rows[1],
    date: "2026-12-02",
    time: "09:10",
    description: "Two real payments",
    balance: 100100.25,
  };
  input.rows = [row, { ...row, balance: 100200.5 }];
  input.setOpening = false;
  assert.equal(ok(await h.bank.importStatementRows(input)).inserted, 2);
  assert.equal(ok(await h.bank.importStatementRows(input)).inserted, 0);
  assert.equal(h.state.bankTransaction.length, 2);
});
test("an OCR result cannot overwrite a note edited by the owner while the provider request was pending", async () => {
  const h = await bankWorkflowHarness();
  h.state.driveFile.push({
    id: 41,
    businessId: 1,
    fiscalMonthId: 9,
    kind: "BILL",
    driveFileId: "fixture-ocr-original",
    name: "Synthetic receipt.pdf",
    note: null,
    refType: null,
    refId: null,
  });
  h.control.ocrText = "01/12/2026\nยอดชำระ 50.05";
  h.control.afterOcr = () => {
    h.state.driveFile[0].note =
      "Owner correction entered while OCR was pending";
  };
  const result = await h.proof.readEvidence({
    businessId: 1,
    fileId: 41,
    monthId: 9,
  });
  assert.equal(result.ok, false);
  assert.equal(
    h.state.driveFile[0].note,
    "Owner correction entered while OCR was pending"
  );
});
test("an owner note saved between the final OCR read and its write wins the compare-and-save race", async () => {
  const h = await bankWorkflowHarness();
  h.state.driveFile.push({
    id: 43,
    businessId: 1,
    fiscalMonthId: 9,
    kind: "BILL",
    driveFileId: "fixture-ocr-final-race",
    note: null,
  });
  h.control.ocrText = "01/12/2026\nยอดชำระ 50.05";
  const update = h.db.driveFile.updateMany;
  h.db.driveFile.updateMany = async (input: any) => {
    h.state.driveFile[0].note = "Owner final correction";
    return update(input);
  };
  const result = await h.proof.readEvidence({
    businessId: 1,
    fileId: 43,
    monthId: 9,
  });
  assert.equal(result.ok, false);
  assert.equal(h.state.driveFile[0].note, "Owner final correction");
});

test("an existing zero opening is distinct from no opening and cannot cross businesses", async () => {
  const h = await bankWorkflowHarness();
  const absent = ok(await h.bank.parseStatementPdf(h.form("KTB")));
  // The legacy manual-opening form clears zero; an imported statement may
  // legitimately persist an explicit zero opening in the existing table.
  h.state.accountOpening.push({
    id: 9,
    businessId: 1,
    accountId: 10,
    fiscalMonthId: 9,
    amount: 0,
  });
  const zero = ok(await h.bank.parseStatementPdf(h.form("KTB")));
  assert.equal(absent.currentOpeningBalance, null);
  assert.equal(zero.currentOpeningBalance, 0);
  assert.notEqual(zero.openingRevision, absent.openingRevision);
  const input = await h.prepared("KTB");
  h.state.accountOpening[0].businessId = 2;
  assert.equal(
    (await h.bank.importStatementRows(input)).message,
    "bank.errOpeningScope"
  );
  assert.equal(h.state.bankTransaction.length, 0);
  assert.equal(h.state.accountOpening[0].amount, 0);
});
test("switching business or losing access during OCR leaves both shops' originals untouched", async () => {
  for (const change of ["switch", "role"]) {
    const h = await bankWorkflowHarness();
    h.state.driveFile.push({
      id: 42,
      businessId: 1,
      fiscalMonthId: 9,
      kind: "BILL",
      driveFileId: "fixture-ocr",
      note: null,
    });
    h.control.ocrText = "01/12/2026\nยอดชำระ 50.05";
    h.control.afterOcr = () => {
      if (change === "switch") h.selectActor(2);
      else h.actor("alice", "STAFF");
    };
    assert.equal(
      (await h.proof.readEvidence({ businessId: 1, fileId: 42, monthId: 9 }))
        .ok,
      false
    );
    assert.equal(h.state.driveFile[0].note, null);
  }
});

test("two-business end-to-end: statements, original receipt OCR, explicit matching, owner costs and late collections reach P&L once", async () => {
  const h = await bankWorkflowHarness();
  for (const [bid, bank] of [
    [1, "KTB"],
    [2, "BAY"],
  ] as const) {
    h.selectActor(bid);
    ok(await h.bank.importStatementRows(await h.prepared(bank)));
    assert.equal(
      (await h.pl.getDailyPL(9, bid)).totals.netRevenue,
      0,
      "Bank imports are never additional sales"
    );
  }
  // Exercise the real ready FoodStory workbook importer for synthetic business A.
  const { loadModules } = await import("./helpers/modules.mts"),
    { desktopRows, workbook } =
      await import("./fixtures/foodstory/helpers.mts"),
    { parseFoodstoryBuffer } = await import("../lib/foodstory-parser.ts");
  h.selectActor(1);
  const template = desktopRows(),
    rows = Array.from({ length: 148 }, (_, i) => {
      const r = [...template[4]];
      r[0] = `${String(1 + (i % 7)).padStart(2, "0")}/12/2026`;
      r[1] = "14:00:00";
      r[2] = `SYNTHETIC-A-${i}`;
      r[4] = `SYNTHETIC-INV-${i}`;
      for (const at of [6, 7, 9, 10, 11, 13, 14, 15, 16, 17, 19, 20, 35])
        r[at] = 0;
      for (const at of [5, 8, 12, 18]) r[at] = 100.25;
      return r;
    });
  const pos = await loadModules("app/(app)/pos-sales/actions.ts", {
    ...h.deps,
    "@/lib/foodstory-parser": { parseFoodstoryBuffer },
  });
  const fd = () => {
    const f = new FormData();
    f.set("businessId", "1");
    f.set(
      "file",
      new File(
        [new Uint8Array(workbook([...template.slice(0, 4), ...rows]))],
        "Synthetic business A.xlsx"
      )
    );
    return f;
  };
  assert.equal(ok(await pos.importPosBills(fd())).inserted, 148);
  assert.equal(ok(await pos.importPosBills(fd())).inserted, 0);
  const recon = await h.calc.getReconciliation(9, 1),
    cash = recon.find((r: any) => r.posChannel === "CASH");
  assert.equal(Math.round(cash.posAmount * 100), 1483700);
  assert.equal(Math.round(cash.bankAmount * 100), 1483700);
  assert.equal(cash.status, "match");
  assert.equal((await h.pl.getDailyPL(9, 1)).totals.netRevenue, 14837);
  // Business B has no POS. Sales precede the bank collection by a week and
  // cross a calendar month; receipts must settle invoices rather than add sales.
  h.selectActor(2);
  ok(await h.manual(8, 2));
  const sales: any[] = [];
  for (let i = 0; i < 38; i++) {
    const sale = h.sale({
      businessId: 2,
      fiscalMonthId: i < 19 ? 8 : 9,
      saleDate: i < 19 ? "2026-11-30" : "2026-12-01",
      reference: `SYNTHETIC-B-${i}`,
      amount: "150.50",
    });
    ok(await h.actions.createManualSale(sale));
    sales.push(sale);
  }
  const beforeCollections = (await h.pl.getDailyPL(9, 2)).totals.netRevenue;
  assert.equal(beforeCollections, 2859.5);
  const payments = h.state.bankTransaction.filter(
    (r: any) =>
      r.businessId === 2 && r.deposit > 0 && !r.description.includes("funding")
  );
  for (let i = 0; i < payments.length; i++) {
    const input = {
      businessId: 2,
      bankTransactionId: payments[i].id,
      allocations: [
        {
          id: crypto.randomUUID(),
          saleId: sales[i].id,
          amount: "150.50",
          deduction: "0",
          note: "Synthetic later collection",
        },
      ],
    };
    ok(await h.actions.matchSalesReceipts(input));
    ok(await h.actions.matchSalesReceipts(input));
  }
  assert.equal(h.state.revenueReceipt.length, 38);
  assert.equal(
    (await h.pl.getDailyPL(9, 2)).totals.netRevenue,
    beforeCollections
  );
  assert.equal((await h.pl.getDailyPL(8, 2)).totals.netRevenue, 2859.5);
  assert.ok(
    (await h.data.getManualSales(2)).every((s: any) => s.remaining === 0)
  );
  for (const [bid, bank] of [
    [1, "KTB"],
    [2, "BAY"],
  ] as const) {
    h.selectActor(bid);
    const fixture = statementFixture(bank),
      payment = h.state.bankTransaction.find(
        (r: any) => r.businessId === bid && r.withdraw > 0
      ),
      fileId = 1000 + bid * 100;
    h.state.driveFile.push({
      id: fileId,
      businessId: bid,
      fiscalMonthId: 9,
      kind: "BILL",
      driveFileId: `synthetic-original-${bid}`,
      name: `Synthetic receipt ${bid}.pdf`,
      webViewLink: `https://example.com/receipt-${bid}`,
      note: null,
      refType: null,
      refId: null,
    });
    // The owner must actually choose a category; matching/OCR cannot do so.
    payment.categoryId = null;
    h.control.ocrText = `${payment.date.toISOString().slice(0, 10)}\n${payment.date.toISOString().slice(11, 16)}\nจำนวนเงิน ${payment.withdraw.toFixed(2)} บาท\nหมายเหตุ ซื้อวัตถุดิบทดสอบ`;
    const read = ok(
      await h.proof.readEvidence({ businessId: bid, fileId, monthId: 9 })
    );
    assert.equal(read.fields.amount, payment.withdraw);
    const calls = h.control.ocrCalls;
    ok(await h.proof.readEvidence({ businessId: bid, fileId, monthId: 9 }));
    assert.equal(h.control.ocrCalls, calls);
    assert.equal(
      h.state.driveFile.find((f: any) => f.id === fileId).refType,
      null,
      "OCR is not approval"
    );
    ok(
      await h.proof.confirmEvidenceMatch({
        businessId: bid,
        fileId,
        monthId: 9,
        transactionId: payment.id,
      })
    );
    ok(
      await h.proof.saveEvidenceCategory({
        businessId: bid,
        fileId,
        monthId: 9,
        transactionId: payment.id,
        categoryId: bid * 100 + 3,
        expectedCategoryId: null,
        remark: "Fixture ingredients",
      })
    );
    const classified = h.state.bankTransaction.find(
      (row: any) => row.id === payment.id
    );
    assert.equal(classified.categoryId, bid * 100 + 3);
    assert.match(classified.note, /Fixture ingredients/);
    assert.equal(
      (await h.pl.getDailyPL(9, bid)).totals.totalCost,
      0,
      "Matching and bank categories do not create costs"
    );
    const manual = await h.costs.getManualCostData(bid, 9, h.db);
    ok(
      await h.costActions.saveManualCostPlan({
        businessId: bid,
        fiscalMonthId: 9,
        revision: manual.revision,
        items: [
          {
            source: "category",
            name: `Fixture materials ${bid}`,
            group: "raw",
            amount: fixture.withdrawSatang / 100,
          },
        ],
      })
    );
    const target = h.state.fixedCost.find(
      (r: any) => r.businessId === bid && r.fiscalMonthId === 9
    );
    const before = (await h.pl.getDailyPL(9, bid)).totals.netProfit;
    const link = {
      businessId: bid,
      refType: "FIXED_COST",
      refId: String(target.id),
      fiscalMonthId: 9,
      sourceFileId: fileId,
    };
    ok(await h.attachments.attachExistingEvidence(link));
    ok(await h.attachments.attachExistingEvidence(link));
    assert.equal((await h.pl.getDailyPL(9, bid)).totals.netProfit, before);
    assert.equal(
      h.state.driveFile.find((f: any) => f.id === fileId).refType,
      "BANK_TX"
    );
    assert.equal(
      h.state.driveFile.filter(
        (f: any) =>
          f.businessId === bid && f.driveFileId === `synthetic-original-${bid}`
      ).length,
      2
    );
  }
  assert.equal(
    Math.round((await h.pl.getDailyPL(9, 1)).totals.netProfit * 100),
    1043260
  );
  assert.equal(
    Math.round((await h.pl.getDailyPL(9, 2)).totals.netProfit * 100),
    -94210
  );
  assert.equal(
    h.state.posBill.filter((r: any) => r.businessId === 2).length,
    0
  );
  h.selectActor(2);
  const originalState = JSON.stringify(h.state.driveFile, (_key, value) =>
    typeof value === "bigint" ? value.toString() : value
  );
  assert.equal(
    (
      await h.proof.confirmEvidenceMatch({
        businessId: 2,
        fileId: 1100,
        monthId: 9,
        transactionId: h.state.bankTransaction.find(
          (r: any) => r.businessId === 2
        ).id,
      })
    ).ok,
    false
  );
  assert.equal(
    JSON.stringify(h.state.driveFile, (_key, value) =>
      typeof value === "bigint" ? value.toString() : value
    ),
    originalState
  );
});
test("Thai and English POS payment labels reconcile through the same existing channels without changing bill amounts", async () => {
  const { classifyBill } = await import("../lib/pos-channel.ts");
  for (const paymentType of ["Cash", "เงินสด", "เงิน\u200bสด"]) {
    assert.equal(classifyBill({ paymentType, channel: "หน้าร้าน" }), "CASH");
  }
  for (const paymentType of [
    "Bank Transfer",
    "PromptPay",
    "พร้อมเพย์",
    "โอนเงิน",
    "บัตรเครดิต",
    "บัตรเดบิต",
    "โอน",
  ]) {
    assert.equal(
      classifyBill({ paymentType, channel: "หน้าร้าน" }),
      "EDC_PROMPTPAY"
    );
  }
  assert.equal(
    classifyBill({ paymentType: "เงินสด", channel: "แกร็บ" }),
    "GRAB"
  );
  assert.equal(
    classifyBill({ paymentType: "Cash", channel: "ไลน์แมน" }),
    "LINEMAN"
  );
  assert.equal(
    classifyBill({ paymentType: "unknown custom label", channel: "หน้าร้าน" }),
    null
  );
});
