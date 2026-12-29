import "server-only";
import type { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getDailyPL } from "@/lib/pl-calc";
import { getFinancialOverview } from "@/lib/financial-overview";
import { legacyFinancialSatang } from "@/lib/financial-data";
import { getRevenueRules } from "@/lib/revenue-data";
import {
  bankDate,
  dateInput,
  revenueSource,
  monthStart,
  type RevenueRule,
} from "@/lib/revenue";
import { salesBusinessDate, operatingDates } from "@/lib/financial-health";
import { calendarMonthBounds } from "@/lib/calendar";

export type WorkflowMonth = {
  id: number;
  calendarYear: number;
  calendarMonth: number;
  daysInMonth: number;
};
export type WorkflowQuery = { month?: string; date?: string; view?: string };
export function resolveWorkflowPeriod(
  months: readonly WorkflowMonth[],
  query: WorkflowQuery,
  rules: RevenueRule[],
  now = new Date()
) {
  const calendarToday = bankDate(now),
    today = salesBusinessDate(revenueSource(rules, calendarToday), now);
  if (query.date && !dateInput.safeParse(query.date).success) return null;
  const requested = query.date
    ? months.find(
        (m) =>
          `${m.calendarYear}-${String(m.calendarMonth).padStart(2, "0")}` ===
          query.date!.slice(0, 7)
      )
    : query.month
      ? months.find((m) => String(m.id) === query.month)
      : months.find(
          (m) =>
            `${m.calendarYear}-${String(m.calendarMonth).padStart(2, "0")}` ===
            today.slice(0, 7)
        );
  if (!requested) return null;
  const bounds = calendarMonthBounds(requested),
    scope = query.view === "month" ? ("month" as const) : ("today" as const);
  const selectedDate =
    query.date ??
    (today >= bounds.start && today <= bounds.end
      ? today
      : bounds.end < today
        ? bounds.end
        : bounds.start);
  return {
    month: requested,
    scope,
    selectedDate,
    today,
    calendarToday,
    future: selectedDate > today,
    todayMonthId:
      months.find(
        (m) =>
          `${m.calendarYear}-${String(m.calendarMonth).padStart(2, "0")}` ===
          today.slice(0, 7)
      )?.id ?? null,
  };
}
type Financial = Awaited<ReturnType<typeof getFinancialOverview>>;
const unavailableFinancial = () => ({ available: false as const });
function sourceWindows(
  rules: RevenueRule[],
  source: "POS" | "MANUAL",
  today: string
) {
  const starts = [
    ...new Set([
      "0001-01-01",
      ...rules.map((r) => monthStart(r.fiscalMonth)).filter((d) => d <= today),
    ]),
  ].sort();
  return starts.flatMap((start, index) =>
    revenueSource(rules, start) === source
      ? [
          {
            gte: start,
            ...(starts[index + 1] ? { lt: starts[index + 1] } : { lte: today }),
          },
        ]
      : []
  );
}
/** Read-only workflow composition. Financial values come from the existing
 * calculators; missing rows are never promoted to confirmed zero sales/cash. */
