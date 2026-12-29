import assert from "node:assert/strict";
import { test } from "node:test";
import { revenueHarness, uuid } from "./helpers/revenue-db.mts";
import {
  satang,
  splitSaleAmount,
  saleBalance,
  receiptSchema,
} from "../lib/revenue.ts";
const plain = (v: unknown) =>
  JSON.parse(
    JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x))
  );
const payment = (saleId: string, amount = "10000", extra: any = {}) => ({
  businessId: 1,
  id: uuid(),
  saleId,
  amount,
  deduction: "0",
  receivedDate: "2026-11-04",
  method: "TRANSFER",
  note: "",
  ...extra,
});
const allocation = (saleId: string, amount = "10000", extra: any = {}) => ({
  id: uuid(),
  saleId,
  amount,
  deduction: "0",
  note: "",
  ...extra,
});
function ok(result: any) {
  assert.equal(result.ok, true, result.message);
  return result.value;
}
function failed(result: any, message: string) {
  assert.equal(result.ok, false);
  assert.equal(result.message, message);
}

test("integer satang validates precision, dates and VAT without float drift", () => {
  assert.equal(satang("1,234.50"), 123450n);
  assert.equal(satang(0.1) + satang(0.2), 30n);
  for (const bad of [
    "1e3",
    "-1",
    "1.001",
    "NaN",
    "Infinity",
    "1,23",
    "0x10",
    "",
  ])
    assert.throws(() => satang(bad));
  assert.deepEqual(splitSaleAmount(107000n, true), {
    netSatang: 100000n,
    vatSatang: 7000n,
    totalSatang: 107000n,
  });
  assert.equal(
    receiptSchema.safeParse(
      payment(uuid(), "1", { receivedDate: "2026-02-30" })
    ).success,
    false
  );
});

test("POS is the unchanged default; effective-month rules cannot hide existing sales or closed months", async () => {
  const h = await revenueHarness();
  h.state.posBill.push({
    businessId: 1,
    id: "POS-1",
    businessDate: "2026-05-01",
    netAmount: 500,
    grossAmount: 535,
    vatAmount: 35,
    totalDiscount: 0,
  });
  const before = plain(h.state.posBill);
  const year = await h.pl.getYearlyPL(2569, 1);
  assert.equal(year.total.netRevenue, 500);
  ok(await h.manual(7));
  assert.deepEqual(plain(h.state.posBill), before);
  assert.equal((await h.pl.getYearlyPL(2569, 1)).total.netRevenue, 500);
  failed(await h.manual(1), "revenue.errExistingPos");
  h.state.monthlyClosing.push({
    businessId: 1,
    fiscalMonthId: 8,
    status: "CLOSED",
  });
  failed(await h.manual(8), "revenue.errClosed");
});

test("sale in October with November installments stays October revenue and becomes fully paid once", async () => {
  const h = await revenueHarness();
  ok(await h.manual());
  const sale = h.sale();
  ok(await h.actions.createManualSale(sale));
  h.bank(1, 6000);
  h.bank(2, 4000, { date: new Date("2026-11-11T00:00:00Z") });
  const originalBanks = plain(h.state.bankTransaction);
  ok(
    await h.actions.matchSalesReceipts({
      businessId: 1,
      bankTransactionId: 1,
      allocations: [allocation(sale.id, "6000")],
    })
  );
  assert.equal((await h.data.getManualSales(1, 7))[0].remaining, 4000);
  ok(
    await h.actions.matchSalesReceipts({
      businessId: 1,
      bankTransactionId: 2,
      allocations: [allocation(sale.id, "4000")],
    })
  );
  const row = (await h.data.getManualSales(1, 7))[0];
  assert.equal(row.remaining, 0);
  assert.equal(row.received, 10000);
  assert.equal(row.status, "PAID");
  const year = await h.pl.getYearlyPL(2569, 1);
  assert.equal(year.months[6].netRevenue, 10000);
  assert.equal(year.months[7].netRevenue, 0);
  assert.equal(year.total.netRevenue, 10000);
  const daily = await h.pl.getDailyPL(7, 1);
  assert.equal(
    daily.days.find((d: any) => d.date === "2026-10-28").netSales,
    10000
  );
  assert.deepEqual(plain(h.state.bankTransaction), originalBanks);
});

