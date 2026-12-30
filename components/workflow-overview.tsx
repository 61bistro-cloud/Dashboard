import Link from "next/link";
import {
  ArrowRight,
  AlertCircle,
  Target,
  Wallet,
  ReceiptText,
  TrendingUp,
  ChevronDown,
} from "lucide-react";
import { getUi } from "@/lib/i18n/server";
import { calendarMonthLabel } from "@/lib/calendar";
import {
  financialDateLabel,
  formatFinancialMoney,
} from "@/lib/financial-health";
import { fmtTHB } from "@/lib/fiscal";
import type { WorkflowOverview } from "@/lib/workflow-overview";
import { MonthPicker } from "@/app/(app)/cost-setup/_components/month-picker";
import { OwnerTrialGuide } from "@/components/owner-trial-guide";

export async function WorkflowOverviewView({
  businessName,
  data,
  months,
  owner,
}: {
  businessName: string;
  data: WorkflowOverview;
  months: { id: number; calendarYear: number; calendarMonth: number }[];
  owner: boolean;
}) {
  const { ui, uiLocale } = await getUi(),
    { period } = data,
    month = period.month;
  const money = (value: number | null) =>
    value === null
      ? ui("workflow.notYetKnown")
      : value === 0
        ? "0.00"
        : fmtTHB(value);
  const cash = data.cashFinancial.available ? data.cashFinancial.cash : null;
  const dayScope = period.scope === "today",
    isToday = period.selectedDate === period.today;
  const cashReady = cash?.status === "ready";
  const deficit = data.profit !== null && data.profit < 0;
  const href = (path: string) => `${path}?month=${month.id}`;
  const todayHref = period.todayMonthId
    ? `/?month=${period.todayMonthId}&view=today&date=${period.today}`
    : "/";
  return (
    <div
      className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6 lg:p-8"
      data-testid="workflow-overview"
    >
      <header className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted">
              {ui("workflow.overview")}
            </p>
            <h1 className="mt-1 break-words text-2xl font-semibold tracking-tight">
              {businessName}
            </h1>
          </div>
          <MonthPicker
            months={months.map((m) => ({
              id: m.id,
              label: calendarMonthLabel(m, uiLocale),
            }))}
            currentId={month.id}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <nav
            aria-label={ui("workflow.summaryPeriod")}
            className="inline-flex rounded-pill border border-hairline bg-surface p-1 text-sm"
          >
            <Link
              href={todayHref}
              aria-current={dayScope && isToday ? "page" : undefined}
              className={`inline-flex min-h-11 items-center rounded-pill px-5 ${dayScope && isToday ? "bg-ink font-medium text-canvas" : "text-muted"}`}
            >
              {ui("workflow.today")}
            </Link>
            <Link
              href={`/?month=${month.id}&view=month`}
              aria-current={!dayScope ? "page" : undefined}
              className={`inline-flex min-h-11 items-center rounded-pill px-5 ${!dayScope ? "bg-ink font-medium text-canvas" : "text-muted"}`}
            >
              {ui("workflow.thisMonth")}
            </Link>
          </nav>
          <form
            action="/"
            method="get"
            className="flex min-w-0 flex-wrap items-center gap-2"
          >
            <input type="hidden" name="view" value="today" />
            <label className="text-xs text-muted" htmlFor="overview-date">
              {ui("workflow.chooseDay")}
            </label>
            <input
              id="overview-date"
              type="date"
              name="date"
              defaultValue={period.selectedDate}
              required
              className="min-h-11 max-w-full rounded-input border border-hairline bg-canvas px-3 text-base"
            />
            <button className="min-h-11 rounded-pill border border-hairline px-4 text-sm">
              {ui("workflow.view")}
            </button>
          </form>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <span>
            {dayScope
              ? financialDateLabel(period.selectedDate, uiLocale)
              : calendarMonthLabel(month, uiLocale)}
          </span>
          <span>
            {ui(
              data.source === "POS"
                ? "workflow.posRecorded"
                : "workflow.manualRecorded"
            )}
          </span>
          <span>{ui("บาท")}</span>
          {data.latestDate && (
            <span>
              {ui("workflow.latestDate {v0}", {
                v0: financialDateLabel(data.latestDate, uiLocale),
              })}
            </span>
          )}
        </div>
      </header>

      {(period.future ||
        data.hasFutureRows ||
        !data.monthRecorded ||
        data.missingCosts ||
        data.missingDates.length > 0) && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-card border border-hairline bg-surface p-4 text-sm"
        >
          <AlertCircle
            aria-hidden="true"
            className="mt-0.5 h-4 w-4 shrink-0 text-muted"
          />
          <div>
            <p>
              {ui(
                period.future
                  ? "workflow.futurePeriod"
                  : data.hasFutureRows
                    ? "workflow.futureRecords"
                    : !data.monthRecorded
                      ? "workflow.noSales"
                      : data.missingCosts
                        ? "workflow.missingCosts"
                        : "workflow.salesGaps {v0}",
                { v0: data.missingDates.length }
              )}
            </p>
            <Link
              href={href(
                data.missingCosts && data.canManage
                  ? "/cost-setup"
                  : "/pos-sales"
              )}
              className="mt-1 inline-flex min-h-11 items-center gap-1 font-medium underline underline-offset-4"
            >
              {ui(
                data.missingCosts && data.canManage
                  ? "workflow.checkCosts"
                  : "workflow.checkSales"
              )}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      )}

      <section
        id="summary"
        aria-label={ui("workflow.businessSummary")}
        className="grid min-w-0 grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:gap-4"
      >
        <article
          className={`min-w-0 rounded-card border p-4 sm:p-5 ${data.profit === null ? "border-hairline bg-surface" : deficit ? "border-transparent bg-coral text-black" : "border-transparent bg-mint text-black"}`}
        >
          <h2 className="flex items-center gap-2 text-sm font-medium">
            <TrendingUp aria-hidden="true" className="h-4 w-4 shrink-0" />
            {ui(dayScope ? "workflow.dayProfit" : "workflow.monthProfit")}
          </h2>
          <p
            data-testid="workflow-profit"
            className="mt-4 break-words text-2xl font-semibold tracking-tight tabular-nums sm:text-4xl"
          >
            {money(data.profit)}
          </p>
          <p className="mt-2 text-xs leading-5 opacity-80">
            {ui(
              dayScope ? "workflow.allocatedProfit" : "workflow.recordedProfit"
            )}
          </p>
          <p className="mt-2 text-xs leading-5 opacity-80">
            {ui("workflow.monthCosts {v0}", {
              v0: money(data.daily.totals.totalCost),
            })}
          </p>
          {dayScope && data.monthProfit !== null && (
            <p className="mt-2 text-xs">
              {ui("workflow.fullMonthProfit {v0}", {
                v0: fmtTHB(data.monthProfit),
              })}
            </p>
          )}
          <Link
            href={href("/daily-pl")}
            className="mt-2 inline-flex min-h-11 items-center gap-1 text-xs underline underline-offset-4"
          >
            {ui("workflow.viewProfitDetails")}
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </article>
        <article className="min-w-0 rounded-card border border-hairline p-4 sm:p-5">
          <h2 className="flex items-center gap-2 text-sm font-medium">
            <ReceiptText aria-hidden="true" className="h-4 w-4 shrink-0" />
            {ui(dayScope ? "workflow.daySales" : "workflow.monthSales")}
          </h2>
          <p
            data-testid="workflow-sales"
            className="mt-4 break-words text-2xl font-semibold tracking-tight tabular-nums sm:text-4xl"
          >
            {money(data.sales)}
          </p>
          <p className="mt-2 text-xs leading-5 text-muted">
            {ui("workflow.recordedSalesHint")}
          </p>
          <span className="mt-2 inline-flex rounded-pill bg-surface px-2 py-1 text-[11px] text-muted">
            {ui(
              data.source === "POS"
                ? "workflow.coverageUnverified"
                : "workflow.manualCoverageUnverified"
            )}
          </span>
          <Link
            href={href("/pos-sales")}
            className="mt-2 flex min-h-11 items-center gap-1 text-xs underline underline-offset-4"
          >
            {ui("workflow.viewSales")}
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </article>
        {data.canManage && (
          <>
            <article className="min-w-0 rounded-card border border-hairline p-4 sm:p-5">
              <h2 className="flex items-center gap-2 text-sm font-medium">
                <Target aria-hidden="true" className="h-4 w-4 shrink-0" />
                {ui(dayScope ? "workflow.dayBep" : "workflow.monthBep")}
              </h2>
              <p
                data-testid="workflow-bep"
                className="mt-4 break-words text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl"
              >
                {data.breakEven === null
                  ? ui("workflow.notYetKnown")
                  : formatFinancialMoney(data.breakEven, uiLocale)}
              </p>
              {data.progress !== null ? (
                <>
                  <div
                    role="progressbar"
                    aria-label={ui("workflow.bepProgress")}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={data.progress}
                    className="mt-4 h-2 overflow-hidden rounded-pill bg-surface"
                  >
                    <div
                      className="h-full rounded-pill bg-accent"
                      style={{ width: `${data.progress}%` }}
                    />
                  </div>
                  <p className="mt-2 text-xs text-muted">
                    {ui(
                      data.shortfall === 0n
                        ? "workflow.reachedRecordedBep"
                        : "workflow.bepRemaining {v0}",
                      {
                        v0:
                          data.shortfall === null
                            ? "—"
                            : formatFinancialMoney(data.shortfall, uiLocale),
                      }
                    )}
                  </p>
                </>
              ) : (
                <p className="mt-2 text-xs leading-5 text-muted">
                  {ui(
                    data.breakEven === null
                      ? "workflow.configureBep"
                      : "workflow.bepNeedsSales"
                  )}
                </p>
              )}
              <Link
                href={href("/financial-plan")}
                className="mt-2 inline-flex min-h-11 items-center gap-1 text-xs underline underline-offset-4"
              >
                {ui("workflow.planTargets")}
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </article>
            <article className="min-w-0 rounded-card border border-hairline p-4 sm:p-5">
              <h2 className="flex items-center gap-2 text-sm font-medium">
                <Wallet aria-hidden="true" className="h-4 w-4 shrink-0" />
                {ui("workflow.usableCash")}
              </h2>
              <p
                data-testid="workflow-cash"
                className="mt-4 break-words text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl"
              >
                {cashReady
                  ? formatFinancialMoney(cash.amount.withdrawable, uiLocale)
                  : ui("workflow.notYetKnown")}
              </p>
              <p className="mt-2 text-xs leading-5 text-muted">
                {cashReady
                  ? ui("workflow.cashAsOf {v0}", {
                      v0: financialDateLabel(cash.asOfDate, uiLocale),
                    })
                  : ui("workflow.cashUnconfirmed")}
              </p>
              <p className="mt-2 text-xs leading-5 text-muted">
                {ui(
                  cashReady
                    ? "workflow.cashIsSeparate"
                    : "workflow.cashNeedsReserveReview"
                )}
              </p>
              <Link
                href={`/cash-review?month=${data.cashMonthId}`}
                className="mt-2 inline-flex min-h-11 items-center gap-1 text-xs font-medium underline underline-offset-4"
              >
                {ui(owner ? "workflow.reviewCash" : "finance.cashHistoryLink")}
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </article>
          </>
        )}
      </section>

      <section
        aria-label={ui("workflow.threeSteps")}
        className="rounded-card border border-hairline p-4 sm:p-5"
      >
        <h2 className="text-sm font-semibold">{ui("workflow.finishToday")}</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          {[
            {
              number: 1,
              title: "workflow.stepOne",
              links: [
                { label: "workflow.enterSales", href: href("/pos-sales") },
                ...(data.canManage
                  ? [
                      {
                        label: "workflow.enterExpenses",
                        href: href("/cost-setup"),
                      },
                    ]
                  : []),
              ],
            },
            {
              number: 2,
              title: "workflow.stepTwo",
              links: data.canManage
                ? [
                    { label: "workflow.checkTransfers", href: href("/bank") },
                    {
                      label: "workflow.reviewCash",
                      href: `/cash-review?month=${data.cashMonthId}`,
                    },
                  ]
                : [{ label: "workflow.viewSales", href: href("/pos-sales") }],
            },
            {
              number: 3,
              title: "workflow.stepThree",
              links: [
                { label: "workflow.dailyReport", href: href("/daily-pl") },
                ...(data.canManage
                  ? [
                      {
                        label: "workflow.monthlyReport",
                        href: `/monthly-pl?month=${month.id}&period=calendar&year=${month.calendarYear}`,
                      },
                    ]
                  : []),
              ],
            },
          ].map((step) => (
            <div
              key={step.number}
              className="min-w-0 rounded-input bg-surface p-3"
            >
              <h3 className="flex items-center gap-2 text-sm font-medium">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-pill bg-canvas text-xs">
                  {step.number}
                </span>
                {ui(step.title)}
              </h3>
              <div className="mt-2 space-y-1">
                {step.links.map((link) => (
                  <Link
                    key={link.href}
                    href={link.href}
                    className="flex min-h-11 items-center justify-between gap-2 text-xs underline underline-offset-4"
                  >
                    {ui(link.label)}
                    <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      {data.canManage && (data.bankPending > 0 || data.evidencePending > 0) && (
        <section
          aria-label={ui("workflow.toReview")}
          className="rounded-card border border-hairline p-4 text-sm"
        >
          <h2 className="font-semibold">{ui("workflow.toReview")}</h2>
          {data.bankPending > 0 && (
            <Link
              href={href("/bank")}
              className="mt-2 flex min-h-11 items-center justify-between gap-2 underline underline-offset-4"
            >
              {ui("workflow.bankPending {v0}", { v0: data.bankPending })}
              <ArrowRight className="h-4 w-4 shrink-0" />
            </Link>
          )}
          {data.evidencePending > 0 && (
            <Link
              href={href("/bank/evidence")}
              className="mt-2 flex min-h-11 items-center justify-between gap-2 underline underline-offset-4"
            >
              {ui("workflow.evidencePending {v0}", {
                v0: data.evidencePending,
              })}
              <ArrowRight className="h-4 w-4 shrink-0" />
            </Link>
          )}
        </section>
      )}
      {owner && data.canManage && (
        <OwnerTrialGuide
          ui={ui}
          source={data.source}
          month={month}
          cashMonthId={data.cashMonthId}
        />
      )}
      <details className="group/guide rounded-card border border-hairline text-sm">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
          {ui("workflow.understandNumbers")}
          <ChevronDown
            aria-hidden="true"
            className="h-4 w-4 shrink-0 transition-transform group-open/guide:rotate-180"
          />
        </summary>
        <div className="space-y-2 border-t border-hairline px-4 py-3 text-xs leading-6 text-muted">
          <p>{ui("workflow.dailyProfitGuide")}</p>
          <p>{ui("workflow.revenueGuide")}</p>
          <p>{ui("workflow.cashGuide")}</p>
          {data.source === "POS" && <p>{ui("workflow.posDayGuide")}</p>}
        </div>
      </details>
    </div>
  );
}
