import { calendarMonthLabel } from "@/lib/calendar";
import { BankReceiptList } from "@/components/revenue/bank-receipt-list";
import { getRevenueRules } from "@/lib/revenue-data";
import {
  revenueSource,
  monthStart as revenueMonthStart,
  baht,
} from "@/lib/revenue";
import { supportsStatement } from "@/lib/bank-account-options";
import { displayMonth } from "@/lib/i18n/core";

import { useUi } from "@/lib/i18n/use-ui";
import { getUi } from "@/lib/i18n/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import {
  Landmark,
  CreditCard,
  Banknote,
  Bike,
  ArrowLeftRight,
  Check,
  Circle,
  AlertCircle,
  X,
  ArrowUpRight,
  ArrowDownRight,
  ChartBar,
} from "lucide-react";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getCurrentFiscalMonth } from "@/lib/fiscal-server";
import { fmtTHB } from "@/lib/fiscal";
import { getCurrentBusiness } from "@/lib/business";
import {
  getBankMonth,
  getCategorySummary,
  getReconciliation,
  RECON_STATUS_STYLE,
} from "@/lib/bank-calc";
import { MonthPicker } from "../cost-setup/_components/month-picker";
import { AccountTabs } from "./_components/account-tabs";
import { AccountManager } from "./_components/account-manager";
import { CategoryManager } from "./_components/category-manager";
import { TransactionTable } from "./_components/transaction-table";
import { AddTransactionForm } from "./_components/add-transaction-form";
import { OpeningBalanceForm } from "./_components/opening-balance-form";
import { StatementUpload } from "./_components/statement-upload";
import { getStatementOrigins } from "@/lib/statement-import-data";
import { PageHeader } from "@/components/page-header";
import { BankLogo } from "@/components/bank-logo";
import { StatusDot } from "@/lib/icons";
import type { LucideIcon } from "lucide-react";

const RECON_ICONS: Record<string, LucideIcon> = {
  check: Check,
  dot: Circle,
  alert: AlertCircle,
  x: X,
  circle: Circle,
};

const CHANNEL_ICONS: Record<string, LucideIcon> = {
  EDC_PROMPTPAY: CreditCard,
  CASH: Banknote,
  GRAB: Bike,
  LINEMAN: Bike,
};

function KindBadge({
  kind,
}: {
  kind: "INCOME" | "EXPENSE" | "TRANSFER" | "UNCATEGORIZED";
}) {
  const { ui, uiLocale } = useUi();
  const map = {
    INCOME: { label: ui("รายรับ"), cls: "bg-emerald-50 text-emerald-700" },
    EXPENSE: { label: ui("รายจ่าย"), cls: "bg-red-50 text-red-700" },
    TRANSFER: { label: ui("โอน"), cls: "bg-surface text-ink/75" },
    UNCATEGORIZED: { label: ui("ไม่ระบุ"), cls: "bg-surface text-muted" },
  } as const;
  const m = map[kind];
  return (
    <span className={`inline-flex rounded-pill px-2 py-0.5 text-xs ${m.cls}`}>
      {displayMonth(m.label, uiLocale)}
    </span>
  );
}

type SearchParams = Promise<{ month?: string; account?: string }>;