test("one transfer can settle several invoices; an over-limit later allocation rolls back every earlier write", async () => {
  const h = await revenueHarness();
  ok(await h.manual());
  const a = h.sale({ amount: "6000" }),
    b = h.sale({ amount: "4000", reference: "INV-2" });
  ok(await h.actions.createManualSale(a));
  ok(await h.actions.createManualSale(b));
  h.bank(1, 10000);
  const before = plain(h.state);
  failed(
    await h.actions.matchSalesReceipts({
      businessId: 1,
      bankTransactionId: 1,
      allocations: [
        allocation(a.id, "6000"),
        allocation(b.id, "4000", { deduction: "1" }),
      ],
    }),
    "revenue.errOverpayment"
  );
  assert.deepEqual(plain(h.state), before);
  ok(
    await h.actions.matchSalesReceipts({
      businessId: 1,
      bankTransactionId: 1,
      allocations: [allocation(a.id, "6000"), allocation(b.id, "4000")],
    })
  );
  assert.equal(h.state.revenueReceipt.length, 2);
  assert.equal(
    (
      await h.actions.salesReceiptCandidates({
        businessId: 1,
        bankTransactionId: 1,
      })
    ).value.bank.available,
    0
  );
});

test("an already recorded cash receipt links to a later bank deposit without new revenue or money", async () => {
  const h = await revenueHarness();
  ok(await h.manual());
  const sale = h.sale({
    channel: "CASH",
    initialReceipt: {
      id: uuid(),
      amount: "10000",
      deduction: "0",
      receivedDate: "2026-10-28",
      method: "CASH",
      note: "",
    },
  });
  ok(await h.actions.createManualSale(sale));
  h.bank(1, 10000, { category: { kind: "TRANSFER" } });
  const receipt = h.state.revenueReceipt[0];
  const data = {
    businessId: 1,
    bankTransactionId: 1,
    allocations: [
      allocation(sale.id, "10000", {
        existingReceiptId: receipt.id,
        revision: receipt.revision,
      }),
    ],
  };
  h.state.monthlyClosing.push({
    businessId: 1,
    fiscalMonthId: 7,
    status: "CLOSED",
  });
  ok(await h.actions.matchSalesReceipts(data));
  ok(await h.actions.matchSalesReceipts(data));
  assert.equal(h.state.revenueReceipt.length, 1);
  assert.equal((await h.data.getManualSales(1, 7))[0].received, 10000);
  ok(
    await h.actions.unmatchSalesReceipt({
      businessId: 1,
      id: receipt.id,
      revision: h.state.revenueReceipt[0].revision,
      password: "test-approval",
    })
  );
  assert.equal(h.state.revenueReceipt[0].voidedAt, null);
  assert.equal(h.state.revenueReceipt[0].bankTransactionId, null);
  assert.equal((await h.data.getManualSales(1, 7))[0].remaining, 0);
});

test("VAT and withheld fees settle gross receivables while net revenue and owner-entered costs remain independent", async () => {
  const h = await revenueHarness();
  ok(await h.manual());
  const sale = h.sale({ amount: "1070", vatIncluded: true });
  ok(await h.actions.createManualSale(sale));
  h.bank(1, 900);
  ok(
    await h.actions.receiveManualSale(
      payment(sale.id, "900", { deduction: "170", bankTransactionId: 1 })
    )
  );
  const row = (await h.data.getManualSales(1, 7))[0];
  assert.equal(row.net, 1000);
  assert.equal(row.vat, 70);
  assert.equal(row.amount, 1070);
  assert.equal(row.remaining, 0);
  assert.equal(row.received, 900);
  assert.equal(row.deduction, 170);
  const year = await h.pl.getYearlyPL(2569, 1);
  assert.equal(year.total.netRevenue, 1000);
  assert.equal(year.total.totalCost, 0);
  assert.equal(h.state.fixedCost.length, 0);
});

test("create and receipt requests are idempotent, and stale edits cannot overwrite newer payments", async () => {
  const h = await revenueHarness();
  ok(await h.manual());
  const sale = h.sale();
  ok(await h.actions.createManualSale(sale));
  ok(await h.actions.createManualSale(sale));
  assert.equal(h.state.manualSale.length, 1);
  failed(
    await h.actions.createManualSale({ ...sale, amount: "999" }),
    "revenue.errStale"
  );
  const receipt = payment(sale.id, "3000");
  ok(await h.actions.receiveManualSale(receipt));
  ok(await h.actions.receiveManualSale(receipt));
  assert.equal(h.state.revenueReceipt.length, 1);
  failed(
    await h.actions.editManualSale({ ...sale, revision: 1 }),
    "revenue.errStale"
  );
  failed(
    await h.actions.editManualSale({ ...sale, revision: 2, amount: "9000" }),
    "revenue.errHasPayments"
  );
  assert.equal(h.state.manualSale[0].totalSatang, 1000000n);
});

