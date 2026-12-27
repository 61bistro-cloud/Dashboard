import Link from "next/link";
import { redirect } from "next/navigation";
import { History } from "lucide-react";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getCurrentBusiness } from "@/lib/business";
import { getUi } from "@/lib/i18n/server";
import { calendarMonthLabel, selectCalendarMonth } from "@/lib/calendar";
import {
  financialDateLabel,
  formatFinancialMoney,
} from "@/lib/financial-health";
import { satang } from "@/lib/revenue";
import {
  getStatementImportHistory,
  getStatementImportDetails,
} from "@/lib/statement-import-data";
import { PageHeader } from "@/components/page-header";
import { InlineHelp } from "@/components/inline-help";

export default async function StatementImportHistoryPage({
  searchParams,
}: {
  searchParams: Promise<{
    month?: string;
    accountId?: string;
    cursor?: string;
    batch?: string;
    after?: string;
  }>;
}) {
  const session = await auth();
  if (!session) redirect("/sign-in");
  if (!["OWNER", "ACCOUNTANT"].includes(session.user.role)) redirect("/");
  const business = await getCurrentBusiness(),
    { ui, uiLocale } = await getUi();
  if (!business) return <p className="p-6">{ui("finance.selectBusiness")}</p>;
  const [months, accounts] = await Promise.all([
    prisma.fiscalMonth.findMany({
      orderBy: [{ calendarYear: "asc" }, { calendarMonth: "asc" }],
    }),
    prisma.bankAccount.findMany({
      where: { businessId: business.id },
      orderBy: { sortOrder: "asc" },
      select: { id: true, code: true, name: true, active: true },
    }),
  ]);
  const sp = await searchParams,
    month = sp.month
      ? months.find((m) => String(m.id) === sp.month)
      : selectCalendarMonth(months),
    account = sp.accountId
      ? accounts.find((a) => String(a.id) === sp.accountId)
      : (accounts.find((a) => a.active) ?? accounts[0]);
  if (!month || !account)
    return (
      <div className="p-6 space-y-4">
        <p>{ui("statement.selectHistoryScope")}</p>
        <Link
          href="/bank"
          className="inline-flex min-h-11 items-center underline"
        >
          {ui("statement.backToBank")}
        </Link>
      </div>
    );
  const bankHref = `/bank?${new URLSearchParams({ month: String(month.id), account: account.code })}`;
  const href = (extra: Record<string, string> = {}) =>
    `/bank/imports?${new URLSearchParams({ month: String(month.id), accountId: String(account.id), ...extra })}`;
  const dateTime = (value: string) =>
    new Date(value).toLocaleString(uiLocale === "th" ? "th-TH" : "en-GB", {
      timeZone: "Asia/Bangkok",
    });
  let history: Awaited<ReturnType<typeof getStatementImportHistory>> | null =
      null,
    detail: Awaited<ReturnType<typeof getStatementImportDetails>> | null = null,
    error = false;
  try {
    if (sp.batch)
      detail = await getStatementImportDetails(
        business.id,
        month.id,
        account.id,
        sp.batch,
        sp.after === undefined ? -1 : Number(sp.after)
      );
    else
      history = await getStatementImportHistory(
        business.id,
        month.id,
        account.id,
        sp.cursor ?? null
      );
  } catch (e) {
    if (
      !String((e as { message?: string } | null)?.message).startsWith(
        "statement.err"
      )
    )
      throw e;
    error = true;
  }
  const available = history?.available ?? detail?.available ?? false;
  const field =
    "min-h-11 w-full min-w-0 rounded-input border border-hairline bg-canvas px-3 py-2 text-sm";
  const renderBatch = (row: {
    fileName: string;
    fileHash: string;
    status: string;
    totalRows: number;
    insertedCount: number;
    skippedCount: number;
    excludedCount: number;
    deletedCount: number;
    openingApplied: boolean;
    createdAt: string;
    committedAt: string | null;
  }) => (
    <div className="space-y-3">
      <p className="break-words font-medium">{row.fileName}</p>
      <p className="text-xs text-muted">
        {ui(
          row.status === "COMMITTED"
            ? "statement.savedAt {v0}"
            : "statement.previewAt {v0}",
          { v0: dateTime(row.committedAt ?? row.createdAt) }
        )}
      </p>
      {row.status === "COMMITTED" ? (
        <>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            {[
              ["statement.fileRows", row.totalRows],
              ["statement.inserted", row.insertedCount],
              ["statement.skipped", row.skippedCount],
              ["statement.excluded", row.excludedCount],
            ].map(([label, count]) => (
              <div key={String(label)}>
                <dt className="text-xs text-muted">{ui(String(label))}</dt>
                <dd className="mt-1 font-semibold tabular-nums">{count}</dd>
              </div>
            ))}
          </dl>
          {row.openingApplied && (
            <p className="text-xs text-muted">
              {ui("statement.openingApplied")}
            </p>
          )}
          {row.deletedCount > 0 && (
            <p className="text-sm text-muted">
              {ui("statement.deleted {v0}", { v0: row.deletedCount })}
            </p>
          )}
        </>
      ) : (
        <p className="text-sm text-muted">
          {ui(
            Date.now() - new Date(row.createdAt).getTime() > 24 * 60 * 60 * 1000
              ? "statement.previewExpired"
              : "statement.previewOnly"
          )}
        </p>
      )}
      <details className="text-xs text-muted">
        <summary className="min-h-11 cursor-pointer">
          {ui("statement.fingerprint")}
        </summary>
        <code className="block break-all rounded-input bg-surface p-3">
          {row.fileHash}
        </code>
      </details>
    </div>
  );
  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6 lg:p-8">
      <PageHeader
        icon={History}
        title={ui("statement.history")}
        description={`${business.name} · ${calendarMonthLabel(month, uiLocale)} · ${account.name}`}
      />
      <Link
        href={bankHref}
        className="inline-flex min-h-11 items-center underline underline-offset-4"
      >
        {ui("statement.backToBank")}
      </Link>
      <form
        method="get"
        action="/bank/imports"
        className="grid gap-3 rounded-card border border-hairline p-4 sm:grid-cols-[1fr_1fr_auto]"
      >
        <label className="min-w-0 space-y-1 text-xs text-muted">
          <span>{ui("เลือกเดือน")}</span>
          <select
            aria-label={ui("เลือกเดือน")}
            name="month"
            defaultValue={month.id}
            className={field}
          >
            {months.map((m) => (
              <option key={m.id} value={m.id}>
                {calendarMonthLabel(m, uiLocale)}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0 space-y-1 text-xs text-muted">
          <span>{ui("statement.historyAccount")}</span>
          <select
            aria-label={ui("statement.historyAccount")}
            name="accountId"
            defaultValue={account.id}
            className={field}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.active ? "" : ` · ${ui("statement.inactiveAccount")}`}
              </option>
            ))}
          </select>
        </label>
        <button className="min-h-11 self-end rounded-input border border-hairline px-4 py-2 text-sm">
          {ui("statement.viewHistory")}
        </button>
      </form>
      {error ? (
        <p role="alert" className="text-sm text-muted">
          {ui("statement.errInput")}
        </p>
      ) : !available ? (
        <p
          role="status"
          className="rounded-card border border-hairline p-4 text-sm"
        >
          {ui("finance.notReady")}
        </p>
      ) : (
        <>
          {history?.available && (
            <div className="space-y-4">
              {history.rows.length === 0 && (
                <p className="rounded-card border border-hairline p-4 text-sm text-muted">
                  {ui("statement.emptyHistory")}
                </p>
              )}
              {history.rows.map((row) => (
                <section
                  key={row.id}
                  className="rounded-card border border-hairline p-4 sm:p-5"
                >
                  {row.status === "invalid" ? (
                    <p className="text-sm text-muted">
                      {ui("statement.invalidSource")}
                    </p>
                  ) : (
                    <>
                      {renderBatch(row)}
                      <Link
                        className="mt-2 inline-flex min-h-11 items-center text-sm underline underline-offset-4"
                        href={href({ batch: row.id })}
                      >
                        {ui("statement.viewImportedRows")}
                      </Link>
                    </>
                  )}
                </section>
              ))}
              {history.nextCursor && (
                <Link
                  className="inline-flex min-h-11 items-center rounded-input border border-hairline px-4 py-2 text-sm"
                  href={href({ cursor: history.nextCursor })}
                >
                  {ui("statement.olderHistory")}
                </Link>
              )}
            </div>
          )}
          {detail?.available &&
            (!detail.found || !detail.valid ? (
              <p role="alert" className="text-sm text-muted">
                {ui("statement.invalidSource")}
              </p>
            ) : (
              <div className="space-y-4">
                <section className="rounded-card border border-hairline p-4 sm:p-5">
                  {renderBatch(detail.batch)}
                </section>
                <Link
                  className="inline-flex min-h-11 items-center text-sm underline"
                  href={href()}
                >
                  {ui("statement.allHistory")}
                </Link>
                <div className="space-y-3">
                  {detail.rows.map((row) => (
                    <article
                      key={row.sourceIndex}
                      className="space-y-2 rounded-card border border-hairline p-4"
                    >
                      <h2 className="text-sm font-semibold">
                        {ui("statement.sourceRow {v0}", {
                          v0: row.sourceIndex + 1,
                        })}
                      </h2>
                      {!row.valid ? (
                        <p className="text-sm text-muted">
                          {ui("statement.invalidSource")}
                        </p>
                      ) : (
                        <>
                          <p className="text-xs text-muted">
                            {financialDateLabel(row.original.date, uiLocale)}
                            {row.original.time ? ` · ${row.original.time}` : ""}
                          </p>
                          <p className="break-words text-sm">
                            {row.original.description}
                          </p>
                          <div className="flex flex-wrap gap-4 text-sm tabular-nums">
                            <span>
                              {ui("ฝาก")}:{" "}
                              {formatFinancialMoney(
                                satang(row.original.deposit),
                                uiLocale
                              )}
                            </span>
                            <span>
                              {ui("ถอน")}:{" "}
                              {formatFinancialMoney(
                                satang(row.original.withdraw),
                                uiLocale
                              )}
                            </span>
                          </div>
                          {row.adjusted && (
                            <div className="space-y-1 rounded-input bg-surface p-3 text-sm">
                              <p className="text-xs text-muted">
                                {ui("statement.adjusted")}
                              </p>
                              <p>
                                {financialDateLabel(
                                  row.imported.date,
                                  uiLocale
                                )}
                              </p>
                              <p className="break-words">
                                {row.imported.description}
                              </p>
                            </div>
                          )}
                          <Link
                            href={`${bankHref}#transaction-${row.bankTransactionId}`}
                            className="inline-flex min-h-11 items-center text-sm underline"
                          >
                            {ui("statement.openBankRow")}
                          </Link>
                        </>
                      )}
                    </article>
                  ))}
                </div>
                {detail.nextIndex !== null && (
                  <Link
                    className="inline-flex min-h-11 items-center rounded-input border border-hairline px-4 py-2 text-sm"
                    href={href({
                      batch: sp.batch!,
                      after: String(detail.nextIndex),
                    })}
                  >
                    {ui("statement.nextRows")}
                  </Link>
                )}
              </div>
            ))}
          <InlineHelp title={ui("statement.historyHelp")}>
            <p>{ui("statement.historyHelpText")}</p>
          </InlineHelp>
        </>
      )}
    </div>
  );
}
