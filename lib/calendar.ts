/** Shared presentation/calendar rules. Fiscal periods remain April–March. */
export const BUSINESS_TIME_ZONE = "Asia/Bangkok";
export type CalendarMonth = { calendarYear: number; calendarMonth: number };
type CalendarLocale = "th" | "en";

function monthDate(month: CalendarMonth) {
  if (
    !Number.isInteger(month.calendarYear) ||
    month.calendarYear < 1900 ||
    month.calendarYear > 9999 ||
    !Number.isInteger(month.calendarMonth) ||
    month.calendarMonth < 1 ||
    month.calendarMonth > 12
  )
    throw new RangeError("Invalid calendar month");
  return new Date(Date.UTC(month.calendarYear, month.calendarMonth - 1, 15));
}

/** Derive the displayed year from calendar metadata, never stored fiscal labels. */
export function calendarMonthLabel(
  month: CalendarMonth,
  locale: CalendarLocale = "th",
  style: "long" | "short" = "long"
) {
  return new Intl.DateTimeFormat(locale === "th" ? "th-TH" : "en-GB", {
    timeZone: BUSINESS_TIME_ZONE,
    calendar: locale === "th" ? "buddhist" : "gregory",
    numberingSystem: "latn",
    month: style,
    year: "numeric",
  }).format(monthDate(month));
}

export function bangkokCalendarDate(now: Date = new Date()) {
  if (!Number.isFinite(now.getTime())) throw new RangeError("Invalid date");
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: BUSINESS_TIME_ZONE,
    calendar: "gregory",
    numberingSystem: "latn",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)!.value);
  return {
    calendarYear: part("year"),
    calendarMonth: part("month"),
    day: part("day"),
  };
}

/** Match current Thai month, latest past month, or earliest configured future month. */
export function selectCalendarMonth<T extends CalendarMonth>(
  months: readonly T[],
  now: Date = new Date()
): T | null {
  const current = bangkokCalendarDate(now);
  const key = (m: CalendarMonth) => m.calendarYear * 12 + m.calendarMonth;
  const chronological = [...months].sort((a, b) => key(a) - key(b));
  return (
    chronological.filter((m) => key(m) <= key(current)).at(-1) ??
    chronological[0] ??
    null
  );
}

/** Gregorian business-date bounds, independent of the execution host's timezone. */
export function calendarMonthBounds(month: CalendarMonth) {
  monthDate(month);
  const prefix = `${month.calendarYear}-${String(month.calendarMonth).padStart(2, "0")}`;
  const days = new Date(
    Date.UTC(month.calendarYear, month.calendarMonth, 0)
  ).getUTCDate();
  return {
    start: `${prefix}-01`,
    end: `${prefix}-${String(days).padStart(2, "0")}`,
    days,
  };
}

export function fiscalPeriodLabel(yearBE: number, locale: CalendarLocale) {
  return `${calendarMonthLabel({ calendarYear: yearBE - 543, calendarMonth: 4 }, locale, "short")} – ${calendarMonthLabel({ calendarYear: yearBE - 542, calendarMonth: 3 }, locale, "short")}`;
}