test("concurrent applications cannot reuse a bank credit or overpay an invoice", async () => {
  const h = await revenueHarness();
  ok(await h.manual());
  const a = h.sale(),
    b = h.sale({ reference: "INV-2" });
  ok(await h.actions.createManualSale(a));
  ok(await h.actions.createManualSale(b));
  h.bank();
  const result = await Promise.all(
    [a, b].map((sale) =>
      h.actions.matchSalesReceipts({
        businessId: 1,
        bankTransactionId: 1,
        allocations: [allocation(sale.id)],
      })
    )
  );
  assert.equal(result.filter((r) => r.ok).length, 1);
  assert.equal(h.state.revenueReceipt.length, 1);
  assert.equal(h.state.revenueReceipt[0].amountSatang, 1000000n);
});

test("source choices, sales, receipts and bank matches reject foreign businesses and revoked roles", async () => {
  const h = await revenueHarness();
  ok(await h.manual());
  const sale = h.sale();
  ok(await h.actions.createManualSale(sale));
  h.bank(20, 10000, { businessId: 2 });
  const before = plain(h.state);
  failed(
    await h.actions.receiveManualSale(
      payment(sale.id, "1000", { businessId: 2 })
    ),
    "revenue.errBusiness"
  );
  failed(
    await h.actions.receiveManualSale(
      payment(sale.id, "1000", { bankTransactionId: 20 })
    ),
    "revenue.errBank"
  );
  h.actor("bob");
  failed(await h.actions.createManualSale(h.sale()), "revenue.errAccess");
  h.actor("alice");
  h.state.user[0].role = "STAFF";
  failed(
    await h.actions.receiveManualSale(payment(sale.id)),
    "revenue.errAccess"
  );
  assert.equal(h.state.revenueReceipt.length, 0);
  h.state.user[0].role = "OWNER";
  assert.deepEqual(plain(h.state), before);
  h.logout();
  failed(await h.actions.createManualSale(h.sale()), "revenue.errAccess");
});

test("closed sale months accept later payments but reject revenue edits; closed receipt months remain locked", async () => {
  const h = await revenueHarness();
  ok(await h.manual());
  const sale = h.sale();
  ok(await h.actions.createManualSale(sale));
  h.state.monthlyClosing.push({
    businessId: 1,
    fiscalMonthId: 7,
    status: "CLOSED",
  });
  ok(await h.actions.receiveManualSale(payment(sale.id, "2000")));
  failed(
    await h.actions.editManualSale({ ...sale, revision: 2, note: "edit" }),
    "revenue.errClosed"
  );
  h.state.monthlyClosing.push({
    businessId: 1,
    fiscalMonthId: 8,
    status: "CLOSED",
  });
  h.bank();
  const candidate = await h.actions.salesReceiptCandidates({
    businessId: 1,
    bankTransactionId: 1,
  });
  ok(candidate);
  assert.equal(candidate.value.closed, true);
  failed(
    await h.actions.receiveManualSale(payment(sale.id, "1000")),
    "revenue.errClosed"
  );
});

test("cancel and unmatch require the approval password and preserve sale/receipt provenance", async () => {
  const h = await revenueHarness();
  ok(await h.manual());
  const sale = h.sale();
  ok(await h.actions.createManualSale(sale));
  h.bank();
  ok(
    await h.actions.receiveManualSale(
      payment(sale.id, "3000", { bankTransactionId: 1 })
    )
  );
  let receipt = h.state.revenueReceipt[0];
  failed(
    await h.actions.unmatchSalesReceipt({
      businessId: 1,
      id: receipt.id,
      revision: receipt.revision,
      password: "wrong",
    }),
    "revenue.errPassword"
  );
  ok(
    await h.actions.unmatchSalesReceipt({
      businessId: 1,
      id: receipt.id,
      revision: receipt.revision,
      password: "test-approval",
    })
  );
  assert.ok(h.state.revenueReceipt[0].voidedAt);
  assert.equal((await h.data.getManualSales(1, 7))[0].remaining, 10000);
  assert.equal((await h.pl.getYearlyPL(2569, 1)).total.netRevenue, 10000);
  ok(
    await h.actions.voidManualSale({
      businessId: 1,
      id: sale.id,
      revision: h.state.manualSale[0].revision,
      password: "test-approval",
    })
  );
  assert.equal(h.state.manualSale.length, 1);
  assert.equal((await h.pl.getYearlyPL(2569, 1)).total.netRevenue, 0);
});

