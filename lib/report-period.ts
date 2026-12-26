import { bangkokCalendarDate, type CalendarMonth } from "@/lib/calendar";

export type ReportPeriod = "fiscal" | "calendar";

/** Query values are CE for calendar years and BE for existing fiscal-year URLs. */
export function selectReportPeriod(
  query: { period?: string; year?: string },
  fiscalYearsBE: readonly number[],
  calendar: readonly CalendarMonth[],
  now = new Date()
) {
  const period: ReportPeriod =
    query.period === "calendar" ? "calendar" : "fiscal";
  const calendarYears = [...new Set(calendar.map((m) => m.calendarYear))].sort(
    (a, b) => b - a
  );
  const fiscalYears = [...new Set(fiscalYearsBE)].sort((a, b) => b - a);
  const options = period === "calendar" ? calendarYears : fiscalYears;
  const requested = /^\d{4}$/.test(query.year ?? "")
    ? Number(query.year)
    : null;
  const today = bangkokCalendarDate(now);
  const current =
    period === "calendar"
      ? today.calendarYear
      : today.calendarYear + 543 - (today.calendarMonth < 4 ? 1 : 0);
  const year = options.includes(requested!)
    ? requested!
    : (options.find((y) => y <= current) ?? options.at(-1) ?? null);
  return { period, year, options };
}
