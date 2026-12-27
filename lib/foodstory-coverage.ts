import "server-only";
import type { Prisma } from "@prisma/client";
import { getRevenueRules } from "@/lib/revenue-data";
import { revenueSource, bankDate } from "@/lib/revenue";
import { foodstoryCalendarDate } from "@/lib/foodstory-contract";
export type FoodstoryCoverage = {
  available: boolean;
  connected: boolean;
  complete: boolean;
  missingReports: string[];
  waitingReports: string[];
  reviewReports: string[];
};
const empty = (): FoodstoryCoverage => ({
  available: true,
  connected: false,
  complete: true,
  missingReports: [],
  waitingReports: [],
  reviewReports: [],
});
function next(date: string, days = 1) {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
/** Closing-calendar exports may contain the following day's pre-04:00 bills.
 * Until a real vendor contract proves otherwise, require both adjacent reports
 * before declaring a business day complete. Amounts are never fabricated here. */
export async function getFoodstoryCoverage(
  db: Prisma.TransactionClient,
  businessId: number,
  from: string,
  to: string,
  now = new Date()
): Promise<FoodstoryCoverage> {
  if (
    !foodstoryCalendarDate.safeParse(from).success ||
    !foodstoryCalendarDate.safeParse(to).success ||
    to < from ||
    new Date(to).getTime() - new Date(from).getTime() > 366 * 86400000
  )
    throw Error("foodstory.errInput");
  const rules = await getRevenueRules(businessId, db);
  try {
    const connections = await db.foodstoryConnection.findMany({
      where: {
        businessId,
        activatedAt: { not: null },
        effectiveFrom: { lte: to },
      },
      select: { id: true, effectiveFrom: true },
      take: 101,
    });
    if (connections.length > 100)
      return { ...empty(), available: false, connected: true, complete: false };
    const expected = new Map<string, Set<string>>();
    for (const c of connections) {
      const days = new Set<string>();
      for (let day = from; day <= to; day = next(day))
        if (day >= c.effectiveFrom && revenueSource(rules, day) === "POS") {
          days.add(day);
          days.add(next(day));
        }
      if (days.size) expected.set(c.id, days);
    }
    if (!expected.size) return empty();
    const runs = await db.foodstorySyncRun.findMany({
      where: {
        businessId,
        connectionId: { in: [...expected.keys()] },
        reportDate: { gte: from, lte: next(to) },
        status: { in: ["COMMITTED", "REVIEW", "PREVIEW"] },
      },
      select: {
        connectionId: true,
        reportDate: true,
        status: true,
        createdAt: true,
        finishedAt: true,
        sourceFingerprint: true,
        rowsReview: true,
      },
      take: 50001,
    });
    if (runs.length > 50000)
      return { ...empty(), available: false, connected: true, complete: false };
    const groups = new Map<string, typeof runs>();
    for (const row of runs) {
      const key = JSON.stringify([row.connectionId, row.reportDate]),
        group = groups.get(key) ?? [];
      group.push(row);
      groups.set(key, group);
    }
    const missing = new Set<string>(),
      waiting = new Set<string>(),
      review = new Set<string>(),
      lastExpectedReport = next(bankDate(now), -1);
    const time = (r: (typeof runs)[number]) => {
      const value = new Date(r.finishedAt ?? r.createdAt).getTime();
      if (!Number.isFinite(value)) throw Error("foodstory.errPayload");
      return value;
    };
    for (const [id, dates] of expected)
      for (const date of dates) {
        const group = groups.get(JSON.stringify([id, date])) ?? [],
          committed = group
            .filter((r) => r.status === "COMMITTED")
            .sort((a, b) => time(b) - time(a))[0];
        if (!committed) {
          (date > lastExpectedReport ? waiting : missing).add(date);
          continue;
        }
        if (
          group.some(
            (r) =>
              r.status !== "COMMITTED" &&
              time(r) >= time(committed) &&
              (r.status === "REVIEW" ||
                r.rowsReview > 0 ||
                r.sourceFingerprint !== committed.sourceFingerprint)
          )
        )
          review.add(date);
      }
    return {
      available: true,
      connected: true,
      complete: !missing.size && !waiting.size && !review.size,
      missingReports: [...missing].sort(),
      waitingReports: [...waiting].sort(),
      reviewReports: [...review].sort(),
    };
  } catch (error) {
    if ((error as { code?: string }).code !== "P2021") throw error;
    return { ...empty(), available: false, connected: false, complete: false };
  }
}