test("statement-derived sales need explicit confirmation, reject funding/transfers and keep original bank rows intact", async () => {
  const h = await revenueHarness();
  ok(await h.manual());
  h.bank(1, 10000, {
    date: new Date("2026-10-28T00:00Z"),
    fiscalMonthId: 7,
    category: { kind: "TRANSFER" },
  });
  const sale = h.sale({
    initialReceipt: {
      id: uuid(),
      amount: "10000",
      deduction: "0",
      receivedDate: "2026-10-28",
      method: "TRANSFER",
      bankTransactionId: 1,
      note: "",
    },
  });
  failed(await h.actions.createManualSale(sale), "revenue.errConfirmBank");
  failed(
    await h.actions.createManualSale({ ...sale, confirmedBankSale: true }),
    "revenue.errTransfer"
  );
  assert.equal(h.state.manualSale.length, 0);
  h.state.bankTransaction[0].category.kind = "INCOME";
  const before = plain(h.state.bankTransaction);
  ok(await h.actions.createManualSale({ ...sale, confirmedBankSale: true }));
  assert.deepEqual(plain(h.state.bankTransaction), before);
  assert.equal((await h.pl.getYearlyPL(2569, 1)).total.netRevenue, 10000);
});

test("bank removal voids bank-origin receipts but retains independent cash payments and sales", async () => {
  const h = await revenueHarness();
  ok(await h.manual());
  const bankSale = h.sale(),
    cashSale = h.sale({
      reference: "CASH",
      initialReceipt: {
        id: uuid(),
        amount: "10000",
        deduction: "0",
        receivedDate: "2026-10-28",
        method: "CASH",
        note: "",
      },
    });
  ok(await h.actions.createManualSale(bankSale));
  ok(await h.actions.createManualSale(cashSale));
  h.bank(1, 20000);
  ok(
    await h.actions.receiveManualSale(
      payment(bankSale.id, "10000", { bankTransactionId: 1 })
    )
  );
  const cash = h.state.revenueReceipt.find(
    (r: any) => r.saleId === cashSale.id
  );
  ok(
    await h.actions.matchSalesReceipts({
      businessId: 1,
      bankTransactionId: 1,
      allocations: [
        allocation(cashSale.id, "10000", {
          existingReceiptId: cash.id,
          revision: cash.revision,
        }),
      ],
    })
  );
  await h.deletion.detachBankRevenue(h.db, 1, [1]);
  const sales = await h.data.getManualSales(1, 7);
  assert.equal(sales.find((s: any) => s.id === bankSale.id).remaining, 10000);
  assert.equal(sales.find((s: any) => s.id === cashSale.id).remaining, 0);
  assert.equal(sales.length, 2);
  assert.equal(
    h.state.revenueReceipt.filter((r: any) => r.bankTransactionId).length,
    0
  );
});

test("unpaid sales can be corrected across open months; old invoice amounts are removed only from their previous sale date", async () => {
  const h = await revenueHarness();
  ok(await h.manual());
  const sale = h.sale();
  ok(await h.actions.createManualSale(sale));
  ok(
    await h.actions.editManualSale({
      ...sale,
      revision: 1,
      saleDate: "2026-11-01",
      fiscalMonthId: 8,
      amount: "12000",
    })
  );
  const year = await h.pl.getYearlyPL(2569, 1);
  assert.equal(year.months[6].netRevenue, 0);
  assert.equal(year.months[7].netRevenue, 12000);
  assert.equal(h.state.manualSale.length, 1);
});

test("staff retains read access and cannot create sales, change sources or mutate receipts", async () => {
  const h = await revenueHarness();
  ok(await h.manual());
  h.actor("staff", "STAFF");
  const sale = h.sale({
    amount: "100",
    initialReceipt: {
      id: uuid(),
      amount: "100",
      deduction: "0",
      receivedDate: "2026-10-28",
      method: "CASH",
      note: "",
    },
  });
  failed(await h.actions.createManualSale(sale), "revenue.errAccess");
  failed(await h.manual(8), "revenue.errAccess");
  failed(
    await h.actions.receiveManualSale(payment(sale.id, "1")),
    "revenue.errAccess"
  );
  h.bank();
  failed(
    await h.actions.salesReceiptCandidates({
      businessId: 1,
      bankTransactionId: 1,
    }),
    "revenue.errAccess"
  );
  failed(
    await h.actions.createManualSale(
      h.sale({
        initialReceipt: {
          id: uuid(),
          amount: "10000",
          deduction: "0",
          receivedDate: "2026-11-04",
          method: "TRANSFER",
          bankTransactionId: 1,
          note: "",
        },
      })
    ),
    "revenue.errAccess"
  );
});

