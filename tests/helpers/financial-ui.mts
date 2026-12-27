import * as crypto from "node:crypto";
import { createElement } from "react";
import { InlineHelp } from "../../components/inline-help.tsx";
import {
  dependencies,
  months as originalMonths,
} from "./calendar-page-fixtures.mts";
import { loadModules } from "./modules.mts";
import * as core from "../../lib/financial-health.ts";
import * as revenue from "../../lib/revenue.ts";
import * as costPlan from "../../lib/cost-plan.ts";
import { calendarMonthBounds } from "../../lib/calendar.ts";

export class FinanceDate extends Date {
  constructor(value?: string | number) {
    super(value ?? "2027-01-02T08:00:00Z");
  }
}
export const financeMonths = [
  ...originalMonths,
  {
    ...originalMonths[1],
    id: 11,
    calendarMonth: 2,
    fullLabel: "กุมภาพันธ์ 2569",
  },
];
export const fixturePlan = () => ({
  schemaVersion: 1 as const,
  businessType: "OTHER" as const,
  mode: "PERCENT" as const,
  fixed: [
    {
      id: "05d0ed67-470c-4b58-89b8-581679c5c0ee",
      name: "Rent",
      group: "occupancy" as const,
      amount: "30000",
    },
  ],
  rates: [
    {
      id: "0940cc72-18ec-47de-be1b-d1f358577605",
      name: "Ingredients",
      group: "raw" as const,
      percent: "40",
    },
  ],
  menus: [],
  openWeekdays: [0, 1, 2, 3, 4, 5, 6],
  closedDates: [],
  extraOpenDates: [],
  profitGoal: "18000",
  costsConfirmed: true as const,
});
export const fixtureCash = () => ({
  schemaVersion: 1 as const,
  accounts: [],
  physicalCash: "1000",
  obligations: [],
  taxReserve: "100",
  workingBuffer: "100",
  assetsComplete: true as const,
  liabilitiesComplete: true as const,
  statementCoverageChecked: true as const,
});
export async function financialUiHarness(locale: "th" | "en" = "en") {
  const version = await loadModules("lib/financial-version.ts", {
    "node:crypto": crypto,
    "@/lib/financial-health": core,
    "@/lib/revenue": revenue,
  });
  const plan = core.financialPlanSchema.parse(fixturePlan()),
    contribution = core.planContribution(plan);
  const review = core.cashReviewSchema.parse(fixtureCash()),
    amount = core.calculateReviewedCash(review, []);
  const effectiveFrom = "2027-01-01",
    asOfDate = "2027-01-02",
    fingerprint = "a".repeat(64);
  const planRow = {
    businessId: 42,
    id: crypto.randomUUID(),
    version: 1,
    effectiveFrom,
    businessType: plan.businessType,
    mode: plan.mode,
    fixedSatang: contribution.fixed,
    contributionNumerator: contribution.numerator,
    contributionDenominator: contribution.denominator,
    profitGoalSatang: plan.profitGoal,
    config: core.planWire(plan),
    payloadHash: version.planPayloadHash(42, effectiveFrom, plan),
    createdAt: new Date("2026-12-27T00:00:00Z"),
  };
  const cashRow = {
    businessId: 42,
    id: crypto.randomUUID(),
    version: 1,
    asOfDate,
    inputFingerprint: fingerprint,
    assetsSatang: amount.assets,
    liabilitiesSatang: amount.liabilities,
    taxReserveSatang: amount.taxReserve,
    workingBufferSatang: amount.workingBuffer,
    withdrawableSatang: amount.withdrawable,
    shortfallSatang: amount.shortfall,
    config: core.toFinancialWire(review),
    accountSnapshot: [],
    payloadHash: version.cashPayloadHash(42, asOfDate, fingerprint, review, []),
    createdAt: new Date("2027-01-02T00:00:00Z"),
  };
  const captured: any[] = [],
    calls: any[] = [];
  const state: any = {
    role: "OWNER",
    business: { id: 42, name: "Fixture shop" },
    versions: {
      available: true,
      bounds: calendarMonthBounds(financeMonths[1]),
      asOfDate,
      effectivePlan: planRow,
      latestPlanVersion: 1,
      latestCashVersion: 1,
      cash: cashRow,
      plans: [planRow],
      reviews: [cashRow],
    },
    inputs: {
      monthId: 10,
      asOfDate,
      fingerprint,
      accounts: [],
      unknownAccountIds: [],
      suggestions: [],
    },
    inputFailure: null,
  };
  const base = dependencies(locale, []);
  const capture = (kind: string) => (props: any) => {
    captured.push({ kind, ...props });
    return createElement("div", { id: `fixture-${kind}` });
  };
  const deps: Record<string, any> = {
    ...base,
    "node:crypto": crypto,
    "@/lib/financial-health": core,
    "@/lib/financial-version": version,
    "@/lib/cost-plan": costPlan,
    "@/auth": {
      auth: async () =>
        state.role === "NONE"
          ? null
          : { user: { id: "owner", role: state.role } },
    },
    "@/lib/business": { getCurrentBusiness: async () => state.business },
    "@/lib/prisma": {
      prisma: {
        fiscalMonth: {
          findMany: async () => {
            calls.push("months");
            return financeMonths;
          },
        },
      },
    },
    "@/lib/financial-data": {
      getFinancialVersions: async (bid: number, month: any) => {
        calls.push({ kind: "versions", bid, month });
        if (bid !== 42) throw Error("cross tenant");
        return state.versions;
      },
      getCashReviewInputs: async (bid: number, date: string) => {
        calls.push({ kind: "inputs", bid, date });
        if (bid !== 42) throw Error("cross tenant");
        if (state.inputFailure) throw state.inputFailure;
        return state.inputs;
      },
    },
    "./_components/plan-form": { FinancialPlanForm: capture("plan") },
    "./_components/cash-form": { CashReviewForm: capture("cash") },
    "../cost-setup/_components/month-picker": { MonthPicker: capture("month") },
    "@/components/inline-help": { InlineHelp },
    "next/navigation": {
      ...base["next/navigation"],
      useRouter: () => ({ refresh() {}, push() {} }),
    },
    "../actions": {
      saveFinancialPlan: async () => {
        throw Error("SSR never saves");
      },
    },
    "../import-actions": {
      previewFinancialPlanFile: async () => {
        throw Error("SSR never imports");
      },
    },
    "../../financial-plan/actions": {
      saveCashReview: async () => {
        throw Error("SSR never saves");
      },
    },
  };
  async function page(kind: "financial-plan" | "cash-review", month = "10") {
    const mod = await loadModules(`app/(app)/${kind}/page.tsx`, deps, {
      Date: FinanceDate,
    });
    return mod.default({ searchParams: Promise.resolve({ month }) });
  }
  return { state, captured, calls, deps, page, plan, review, version };
}
