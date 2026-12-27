import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ChartNoAxesCombined } from "lucide-react";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getCurrentBusiness } from "@/lib/business";
import { getYearlyPL } from "@/lib/pl-calc";
import { getUi } from "@/lib/i18n/server";
import {
  calendarMonthLabel,
  selectCalendarMonth,
  calendarMonthBounds,
} from "@/lib/calendar";
import { PageHeader } from "@/components/page-header";
import { PLOverview } from "@/components/pl-overview";
import { FinancialOverviewPanels } from "@/components/financial-overview";
import { FoodstoryCoverageNotice } from "@/components/foodstory-coverage-notice";
import { MonthPicker } from "./cost-setup/_components/month-picker";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const { ui, uiLocale } = await getUi();
  const session = await auth();
  if (!session) redirect("/sign-in");
  const business = await getCurrentBusiness();
  if (!business)
    return (
      <p className="p-6">
        {ui(
          "คุณยังไม่ได้รับสิทธิ์เข้าถึงธุรกิจใดๆ — ติดต่อเจ้าของร้านเพื่อขอสิทธิ์"
        )}
      </p>
    );

  const months = await prisma.fiscalMonth.findMany({
    include: { year: true },
    orderBy: [{ year: { yearBE: "desc" } }, { monthIndex: "asc" }],
  });
  const sp = await searchParams;
  const selected =
    months.find((m) => String(m.id) === sp.month) ??
    selectCalendarMonth(months);
  if (!selected) return <p className="p-6">{ui("ยังไม่มีข้อมูลปีงบในระบบ")}</p>;

  const data = await getYearlyPL(selected.year.yearBE, business.id);
  const presentedMonths = data?.months.map((row) => {
    const calendar = months.find((m) => m.id === row.fiscalMonthId);
    return calendar ? { ...row, fullLabel: calendarMonthLabel(calendar) } : row;
  });
  const month = presentedMonths?.find((m) => m.fiscalMonthId === selected.id);
  if (!data || !month)
    return (
      <p role="alert" className="p-6">
        {ui("ไม่สามารถคำนวณ P&L ได้")}
      </p>
    );
  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6 lg:p-8">
      <PageHeader
        icon={ChartNoAxesCombined}
        title={ui("pl.overview")}
        description={business.name}
        action={
          <MonthPicker
            months={months.map((m) => ({
              id: m.id,
              label: calendarMonthLabel(m, uiLocale),
            }))}
            currentId={selected.id}
          />
        }
      />
      <FoodstoryCoverageNotice
        businessId={business.id}
        from={calendarMonthBounds(selected).start}
        to={calendarMonthBounds(selected).end}
      />
      <PLOverview
        month={month}
        months={presentedMonths!}
        total={data.total}
        yearBE={data.year.yearBE}
        calendarYear={selected.calendarYear}
        financialSummary={
          session.user.role === "OWNER" ||
          session.user.role === "ACCOUNTANT" ? (
            <Suspense
              fallback={
                <div className="rounded-card border border-hairline p-4 text-sm text-muted">
                  {ui("กำลังคำนวณ...")}
                </div>
              }
            >
              <FinancialOverviewPanels
                businessId={business.id}
                month={{
                  id: selected.id,
                  calendarYear: selected.calendarYear,
                  calendarMonth: selected.calendarMonth,
                }}
              />
            </Suspense>
          ) : undefined
        }
        yearLabel={ui("pl.fiscalYear {v0}", {
          v0: uiLocale === "en" ? data.year.yearBE - 543 : data.year.yearBE,
        })}
        canManageCosts={
          session.user.role === "OWNER" || session.user.role === "ACCOUNTANT"
        }
      />
    </div>
  );
}
