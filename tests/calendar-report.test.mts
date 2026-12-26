import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { revenueHarness } from "./helpers/revenue-db.mts";
import { loadModules } from "./helpers/modules.mts";
import { dependencies } from "./helpers/calendar-page-fixtures.mts";

async function reportHarness(fullYear = true) {
  const h = await revenueHarness();
  const first = h.state.fiscalMonth;
  first.forEach((m: any) => {
    m.yearId = 1;
  });
  const next = Array.from({ length: 12 }, (_, i) => ({
    ...first[i],
    id: i + 13,
    yearId: 2,
    calendarYear: i < 9 ? 2027 : 2028,
    daysInMonth: new Date(
      Date.UTC(i < 9 ? 2027 : 2028, first[i].calendarMonth, 0)
    ).getUTCDate(),
  }));
  if (fullYear) first.push(...next);
  const years = [
    { id: 1, yearBE: 2569, label: "2569" },
    ...(fullYear ? [{ id: 2, yearBE: 2570, label: "2570" }] : []),
  ];
  const queries: any[] = [];
  h.db.fiscalYear.findUnique = async ({ where }: any) => {
    const year = years.find((y) => y.yearBE === where.yearBE);
    return year
      ? { ...year, months: first.filter((m: any) => m.yearId === year.id) }
      : null;
  };
  h.db.fiscalYear.findMany = async () => years;
  h.db.fiscalMonth.findMany = async (q: any = {}) => {
    queries.push(q);
    return first
      .filter(
        (m: any) =>
          q.where?.calendarYear == null ||
          m.calendarYear === q.where.calendarYear
      )
      .map((m: any) => ({ ...m, year: years.find((y) => y.id === m.yearId) }));
  };
  for (const [id, date, amount] of [
    [1, "2026-12-31", 100],
    [2, "2027-01-01", 500],
    [3, "2027-04-01", 700],
  ] as const) {
    h.state.posBill.push({
      id: String(id),
      businessId: 42,
      businessDate: date,
      netAmount: amount,
      grossAmount: amount,
      vatAmount: 0,
      totalDiscount: 0,
    });
    const month = first.find(
      (m: any) =>
        `${m.calendarYear}-${String(m.calendarMonth).padStart(2, "0")}` ===
        date.slice(0, 7)
    );
    if (month)
      h.state.fixedCost.push({
        id,
        businessId: 42,
        fiscalMonthId: month.id,
        amount: amount / 10,
        category: { icon: null, name: "Rent" },
      });
  }
  h.state.posBill.push({
    id: "foreign",
    businessId: 99,
    businessDate: "2027-01-01",
    netAmount: 99999,
    grossAmount: 99999,
    totalDiscount: 0,
    vatAmount: 0,
  });
  h.state.fixedCost.push({
    id: 99,
    businessId: 99,
    fiscalMonthId: 10,
    amount: 99999,
    category: { icon: null, name: "Other tenant" },
  });
  return { ...h, years, queries };
}

test("calendar report combines January–December across fiscal years without changing fiscal totals or tenant data", async () => {
  const h = await reportHarness();
  const before = JSON.stringify(h.state);
  const fiscal = await h.pl.getYearlyPL(2569, 42);
  const report = await h.pl.getCalendarYearPL(2027, 42);
  assert.equal(fiscal.total.netRevenue, 600);
  assert.equal(fiscal.total.totalCost, 60);
  assert.equal(fiscal.total.netProfit, 540);
  assert.equal(report.months.length, 12);
  assert.equal(report.months[0].fiscalMonthId, 10);
  assert.equal(report.months[11].fiscalMonthId, 21);
  assert.equal(report.total.netRevenue, 1200);
  assert.equal(report.total.totalCost, 120);
  assert.equal(report.total.netProfit, 1080);
  assert.equal(report.total.marginPct, 0.9);
  assert.equal(report.missingMonths.length, 0);
  assert.ok(report.months.every((m: any) => m.fullLabel.endsWith("2570")));
  assert.equal(JSON.stringify(h.state), before);
  assert.equal(h.writes(), 0);
});

test("unconfigured calendar months are reported as missing rather than invented zero rows", async () => {
  const h = await reportHarness(false);
  const before = JSON.stringify(h.state);
  const report = await h.pl.getCalendarYearPL(2027, 42);
  assert.equal(report.months.length, 3);
  assert.equal(report.total.netRevenue, 500);
  assert.equal(report.missingMonths.join(","), "4,5,6,7,8,9,10,11,12");
  assert.equal(await h.pl.getCalendarYearPL(2025, 42), null);
  assert.equal(JSON.stringify(h.state), before);
  assert.equal(h.writes(), 0);
});

