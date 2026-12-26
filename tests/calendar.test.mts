import assert from "node:assert/strict";
import { test } from "node:test";
import * as calendar from "../lib/calendar.ts";
import { calendarToFiscalYearBE } from "../lib/fiscal.ts";
import { loadModules } from "./helpers/modules.mts";
import { revenueHarness } from "./helpers/revenue-db.mts";

const december = {
  id: 9,
  calendarYear: 2026,
  calendarMonth: 12,
  fullLabel: "ธันวาคม 2569",
};
const january = {
  id: 10,
  calendarYear: 2027,
  calendarMonth: 1,
  fullLabel: "มกราคม 2569",
};

test("calendar labels distinguish January 2570 from its unchanged fiscal year 2569", () => {
  const before = JSON.stringify(january);
  assert.equal(calendar.calendarMonthLabel(december, "th"), "ธันวาคม 2569");
  assert.equal(calendar.calendarMonthLabel(january, "th"), "มกราคม 2570");
  assert.equal(calendar.calendarMonthLabel(january, "en"), "January 2027");
  assert.equal(calendar.calendarMonthLabel(january, "en", "short"), "Jan 2027");
  assert.equal(calendarToFiscalYearBE(2027, 1), 2569);
  assert.equal(calendar.fiscalPeriodLabel(2569, "en"), "Apr 2026 – Mar 2027");
  assert.equal(JSON.stringify(january), before);
});

test("Bangkok New Year changes at 17:00 UTC and does not depend on the host timezone", () => {
  assert.deepEqual(
    calendar.bangkokCalendarDate(new Date("2026-12-31T16:59:59.999Z")),
    { calendarYear: 2026, calendarMonth: 12, day: 31 }
  );
  assert.deepEqual(
    calendar.bangkokCalendarDate(new Date("2026-12-31T17:00:00Z")),
    { calendarYear: 2027, calendarMonth: 1, day: 1 }
  );
  assert.equal(
    calendar.selectCalendarMonth(
      [january, december],
      new Date("2026-12-31T16:59:59Z")
    )?.id,
    9
  );
  assert.equal(
    calendar.selectCalendarMonth(
      [december, january],
      new Date("2026-12-31T17:00:00Z")
    )?.id,
    10
  );
});

test("missing years select the latest configured past month instead of jumping back to April", () => {
  const months = [
    { id: 1, calendarYear: 2026, calendarMonth: 4 },
    december,
    january,
  ];
  const before = JSON.stringify(months);
  assert.equal(
    calendar.selectCalendarMonth(months, new Date("2028-01-01T00:00:00Z"))?.id,
    10
  );
  assert.equal(
    calendar.selectCalendarMonth(months, new Date("2025-01-01T00:00:00Z"))?.id,
    1
  );
  assert.equal(
    calendar.selectCalendarMonth([], new Date("2027-01-01T00:00:00Z")),
    null
  );
  assert.equal(JSON.stringify(months), before);
});

test("calendar bounds keep leap dates and December/January in their actual Gregorian year", () => {
  for (const [year, days] of [
    [2027, 28],
    [2028, 29],
    [1900, 28],
    [2000, 29],
  ]) {
    assert.deepEqual(
      calendar.calendarMonthBounds({ calendarYear: year, calendarMonth: 2 }),
      { start: `${year}-02-01`, end: `${year}-02-${days}`, days }
    );
  }
  assert.deepEqual(calendar.calendarMonthBounds(january), {
    start: "2027-01-01",
    end: "2027-01-31",
    days: 31,
  });
  assert.deepEqual(calendar.calendarMonthBounds(december), {
    start: "2026-12-01",
    end: "2026-12-31",
    days: 31,
  });
});

test("invalid calendars fail before a misleading label or date range can be produced", () => {
  for (const month of [0, 13, 1.5, NaN]) {
    assert.throws(
      () =>
        calendar.calendarMonthLabel({
          calendarYear: 2027,
          calendarMonth: month,
        }),
      RangeError
    );
    assert.throws(
      () =>
        calendar.calendarMonthBounds({
          calendarYear: 2027,
          calendarMonth: month,
        }),
      RangeError
    );
  }
  assert.throws(
    () => calendar.bangkokCalendarDate(new Date("invalid")),
    RangeError
  );
});

test("the actual server default uses Bangkok month selection with metadata reads only", async () => {
  let reads = 0;
  const mod = await loadModules("lib/fiscal-server.ts", {
    "./calendar": calendar,
    "@/lib/prisma": {
      prisma: {
        fiscalMonth: {
          findMany: async () => {
            reads++;
            return [december, january];
          },
        },
      },
    },
  });
  assert.equal(
    (await mod.getCurrentFiscalMonth(new Date("2026-12-31T17:15:00Z"))).id,
    10
  );
  assert.equal(reads, 1);
});

test("real P&L keeps December and January sales in separate months without changing fiscal totals or stored rows", async () => {
  const h = await revenueHarness();
  h.state.fiscalMonth.find((m: any) => m.id === 10).fullLabel = "มกราคม 2569";
  h.state.posBill.push(
    {
      id: "dec",
      businessId: 1,
      businessDate: "2026-12-31",
      netAmount: 100,
      grossAmount: 100,
      vatAmount: 0,
      totalDiscount: 0,
    },
    {
      id: "jan",
      businessId: 1,
      businessDate: "2027-01-01",
      netAmount: 200,
      grossAmount: 200,
      vatAmount: 0,
      totalDiscount: 0,
    },
    {
      id: "jan-end",
      businessId: 1,
      businessDate: "2027-01-31",
      netAmount: 300,
      grossAmount: 300,
      vatAmount: 0,
      totalDiscount: 0,
    },
    {
      id: "foreign",
      businessId: 2,
      businessDate: "2027-01-01",
      netAmount: 9999,
      grossAmount: 9999,
      vatAmount: 0,
      totalDiscount: 0,
    }
  );
  const before = JSON.stringify(h.state);
  const year = await h.pl.getYearlyPL(2569, 1);
  assert.equal(
    year.months.find((m: any) => m.fiscalMonthId === 9).netRevenue,
    100
  );
  const jan = year.months.find((m: any) => m.fiscalMonthId === 10);
  assert.equal(jan.netRevenue, 500);
  assert.equal(jan.fullLabel, "มกราคม 2570");
  assert.equal(year.total.netRevenue, 600);
  assert.equal(year.year.yearBE, 2569);
  const daily = await h.pl.getDailyPL(10, 1);
  assert.equal(daily.month.fullLabel, "มกราคม 2570");
  assert.equal(daily.days[0].date, "2027-01-01");
  assert.equal(daily.days.at(-1).date, "2027-01-31");
  assert.equal(
    daily.days.reduce((n: number, d: any) => n + d.netSales, 0),
    500
  );
  assert.equal(JSON.stringify(h.state), before);
  assert.equal(h.writes(), 0);
});
