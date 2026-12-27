import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { calendarMonthBounds } from "@/lib/calendar";
import { dateInput, bankDate } from "@/lib/revenue";
import { getManualCostData } from "@/lib/manual-cost-data";
import { cashAccountRole, MAX_PLAN_SATANG } from "@/lib/financial-health";
import { financialHash } from "@/lib/financial-version";

import { actualExpenseRevision } from "@/lib/accounting-review-state";

const MAX_BANK_ROWS = 50_000;
type Database = Prisma.TransactionClient;
function scoped(businessId: number) {
  if (!Number.isSafeInteger(businessId) || businessId <= 0)
    throw Error("finance.errInput");
}
/** Adapt existing Float rows once; all new calculations continue in integer satang. */
export function legacyFinancialSatang(value: number, signed = false) {
  if (!Number.isFinite(value)) throw Error("finance.errStored");
  const cents = Math.round(value * 100);
  if (
    !Number.isSafeInteger(cents) ||
    Math.abs(value * 100 - cents) > 0.0001 ||
    (!signed && cents < 0) ||
    Math.abs(cents) > Number(MAX_PLAN_SATANG)
  )
    throw Error("finance.errStored");
  return BigInt(cents);
}

/** A read-only input receipt, not proof that every bank statement was imported. */
export async function getCashReviewInputs(
  businessId: number,
  asOfDate: string,
  db: Database = prisma,
  now = new Date()
) {
  scoped(businessId);
  if (
    !dateInput.safeParse(asOfDate).success ||
    asOfDate > bankDate(now) ||
    Number(asOfDate.slice(0, 4)) < 1900
  )
    throw Error("finance.errDate");
  const calendarYear = Number(asOfDate.slice(0, 4)),
    calendarMonth = Number(asOfDate.slice(5, 7));
  const months = await db.fiscalMonth.findMany({
    where: {
      OR: [
        { calendarYear: { lt: calendarYear } },
        { calendarYear, calendarMonth: { lte: calendarMonth } },
      ],
    },
    select: { id: true, calendarYear: true, calendarMonth: true },
  });
  const selected = months.filter(
    (m) => m.calendarYear === calendarYear && m.calendarMonth === calendarMonth
  );
  if (selected.length !== 1) throw Error("finance.errMonth");
  const monthId = selected[0].id;
  const [accounts, transactions, openings, receipts, costs, expenseRevision] =
    await Promise.all([
      db.bankAccount.findMany({
        where: { businessId },
        select: {
          id: true,
          code: true,
          name: true,
          accountType: true,
          active: true,
        },
        orderBy: { id: "asc" },
        take: 1001,
      }),
      db.bankTransaction.findMany({
        where: {
          businessId,
          date: { lte: new Date(`${asOfDate}T23:59:59.999Z`) },
        },
        select: {
          id: true,
          accountId: true,
          date: true,
          deposit: true,
          withdraw: true,
          balanceAfter: true,
          categoryId: true,
        },
        orderBy: { id: "asc" },
        take: MAX_BANK_ROWS + 1,
      }),
      db.accountOpening.findMany({
        where: { businessId, fiscalMonthId: { in: months.map((m) => m.id) } },
        select: {
          id: true,
          accountId: true,
          fiscalMonthId: true,
          amount: true,
        },
        orderBy: { id: "asc" },
        take: MAX_BANK_ROWS + 1,
      }),
      db.revenueReceipt.findMany({
        where: { businessId, receivedDate: { lte: asOfDate } },
        select: {
          id: true,
          saleId: true,
          receivedDate: true,
          method: true,
          amountSatang: true,
          deductionSatang: true,
          bankTransactionId: true,
          voidedAt: true,
        },
        orderBy: { id: "asc" },
        take: MAX_BANK_ROWS + 1,
      }),
      getManualCostData(businessId, monthId, db),
      actualExpenseRevision(
        db,
        businessId,
        months.map((m) => m.id)
      ),
    ]);
  if (
    accounts.length > 1000 ||
    transactions.length > MAX_BANK_ROWS ||
    openings.length > MAX_BANK_ROWS ||
    receipts.length > MAX_BANK_ROWS
  )
    throw Error("finance.errLimit");
  const active = accounts.filter((a) => a.active);
  const eligible = active.filter((a) =>
    ["asset", "debt"].includes(cashAccountRole(a))
  );
  if (eligible.length > 200) throw Error("finance.errLimit");
  const rows = transactions.map((t) => ({
    id: t.id,
    accountId: t.accountId,
    date: t.date.toISOString(),
    deposit: legacyFinancialSatang(t.deposit),
    withdraw: legacyFinancialSatang(t.withdraw),
    balanceAfter:
      t.balanceAfter === null
        ? null
        : legacyFinancialSatang(t.balanceAfter, true),
    categoryId: t.categoryId,
  }));
  const fingerprint = financialHash({
    kind: "cash-inputs-v1",
    businessId,
    asOfDate,
    accounts,
    months: months
      .map((m) => ({
        id: m.id,
        calendarYear: m.calendarYear,
        calendarMonth: m.calendarMonth,
      }))
      .sort((a, b) => a.id - b.id),
    rows,
    openings: openings.map((r) => ({
      ...r,
      amount: legacyFinancialSatang(r.amount, true),
    })),
    receipts: receipts.map((r) => ({
      ...r,
      voidedAt: r.voidedAt?.toISOString() ?? null,
    })),
    manualCostRevision: costs.revision,
    ...(expenseRevision ? { actualExpenseRevision: expenseRevision } : {}),
    payrollRevision: costs.payrollRevision,
  });
  const suggestions = eligible.map((account) => {
    const own = rows
      .filter((r) => r.accountId === account.id)
      .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
    const latest = own[0];
    const sameTime = latest ? own.filter((r) => r.date === latest.date) : [];
    const unambiguous =
      sameTime.length === 1 &&
      latest.balanceAfter !== null &&
      (cashAccountRole(account) !== "debt" || latest.balanceAfter >= 0n);
    return {
      accountId: account.id,
      latestDate: latest?.date.slice(0, 10) ?? null,
      suggestedBalance: unambiguous ? latest!.balanceAfter : null,
    };
  });
  return {
    businessId,
    asOfDate,
    monthId,
    bounds: calendarMonthBounds({ calendarYear, calendarMonth }),
    accounts,
    eligibleAccounts: eligible,
    accountSnapshot: eligible.map((a) => ({
      accountId: a.id,
      role: cashAccountRole(a) as "asset" | "debt",
    })),
    unknownAccountIds: active
      .filter((a) => cashAccountRole(a) === "unknown")
      .map((a) => a.id),
    fingerprint,
    suggestions,
  };
}

