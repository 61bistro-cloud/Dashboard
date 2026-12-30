import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import * as crypto from "node:crypto";
import * as health from "../lib/financial-health.ts";
import * as revenue from "../lib/revenue.ts";
import * as calendar from "../lib/calendar.ts";
import { createUi } from "../lib/i18n/core.ts";
import { loadModules } from "./helpers/modules.mts";
import { revenueHarness } from "./helpers/revenue-db.mts";
import * as icons from "lucide-react";

async function harness() {
  const h = await revenueHarness(),
    calls: any[] = [];
  h.state.supplier.push(
    {
      id: 1,
      businessId: 1,
      category: "FOOD",
      name: "Fixture ingredients",
      active: true,
    },
    {
      id: 2,
      businessId: 2,
      category: "FOOD",
      name: "Other fixture",
      active: true,
    }
  );
  h.state.supplierPurchase.push(
    { id: 1, businessId: 1, supplierId: 1, fiscalMonthId: 10, amount: 3100 },
    { id: 2, businessId: 2, supplierId: 2, fiscalMonthId: 10, amount: 310 }
  );
  h.state.employeePayroll.push({
    businessId: 1,
    fiscalMonthId: 10,
    employeeId: 1,
    amount: 6200,
  });
  const bill = (id: string, bid: number, date: string, net: number) => ({
    id,
    businessId: bid,
    businessDate: date,
    netAmount: net,
    grossAmount: net,
    vatAmount: 0,
    totalDiscount: 0,
  });
  h.state.posBill.push(
    bill("a-1", 1, "2027-01-01", 800),
    bill("a-2", 1, "2027-01-02", 1000),
    bill("b-1", 2, "2027-01-02", 500)
  );
  h.state.driveFile.push(
    ...[1, 2].map((id) => ({
      id,
      businessId: 1,
      fiscalMonthId: 10,
      driveFileId: `proof-${id}`,
      kind: "BILL",
      refType: null,
      refId: null,
    }))
  );
  const plan = health.financialPlanSchema.parse({
    schemaVersion: 1,
    businessType: "OTHER",
    mode: "PERCENT",
    fixed: [
      {
        id: crypto.randomUUID(),
        name: "Fixture rent",
        group: "occupancy",
        amount: "30000",
      },
    ],
    rates: [
      {
        id: crypto.randomUUID(),
        name: "Fixture materials",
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
  const flags = { cash: "unknown", missingPlan: false };
  const deps: any = {
    ...h.moduleDeps,
    "@/lib/pl-calc": h.pl,
    "@/lib/revenue": revenue,
    "@/lib/calendar": calendar,
    "@/lib/financial-health": health,
    "@/lib/financial-data": {
      legacyFinancialSatang: (value: number) => {
        const n = Math.round(value * 100);
        if (!Number.isSafeInteger(n) || Math.abs(n - value * 100) > 0.0001)
          throw Error("finance.errStored");
        return BigInt(n);
      },
    },
    "@/lib/financial-overview": {
      getFinancialOverview: async (
        bid: number,
        month: any,
        _db: any,
        now: Date
      ) => {
        calls.push({
          kind: "financial",
          bid,
          month: month.id,
          now: now.toISOString(),
        });
        const days = await h.data.getRevenueDays(
          bid,
          calendar.calendarMonthBounds(month).start,
          calendar.calendarMonthBounds(month).end,
          h.db
        );
        const targets = health.calculateFinancialTargets(
          plan,
          month,
          days.rows.map((r: any) => ({
            date: r.date,
            netSatang: BigInt(Math.round(r.net * 100)),
          })),
          now,
          health.salesBusinessDate("POS", now)
        );
        const review = health.cashReviewSchema.parse({
          schemaVersion: 1,
          accounts: [],
          physicalCash: flags.cash === "zero" ? "0" : "1000",
          obligations: [],
          taxReserve: flags.cash === "zero" ? "0" : "100",
          workingBuffer: flags.cash === "zero" ? "0" : "100",
          assetsComplete: true,
          liabilitiesComplete: true,
          statementCoverageChecked: true,
        });
        return {
          available: true,
          plan: flags.missingPlan ? null : plan,
          targets: flags.missingPlan ? null : targets,
          planStatus: flags.missingPlan ? "missing" : "ready",
          cash:
            flags.cash === "unknown"
              ? { status: "unavailable", reason: "missing" }
              : {
                  status: "ready",
                  asOfDate: revenue.bankDate(now),
                  amount: health.calculateReviewedCash(review, []),
                },
          requiredCashAsOfDate: revenue.bankDate(now),
        };
      },
    },
  };
  const mod = await loadModules("lib/workflow-overview.ts", deps);
  async function get(
    bid = 1,
    query: any = { month: "10", view: "today", date: "2027-01-02" },
    role = "OWNER",
    now = new Date("2027-01-02T08:00:00Z")
  ) {
    return mod.getWorkflowOverview(bid, role, h.state.fiscalMonth, query, now);
  }
  async function html(data: any, locale: "th" | "en" = "th", owner = true) {
    const ui = createUi(locale);
    const view = await loadModules("components/workflow-overview.tsx", {
      ...deps,
      "lucide-react": icons,
      "@/lib/fiscal": await import("../lib/fiscal.ts"),
      "@/lib/i18n/server": { getUi: async () => ({ ui, uiLocale: locale }) },
      "next/link": {
        default: ({ children, ...p }: any) => createElement("a", p, children),
      },
      "@/app/(app)/cost-setup/_components/month-picker": {
        MonthPicker: () => createElement("div", null, "Month picker"),
      },
    });
    return renderToStaticMarkup(
      await view.WorkflowOverviewView({
        businessName: "ร้านตัวอย่าง A",
        data,
        months: h.state.fiscalMonth,
        owner,
      })
    );
  }
  return { ...h, mod, get, html, plan, calls, flags, bill };
}
test("the owner trial guide follows the active sales source and retains separate sales/cash periods without writes", async () => {
  const h = await harness(),
    data = await h.get();
  data.cashMonthId = 9;
  for (const source of ["POS", "MANUAL"]) {
    data.source = source;
    for (const locale of ["th", "en"] as const) {
      const html = await h.html(data, locale),
        ui = createUi(locale);
      assert.match(html, /data-testid="owner-trial-guide"/);
      assert.ok(html.includes(ui("trial.title")));
      assert.ok(
        html.includes(
          ui(source === "POS" ? "trial.salesPosHint" : "trial.salesManualHint")
        )
      );
      assert.ok(html.includes(ui("trial.costsHint")));
      assert.ok(html.includes(ui("trial.checkpoint")));
      assert.match(html, /href="\/bank\/evidence\?month=10"/);
      assert.match(html, /href="\/cash-review\?month=9"/);
      assert.match(
        html,
        /href="\/monthly-pl\?month=10&amp;period=calendar&amp;year=2027"/
      );
      assert.match(html, /href="\/admin\/google"/);
      assert.doesNotMatch(html, /trial\.[a-zA-Z]/);
    }
  }
  assert.equal(h.writes(), 0);
});
test("the trial guide remains collapsed and owner-only, including a staff page with an inconsistent owner flag", async () => {
  const h = await harness(),
    data = await h.get(),
    html = await h.html(data);
  const guide = html.slice(html.indexOf('data-testid="owner-trial-guide"')),
    details = guide.match(/<details\b[^>]*>/)?.[0];
  assert.ok(details);
  assert.doesNotMatch(details, /\sopen(?:[\s=>]|$)/);
  assert.doesNotMatch(
    await h.html(data, "th", false),
    /owner-trial-guide|href="\/admin\/google"/
  );
  const staff = await h.get(1, undefined, "STAFF");
  assert.doesNotMatch(
    await h.html(staff, "en", true),
    /owner-trial-guide|href="\/admin\/google"/
  );
});
test("overview reuses the exact existing daily/monthly P&L and BEP values for two isolated businesses without writes", async () => {
  const h = await harness();
  for (const bid of [1, 2]) {
    const original = await h.pl.getDailyPL(10, bid),
      data = await h.get(bid);
    assert.deepEqual(
      JSON.parse(JSON.stringify(data.daily)),
      JSON.parse(JSON.stringify(original))
    );
    assert.equal(
      data.profit,
      original.days.find((d: any) => d.date === "2027-01-02").profit
    );
    assert.equal(data.monthProfit, original.totals.netProfit);
    assert.equal(data.breakEven, data.financial.targets.dailyBreakEven);
  }
  assert.notEqual((await h.get(1)).profit, (await h.get(2)).profit);
  assert.equal(h.writes(), 0);
});
test("missing sales and missing costs remain unknown while a recorded zero-sale bill remains a known zero", async () => {
  const h = await harness();
  let data = await h.get(1, { month: "10", date: "2027-01-03" });
  assert.equal(data.sales, null);
  assert.equal(data.profit, null);
  assert.equal(data.progress, null);
  assert.equal(data.day.profit, -300);
  h.state.posBill.push(h.bill("explicit-zero", 1, "2027-01-03", 0));
  data = await h.get(
    1,
    { date: "2027-01-03" },
    "OWNER",
    new Date("2027-01-03T08:00:00Z")
  );
  assert.equal(data.sales, 0);
  assert.equal(data.profit, -300);
  h.state.supplierPurchase = [];
  h.state.employeePayroll = [];
  data = await h.get();
  assert.equal(data.missingCosts, true);
  assert.equal(data.profit, null);
  assert.equal(data.sales, 1000);
});
test("POS cash remittances and other bank credits never become additional sales or an inferred cash balance", async () => {
  const h = await harness(),
    before = await h.get();
  h.bank(1, 700, {
    date: new Date("2027-01-02T00:00:00Z"),
    fiscalMonthId: 10,
    categoryId: 1,
    category: { kind: "TRANSFER", posChannel: "CASH" },
    balanceAfter: 25000,
  });
  const after = await h.get();
  assert.equal(after.sales, before.sales);
  assert.equal(after.profit, before.profit);
  assert.equal(after.monthProfit, before.monthProfit);
  assert.equal(after.cashFinancial.cash.status, "unavailable");
  assert.equal(after.bankCount, 1);
  const text = await h.html(after);
  assert.ok(text.includes("ยังคำนวณไม่ได้"));
  assert.ok(text.includes("ต้นทุนรายเดือนเฉลี่ยต่อวัน"));
});
test("confirmed positive or zero cash uses the existing cash calculation and stays separate from P&L", async () => {
  const h = await harness();
  h.flags.cash = "confirmed";
  let data = await h.get();
  assert.equal(data.cashFinancial.cash.amount.withdrawable, 80000n);
  assert.notEqual(
    data.cashFinancial.cash.amount.withdrawable,
    BigInt(Math.round(data.profit * 100))
  );
  h.flags.cash = "zero";
  data = await h.get();
  assert.equal(data.cashFinancial.cash.status, "ready");
  assert.equal(data.cashFinancial.cash.amount.withdrawable, 0n);
  const text = await h.html(data);
  assert.match(text, /data-testid="workflow-cash"[^>]*>0\.00/);
});
test("04:00 POS business dates cross into 2570 independently of calendar-day cash, and staff never read cash/plan data", async () => {
  const h = await harness(),
    now = new Date("2026-12-31T18:00:00Z");
  h.state.posBill.push(h.bill("edge", 1, "2026-12-31", 100));
  const data = await h.get(1, {}, "OWNER", now);
  assert.equal(data.period.selectedDate, "2026-12-31");
  assert.equal(data.period.month.id, 9);
  assert.equal(data.cashMonthId, 10);
  assert.equal(data.cashFinancial.requiredCashAsOfDate, "2027-01-01");
  h.calls.length = 0;
  const staff = await h.get(1, {}, "STAFF", now);
  assert.equal(staff.canManage, false);
  assert.equal(h.calls.filter((c) => c.kind === "financial").length, 0);
  assert.equal(staff.cashFinancial.available, false);
  const html = await h.html(staff);
  assert.ok(!html.includes('data-testid="workflow-cash"'));
  assert.ok(!html.includes('href="/cost-setup'));
});
test("future-dated imports are flagged and cannot appear as current monthly actual profit", async () => {
  const h = await harness();
  h.state.posBill.push(h.bill("future-row", 1, "2027-01-10", 9999));
  const data = await h.get(1, { month: "10", view: "month" });
  assert.equal(data.hasFutureRows, true);
  assert.equal(data.sales, null);
  assert.equal(data.profit, null);
  assert.equal(data.monthProfit, null);
  assert.equal(data.daily.totals.netRevenue, 11799);
});
test("period selection uses real calendar dates and never silently replaces a requested unavailable month", async () => {
  const h = await harness();
  assert.equal(await h.get(1, { month: "999999" }), null);
  assert.equal(await h.get(1, { date: "2027-02-30" }), null);
  const month = await h.get(1, { month: "10", view: "month" });
  assert.equal(month.period.month.calendarYear, 2027);
  assert.equal(month.period.scope, "month");
  const html = await h.html(month);
  assert.ok(html.includes("2570"));
  assert.ok(html.includes("(7,500.00)"));
  assert.equal(h.writes(), 0);
});

test("latest sales date follows effective POS/manual sources and ignores later inactive-source rows or upload timestamps", async () => {
  const h = await harness();
  h.state.posBill.push(h.bill("previous-pos", 1, "2026-12-27", 400));
  h.state.revenueSourceRule.push({
    businessId: 1,
    fiscalMonthId: 10,
    source: "MANUAL",
    updatedAt: new Date("2027-01-02T08:00Z"),
  });
  h.state.posImportBatch.push({
    businessId: 1,
    createdAt: new Date("2027-01-02T08:00Z"),
  });
  let data = await h.get();
  assert.equal(data.latestDate, "2026-12-27");
  assert.equal(data.sales, null);
  h.state.manualSale.push({
    id: "manual-current",
    businessId: 1,
    fiscalMonthId: 10,
    saleDate: "2027-01-01",
    voidedAt: null,
    netSatang: 21000n,
    vatSatang: 0n,
    totalSatang: 21000n,
  });
  data = await h.get();
  assert.equal(data.latestDate, "2027-01-01");
  assert.equal(data.sales, null);
  assert.equal(data.monthProfit, 210 - 9300);
});

test("an original reused for a valid cost or bank record no longer appears as pending; dangling and foreign references remain unresolved", async () => {
  const h = await harness();
  assert.equal((await h.get()).evidencePending, 2);
  h.state.driveFile.push({
    id: 3,
    businessId: 1,
    fiscalMonthId: 10,
    driveFileId: "proof-1",
    kind: "BILL",
    refType: "PURCHASE",
    refId: "1",
  });
  assert.equal((await h.get()).evidencePending, 1);
  h.state.driveFile.push(
    {
      id: 4,
      businessId: 2,
      fiscalMonthId: 10,
      driveFileId: "proof-2",
      kind: "BILL",
      refType: "PURCHASE",
      refId: "2",
    },
    {
      id: 5,
      businessId: 1,
      fiscalMonthId: 10,
      driveFileId: "proof-2",
      kind: "BILL",
      refType: "FIXED_COST",
      refId: "999",
    }
  );
  assert.equal((await h.get()).evidencePending, 1);
  h.bank(91, 0, { fiscalMonthId: 10 });
  h.state.driveFile.push({
    id: 6,
    businessId: 1,
    fiscalMonthId: 10,
    driveFileId: "proof-2",
    kind: "BILL",
    refType: "BANK_TX",
    refId: "91",
  });
  assert.equal((await h.get()).evidencePending, 0);
  assert.equal(h.writes(), 0);
});
