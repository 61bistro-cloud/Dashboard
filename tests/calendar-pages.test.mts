import { months, dependencies } from "./helpers/calendar-page-fixtures.mts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { loadModules } from "./helpers/modules.mts";
import XLSX from "xlsx";
import { parseFoodstoryBuffer } from "../lib/foodstory-parser.ts";
import { revenueHarness } from "./helpers/revenue-db.mts";

test("the actual POS export uses Bangkok filename dates and preserves the legacy Thai wall-clock/cutoff contract", async () => {
  class FixedDate extends Date {
    constructor(value?: any) {
      super(value ?? "2026-12-31T17:30:00Z");
    }
  }
  const bills = [
    {
      id: "late-dec",
      businessId: 42,
      businessDate: "2026-12-31",
      paidAt: new Date("2027-01-01T01:30:00Z"),
      grandTotal: 100,
      grossAmount: 100,
      netAmount: 100,
      refund: 0,
    },
    {
      id: "jan-evening",
      businessId: 42,
      businessDate: "2027-01-01",
      paidAt: new Date("2027-01-01T23:30:00Z"),
      grandTotal: 200,
      grossAmount: 200,
      netAmount: 200,
      refund: 0,
    },
    {
      id: "foreign",
      businessId: 99,
      businessDate: "2027-01-01",
      paidAt: new Date("2027-01-01T23:30:00Z"),
      grandTotal: 999,
      netAmount: 999,
      refund: 0,
    },
  ];
  const queries: any[] = [];
  const mod = await loadModules(
    "app/api/pos-bills/export/route.ts",
    {
      "next/server": { NextResponse: Response },
      xlsx: XLSX,
      "@/auth": { auth: async () => ({ user: { role: "OWNER" } }) },
      "@/lib/business": { getCurrentBusiness: async () => ({ id: 42 }) },
      "@/lib/prisma": {
        prisma: {
          posBill: {
            findMany: async (q: any) => {
              queries.push(q);
              return bills.filter(
                (b) =>
                  b.businessId === q.where.businessId &&
                  b.businessDate >= q.where.businessDate.gte &&
                  b.businessDate <= q.where.businessDate.lte
              );
            },
          },
        },
      },
    },
    { Date: FixedDate }
  );
  for (const [from, to, id, time] of [
    ["2027-01-01", "2027-01-31", "jan-evening", "23:30"],
    ["2026-12-31", "2026-12-31", "late-dec", "01:30"],
  ]) {
    const response = await mod.GET(
      new Request(
        `https://example.test/api/pos-bills/export?from=${from}&to=${to}`
      )
    );
    assert.equal(response.status, 200);
    assert.match(
      response.headers.get("content-disposition"),
      /20270101-1bills/
    );
    const buffer = await response.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: "array" });
    const rows: any[] = XLSX.utils.sheet_to_json(
      workbook.Sheets[workbook.SheetNames[0]]
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0]["หมายเลขใบเสร็จ / ID"], id);
    assert.equal(rows[0]["วันที่ชำระเงิน"], "01/01/2027");
    assert.equal(rows[0]["เวลาที่ชำระเงิน"], time);
    const roundtrip = await parseFoodstoryBuffer(buffer);
    assert.equal(roundtrip.rows[0].businessDate, from);
    assert.equal(queries.at(-1).where.businessId, 42);
    assert.equal(queries.at(-1).where.businessDate.gte, from);
    assert.equal(queries.at(-1).where.businessDate.lte, to);
  }
});