export default async function BankPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const { ui, uiLocale } = await getUi();
  const session = await auth();
  if (!session) redirect("/sign-in");
  if (session.user.role !== "OWNER" && session.user.role !== "ACCOUNTANT") {
    redirect("/");
  }

  const business = await getCurrentBusiness();
  if (!business) {
    return (
      <div className="p-8">
        <PageHeader icon={Landmark} title={ui("Bank & Reconciliation")} />
        <p className="mt-4 text-red-600">
          {ui("คุณยังไม่ได้รับสิทธิ์เข้าถึงธุรกิจใดๆ — ติดต่อเจ้าของร้าน")}
        </p>
      </div>
    );
  }

  const sp = await searchParams;

  const [allMonths, allAccounts, categories, revenueRules] = await Promise.all([
    prisma.fiscalMonth.findMany({
      orderBy: [{ year: { yearBE: "desc" } }, { monthIndex: "asc" }],
      include: { year: true },
    }),
    prisma.bankAccount.findMany({
      where: { businessId: business.id },
      orderBy: { sortOrder: "asc" },
    }),
    prisma.transactionCategory.findMany({
      where: { active: true, businessId: business.id },
      orderBy: [{ kind: "asc" }, { sortOrder: "asc" }],
    }),
    getRevenueRules(business.id),
  ]);

  const accounts = allAccounts.filter((account) => account.active);

  if (allMonths.length === 0) {
    return (
      <div className="p-8">
        <PageHeader icon={Landmark} title={ui("Bank & Reconciliation")} />
        <p className="mt-4 text-red-600">{ui("statement.noPeriod")}</p>
      </div>
    );
  }

  // No accounts yet (e.g. all removed) — let the user add the first one.
  if (accounts.length === 0) {
    return (
      <div className="p-4 sm:p-6 lg:p-8 max-w-[1400px] mx-auto space-y-6">
        <PageHeader
          icon={Landmark}
          title={ui("Bank & Reconciliation")}
          description={ui(
            "{v0} — ยังไม่มีบัญชี เพิ่มบัญชี/ช่องทางแรกได้เลยด้านล่าง",
            { v0: business.name }
          )}
        />
        <AccountManager businessId={business.id} accounts={allAccounts} />
      </div>
    );
  }

  const requestedMonth = sp.month ? Number(sp.month) : null;
  const currentMonth =
    (requestedMonth ? allMonths.find((m) => m.id === requestedMonth) : null) ??
    (await getCurrentFiscalMonth()) ??
    allMonths[0];

  const manualRevenue =
    revenueSource(revenueRules, revenueMonthStart(currentMonth)) === "MANUAL";
  const showSalesReceipts = revenueRules.some((r) => r.source === "MANUAL");
  const receipts = showSalesReceipts
    ? await prisma.revenueReceipt.groupBy({
        by: ["bankTransactionId"],
        where: {
          businessId: business.id,
          voidedAt: null,
          bankTransaction: { fiscalMonthId: currentMonth.id },
        },
        _sum: { amountSatang: true },
      })
    : [];
  const receiptAmounts = new Map(
    receipts.map((r) => [r.bankTransactionId, baht(r._sum.amountSatang ?? 0n)])
  );
  const requestedAccount = sp.account ?? accounts[0].code;
  const currentAccount =
    accounts.find((a) => a.code === requestedAccount) ?? accounts[0];

  // Load data for ALL accounts in this month (for summary cards) + selected account detail
  const [allAccountData, selectedData, catSummary, recon, linkedEvidence] =
    await Promise.all([
      Promise.all(
        accounts.map((a) =>
          getBankMonth(currentMonth.id, a.id, business.id).then((d) => ({
            account: a,
            ...d,
          }))
        )
      ),
      getBankMonth(currentMonth.id, currentAccount.id, business.id),
      getCategorySummary(currentMonth.id, business.id),
      manualRevenue
        ? Promise.resolve([])
        : getReconciliation(currentMonth.id, business.id),
      prisma.driveFile.findMany({
        where: {
          businessId: business.id,
          fiscalMonthId: currentMonth.id,
          refType: "BANK_TX",
        },
        select: { id: true, name: true, webViewLink: true, refId: true },
      }),
    ]);

  const statementOrigins = supportsStatement(currentAccount)
    ? await getStatementOrigins(business.id, currentMonth.id, currentAccount.id)
    : { available: false as const, reason: "channel" };
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-[1400px] mx-auto space-y-6">
      <PageHeader
        icon={Landmark}
        title={ui("Bank & Reconciliation")}
        description={ui("statement.bankDescription")}
        action={
          <MonthPicker
            months={allMonths.map((m) => ({
              id: m.id,
              label: calendarMonthLabel(m, uiLocale, "short"),
            }))}
            currentId={currentMonth.id}
          />
        }
      />

      {/* Account summary cards — click to switch active account */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {allAccountData.map((a) => {
          const isCard = a.account.accountType === "CREDIT_CARD";
          // For credit cards: outstanding = -closing (positive number = debt)
          const outstanding = isCard ? -a.closing : null;
          const isActive = a.account.code === currentAccount.code;
          return (
            <Link
              key={a.account.id}
              href={`/bank?month=${currentMonth.id}&account=${a.account.code}`}
              scroll={false}
              aria-label={ui("เลือกบัญชี {v0}", { v0: a.account.name })}
              aria-current={isActive ? "page" : undefined}
              className={
                "block rounded-card border p-4 transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-ink/30 " +
                (isActive
                  ? "border-ink bg-surface"
                  : "border-hairline bg-canvas hover:border-ink/40 hover:bg-surface/50")
              }
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5 font-semibold">
                  <BankLogo
                    code={a.account.code}
                    name={a.account.name}
                    size={32}
                  />
                  <span>
                    {a.account.name}
                    {isCard && (
                      <span className="ml-2 inline-flex items-center rounded-pill bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-900">
                        {ui("บัตรเครดิต")}
                      </span>
                    )}
                  </span>
                </div>
                <div className="text-xs text-muted">
                  {a.txCount} {ui("รายการ")}
                </div>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                <div>
                  <div className="text-muted">
                    {isCard ? ui("ยกมาค้างชำระ") : ui("ยกมา")}
                  </div>
                  <div className="font-medium tabular-nums">
                    {fmtTHB(isCard ? -a.opening : a.opening)}
                  </div>
                </div>
                <div>
                  <div className="flex items-center gap-1 text-emerald-600">
                    <ArrowUpRight className="h-3 w-3" strokeWidth={2.5} />
                    {isCard ? ui("ชำระคืน") : "IN"}
                  </div>
                  <div className="font-medium tabular-nums text-emerald-700">
                    {fmtTHB(a.inflow)}
                  </div>
                </div>
                <div>
                  <div className="flex items-center gap-1 text-red-600">
                    <ArrowDownRight className="h-3 w-3" strokeWidth={2.5} />
                    {isCard ? ui("ใช้จ่าย") : "OUT"}
                  </div>
                  <div className="font-medium tabular-nums text-red-700">
                    {fmtTHB(a.outflow)}
                  </div>
                </div>
              </div>
              <div className="mt-2 pt-2 border-t border-hairline flex items-center justify-between">
                <div className="text-xs text-muted">
                  {isCard ? ui("ยอดค้างชำระ") : ui("คงเหลือ")}
                </div>
                <div
                  className={
                    "text-lg font-semibold tabular-nums " +
                    (isCard
                      ? (outstanding ?? 0) > 0
                        ? "text-amber-700"
                        : "text-emerald-700"
                      : a.closing < 0
                        ? "text-red-700"
                        : "")
                  }
                >
                  {fmtTHB(isCard ? (outstanding ?? 0) : a.closing)}
                </div>
              </div>
            </Link>
          );
        })}
      </div>

      {manualRevenue ? (
        <section className="rounded-card border border-hairline bg-surface p-4 text-sm">
          <h2 className="font-semibold">
            {ui("revenue.receivablesReconcile")}
          </h2>
          <p className="mt-2 text-muted">{ui("revenue.reconcileHelp")}</p>
          <Link
            href={`/pos-sales?month=${currentMonth.id}&view=receivables`}
            className="mt-2 inline-flex min-h-11 items-center underline underline-offset-4"
          >
            {ui("revenue.allOutstanding")}
          </Link>
        </section>
      ) : (
        <>
          {/* Reconciliation panel */}
          <section className="rounded-card border border-hairline bg-canvas overflow-hidden">
            <header className="border-b border-hairline-soft px-5 py-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <ArrowLeftRight
                  className="h-4 w-4 text-muted-soft"
                  strokeWidth={1.75}
                />
                {ui("กระทบยอด POS vs Statement —")}{" "}
                {calendarMonthLabel(currentMonth, uiLocale)}
              </h2>
              <p className="text-xs text-muted mt-0.5">
                {ui(
                  "เทียบยอด POS (จากบิล Foodstory) กับยอดเข้าบัญชี (จาก Bank Transaction ที่ categorized) — diff อาจเป็นค่าธรรมเนียม / ยังไม่ลง statement"
                )}
              </p>
            </header>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-surface text-left">
                  <tr>
                    <th className="px-3 py-2 font-medium">{ui("ช่องทาง")}</th>
                    <th className="px-3 py-2 font-medium text-right">
                      {ui("POS (Net)")}
                    </th>
                    <th className="px-3 py-2 font-medium text-right">
                      {ui("Statement (Credit)")}
                    </th>
                    <th className="px-3 py-2 font-medium text-right">
                      {ui("ส่วนต่าง")}
                    </th>
                    <th className="px-3 py-2 font-medium text-right">
                      {ui("%Diff")}
                    </th>
                    <th className="px-3 py-2 font-medium">{ui("สถานะ")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline-soft">
                  {recon.map((r) => {
                    const style = RECON_STATUS_STYLE[r.status];
                    const StatusIcon = RECON_ICONS[style.icon];
                    const ChannelIcon = CHANNEL_ICONS[r.posChannel] ?? Circle;
                    return (
                      <tr key={r.posChannel}>
                        <td className="px-3 py-2">
                          <span className="inline-flex items-center gap-2">
                            <ChannelIcon
                              className="h-4 w-4 text-muted-soft"
                              strokeWidth={1.75}
                            />
                            {r.label}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {fmtTHB(r.posAmount)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {fmtTHB(r.bankAmount)}
                        </td>
                        <td
                          className={
                            "px-3 py-2 text-right tabular-nums " +
                            (r.diff > 0
                              ? "text-amber-700"
                              : r.diff < 0
                                ? "text-sky-700"
                                : "")
                          }
                        >
                          {r.posAmount === 0 && r.bankAmount === 0
                            ? "-"
                            : fmtTHB(r.diff)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-muted">
                          {r.diffPct == null
                            ? "-"
                            : `${(r.diffPct * 100).toFixed(2)}%`}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs rounded-pill px-2 py-0.5 ${style.bg}`}
                          >
                            <StatusIcon className="h-3 w-3" strokeWidth={2.5} />
                            {ui(style.label)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <Link
            href={`/pos-sales?month=${currentMonth.id}`}
            className="inline-flex min-h-11 items-center text-sm underline underline-offset-4"
          >
            {ui("revenue.noPosHint")}
          </Link>
        </>
      )}

      {/* Add / manage accounts & channels + categories */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <AccountManager
          businessId={business.id}
          accounts={allAccounts.map((a) => ({
            id: a.id,
            code: a.code,
            name: a.name,
            accountType: a.accountType,
            active: a.active,
          }))}
        />
        <CategoryManager
          categories={categories.map((c) => ({
            id: c.id,
            name: c.name,
            kind: c.kind,
          }))}
        />
      </div>

      {/* Account tabs */}
      <AccountTabs
        accounts={accounts.map((a) => ({
          code: a.code,
          name: a.name,
        }))}
        currentCode={currentAccount.code}
        monthId={currentMonth.id}
      />

      {showSalesReceipts && currentAccount.accountType !== "CREDIT_CARD" && (
        <BankReceiptList
          key={`${business.id}:${currentAccount.id}:${currentMonth.id}`}
          businessId={business.id}
          accountName={currentAccount.name}
          canCreateManual={manualRevenue}
          months={allMonths.map((m) => ({
            id: m.id,
            calendarYear: m.calendarYear,
            calendarMonth: m.calendarMonth,
          }))}
          rows={selectedData.rows
            .filter((r) => r.deposit > 0)
            .map((r) => ({
              id: r.id,
              date: r.date.toISOString(),
              description: r.description,
              deposit: r.deposit,
              matched: receiptAmounts.get(r.id) ?? 0,
              isTransfer:
                categories.find((c) => c.id === r.categoryId)?.kind ===
                "TRANSFER",
            }))}
        />
      )}

      {/* Selected account detail */}
      <section className="rounded-card border border-hairline bg-canvas overflow-hidden">
        <header className="border-b border-hairline-soft px-5 py-3 flex items-center justify-between flex-wrap gap-3">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-2">
              {currentAccount.name} —{" "}
              {calendarMonthLabel(currentMonth, uiLocale)}
              {currentAccount.accountType === "CREDIT_CARD" && (
                <span className="inline-flex items-center rounded-pill bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-900">
                  {ui("บัตรเครดิต")}
                </span>
              )}
            </h2>
            <p className="text-xs text-muted mt-0.5">
              {currentAccount.accountType === "CREDIT_CARD" ? (
                <>
                  {ui("ยกมาค้างชำระ")} {fmtTHB(-selectedData.opening)} •{" "}
                  {selectedData.txCount} {ui("รายการ • ยอดค้างชำระ")}{" "}
                  <span
                    className={
                      "font-medium " +
                      (-selectedData.closing > 0 ? "text-amber-700" : "")
                    }
                  >
                    {fmtTHB(-selectedData.closing)}
                  </span>
                </>
              ) : (
                <>
                  {ui("ยกมา")} {fmtTHB(selectedData.opening)} •{" "}
                  {selectedData.txCount} {ui("รายการ • คงเหลือ")}{" "}
                  <span
                    className={
                      "font-medium " +
                      (selectedData.closing < 0 ? "text-red-700" : "")
                    }
                  >
                    {fmtTHB(selectedData.closing)}
                  </span>
                </>
              )}
            </p>
          </div>
          <OpeningBalanceForm
            fiscalMonthId={currentMonth.id}
            accountId={currentAccount.id}
            initial={selectedData.opening}
          />
        </header>

        <div className="border-b border-hairline-soft px-5 py-3 text-xs">
          <Link
            className="underline font-medium"
            href={`/bank/evidence?month=${currentMonth.id}&account=${encodeURIComponent(currentAccount.code)}`}
          >
            {ui("จับคู่สลิป / ใบเสร็จกับ Statement เดือนนี้ →")}
          </Link>
          <p className="mt-1 text-muted">
            {ui(
              "อ่านข้อความจากหลักฐาน แล้วตรวจและยืนยันคู่เพื่อแนบกับรายการด้านล่าง"
            )}
          </p>
        </div>

        {supportsStatement(currentAccount) && statementOrigins.available && (
          <Link
            href={`/bank/imports?month=${currentMonth.id}&accountId=${currentAccount.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="mx-5 inline-flex min-h-11 items-center text-sm underline underline-offset-4"
          >
            {ui("statement.history")}
          </Link>
        )}
        {supportsStatement(currentAccount) ? (
          <StatementUpload
            key={`${business.id}-${currentMonth.id}-${currentAccount.id}`}
            fiscalMonthId={currentMonth.id}
            accountId={currentAccount.id}
            accountName={currentAccount.name}
            categories={categories.map((c) => ({
              id: c.id,
              name: c.name,
              kind: c.kind,
            }))}
          />
        ) : (
          <p className="px-5 py-3 text-xs text-muted">
            {ui("บัญชีนี้ใช้บันทึกรายการเอง ไม่รองรับนำเข้าไฟล์ Statement")}
          </p>
        )}

        <AddTransactionForm
          fiscalMonthId={currentMonth.id}
          accountId={currentAccount.id}
          defaultDate={`${currentMonth.calendarYear}-${String(
            currentMonth.calendarMonth
          ).padStart(2, "0")}-01`}
          categories={categories.map((c) => ({
            id: c.id,
            name: c.name,
            kind: c.kind,
          }))}
        />

        <TransactionTable
          sourceTracking={statementOrigins.available}
          showSalesReceipts={showSalesReceipts}
          canCreateManual={manualRevenue}
          salesMonths={allMonths.map((m) => ({
            id: m.id,
            calendarYear: m.calendarYear,
            calendarMonth: m.calendarMonth,
          }))}
          receiptAmounts={Object.fromEntries(receiptAmounts)}
          businessId={business.id}
          key={`${currentAccount.id}:${currentMonth.id}`}
          fiscalMonthId={currentMonth.id}
          accountId={currentAccount.id}
          accountName={currentAccount.name}
          monthLabel={calendarMonthLabel(currentMonth, uiLocale)}
          accountType={currentAccount.accountType}
          rows={selectedData.rows.map((row) => ({
            ...row,
            date: row.date.toISOString(),
            origin: statementOrigins.available
              ? statementOrigins.origins[row.id]
              : undefined,
            evidence: linkedEvidence.filter(
              (file) => file.refId === String(row.id)
            ),
          }))}
          categories={categories.map((c) => ({
            id: c.id,
            name: c.name,
            kind: c.kind,
          }))}
        />
      </section>

      {/* Category summary */}
      <section className="rounded-card border border-hairline bg-canvas overflow-hidden">
        <header className="border-b border-hairline-soft px-5 py-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <ChartBar className="h-4 w-4 text-muted-soft" strokeWidth={1.75} />
            {ui("สรุปตามหมวดหมู่ — ทั้งเดือน (ทุกบัญชี)")}
          </h2>
        </header>
        {catSummary.length === 0 ? (
          <div className="p-10 text-center text-sm text-muted">
            {ui("ยังไม่มีรายการในเดือนนี้")}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface text-left">
                <tr>
                  <th className="px-3 py-2 font-medium">{ui("หมวด")}</th>
                  <th className="px-3 py-2 font-medium">{ui("ประเภท")}</th>
                  <th className="px-3 py-2 font-medium text-right">
                    {ui("รายรับ")}
                  </th>
                  <th className="px-3 py-2 font-medium text-right">
                    {ui("รายจ่าย")}
                  </th>
                  <th className="px-3 py-2 font-medium text-right">
                    {ui("รายการ")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline-soft">
                {catSummary.map((c) => (
                  <tr key={c.categoryId ?? "_uncat"}>
                    <td className="px-3 py-1.5">{c.name}</td>
                    <td className="px-3 py-1.5 text-xs">
                      <KindBadge kind={c.kind} />
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums text-emerald-700">
                      {c.totalIn > 0 ? fmtTHB(c.totalIn) : "-"}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums text-red-700">
                      {c.totalOut > 0 ? fmtTHB(c.totalOut) : "-"}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums text-muted">
                      {c.count}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
