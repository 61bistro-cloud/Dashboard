import Link from "next/link";
import { ChevronDown, ArrowRight } from "lucide-react";
import { useUi } from "@/lib/i18n/use-ui";
import { dateLocale, displayMonth } from "@/lib/i18n/core";
import { fmtTHB } from "@/lib/fiscal";
import type { DailyRow, MonthlyTotals } from "@/lib/pl-calc";

const money = (value: number) => (value === 0 ? "0.00" : fmtTHB(value));

/** Same report values as the desktop tables, arranged for touch screens. */
export function MobilePLReports({
  rows,
  daily = false,
  missingCosts = false,
}: {
  rows: (MonthlyTotals | DailyRow)[];
  daily?: boolean;
  missingCosts?: boolean;
}) {
  const { ui, uiLocale } = useUi();
  return (
    <div
      className="divide-y divide-hairline md:hidden print:hidden"
      aria-label={ui(daily ? "pl.dailyResults" : "pl.monthlyResults")}
    >
      {rows.map((row) => {
        const isDay = "date" in row;
        const revenue = isDay ? row.netSales : row.netRevenue;
        const profit = isDay ? row.profit : row.netProfit;
        const beforeCosts = isDay
          ? missingCosts && revenue > 0
          : revenue > 0 && row.totalCost === 0;
        const salesRecorded = (isDay ? row.billCount : row.posBillCount) > 0;
        const hasData = isDay
          ? salesRecorded
          : salesRecorded || revenue !== 0 || row.totalCost > 0;
        const label = isDay
          ? new Intl.DateTimeFormat(dateLocale(uiLocale), {
              timeZone: "Asia/Bangkok",
              day: "numeric",
              month: "short",
            }).format(new Date(row.date + "T00:00:00+07:00"))
          : displayMonth(row.fullLabel, uiLocale);
        return (
          <details
            key={isDay ? row.date : row.fiscalMonthId}
            className="group/result"
          >
            <summary className="flex min-h-20 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0">
                <span className="text-sm font-medium">{label}</span>
                <span className="mt-1 block text-xs text-muted">
                  {hasData
                    ? ui("pl.revenueValue {v0}", { v0: money(revenue) })
                    : ui(isDay ? "workflow.noRecordedDay" : "pl.noData")}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="text-right">
                  <span className="block text-[11px] text-muted">
                    {ui(beforeCosts ? "pl.beforeCosts" : "pl.profitLoss")}
                  </span>
                  <span
                    className={`text-sm font-semibold tabular-nums ${hasData && profit < 0 ? "text-danger" : ""}`}
                  >
                    {hasData ? money(profit) : "—"}
                  </span>
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-muted group-open/result:rotate-180" />
              </span>
            </summary>
            <div className="space-y-3 bg-surface px-4 py-4 text-sm">
              <dl className="space-y-2">
                {[
                  ["รายได้", revenue],
                  [
                    daily ? "pl.allocatedCosts" : "pl.totalExpenses",
                    row.totalCost,
                  ],
                  [beforeCosts ? "pl.beforeCosts" : "pl.profitLoss", profit],
                ].map(([name, value]) => (
                  <div
                    key={String(name)}
                    className="flex flex-wrap justify-between gap-2"
                  >
                    <dt className="text-muted">{ui(String(name))}</dt>
                    <dd className="font-medium tabular-nums">
                      {isDay && !salesRecorded && name !== "pl.allocatedCosts"
                        ? ui("workflow.notYetKnown")
                        : money(Number(value))}
                    </dd>
                  </div>
                ))}
              </dl>
              {isDay && (
                <p className="text-xs text-muted">
                  {ui("workflow.allocatedProfit")}
                </p>
              )}
              {!isDay && (
                <Link
                  className="inline-flex min-h-11 items-center gap-2 underline underline-offset-4"
                  href={`/?month=${row.fiscalMonthId}`}
                >
                  {ui("ดูรายละเอียด")}
                  <ArrowRight className="h-4 w-4" />
                </Link>
              )}
            </div>
          </details>
        );
      })}
    </div>
  );
}
