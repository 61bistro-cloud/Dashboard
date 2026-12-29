import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  getFinancialVersions,
  getCashReviewInputs,
  legacyFinancialSatang,
} from "@/lib/financial-data";
import {
  decodeFinancialPlan,
  cashReviewAvailability,
} from "@/lib/financial-version";
import {
  calculateFinancialTargets,
  salesBusinessDate,
} from "@/lib/financial-health";
import { dateInput, revenueSource } from "@/lib/revenue";
import { getRevenueDays } from "@/lib/revenue-data";
import type { CalendarMonth } from "@/lib/calendar";
import {
  getFoodstoryCoverage,
  type FoodstoryCoverage,
} from "@/lib/foodstory-coverage";

/** Read-only presentation. A missing plan/review is not a zero-valued balance. */
export async function getFinancialOverview(
  businessId: number,
  month: CalendarMonth,
  db: Prisma.TransactionClient = prisma,
  now = new Date()
) {
  const versions = await getFinancialVersions(businessId, month, db, now);
  if (!versions.available) return { available: false as const };
  let planStatus: "missing" | "stored" | "sales" | "ready" = "missing";
  let plan: ReturnType<typeof decodeFinancialPlan>["plan"] | null = null;
  if (versions.effectivePlan) {
    try {
      plan = decodeFinancialPlan(versions.effectivePlan).plan;
      planStatus = "ready";
    } catch {
      planStatus = "stored";
    }
  }
  let source: "POS" | "MANUAL" = "POS";
  let targets: ReturnType<typeof calculateFinancialTargets> | null = null;
  let salesCoverage: FoodstoryCoverage = {
    available: true,
    connected: false,
    complete: true,
    missingReports: [],
    waitingReports: [],
    reviewReports: [],
  };
  if (plan) {
    try {
      const sales = versions.asOfDate
        ? await getRevenueDays(
            businessId,
            versions.bounds.start,
            versions.asOfDate,
            db
          )
        : null;
      source = sales
        ? revenueSource(sales.rules, versions.bounds.start)
        : "POS";
      targets = calculateFinancialTargets(
        plan,
        month,
        sales?.rows.map((r) => {
          if (!dateInput.safeParse(r.date).success)
            throw Error("finance.errStored");
          return {
            date: r.date,
            netSatang: legacyFinancialSatang(r.net, true),
          };
        }) ?? [],
        now,
        salesBusinessDate(source, now)
      );
      if (versions.asOfDate && source === "POS") {
        const through =
          salesBusinessDate(source, now) < versions.asOfDate
            ? salesBusinessDate(source, now)
            : versions.asOfDate;
        if (through >= versions.bounds.start)
          salesCoverage = await getFoodstoryCoverage(
            db,
            businessId,
            versions.bounds.start,
            through,
            now
          );
      }
    } catch (e) {
      const message = (e as { message?: unknown } | null)?.message;
      if (!["finance.errStored", "revenue.errStored"].includes(String(message)))
        throw e;
      planStatus = "sales";
    }
  }
  let cash = cashReviewAvailability(versions.cash, versions.asOfDate, null);
  if (
    cash.status === "unavailable" &&
    cash.reason === "inputs" &&
    versions.asOfDate
  ) {
    try {
      const inputs = await getCashReviewInputs(
        businessId,
        versions.asOfDate,
        db,
        now
      );
      cash = cashReviewAvailability(
        versions.cash,
        versions.asOfDate,
        inputs.fingerprint
      );
    } catch (e) {
      const message = (e as { message?: unknown } | null)?.message;
      if (typeof message !== "string" || !message.startsWith("finance.err"))
        throw e;
      // Keep unavailable; never retain an amount from an unreadable input set.
    }
  }
  return {
    available: true as const,
    planStatus,
    planVersion: versions.effectivePlan?.version ?? null,
    planEffectiveFrom: versions.effectivePlan?.effectiveFrom ?? null,
    plan,
    targets,
    source,
    salesCoverage,
    cash,
    requiredCashAsOfDate: versions.asOfDate,
  };
}
