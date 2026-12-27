import { randomUUID } from "node:crypto";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Target } from "lucide-react";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getCurrentBusiness } from "@/lib/business";
import { getUi } from "@/lib/i18n/server";
import {
  calendarMonthLabel,
  bangkokCalendarDate,
  selectCalendarMonth,
  calendarMonthBounds,
} from "@/lib/calendar";
import { getFinancialVersions } from "@/lib/financial-data";
import { decodeFinancialPlan } from "@/lib/financial-version";
import {
  planWire,
  formatFinancialMoney,
  financialDateLabel,
  type FinancialPlanInput,
} from "@/lib/financial-health";
import { PageHeader } from "@/components/page-header";
import { FinancialPlanForm } from "./_components/plan-form";

export default async function FinancialPlanPage({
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
    today = bangkokCalendarDate(now),
    sp = await searchParams;
  const months = await prisma.fiscalMonth.findMany({
    orderBy: [{ calendarYear: "asc" }, { calendarMonth: "asc" }],
  });
  const selected = sp.month
    ? months.find((m) => String(m.id) === sp.month)
    : (months.find(
        (m) =>
          m.calendarYear * 12 + m.calendarMonth >
          today.calendarYear * 12 + today.calendarMonth
      ) ?? selectCalendarMonth(months, now));
  if (!selected) return <p className="p-6">{ui("ไม่พบข้อมูลปีงบ")}</p>;
  const versions = await getFinancialVersions(
    business.id,
    selected,
    prisma,
    now
  );
  const header = (
    <PageHeader
      icon={Target}
      title={ui("finance.planTitle")}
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
  let initial: FinancialPlanInput = {
    schemaVersion: 1,
    businessType: "OTHER",
    mode: "PERCENT",
    fixed: [
      {
        id: randomUUID(),
        name: ui("finance.fixedStarter"),
        group: "admin",
        amount: "",
      },
    ],
    rates: [
      {
        id: randomUUID(),
        name: ui("finance.variableStarter"),
        group: "raw",
        percent: "",
      },
    ],
    menus: [],
    openWeekdays: [0, 1, 2, 3, 4, 5, 6],
    closedDates: [],
    extraOpenDates: [],
    profitGoal: "",
    costsConfirmed: true,
  };
  let invalid = false;
  if (versions.effectivePlan) {
    try {
      initial = planWire(decodeFinancialPlan(versions.effectivePlan).plan);
    } catch {
      invalid = true;
    }
  }
  const effectiveFrom = calendarMonthBounds(selected).start;
  const todayKey = `${today.calendarYear}-${String(today.calendarMonth).padStart(2, "0")}-${String(today.day).padStart(2, "0")}`;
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
          href={`/cost-setup?month=${selected.id}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          {ui("finance.actualCostsLink")}
        </Link>
      </div>
      {invalid && (
        <p
          role="alert"
          className="rounded-card border border-hairline p-4 text-sm text-danger"
        >
          {ui("finance.errStored")}
        </p>
      )}
      {versions.effectivePlan && (
        <p className="text-sm text-muted">
          {ui("finance.usingVersion {v0}", {
            v0: versions.effectivePlan.version,
          })}
        </p>
      )}
      <FinancialPlanForm
        key={`${business.id}:${selected.id}`}
        businessId={business.id}
        monthId={selected.id}
        month={{
          calendarYear: selected.calendarYear,
          calendarMonth: selected.calendarMonth,
        }}
        months={months.map((m) => ({
          id: m.id,
          label: calendarMonthLabel(m, uiLocale),
        }))}
        effectiveFrom={effectiveFrom}
        expectedVersion={versions.latestPlanVersion}
        initial={initial}
        nowISO={now.toISOString()}
        historical={effectiveFrom < todayKey}
        owner={session.user.role === "OWNER"}
      />
      <details className="rounded-card border border-hairline p-4 sm:p-5">
        <summary className="min-h-11 cursor-pointer text-sm font-semibold">
          {ui("finance.planHistory")}
        </summary>
        <div className="mt-4 space-y-3">
          {versions.plans.length === 0 && (
            <p className="text-sm text-muted">{ui("finance.noHistory")}</p>
          )}
          {versions.plans.map((row) => {
            let data: ReturnType<typeof decodeFinancialPlan> | null = null;
            try {
              data = decodeFinancialPlan(row);
            } catch {
              /* Show the invalid historical record explicitly. */
            }
            return (
              <details key={row.id} className="rounded-input bg-surface p-3">
                <summary className="min-h-11 cursor-pointer text-sm">
                  {ui("finance.version {v0}", { v0: row.version })} ·{" "}
                  {data
                    ? financialDateLabel(row.effectiveFrom, uiLocale)
                    : ui("finance.errStored")}
                </summary>
                {data ? (
                  <div className="mt-3 space-y-3 text-sm">
                    <dl className="space-y-2">
                      {[
                        ...data.plan.fixed.map((item) => ({
                          id: item.id,
                          name: item.name,
                          value: formatFinancialMoney(item.amount, uiLocale),
                        })),
                        ...data.plan.rates.map((item) => ({
                          id: item.id,
                          name: item.name,
                          value: `${(item.percent / 100).toFixed(2)}%`,
                        })),
                      ].map((item) => (
                        <div
                          className="flex flex-wrap justify-between gap-2"
                          key={item.id}
                        >
                          <dt>{item.name}</dt>
                          <dd className="tabular-nums">{item.value}</dd>
                        </div>
                      ))}
                    </dl>
                    {data.plan.menus.map((item) => (
                      <p key={item.id}>
                        {item.name} ·{" "}
                        {ui("finance.menuHistory {v0} {v1} {v2}", {
                          v0: formatFinancialMoney(item.netPrice, uiLocale),
                          v1: formatFinancialMoney(item.unitCost, uiLocale),
                          v2: item.units,
                        })}
                      </p>
                    ))}
                    <p className="text-xs text-muted">
                      {ui("finance.recordedAt {v0}", {
                        v0: row.createdAt.toLocaleString(
                          uiLocale === "th" ? "th-TH" : "en-GB",
                          { timeZone: "Asia/Bangkok" }
                        ),
                      })}
                    </p>
                  </div>
                ) : (
                  <p className="mt-3 text-sm text-danger">
                    {ui("finance.errStored")}
                  </p>
                )}
              </details>
            );
          })}
        </div>
      </details>
    </div>
  );
}
