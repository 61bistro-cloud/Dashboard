import Link from "next/link";
import {
  ArrowRight,
  ChevronDown,
  Wallet,
  Banknote,
  ReceiptText,
  Settings2,
  ChartNoAxesCombined,
  Lightbulb,
  AlertCircle,
} from "lucide-react";
import { useUi } from "@/lib/i18n/use-ui";
import { displayMonth } from "@/lib/i18n/core";
import { fmtTHB } from "@/lib/fiscal";
import type { MonthlyTotals } from "@/lib/pl-calc";
import { InlineHelp } from "./inline-help";

const money = (value: number) => (value === 0 ? "0.00" : fmtTHB(value));

export function PLOverview({
  month,
  months,
  total,
  yearBE,
  yearLabel,
  calendarYear,
  financialSummary,
  canManageCosts,
}: {
  month: MonthlyTotals;
  months: MonthlyTotals[];
  total: MonthlyTotals;
  yearBE: number;
  yearLabel: string;
  calendarYear: number;
  financialSummary?: React.ReactNode;
  canManageCosts: boolean;
}) {
  const { ui, uiLocale } = useUi();
  const empty =
    month.posBillCount === 0 && month.netRevenue === 0 && month.totalCost === 0;
  const missingCosts = month.netRevenue > 0 && month.totalCost === 0;
  const loss = month.netProfit < 0;
  const manageHref = `/cost-setup?month=${month.fiscalMonthId}`;
  const salesHref = `/pos-sales?month=${month.fiscalMonthId}`;
  return (
    <>
      {(empty ||
        missingCosts ||
        (month.posBillCount === 0 && month.totalCost > 0)) && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-card border border-hairline bg-surface px-4 py-3 text-sm"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
          <p>
            {ui(
              empty
                ? "pl.start"
                : missingCosts
                  ? "pl.missingCosts"
                  : "pl.missingSales"
            )}
          </p>
        </div>
      )}

      <section
        aria-label={ui("pl.monthResult")}
        className={`rounded-block p-5 sm:p-7 ${empty || missingCosts ? "border border-hairline bg-surface text-ink" : loss ? "bg-coral text-black" : "bg-mint text-black"}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <h2 className="font-medium">
            {ui(
              empty
                ? "pl.monthResult"
                : missingCosts
                  ? "pl.beforeCosts"
                  : loss
                    ? "pl.netLoss"
                    : "กำไรสุทธิ"
            )}
          </h2>
          <span className="opacity-70">
            {displayMonth(month.fullLabel, uiLocale)}
          </span>
        </div>
        <p
          className="mt-4 break-all text-[40px] font-semibold leading-tight tracking-tight tabular-nums sm:text-6xl"
          data-testid="month-profit"
        >
          {empty ? "—" : money(month.netProfit)}
          {!empty && (
            <span className="ml-2 inline-block text-sm font-normal tracking-normal">
              {ui("บาท")}
            </span>
          )}
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs opacity-75 sm:text-sm">
          <span>{ui("pl.recordedAmounts")}</span>
          {!empty && !missingCosts && month.marginPct != null && (
            <span>
              {ui("pl.margin {v0}", {
                v0: `${(month.marginPct * 100).toFixed(1)}%`,
              })}
            </span>
          )}
        </div>
        <Link
          href={`/daily-pl?month=${month.fiscalMonthId}`}
          className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-pill border border-current/20 px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {ui("pl.viewDaily")}
          <ArrowRight className="h-4 w-4" />
        </Link>
      </section>

      <div className="grid grid-cols-2 gap-3">
        {[
          {
            label: "รายได้",
            value: month.netRevenue,
            Icon: Wallet,
            href: salesHref,
          },
          {
            label: "pl.totalExpenses",
            value: month.totalCost,
            Icon: Banknote,
            href: canManageCosts ? manageHref : undefined,
          },
        ].map(({ label, value, Icon, href }) => (
          <section
            key={label}
            className="min-w-0 rounded-card border border-hairline p-4 sm:p-5"
          >
            <h2 className="flex items-center gap-2 text-sm text-muted">
              <Icon className="h-4 w-4 shrink-0" />
              {ui(label)}
            </h2>
            <p className="mt-2 break-all text-xl font-semibold tracking-tight tabular-nums sm:text-3xl">
              {money(value)}
            </p>
            {href && (
              <Link
                href={href}
                className="mt-2 inline-flex min-h-11 items-center gap-1 text-xs text-muted underline underline-offset-4"
              >
                {ui("ดูรายละเอียด")}
                <ArrowRight className="h-3 w-3" />
              </Link>
            )}
          </section>
        ))}
      </div>

      <details className="group/breakdown rounded-card border border-hairline">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
          {ui("pl.expenseBreakdown")}
          <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open/breakdown:rotate-180" />
        </summary>
        <div className="border-t border-hairline px-4 py-4 text-sm">
          <dl className="space-y-3">
            {[
              ["pl.cogs", month.cogs],
              ["pl.opex", month.labor + month.fixed],
            ].map(([label, value]) => (
              <div
                key={String(label)}
                className="flex flex-wrap justify-between gap-2"
              >
                <dt className="text-muted">{ui(String(label))}</dt>
                <dd className="font-medium tabular-nums">
                  {money(Number(value))}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs text-muted">
            {ui("pl.opexIncludesLabor")}
          </p>
          {canManageCosts && (
            <Link
              href={manageHref}
              className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm underline underline-offset-4"
            >
              {ui("pl.editCosts")}
              <ArrowRight className="h-4 w-4" />
            </Link>
          )}
        </div>
      </details>

      <section
        aria-label={ui("pl.quickActions")}
        className="grid grid-cols-2 gap-3"
      >
        {[
          { label: "pl.recordSales", Icon: ReceiptText, href: salesHref },
          ...(canManageCosts
            ? [{ label: "pl.recordCosts", Icon: Settings2, href: manageHref }]
            : [
                {
                  label: "pl.viewDaily",
                  Icon: ChartNoAxesCombined,
                  href: `/daily-pl?month=${month.fiscalMonthId}`,
                },
              ]),
        ].map(({ label, Icon, href }) => (
          <Link
            key={label}
            href={href}
            className="flex min-h-14 items-center gap-2 rounded-card bg-surface px-4 py-3 text-sm font-medium hover:bg-hairline-soft focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <Icon className="h-4 w-4 shrink-0 text-muted" />
            <span className="min-w-0">{ui(label)}</span>
            <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-muted" />
          </Link>
        ))}
      </section>

      {financialSummary}

      {month.revenueSource === "MANUAL" && (
        <div className="rounded-input bg-surface px-4 py-3 text-sm">
          <p className="text-xs text-muted">
            {ui("revenue.manualRevenueNotice")}
          </p>
          <Link
            href={`/pos-sales?month=${month.fiscalMonthId}&view=receivables`}
            className="mt-1 inline-flex min-h-11 items-center gap-2 underline underline-offset-4"
          >
            {ui("revenue.outstandingLink")}
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      )}
      <section className="rounded-card border border-hairline p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">{ui("pl.yearOverview")}</h2>
          <span className="text-xs text-muted">{yearLabel}</span>
        </div>
        <dl className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          {[
            ["รายได้", total.netRevenue],
            ["pl.totalExpenses", total.totalCost],
            ["pl.profitLoss", total.netProfit],
          ].map(([label, value]) => (
            <div
              key={String(label)}
              className="flex min-w-0 flex-wrap items-baseline justify-between gap-2 sm:block"
            >
              <dt className="text-xs text-muted">{ui(String(label))}</dt>
              <dd className="break-all font-semibold tabular-nums sm:mt-1 sm:text-xl">
                {money(Number(value))}
              </dd>
            </div>
          ))}
        </dl>
        {total.netRevenue > 0 &&
          months.some((m) => m.netRevenue > 0 && m.totalCost === 0) && (
            <p className="mt-3 text-xs text-muted">{ui("pl.yearIncomplete")}</p>
          )}
        {canManageCosts && (
          <div className="mt-3 flex flex-wrap gap-x-5">
            <Link
              href={`/monthly-pl?year=${yearBE}`}
              className="inline-flex min-h-11 items-center gap-2 text-sm underline underline-offset-4"
            >
              {ui("pl.fullReport")}
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href={`/monthly-pl?period=calendar&year=${calendarYear}`}
              className="inline-flex min-h-11 items-center gap-2 text-sm underline underline-offset-4"
            >
              {ui("pl.calendarReport")}
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        )}
      </section>

      <details className="group/months rounded-card border border-hairline">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
          {ui("pl.compareMonths")}
          <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open/months:rotate-180" />
        </summary>
        <div className="divide-y divide-hairline-soft border-t border-hairline">
          {months.map((m) => {
            const hasData =
              m.posBillCount > 0 || m.totalCost > 0 || m.netRevenue !== 0;
            return (
              <Link
                key={m.fiscalMonthId}
                href={`/?month=${m.fiscalMonthId}`}
                aria-current={
                  m.fiscalMonthId === month.fiscalMonthId ? "date" : undefined
                }
                className={`flex min-h-16 items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-surface ${m.fiscalMonthId === month.fiscalMonthId ? "bg-surface" : ""}`}
              >
                <span className="min-w-0">
                  <span className="font-medium">
                    {displayMonth(m.fullLabel, uiLocale)}
                  </span>
                  <span className="mt-1 block text-xs text-muted">
                    {hasData
                      ? ui("pl.revenueValue {v0}", { v0: money(m.netRevenue) })
                      : ui("pl.noData")}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="text-right">
                    <span className="block text-[11px] text-muted">
                      {ui(
                        m.netRevenue > 0 && m.totalCost === 0
                          ? "pl.beforeCosts"
                          : "pl.profitLoss"
                      )}
                    </span>
                    <span
                      className={`tabular-nums font-medium ${hasData && m.netProfit < 0 ? "text-danger" : ""}`}
                    >
                      {hasData ? money(m.netProfit) : "—"}
                    </span>
                  </span>
                  <ArrowRight className="h-4 w-4 text-muted" />
                </span>
              </Link>
            );
          })}
        </div>
      </details>

      {canManageCosts && (
        <Link
          href={`/business-advice?month=${month.fiscalMonthId}`}
          className="flex min-h-12 items-center gap-2 px-1 text-sm text-muted"
        >
          <Lightbulb className="h-4 w-4 shrink-0" />
          <span>{ui("pl.businessAdvice")}</span>
          <ArrowRight className="ml-auto h-4 w-4" />
        </Link>
      )}
      <InlineHelp title={ui("pl.howItWorks")}>
        <ol className="list-decimal space-y-2 pl-5">
          <li>{ui("pl.helpSales")}</li>
          <li>{ui("pl.helpCosts")}</li>
          <li>{ui("pl.helpProfit")}</li>
        </ol>
        <p className="mt-3 text-xs">{ui("pl.helpBank")}</p>
      </InlineHelp>
    </>
  );
}