test("manual/POS source policy and late receipts stay separate from revenue in a calendar report", async () => {
  const h = await reportHarness();
  h.state.revenueSourceRule.push(
    {
      businessId: 42,
      fiscalMonthId: 10,
      source: "MANUAL",
      updatedAt: new Date("2027-01-01Z"),
    },
    {
      businessId: 42,
      fiscalMonthId: 13,
      source: "POS",
      updatedAt: new Date("2027-04-01Z"),
    }
  );
  h.state.manualSale.push({
    id: "sale-1",
    businessId: 42,
    fiscalMonthId: 10,
    saleDate: "2027-01-01",
    netSatang: 25000n,
    totalSatang: 25000n,
    vatSatang: 0n,
    voidedAt: null,
  });
  h.state.revenueReceipt.push({
    id: "late-receipt",
    businessId: 42,
    saleId: "sale-1",
    receivedDate: "2027-02-07",
    amountSatang: 25000n,
    deductionSatang: 0n,
    voidedAt: null,
  });
  h.state.bankTransaction.push({
    id: 100,
    businessId: 42,
    fiscalMonthId: 10,
    deposit: 500000,
    withdraw: 0,
    description: "Owner capital",
  });
  const report = await h.pl.getCalendarYearPL(2027, 42);
  assert.equal(report.total.netRevenue, 950);
  assert.equal(report.months[0].netRevenue, 250);
  assert.equal(report.months[0].revenueSource, "MANUAL");
  assert.equal(report.months[1].netRevenue, 0);
  assert.equal(report.months[3].netRevenue, 700);
  assert.equal(h.writes(), 0);
});

test("leap February stays in its calendar year and duplicate metadata cannot double-count a report", async () => {
  const h = await reportHarness();
  const leap = await h.pl.getCalendarYearPL(2028, 42);
  assert.equal(leap.months[1].daysInMonth, 29);
  h.state.fiscalMonth.push({
    ...h.state.fiscalMonth.find((m: any) => m.id === 10),
    id: 100,
  });
  assert.equal(await h.pl.getCalendarYearPL(2027, 42), null);
  for (const value of [0, 2027.5, NaN, Infinity])
    assert.equal(await h.pl.getCalendarYearPL(value, 42), null);
  assert.equal(h.writes(), 0);
});

for (const locale of ["th", "en"] as const) {
  test(`actual calendar report entrypoint shows period, coverage and scoped totals (${locale})`, async () => {
    const h = await reportHarness(false);
    const before = JSON.stringify(h.state);
    const mod = await loadModules("app/(app)/monthly-pl/page.tsx", {
      ...dependencies(locale, []),
      "@/lib/prisma": { prisma: h.db },
      "@/lib/pl-calc": h.pl,
    });
    const html = renderToStaticMarkup(
      await mod.default({
        searchParams: Promise.resolve({ period: "calendar", year: "2027" }),
      })
    );
    assert.match(html, /data-period="calendar"/);
    assert.match(
      html,
      locale === "th" ? /ปีปฏิทิน 2570/ : /Calendar year 2027/
    );
    assert.match(
      html,
      locale === "th" ? /ม.ค. 2570 – ธ.ค. 2570/ : /Jan 2027 – Dec 2027/
    );
    assert.match(html, locale === "th" ? /3 จาก 12 เดือน/ : /3 of 12 months/);
    assert.match(html, /500.00/);
    assert.match(html, /450.00/);
    assert.match(html, /period=fiscal&amp;year=2570/);
    assert.doesNotMatch(html, /99,999|99999|pl\.calendar|12-month comparison/);
    assert.equal(JSON.stringify(h.state), before);
    assert.equal(h.writes(), 0);
  });
}

test("calendar report entrypoint rejects unauthenticated/staff access before reading financial data", async () => {
  for (const session of [null, { user: { role: "STAFF" } }]) {
    let reads = 0;
    const mod = await loadModules("app/(app)/monthly-pl/page.tsx", {
      ...dependencies("th", []),
      "@/auth": { auth: async () => session },
      "@/lib/prisma": {
        prisma: {
          fiscalYear: {
            findMany: async () => {
              reads++;
              throw Error("must not read");
            },
          },
        },
      },
      "@/lib/pl-calc": {
        getYearlyPL() {},
        getCalendarYearPL() {},
        kpiStatusLowerBetter() {},
        kpiStatusHigherBetter() {},
        KPI_THRESHOLDS: {},
        KPI_STATUS_STYLE: {},
      },
    });
    await assert.rejects(
      () =>
        mod.default({
          searchParams: Promise.resolve({ period: "calendar", year: "2027" }),
        }),
      /redirect:/
    );
    assert.equal(reads, 0);
  }
});
