import "server-only";
import { prisma } from "@/lib/prisma";
import { selectCalendarMonth } from "./calendar";

/** Get the FiscalMonth row matching the current calendar date (or the most recent past one). */
export async function getCurrentFiscalMonth(now: Date = new Date()) {
  const months = await prisma.fiscalMonth.findMany({
    orderBy: [{ calendarYear: "desc" }, { calendarMonth: "desc" }],
  });
  return selectCalendarMonth(months, now);
}