export async function getWorkflowOverview(
  businessId: number,
  role: Role,
  months: readonly WorkflowMonth[],
  query: WorkflowQuery,
  now = new Date()
) {
  if (!Number.isSafeInteger(businessId) || businessId <= 0)
    throw Error("revenue.errBusiness");
  const rules = await getRevenueRules(businessId),
    period = resolveWorkflowPeriod(months, query, rules, now);
  if (!period) return null;
  const canManage = role === "OWNER" || role === "ACCOUNTANT",
    month = period.month;
  const posWindows = sourceWindows(rules, "POS", period.today),
    manualWindows = sourceWindows(rules, "MANUAL", period.today);
  const historicalDay =
    period.scope === "today" && period.selectedDate !== period.today;
  const contextNow = historicalDay
    ? new Date(period.selectedDate + "T12:00:00Z")
    : now;
  const cashMonth =
    period.scope === "today" && !historicalDay
      ? (months.find(
          (m) =>
            `${m.calendarYear}-${String(m.calendarMonth).padStart(2, "0")}` ===
            period.calendarToday.slice(0, 7)
        ) ?? month)
      : month;
  const financialPromise: Promise<Financial> = canManage
    ? getFinancialOverview(businessId, month, prisma, contextNow).catch(
        unavailableFinancial
      )
    : Promise.resolve(unavailableFinancial());
  const [
    daily,
    financial,
    latestPos,
    latestManual,
    bankPending,
    evidencePending,
    bankCount,
  ] = await Promise.all([
    getDailyPL(month.id, businessId),
    financialPromise,
    posWindows.length
      ? prisma.posBill.findFirst({
          where: {
            businessId,
            OR: posWindows.map((businessDate) => ({ businessDate })),
          },
          orderBy: { businessDate: "desc" },
          select: { businessDate: true },
        })
      : Promise.resolve(null),
    manualWindows.length
      ? prisma.manualSale.findFirst({
          where: {
            businessId,
            voidedAt: null,
            OR: manualWindows.map((saleDate) => ({ saleDate })),
          },
          orderBy: { saleDate: "desc" },
          select: { saleDate: true },
        })
      : Promise.resolve(null),
    canManage
      ? prisma.bankTransaction.count({
          where: { businessId, fiscalMonthId: month.id, categoryId: null },
        })
      : 0,
    canManage
      ? prisma.driveFile.count({
          where: {
            businessId,
            fiscalMonthId: month.id,
            kind: { in: ["SLIP", "BILL"] },
            refType: null,
          },
        })
      : 0,
    canManage
      ? prisma.bankTransaction.count({
          where: { businessId, fiscalMonthId: month.id },
        })
      : 0,
  ]);
  if (!daily) return null;
  const cashFinancial = !canManage
    ? unavailableFinancial()
    : cashMonth.id === month.id
      ? financial
      : await getFinancialOverview(businessId, cashMonth, prisma, now).catch(
          unavailableFinancial
        );
  const recordedDays = daily.days.filter((d) => d.billCount > 0),
    day = daily.days.find((d) => d.date === period.selectedDate) ?? null;
  const knownDay = !!day && day.billCount > 0 && !period.future;
  const monthRecorded = recordedDays.length > 0;
  const monthFuture = calendarMonthBounds(month).start > period.today;
  const hasFutureRows = recordedDays.some((d) => d.date > period.today);
  const missingCosts =
    daily.totals.netRevenue > 0 && daily.totals.totalCost === 0;
  const plan = financial.available ? financial.plan : null;
  const expectedDates = plan
    ? operatingDates(plan, month).filter((date) => date < period.today)
    : [];
  const missingDates = expectedDates.filter(
    (date) => !recordedDays.some((d) => d.date === date)
  );
  const latestCandidates = [
    latestPos && revenueSource(rules, latestPos.businessDate) === "POS"
      ? latestPos.businessDate
      : null,
    latestManual && revenueSource(rules, latestManual.saleDate) === "MANUAL"
      ? latestManual.saleDate
      : null,
  ]
    .filter((d): d is string => !!d)
    .sort();
  const targets =
    financial.available && financial.targets?.status === "ready"
      ? financial.targets
      : null;
  const dayOpen =
    !!plan && operatingDates(plan, month).includes(period.selectedDate);
  const breakEven = targets
    ? period.scope === "month"
      ? targets.breakEven
      : dayOpen
        ? targets.dailyBreakEven
        : null
    : null;
  const salesKnown =
    period.scope === "today"
      ? knownDay
      : monthRecorded && !monthFuture && !hasFutureRows;
  const sales = salesKnown
    ? period.scope === "today"
      ? day!.netSales
      : daily.totals.netRevenue
    : null;
  const profit =
    salesKnown && !missingCosts
      ? period.scope === "today"
        ? day!.profit
        : daily.totals.netProfit
      : null;
  const amountForProgress =
    sales === null ? null : legacyFinancialSatang(sales, true);
  const progress =
    breakEven !== null && amountForProgress !== null
      ? breakEven === 0n
        ? 100
        : Math.max(
            0,
            Math.min(
              100,
              Number((amountForProgress * 10000n) / breakEven) / 100
            )
          )
      : null;
  // A difference between two returned amounts is presentation, not a new BEP formula.
  const shortfall =
    breakEven !== null && amountForProgress !== null
      ? breakEven > amountForProgress
        ? breakEven - amountForProgress
        : 0n
      : null;
  return {
    period,
    canManage,
    source: revenueSource(rules, period.selectedDate),
    daily,
    day,
    financial,
    cashFinancial,
    cashMonthId: cashMonth.id,
    sales,
    profit,
    breakEven,
    progress,
    shortfall,
    monthProfit:
      monthRecorded && !monthFuture && !hasFutureRows && !missingCosts
        ? daily.totals.netProfit
        : null,
    missingCosts,
    missingDates,
    hasFutureRows,
    monthRecorded,
    knownDay,
    latestDate: latestCandidates.at(-1) ?? null,
    bankPending,
    evidencePending,
    bankCount,
  };
}
export type WorkflowOverview = NonNullable<
  Awaited<ReturnType<typeof getWorkflowOverview>>
>;
