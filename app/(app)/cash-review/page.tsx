import Link from "next/link";
import { redirect } from "next/navigation";
import { Wallet } from "lucide-react";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getCurrentBusiness } from "@/lib/business";
import { getUi } from "@/lib/i18n/server";
import { calendarMonthLabel, selectCalendarMonth } from "@/lib/calendar";
import {
  getFinancialVersions,
  getCashReviewInputs,
} from "@/lib/financial-data";
import { decodeCashReview } from "@/lib/financial-version";
import {
  financialDateLabel,
  formatFinancialMoney,
  toFinancialWire,
  type CashReviewInput,
} from "@/lib/financial-health";
import { PageHeader } from "@/components/page-header";
import { CashReviewForm } from "./_components/cash-form";
import { MonthPicker } from "../cost-setup/_components/month-picker";

export default async function CashReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const session = await auth();
  if (!session) redirect("/sign-in");
  if (!["OWNER", "ACCOUNTANT"].includes(session.user.role)) redirect("/");
  const { ui, uiLocale } = await getUi(),
    business = await getCurrentBusiness();
  if (!business) return <p className="p-6">{ui("finance.selectBusiness")}</p>;
  const now = new Date(),
    sp = await searchParams;
  const months = await prisma.fiscalMonth.findMany({
    orderBy: [{ calendarYear: "asc" }, { calendarMonth: "asc" }],
  });
  const selected = sp.month
    ? months.find((m) => String(m.id) === sp.month)
    : selectCalendarMonth(months, now);
  if (!selected) return <p className="p-6">{ui("ไม่พบข้อมูลปีงบ")}</p>;
  const versions = await getFinancialVersions(
    business.id,
    selected,
    prisma,
    now
  );
  const header = (
    <PageHeader
      icon={Wallet}
      title={ui("finance.cashTitle")}
      description={`${business.name} · ${calendarMonthLabel(selected, uiLocale)}`}
    />
  );
  if (!versions.available)
    return (
      <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6 lg:p-8">
        {header}
        <p
          role="status"
          className="rounded-card border border-hairline p-4 text-sm"
        >
          {ui("finance.notReady")}
        </p>
      </div>
    );
  let initial: CashReviewInput | null = null;
  if (versions.cash) {
    try {
      initial = toFinancialWire(decodeCashReview(versions.cash).review);
    } catch {
      /* Historical invalidity is displayed below. */
    }
  }
  let inputs: Awaited<ReturnType<typeof getCashReviewInputs>> | null = null;
  let inputError = false;
  if (versions.asOfDate && session.user.role === "OWNER") {
    try {
      inputs = await getCashReviewInputs(
        business.id,
        versions.asOfDate,
        prisma,
        now
      );
    } catch (e) {
      const message = (e as { message?: unknown } | null)?.message;
      if (typeof message !== "string" || !message.startsWith("finance.err"))
        throw e;
      inputError = true;
    }
  }
  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6 lg:p-8">
      {header}
      <div className="flex flex-wrap gap-4 text-sm">
        <Link
          className="inline-flex min-h-11 items-center underline underline-offset-4"
          href={`/?month=${selected.id}`}
        >
          {ui("pl.overview")}
        </Link>
        <Link
          className="inline-flex min-h-11 items-center underline underline-offset-4"
          href={`/bank?month=${selected.id}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          {ui("finance.bankLink")}
        </Link>
      </div>
      {versions.cash && initial && (
        <p className="text-sm text-muted">
          {ui("finance.previousCash {v0}", {
            v0: financialDateLabel(versions.cash.asOfDate, uiLocale),
          })}
        </p>
      )}
      {inputs ? (
        <CashReviewForm
          key={`${business.id}:${selected.id}`}
          businessId={business.id}
          monthId={selected.id}
          months={months.map((m) => ({
            id: m.id,
            label: calendarMonthLabel(m, uiLocale),
          }))}
          asOfDate={inputs.asOfDate}
          expectedVersion={versions.latestCashVersion}
          fingerprint={inputs.fingerprint}
          accounts={inputs.accounts}
          unknownAccounts={inputs.unknownAccountIds.length > 0}
          suggestions={inputs.suggestions.map((r) => ({
            ...r,
            suggestedBalance:
              r.suggestedBalance === null
                ? null
                : toFinancialWire(r.suggestedBalance),
          }))}
          initial={initial}
        />
      ) : (
        <section className="rounded-card border border-hairline p-4 sm:p-5 space-y-4">
          <MonthPicker
            currentId={selected.id}
            months={months.map((m) => ({
              id: m.id,
              label: calendarMonthLabel(m, uiLocale),
            }))}
          />
          <p role="status" className="text-sm text-muted">
            {ui(
              versions.asOfDate === null
                ? "finance.cashFuture"
                : inputError
                  ? "finance.cashInputsError"
                  : "finance.cashOwnerOnly"
            )}
          </p>
        </section>
      )}
      <details className="rounded-card border border-hairline p-4 sm:p-5">
        <summary className="min-h-11 cursor-pointer text-sm font-semibold">
          {ui("finance.cashHistory")}
        </summary>
        <div className="mt-4 space-y-3">
          {versions.reviews.length === 0 && (
            <p className="text-sm text-muted">{ui("finance.noHistory")}</p>
          )}
          {versions.reviews.map((row) => {
            let data: ReturnType<typeof decodeCashReview> | null = null;
            try {
              data = decodeCashReview(row);
            } catch {
              /* Never present a corrupt amount. */
            }
            return (
              <div
                key={row.id}
                className="rounded-input bg-surface p-3 space-y-2 text-sm"
              >
                <p className="font-medium">
                  {ui("finance.version {v0}", { v0: row.version })} ·{" "}
                  {data
                    ? financialDateLabel(row.asOfDate, uiLocale)
                    : ui("finance.errStored")}
                </p>
                {data && (
                  <dl className="space-y-2">
                    {[
                      ["finance.assetsTotal", data.amount.assets],
                      ["finance.liabilitiesTotal", data.amount.liabilities],
                      ["finance.taxReserve", data.amount.taxReserve],
                      ["finance.workingBuffer", data.amount.workingBuffer],
                      ["finance.ownerSurplus", data.amount.withdrawable],
                    ].map(([label, value]) => (
                      <div
                        key={String(label)}
                        className="flex flex-wrap justify-between gap-2"
                      >
                        <dt className="text-muted">{ui(String(label))}</dt>
                        <dd className="tabular-nums">
                          {formatFinancialMoney(value as bigint, uiLocale)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
                <p className="text-xs text-muted">
                  {ui("finance.recordedAt {v0}", {
                    v0: row.createdAt.toLocaleString(
                      uiLocale === "th" ? "th-TH" : "en-GB",
                      { timeZone: "Asia/Bangkok" }
                    ),
                  })}
                </p>
              </div>
            );
          })}
        </div>
      </details>
    </div>
  );
}
