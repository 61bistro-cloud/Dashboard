import assert from "node:assert/strict";
import { test } from "node:test";
import * as crypto from "node:crypto";
import * as flexible from "../lib/flexible-costs.ts";
import * as payroll from "../lib/payroll-revision.ts";
import { financeHarness } from "./helpers/finance-db.mts";
import { loadModules } from "./helpers/modules.mts";
import {
  desktopRows,
  workbook,
  arrayBuffer,
} from "./fixtures/foodstory/helpers.mts";
import { parseFoodstoryBuffer } from "../lib/foodstory-parser.ts";
import { costEvidenceRows } from "../lib/cost-evidence.ts";
const ok = (r: any) => {
  assert.equal(r.ok, true, r.message);
  return r;
};

test("seven-day isolated workflow: real workbook import, monthly costs and proof, later payments and unchanged reports for two businesses", async () => {
  const h = await financeHarness();
  for (const name of [
    "posImportBatch",
    "fixedCostCategory",
    "fixedCost",
    "supplierPurchase",
    "driveFile",
  ]) {
    const create = h.db[name].create;
    h.db[name].create = ({ data }: any) =>
      create({
        data: {
          id: Math.max(0, ...h.state[name].map((r: any) => r.id)) + 1,
          ...data,
        },
      });
  }
  const deps = {
    ...h.moduleDeps,
    "./cost-plan": h.moduleDeps["@/lib/cost-plan"],
    "./payroll-revision": payroll,
    "./flexible-costs": flexible,
    "@/lib/foodstory-parser": { parseFoodstoryBuffer },
  };
  const costs = await loadModules("lib/manual-cost-data.ts", deps);
  const costActions = await loadModules(
    "app/(app)/cost-setup/manual-actions.ts",
    { ...deps, "@/lib/manual-cost-data": costs }
  );
  const imports = await loadModules("app/(app)/pos-sales/actions.ts", deps);
  const attachments = await loadModules("app/(app)/attachments/actions.ts", {
    ...deps,
    "@/lib/google": {
      uploadEvidence: async () => {
        throw Error(
          "Dry run uses an existing synthetic original, never Google"
        );
      },
    },
  });
  const template = desktopRows(),
    header = template[3] as string[];
  const rows = Array.from({ length: 7 }, (_, i) => {
    const row = [...template[4]];
    row[0] = `${String(i + 1).padStart(2, "0")}/10/2026`;
    row[1] = "12:00:00";
    row[2] = `DRY-POS-${i + 1}`;
    row[4] = `DRY-INV-${i + 1}`;
    for (const at of [6, 7, 9, 10, 11, 13, 14, 15, 16, 17, 19, 20]) row[at] = 0;
    for (const at of [5, 8, 12, 18]) row[at] = 1000 + i * 100;
    return row;
  });
  const bytes = workbook([...template.slice(0, 4), ...rows]),
    parsed = await parseFoodstoryBuffer(arrayBuffer(bytes));
  assert.equal(parsed.rows.length, 7);
  assert.equal(parsed.errors.length, 0);
  function form() {
    const f = new FormData();
    f.set("businessId", "1");
    f.set(
      "file",
      new File([new Uint8Array(bytes)], "Synthetic seven days.xlsx")
    );
    return f;
  }
  assert.equal(ok(await imports.importPosBills(form())).inserted, 7);
  assert.equal(ok(await imports.importPosBills(form())).inserted, 0);
  assert.equal(h.state.posBill.length, 7);
  const expected = parsed.rows.reduce((n, r) => n + r.netAmount, 0);
  assert.equal((await h.pl.getDailyPL(7, 1)).totals.netRevenue, expected);
  for (const bid of [1, 2]) {
    h.selectBusiness(bid);
    h.actor(bid === 1 ? "alice" : "bob");
    h.context.actor = bid === 1 ? "alice" : "bob";
    if (bid === 2) {
      ok(await h.manual(7, 2));
      for (let day = 1; day <= 7; day++)
        ok(
          await h.actions.createManualSale(
            h.sale({
              businessId: 2,
              fiscalMonthId: 7,
              saleDate: `2026-10-${String(day).padStart(2, "0")}`,
              reference: `DRY-MANUAL-${day}`,
              amount: String(200 + day * 10),
            })
          )
        );
    }
    const before = await costs.getManualCostData(bid, 7, h.db);
    const saved = ok(
      await costActions.saveManualCostPlan({
        businessId: bid,
        fiscalMonthId: 7,
        revision: before.revision,
        items: [
          {
            source: "category",
            name: `Fixture materials ${bid}`,
            group: "raw",
            amount: bid * 700,
          },
          {
            source: "category",
            name: `Fixture rent ${bid}`,
            group: "occupancy",
            amount: bid * 3100,
          },
        ],
      })
    );
    assert.equal(saved.items.length, 2);
    const current = await costs.getManualCostData(bid, 7, h.db),
      map = costEvidenceRows(
        current.items,
        current.purchases,
        current.costs,
        []
      ),
      target = Object.values(map)[0];
    const source = await h.db.driveFile.create({
      data: {
        businessId: bid,
        fiscalMonthId: 7,
        kind: "BILL",
        refType: null,
        refId: null,
        driveFileId: `dry-original-${bid}`,
        webViewLink: `https://example.com/proof-${bid}`,
        name: `Synthetic proof ${bid}.pdf`,
      },
    });
    const plBefore = await h.pl.getDailyPL(7, bid);
    ok(
      await attachments.attachExistingEvidence({
        businessId: bid,
        refType: target.refType,
        refId: target.refId,
        fiscalMonthId: 7,
        sourceFileId: source.id,
      })
    );
    assert.equal(
      (await h.pl.getDailyPL(7, bid)).totals.netProfit,
      plBefore.totals.netProfit
    );
    assert.equal(
      h.state.driveFile.find((f: any) => f.id === source.id).refType,
      null
    );
    const plan = ok(
      await h.financeActions.saveFinancialPlan(
        h.plan({ businessId: bid, allowHistorical: true })
      )
    );
    assert.ok(plan.value);
    const financialBefore = (await h.pl.getDailyPL(7, bid)).totals.netProfit;
    ok(await h.financeActions.saveCashReview(h.cash({ businessId: bid })));
    assert.equal(
      (await h.pl.getDailyPL(7, bid)).totals.netProfit,
      financialBefore
    );
  }
  h.selectBusiness(2);
  h.actor("bob");
  h.context.actor = "bob";
  const sales = await h.data.getManualSales(2, 7),
    sale = sales[0];
  h.bank(20, sale.amount, {
    businessId: 2,
    fiscalMonthId: 8,
    accountId: 20,
    date: new Date("2026-11-04T00:00:00Z"),
  });
  const beforePayment = await h.pl.getDailyPL(7, 2);
  const allocation = {
    id: crypto.randomUUID(),
    saleId: sale.id,
    amount: String(sale.amount),
    deduction: "0",
    note: "",
  };
  ok(
    await h.actions.matchSalesReceipts({
      businessId: 2,
      bankTransactionId: 20,
      allocations: [allocation],
    })
  );
  ok(
    await h.actions.matchSalesReceipts({
      businessId: 2,
      bankTransactionId: 20,
      allocations: [allocation],
    })
  );
  assert.equal(h.state.revenueReceipt.length, 1);
  assert.equal(
    (await h.data.getManualSales(2, 7)).find((r: any) => r.id === sale.id)
      .remaining,
    0
  );
  assert.equal(
    (await h.pl.getDailyPL(7, 2)).totals.netRevenue,
    beforePayment.totals.netRevenue
  );
  assert.equal((await h.pl.getDailyPL(8, 2)).totals.netRevenue, 0);
  assert.equal((await h.pl.getDailyPL(7, 1)).totals.netRevenue, expected);
  assert.equal(h.state.posBill.length, 7);
  assert.equal(h.state.financialPlanVersion.length, 2);
  assert.equal(h.state.cashPositionReview.length, 2);
  assert.notEqual(
    (await h.pl.getDailyPL(7, 1)).totals.netProfit,
    beforePayment.totals.netProfit
  );
  assert.equal(
    h.state.manualSale.filter((s: any) => s.businessId === 1).length,
    0
  );
});
