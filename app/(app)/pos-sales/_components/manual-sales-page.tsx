import { ReceiptText } from "lucide-react";
import { getUi } from "@/lib/i18n/server";
import { displayMonth } from "@/lib/i18n/core";
import { bankDate, monthStart } from "@/lib/revenue";
import { getManualSales } from "@/lib/revenue-data";
import { ManualSalesPanel } from "@/components/revenue/manual-sales-panel";
import { PageHeader } from "@/components/page-header";
import { InlineHelp } from "@/components/inline-help";
import { MonthPicker } from "../../cost-setup/_components/month-picker";
export async function ManualSalesPage({
  businessId,
  month,
  months,
  canManage,
  canAdd,
  sourcePicker,
  outstanding,
}: {
  businessId: number;
  month: {
    id: number;
    calendarYear: number;
    calendarMonth: number;
    fullLabel: string;
  };
  months: {
    id: number;
    calendarYear: number;
    calendarMonth: number;
    fullLabel: string;
  }[];
  canManage: boolean;
  canAdd: boolean;
  sourcePicker: React.ReactNode;
  outstanding: boolean;
}) {
  const { ui, uiLocale } = await getUi();
  const all = await getManualSales(
    businessId,
    outstanding ? undefined : month.id
  );
  const sales = outstanding ? all.filter((s) => s.remaining > 0) : all;
  const today = bankDate(new Date());
  const defaultDate =
    today.slice(0, 7) === monthStart(month).slice(0, 7)
      ? today
      : monthStart(month);
  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6 lg:p-8">
      <PageHeader
        icon={ReceiptText}
        title={ui(
          outstanding ? "revenue.allOutstanding" : "revenue.salesTitle"
        )}
        description={ui("revenue.manualHelp")}
        action={
          <MonthPicker
            months={months.map((m) => ({
              id: m.id,
              label: displayMonth(
                m.fullLabel.replace(
                  /\b25\d{2}\b/g,
                  String(m.calendarYear + 543)
                ),
                uiLocale
              ),
            }))}
            currentId={month.id}
          />
        }
      />
      {sourcePicker}
      <ManualSalesPanel
        key={`${businessId}:${month.id}:${outstanding}:${sales.map((s) => `${s.id}:${s.revision}`).join(",")}`}
        businessId={businessId}
        monthId={month.id}
        months={months}
        sales={sales}
        defaultDate={defaultDate}
        canManage={canManage}
        canAdd={canAdd}
        outstanding={outstanding}
      />
      <InlineHelp title={ui("revenue.howCreditWorks")}>
        <ol className="list-decimal space-y-2 pl-5">
          <li>{ui("revenue.helpRecordSale")}</li>
          <li>{ui("revenue.helpReceiveLater")}</li>
          <li>{ui("revenue.helpMatchExisting")}</li>
        </ol>
      </InlineHelp>
    </div>
  );
}
