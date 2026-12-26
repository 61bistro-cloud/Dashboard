import assert from "node:assert/strict";
import { test } from "node:test";
import { selectReportPeriod } from "../lib/report-period.ts";

const calendar = [
  { calendarYear: 2026, calendarMonth: 12 },
  { calendarYear: 2027, calendarMonth: 1 },
  { calendarYear: 2028, calendarMonth: 2 },
];

test("legacy fiscal BE links keep their period, including January of the following CE year", () => {
  const now = new Date("2026-12-31T17:01:00Z");
  assert.equal(
    selectReportPeriod({ year: "2569" }, [2569, 2570], calendar, now).year,
    2569
  );
  assert.equal(selectReportPeriod({}, [2569, 2570], calendar, now).year, 2569);
  assert.equal(
    selectReportPeriod(
      {},
      [2569, 2570],
      calendar,
      new Date("2027-03-31T17:01:00Z")
    ).year,
    2570
  );
});

test("calendar-year URLs use CE while defaults roll over at Bangkok midnight", () => {
  const before = new Date("2026-12-31T16:59:59Z");
  const after = new Date("2026-12-31T17:00:00Z");
  assert.equal(
    selectReportPeriod({ period: "calendar" }, [2569], calendar, before).year,
    2026
  );
  assert.equal(
    selectReportPeriod({ period: "calendar" }, [2569], calendar, after).year,
    2027
  );
  assert.equal(
    selectReportPeriod(
      { period: "calendar", year: "2026" },
      [2569],
      calendar,
      after
    ).year,
    2026
  );
});

test("invalid or unavailable query years cannot change the report to an unconfigured period", () => {
  const now = new Date("2027-01-01T00:00:00Z");
  for (const year of ["2570", "2027x", "2e3", "9999", "", "-2027"])
    assert.equal(
      selectReportPeriod({ period: "calendar", year }, [2569], calendar, now)
        .year,
      2027
    );
  assert.equal(
    selectReportPeriod(
      { period: "unknown", year: "2027" },
      [2569],
      calendar,
      now
    ).period,
    "fiscal"
  );
});

test("missing current years use the latest available past period or earliest future without mutation", () => {
  const snapshot = JSON.stringify(calendar);
  assert.equal(
    selectReportPeriod(
      { period: "calendar" },
      [],
      calendar,
      new Date("2025-01-01Z")
    ).year,
    2026
  );
  assert.equal(
    selectReportPeriod(
      { period: "calendar" },
      [],
      calendar,
      new Date("2029-01-01Z")
    ).year,
    2028
  );
  assert.equal(
    selectReportPeriod({ period: "calendar" }, [2569], [], new Date()).year,
    null
  );
  assert.equal(JSON.stringify(calendar), snapshot);
});