test("small installment arithmetic remains exact and never permits a fourth cent beyond the balance", async () => {
  const h = await revenueHarness();
  ok(await h.manual());
  const sale = h.sale({ amount: "0.30" });
  ok(await h.actions.createManualSale(sale));
  h.bank(1, 0.3);
  ok(
    await h.actions.receiveManualSale(
      payment(sale.id, "0.10", { bankTransactionId: 1 })
    )
  );
  ok(
    await h.actions.receiveManualSale(
      payment(sale.id, "0.20", { bankTransactionId: 1 })
    )
  );
  failed(
    await h.actions.receiveManualSale(
      payment(sale.id, "0.01", { bankTransactionId: 1 })
    ),
    "revenue.errOverpayment"
  );
  assert.equal((await h.data.getManualSales(1, 7))[0].remaining, 0);
  assert.equal(
    h.state.revenueReceipt.reduce(
      (s: bigint, r: any) => s + r.amountSatang,
      0n
    ),
    30n
  );
});

test("invalid dates, future records and stale source revisions cannot mutate existing books", async () => {
  const h = await revenueHarness();
  const revision = h.data.revenueRevision([]);
  ok(await h.manual());
  const before = plain(h.state);
  failed(
    await h.actions.setRevenueSource({
      businessId: 1,
      fiscalMonthId: 8,
      source: "POS",
      revision,
    }),
    "revenue.errStale"
  );
  failed(
    await h.actions.createManualSale(h.sale({ saleDate: "2026-10-32" })),
    "revenue.errInput"
  );
  failed(
    await h.actions.createManualSale(
      h.sale({ saleDate: "2027-01-01", fiscalMonthId: 10 })
    ),
    "revenue.errFuture"
  );
  failed(
    await h.actions.createManualSale(h.sale({ fiscalMonthId: 8 })),
    "revenue.errMonth"
  );
  failed(
    await h.actions.createManualSale(h.sale({ amount: "1e5" })),
    "revenue.errInput"
  );
  assert.deepEqual(plain(h.state), before);
});

test("separate tabs cannot create the same active invoice reference twice", async () => {
  const h = await revenueHarness();
  ok(await h.manual());
  const a = h.sale(),
    b = h.sale();
  ok(await h.actions.createManualSale(a));
  failed(await h.actions.createManualSale(b), "revenue.errReference");
  assert.equal(h.state.manualSale.length, 1);
});

test("late statement credits keep their printed date and fiscal month instead of shifting to the next month", async () => {
  const h = await revenueHarness();
  ok(await h.manual());
  const sale = h.sale();
  ok(await h.actions.createManualSale(sale));
  h.bank(1, 10000, {
    fiscalMonthId: 7,
    date: new Date("2026-10-31T23:55:00Z"),
  });
  h.state.monthlyClosing.push({
    businessId: 1,
    fiscalMonthId: 8,
    status: "CLOSED",
  });
  ok(
    await h.actions.matchSalesReceipts({
      businessId: 1,
      bankTransactionId: 1,
      allocations: [allocation(sale.id)],
    })
  );
  assert.equal(h.state.revenueReceipt[0].receivedDate, "2026-10-31");
  assert.equal((await h.pl.getYearlyPL(2569, 1)).months[7].netRevenue, 0);
});

test("a stale POS upload cannot add hidden bills to a month now using manual sales", async () => {
  const h = await revenueHarness();
  ok(await h.manual());
  const { loadModules } = await import("./helpers/modules.mts");
  const mod = await loadModules("app/(app)/pos-sales/actions.ts", {
    ...h.moduleDeps,
    "node:stream": await import("node:stream"),
    exceljs: { default: (await import("exceljs")).default },
    "@/auth": { auth: async () => ({ user: { id: "alice", role: "OWNER" } }) },
    "@/lib/business": { requireBusiness: async () => ({ id: 1 }) },
    "@/lib/prisma": { prisma: h.db },
    "@/lib/revenue-data": h.data,
    "@/lib/revenue": await import("../lib/revenue.ts"),
    "@/lib/foodstory-parser": {
      parseFoodstoryBuffer: async () => ({
        rows: [{ id: "POS-NEW", businessDate: "2026-10-28" }],
        errors: [],
        totalDataRows: 1,
      }),
    },
    "next/cache": { revalidatePath: () => {} },
  });
  const form = new FormData();
  form.set("businessId", "1");
  form.set("file", new File(["isolated test"], "sales.xlsx"));
  const result = await mod.importPosBills(form);
  assert.equal(result.ok, false);
  assert.match(result.message, /บันทึกยอดขายเอง/);
  assert.equal(h.state.posBill.length, 0);
});