export async function getFinancialVersions(
  businessId: number,
  month: { calendarYear: number; calendarMonth: number },
  db: Database = prisma,
  now = new Date()
) {
  scoped(businessId);
  const bounds = calendarMonthBounds(month),
    today = bankDate(now);
  const asOfDate = bounds.end < today ? bounds.end : today;
  try {
    const [latestPlan, effectivePlan, plans, latestCash, cash, reviews] =
      await Promise.all([
        db.financialPlanVersion.findFirst({
          where: { businessId },
          orderBy: { version: "desc" },
        }),
        db.financialPlanVersion.findFirst({
          where: { businessId, effectiveFrom: { lte: bounds.start } },
          orderBy: [{ effectiveFrom: "desc" }, { version: "desc" }],
        }),
        db.financialPlanVersion.findMany({
          where: { businessId },
          orderBy: { version: "desc" },
          take: 20,
        }),
        db.cashPositionReview.findFirst({
          where: { businessId },
          orderBy: { version: "desc" },
        }),
        db.cashPositionReview.findFirst({
          where: { businessId, asOfDate: { gte: bounds.start, lte: asOfDate } },
          orderBy: [{ asOfDate: "desc" }, { version: "desc" }],
        }),
        db.cashPositionReview.findMany({
          where: {
            businessId,
            asOfDate: { gte: bounds.start, lte: bounds.end },
          },
          orderBy: { version: "desc" },
          take: 20,
        }),
        db.financialAudit.findFirst({
          where: { businessId },
          select: { id: true },
        }),
      ]);
    return {
      available: true as const,
      bounds,
      asOfDate: bounds.start > today ? null : asOfDate,
      latestPlanVersion: latestPlan?.version ?? 0,
      effectivePlan,
      plans,
      latestCashVersion: latestCash?.version ?? 0,
      cash,
      reviews,
    };
  } catch (e) {
    if (["P2021", "P2022"].includes((e as { code?: string }).code ?? ""))
      return { available: false as const };
    throw e;
  }
}
