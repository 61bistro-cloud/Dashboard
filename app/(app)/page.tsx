import { redirect } from "next/navigation";
import { ChartNoAxesCombined } from "lucide-react";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getCurrentBusiness } from "@/lib/business";
import { getYearlyPL } from "@/lib/pl-calc";
import { getUi } from "@/lib/i18n/server";
import { displayMonth } from "@/lib/i18n/core";
import { PageHeader } from "@/components/page-header";
import { PLOverview } from "@/components/pl-overview";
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
  // Restaurant-local calendar; select the latest past month if its year is unavailable.
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const calendarYear = Number(today.find((p) => p.type === "year")?.value);
  const calendarMonth = Number(today.find((p) => p.type === "month")?.value);
  const calendarKey = calendarYear * 12 + calendarMonth;
  const selected =
    months.find((m) => String(m.id) === sp.month) ??
    months.find(
      (m) =>
        m.calendarYear === calendarYear && m.calendarMonth === calendarMonth
    ) ??
    [...months]
      .filter((m) => m.calendarYear * 12 + m.calendarMonth <= calendarKey)
      .sort(
        (a, b) =>
          b.calendarYear * 12 +
          b.calendarMonth -
          (a.calendarYear * 12 + a.calendarMonth)
      )[0] ??
    months[0];
  if (!selected) return <p className="p-6">{ui("ยังไม่มีข้อมูลปีงบในระบบ")}</p>;

  const data = await getYearlyPL(selected.year.yearBE, business.id);
  // Some older fiscal labels use the fiscal year for Jan–Mar. Display the
  // calendar year without changing stored labels or financial values.
  const monthLabel = (m: (typeof months)[number]) =>
    m.fullLabel.replace(/\b25\d{2}\b/g, String(m.calendarYear + 543));
  const presentedMonths = data?.months.map((row) => {
    const calendar = months.find((m) => m.id === row.fiscalMonthId);
    return calendar ? { ...row, fullLabel: monthLabel(calendar) } : row;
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
              label: displayMonth(monthLabel(m), uiLocale),
            }))}
            currentId={selected.id}
          />
        }
      />
      <PLOverview
        month={month}
        months={presentedMonths!}
        total={data.total}
        yearBE={data.year.yearBE}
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
