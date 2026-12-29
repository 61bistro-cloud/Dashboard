import { createElement } from "react";
import * as icons from "lucide-react";
import { createUi, displayMonth, dateLocale } from "../../lib/i18n/core.ts";
import { PageHeader } from "../../components/page-header.tsx";
import * as fiscal from "../../lib/fiscal.ts";
import { InlineHelp } from "../../components/inline-help.tsx";
export const months = [
  {
    id: 9,
    label: "ธ.ค.",
    fullLabel: "ธันวาคม 2569",
    calendarYear: 2026,
    calendarMonth: 12,
    daysInMonth: 31,
    year: { yearBE: 2569 },
  },
  {
    id: 10,
    label: "ม.ค.",
    fullLabel: "มกราคม 2569",
    calendarYear: 2027,
    calendarMonth: 1,
    daysInMonth: 31,
    year: { yearBE: 2569 },
  },
];
const Empty = () => null;
export function dependencies(
  locale: "th" | "en",
  captured: any[],
  pickers: any[] = []
) {
  const ui = createUi(locale);
  const picker = (props: any) => {
    pickers.push(props);
    return createElement(
      "div",
      { id: "calendar-picker" },
      createElement(
        "select",
        { "aria-label": "Month", defaultValue: props.currentId },
        props.months.map((m: any) =>
          createElement("option", { key: m.id, value: m.id }, m.label)
        )
      )
    );
  };
  return {
    "@/components/foodstory-coverage-notice": {
      FoodstoryCoverageNotice: Empty,
    },
    "lucide-react": icons,
    "@/auth": {
      auth: async () => ({ user: { id: "test-owner", role: "OWNER" } }),
    },
    "@/lib/business": {
      getCurrentBusiness: async () => ({ id: 42, name: "Fixture shop" }),
    },
    "@/lib/i18n/server": { getUi: async () => ({ ui, uiLocale: locale }) },
    "@/lib/i18n/core": { displayMonth, dateLocale },
    "@/lib/i18n/use-ui": { useUi: () => ({ ui, uiLocale: locale }) },
    "@/lib/fiscal": fiscal,
    "@/lib/fiscal-server": { getCurrentFiscalMonth: async () => months[1] },
    "next/navigation": {
      redirect: (url: string) => {
        throw Error("redirect:" + url);
      },
    },
    "next/link": {
      default: ({ children, ...props }: any) =>
        createElement("a", props, children),
    },
    "@/components/page-header": { PageHeader },
    "./inline-help": { InlineHelp },
    "./_components/month-picker": { MonthPicker: picker },
    "../../cost-setup/_components/month-picker": { MonthPicker: picker },
    "./_components/payroll-section": { PayrollSection: Empty },
    "./_components/cost-planner": {
      CostPlanner: (p: any) => {
        captured.push({ type: "costs", ...p });
        return createElement(
          "span",
          null,
          p.items.reduce((n: number, i: any) => n + i.amount, 0)
        );
      },
    },
    "./_components/statement-expenses-panel": { StatementExpensesPanel: Empty },
    "./_components/evidence-matcher": {
      EvidenceMatcher: (p: any) => {
        captured.push({ type: "evidence", ...p });
        return null;
      },
    },
    "@/lib/document-review": { readDocumentReview: () => null },
    "@/lib/evidence-auto": { readAutoEvidenceStatus: () => null },
    "@/lib/evidence-match": { readEvidenceOcr: () => null },
  };
}
