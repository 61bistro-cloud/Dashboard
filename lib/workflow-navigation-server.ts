import "server-only";
import { prisma } from "@/lib/prisma";
import { getRevenueRules } from "@/lib/revenue-data";
import { bankDate, revenueSource } from "@/lib/revenue";
import { salesBusinessDate } from "@/lib/financial-health";
import type { NavigationPeriod } from "@/lib/workflow-navigation";

export async function getNavigationPeriod(
  businessId: number | null,
  now = new Date()
): Promise<NavigationPeriod> {
  const today = bankDate(now);
  if (businessId === null) return { months: [], defaultMonthId: null, today };
  const [rows, rules] = await Promise.all([
    prisma.fiscalMonth.findMany({
      select: {
        id: true,
        calendarYear: true,
        calendarMonth: true,
        year: { select: { yearBE: true } },
      },
      orderBy: [{ calendarYear: "asc" }, { calendarMonth: "asc" }],
    }),
    getRevenueRules(businessId),
  ]);
  const date = salesBusinessDate(revenueSource(rules, today), now);
  const months = rows.map((m) => ({
    id: m.id,
    calendarYear: m.calendarYear,
    calendarMonth: m.calendarMonth,
    yearBE: m.year.yearBE,
  }));
  return {
    months,
    today,
    defaultMonthId:
      months.find(
        (m) =>
          `${m.calendarYear}-${String(m.calendarMonth).padStart(2, "0")}` ===
          date.slice(0, 7)
      )?.id ?? null,
  };
}