for (const locale of ["th", "en"] as const) {
  test(`monthly P&L renders calendar years within the explicit fiscal period without changing totals (${locale})`, async () => {
    const h = await revenueHarness();
    h.state.posBill.push(
      {
        id: "dec",
        businessId: 42,
        businessDate: "2026-12-31",
        netAmount: 100,
        grossAmount: 100,
        vatAmount: 0,
        totalDiscount: 0,
      },
      {
        id: "jan",
        businessId: 42,
        businessDate: "2027-01-01",
        netAmount: 500,
        grossAmount: 500,
        vatAmount: 0,
        totalDiscount: 0,
      }
    );
    const before = JSON.stringify(h.state);
    const mod = await loadModules("app/(app)/monthly-pl/page.tsx", {
      ...dependencies(locale, []),
      "@/lib/prisma": {
        prisma: {
          fiscalYear: {
            findMany: async () => [{ id: 1, yearBE: 2569, label: "2569" }],
          },
          fiscalMonth: { findMany: async () => h.state.fiscalMonth },
        },
      },
      "@/lib/pl-calc": h.pl,
    });
    const html = renderToStaticMarkup(
      await mod.default({ searchParams: Promise.resolve({ year: "2569" }) })
    );
    assert.match(html, locale === "th" ? /มกราคม 2570/ : /January 2027/);
    assert.match(html, locale === "th" ? /ธันวาคม 2569/ : /December 2026/);
    assert.doesNotMatch(html, /มกราคม 2569|January 2026/);
    assert.match(
      html,
      locale === "th" ? /เม.ย. 2569 – มี.ค. 2570/ : /Apr 2026 – Mar 2027/
    );
    assert.match(html, /600.00/);
    assert.equal(JSON.stringify(h.state), before);
    assert.equal(h.writes(), 0);
  });

  test(`Cost Setup actual January entrypoint agrees with its date query (${locale})`, async () => {
    const captured: any[] = [],
      queries: any[] = [];
    const rawBefore = JSON.stringify(months);
    const mod = await loadModules("app/(app)/cost-setup/page.tsx", {
      ...dependencies(locale, captured),
      "@/lib/prisma": {
        prisma: {
          fiscalMonth: { findMany: async () => months },
          driveFile: { findMany: async () => [] },
          business: { count: async () => 0 },
        },
      },
      "@/lib/revenue-data": {
        getRevenueBreakdown: async (...args: any[]) => {
          queries.push(args);
          return [];
        },
      },
      "@/lib/manual-cost-data": {
        getManualCostData: async (businessId: number, monthId: number) => {
          assert.equal(businessId, 42);
          assert.equal(monthId, 10);
          return {
            items: [{ id: 1, amount: 123.45 }],
            payroll: [],
            employees: [],
            payrollExtras: [],
            purchases: [],
            costs: [],
            laborBase: 0,
            legacyLaborExtra: 0,
            revision: "fixture",
            payrollRevision: "fixture",
          };
        },
      },
      "@/lib/statement-cost-details": {
        getDetailedStatementExpenses: async () => ({
          summary: {},
          details: [],
        }),
      },
    });
    const html = renderToStaticMarkup(
      await mod.default({ searchParams: Promise.resolve({ month: "10" }) })
    );
    assert.match(html, locale === "th" ? /มกราคม 2570/ : /January 2027/);
    assert.doesNotMatch(html, /มกราคม 2569|January 2026/);
    assert.match(html, /123.45/);
    assert.deepEqual(queries, [[42, "2027-01-01", "2027-01-31"]]);
    assert.equal(captured[0].monthId, 10);
    assert.equal(JSON.stringify(months), rawBefore);
  });

  test(`evidence January entrypoint keeps its calendar label and tenant scope aligned (${locale})`, async () => {
    const captured: any[] = [],
      queries: any[] = [];
    const read = async (q: any) => {
      queries.push(q);
      return [];
    };
    const mod = await loadModules("app/(app)/bank/evidence/page.tsx", {
      ...dependencies(locale, captured),
      "@/lib/prisma": {
        prisma: {
          fiscalMonth: { findMany: async () => months },
          bankAccount: { findMany: read },
          transactionCategory: { findMany: read },
          driveFile: {
            findMany: read,
            count: async (q: any) => {
              queries.push(q);
              return 0;
            },
          },
          bankTransaction: { findMany: read },
        },
      },
    });
    const html = renderToStaticMarkup(
      await mod.default({ searchParams: Promise.resolve({ month: "10" }) })
    );
    assert.match(html, locale === "th" ? /มกราคม 2570/ : /January 2027/);
    assert.doesNotMatch(html, /มกราคม 2569|January 2026/);
    assert.equal(captured[0].monthId, 10);
    assert.equal(captured[0].businessId, 42);
    assert.ok(queries.every((q) => q.where.businessId === 42));
    assert.ok(
      queries
        .filter((q) => "fiscalMonthId" in q.where)
        .every((q) => q.where.fiscalMonthId === 10)
    );
  });
}
