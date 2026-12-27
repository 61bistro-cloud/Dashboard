import Link from "next/link";
import { Target, Wallet, ArrowRight } from "lucide-react";
import { auth } from "@/auth";
import { getCurrentBusiness } from "@/lib/business";
import { getUi } from "@/lib/i18n/server";
import { getFinancialOverview } from "@/lib/financial-overview";
import {
  formatFinancialMoney,
  financialDateLabel,
} from "@/lib/financial-health";

export async function FinancialOverviewPanels({
  businessId,
  month,
}: {
  businessId: number;
  month: { id: number; calendarYear: number; calendarMonth: number };
}) {
  const session = await auth();
  if (!session || !["OWNER", "ACCOUNTANT"].includes(session.user.role))
    return null;
  const business = await getCurrentBusiness();
  if (!business || business.id !== businessId) return null;
  const { ui, uiLocale } = await getUi();
  const data = await getFinancialOverview(businessId, month);
  if (!data.available) return null;
  const target = data.targets;
  const salesComplete = data.salesCoverage?.complete !== false;
  const money = (value: bigint | null) =>
    value === null ? "—" : formatFinancialMoney(value, uiLocale);
  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-2">
      <section
        className="min-w-0 rounded-card border border-hairline p-4 sm:p-5"
        aria-label={ui("finance.targetsTitle")}
      >
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Target className="h-4 w-4" />
          {ui("finance.targetsTitle")}
        </h2>
        {target?.status === "ready" ? (
          <>
            <dl className="mt-4 grid grid-cols-2 gap-4">
              {[
                ["finance.dailyBep", target.dailyBreakEven],
                ["finance.dailyTarget", target.dailyTarget],
              ].map(([label, value]) => (
                <div className="min-w-0" key={String(label)}>
                  <dt className="text-xs text-muted">{ui(String(label))}</dt>
                  <dd className="mt-1 break-all text-xl font-semibold tabular-nums sm:text-2xl">
                    {money(value as bigint)}
                  </dd>
                </div>
              ))}
            </dl>
            {target.phase === "future" ? (
              <p className="mt-3 text-xs text-muted">
                {ui("finance.futurePlan")}
              </p>
            ) : (
              <div className="mt-4 border-t border-hairline pt-3 text-sm space-y-2">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-muted">
                    {ui("finance.salesRecorded")}
                  </span>
                  <span className="font-medium tabular-nums">
                    {money(target.actual)}
                  </span>
                </div>
                {!salesComplete && (
                  <p
                    role="status"
                    className="text-xs text-amber-600 dark:text-amber-400"
                  >
                    {ui(
                      data.salesCoverage?.available
                        ? "foodstory.coveragePartial"
                        : "foodstory.sourceUnavailable"
                    )}
                  </p>
                )}
                {target.todayTarget !== null && (
                  <>
                    <div className="flex flex-wrap justify-between gap-2">
                      <span className="text-muted">
                        {ui("finance.daySales {v0}", {
                          v0: financialDateLabel(target.today, uiLocale),
                        })}
                      </span>
                      <span className="tabular-nums">
                        {money(target.actualToday)}
                      </span>
                    </div>
                    {salesComplete && (
                      <div className="flex flex-wrap justify-between gap-2">
                        <span className="text-muted">
                          {ui(
                            target.todayGap! >= 0n
                              ? "finance.gapAbove"
                              : "finance.gapBelow"
                          )}
                        </span>
                        <span className="font-medium tabular-nums">
                          {money(
                            target.todayGap! < 0n
                              ? -target.todayGap!
                              : target.todayGap!
                          )}
                        </span>
                      </div>
                    )}
                  </>
                )}
                {salesComplete && target.remainingDailyTarget !== null && (
                  <p className="text-xs text-muted">
                    {ui("finance.remainingTarget {v0} {v1}", {
                      v0: money(target.remainingDailyTarget),
                      v1: target.remainingOpenDays,
                    })}
                  </p>
                )}
                {target.unplannedSalesDates.length > 0 && (
                  <p className="text-xs text-muted">
                    {ui("finance.unplannedSales")}
                  </p>
                )}
              </div>
            )}
          </>
        ) : (
          <p className="mt-3 text-sm text-muted">
            {ui(
              data.planStatus === "stored"
                ? "finance.errStored"
                : data.planStatus === "sales"
                  ? "finance.salesUnavailable"
                  : target?.status === "unavailable"
                    ? target.reason
                    : "finance.noPlan"
            )}
          </p>
        )}
        <Link
          className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm underline underline-offset-4"
          href={`/financial-plan?month=${month.id}`}
        >
          {ui("finance.planLink")}
          <ArrowRight className="h-4 w-4" />
        </Link>
      </section>
      <section
        className="min-w-0 rounded-card border border-hairline p-4 sm:p-5"
        aria-label={ui("finance.ownerSurplus")}
      >
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Wallet className="h-4 w-4" />
          {ui("finance.ownerSurplus")}
        </h2>
        {data.cash.status === "ready" ? (
          <>
            <p className="mt-3 break-all text-3xl font-semibold tabular-nums">
              {money(data.cash.amount.withdrawable)}
            </p>
            <p className="mt-2 text-xs text-muted">
              {ui("finance.cashConfirmedAsOf {v0}", {
                v0: financialDateLabel(data.cash.asOfDate, uiLocale),
              })}
            </p>
            <details className="mt-3 text-sm">
              <summary className="min-h-11 cursor-pointer text-muted">
                {ui("finance.reservesDetails")}
              </summary>
              <dl className="mt-2 space-y-2">
                {[
                  ["finance.assetsTotal", data.cash.amount.assets],
                  ["finance.liabilitiesTotal", data.cash.amount.liabilities],
                  ["finance.taxReserve", data.cash.amount.taxReserve],
                  ["finance.workingBuffer", data.cash.amount.workingBuffer],
                ].map(([label, value]) => (
                  <div
                    key={String(label)}
                    className="flex flex-wrap justify-between gap-2"
                  >
                    <dt className="text-muted">{ui(String(label))}</dt>
                    <dd className="tabular-nums">{money(value as bigint)}</dd>
                  </div>
                ))}
              </dl>
            </details>
            {data.cash.amount.shortfall > 0n && (
              <p className="mt-3 text-sm text-danger">
                {ui("finance.shortfall {v0}", {
                  v0: money(data.cash.amount.shortfall),
                })}
              </p>
            )}
          </>
        ) : (
          <>
            <p className="mt-3 text-3xl font-semibold">—</p>
            <p className="mt-2 text-sm text-muted">
              {ui(`finance.cashStatus.${data.cash.reason}`)}
            </p>
          </>
        )}
        {data.requiredCashAsOfDate !== null && (
          <Link
            className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm underline underline-offset-4"
            href={`/cash-review?month=${month.id}`}
          >
            {ui(
              session.user.role === "OWNER"
                ? "finance.reviewCash"
                : "finance.cashHistoryLink"
            )}
            <ArrowRight className="h-4 w-4" />
          </Link>
        )}
      </section>
    </div>
  );
}
