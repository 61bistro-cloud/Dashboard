/** Planning uses integer satang. It never changes sales, actual costs or bank rows. */
import { z } from "zod";
import {
  calendarMonthBounds,
  bangkokCalendarDate,
  type CalendarMonth,
} from "@/lib/calendar";
import { dateInput, moneyInput, satang } from "@/lib/revenue";
import { accountKind } from "@/lib/bank-account-options";

export const MAX_PLAN_SATANG = 9_999_999_999n;
export const FINANCIAL_ERROR_CODES = [
  "finance.errInput",
  "finance.errAmount",
  "finance.errRate",
  "finance.errMenuPrice",
  "finance.errDuplicate",
  "finance.errMode",
  "finance.errLimit",
  "finance.errMonth",
  "finance.errDate",
  "finance.errStored",
  "finance.errUnknownAccount",
  "finance.errAccounts",
  "finance.errDebt",
  "finance.errAccess",
  "finance.errOwner",
  "finance.errRequest",
  "finance.errStale",
  "finance.errHistorical",
  "finance.errClosed",
] as const;
export const BUSINESS_TYPES = [
  "RESTAURANT",
  "CAFE",
  "RETAIL",
  "SERVICE",
  "OTHER",
] as const;
export const PLAN_GROUPS = [
  "raw",
  "condiments",
  "beverage",
  "packaging",
  "freight",
  "labor",
  "selling",
  "occupancy",
  "admin",
] as const;
const label = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((s) => !/[\u0000-\u001f\u007f]/u.test(s), "finance.errInput")
  .transform((s) => s.normalize("NFC"));
const row = { id: z.string().uuid(), name: label, group: z.enum(PLAN_GROUPS) };
const percentInput = z.union([z.string(), z.number()]).transform((v, ctx) => {
  try {
    const n = satang(v);
    if (n > 10000n) throw Error();
    return Number(n);
  } catch {
    ctx.addIssue({ code: "custom", message: "finance.errRate" });
    return z.NEVER;
  }
});
export const financialPlanSchema = z
  .object({
    schemaVersion: z.literal(1),
    businessType: z.enum(BUSINESS_TYPES),
    mode: z.enum(["PERCENT", "MENU"]),
    fixed: z.array(z.object({ ...row, amount: moneyInput }).strict()).max(200),
    rates: z
      .array(z.object({ ...row, percent: percentInput }).strict())
      .max(100),
    menus: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            name: label,
            netPrice: moneyInput.refine((n) => n > 0n, "finance.errMenuPrice"),
            unitCost: moneyInput,
            units: z.number().int().min(1).max(1_000_000),
          })
          .strict()
      )
      .max(200),
    openWeekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    closedDates: z.array(dateInput).max(366),
    extraOpenDates: z.array(dateInput).max(366),
    profitGoal: moneyInput,
    costsConfirmed: z.literal(true),
  })
  .strict()
  .superRefine((v, ctx) => {
    const invalid = (message: string) =>
      ctx.addIssue({ code: "custom", message });
    const ids = [...v.fixed, ...v.rates, ...v.menus].map((r) => r.id);
    if (
      new Set(ids).size !== ids.length ||
      new Set(v.openWeekdays).size !== v.openWeekdays.length ||
      new Set(v.closedDates).size !== v.closedDates.length ||
      new Set(v.extraOpenDates).size !== v.extraOpenDates.length ||
      v.closedDates.some((d) => v.extraOpenDates.includes(d))
    )
      invalid("finance.errDuplicate");
    if (
      (v.mode === "MENU" && !v.menus.length) ||
      (v.mode === "PERCENT" && v.menus.length)
    )
      invalid("finance.errMode");
    if (v.rates.reduce((n, r) => n + r.percent, 0) > 10000)
      invalid("finance.errRate");
    if (
      v.fixed.reduce((n, r) => n + r.amount, 0n) > MAX_PLAN_SATANG ||
      v.menus.reduce((n, r) => n + r.netPrice * BigInt(r.units), 0n) >
        MAX_PLAN_SATANG ||
      v.menus.reduce((n, r) => n + r.unitCost * BigInt(r.units), 0n) >
        MAX_PLAN_SATANG
    )
      invalid("finance.errLimit");
  });
export type FinancialPlan = z.output<typeof financialPlanSchema>;
export type FinancialPlanInput = z.input<typeof financialPlanSchema>;

export const monthStartInput = dateInput.refine(
  (d) => d.endsWith("-01") && Number(d.slice(0, 4)) >= 1900,
  "finance.errMonth"
);
export const saveFinancialPlanSchema = z
  .object({
    businessId: z.number().int().positive(),
    requestKey: z.string().uuid(),
    expectedVersion: z.number().int().min(0),
    effectiveFrom: monthStartInput,
    allowHistorical: z.boolean(),
    config: financialPlanSchema,
  })
  .strict();

/** Canonical decimal representation for round-tripping the strict input schema. */
export function moneyDecimal(value: bigint) {
  const n = value < 0n ? -value : value;
  return `${value < 0n ? "-" : ""}${n / 100n}.${String(n % 100n).padStart(2, "0")}`;
}
export function formatFinancialMoney(value: bigint, locale: "th" | "en") {
  const n = value < 0n ? -value : value;
  return `${value < 0n ? "-" : ""}${(n / 100n).toLocaleString(locale === "th" ? "th-TH" : "en-GB", { numberingSystem: "latn" })}.${String(n % 100n).padStart(2, "0")}`;
}
export function financialDateLabel(value: string, locale: "th" | "en") {
  if (!dateInput.safeParse(value).success) throw Error("finance.errDate");
  return new Intl.DateTimeFormat(locale === "th" ? "th-TH" : "en-GB", {
    timeZone: "Asia/Bangkok",
    calendar: locale === "th" ? "buddhist" : "gregory",
    numberingSystem: "latn",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(`${value}T12:00:00Z`));
}
export type FinancialWire<T> = T extends bigint
  ? string
  : T extends Date
    ? string
    : T extends (infer U)[]
      ? FinancialWire<U>[]
      : T extends object
        ? { [K in keyof T]: FinancialWire<T[K]> }
        : T;
export function toFinancialWire<T>(value: T): FinancialWire<T> {
  if (typeof value === "bigint") return moneyDecimal(value) as FinancialWire<T>;
  if (value instanceof Date) return value.toISOString() as FinancialWire<T>;
  if (Array.isArray(value))
    return value.map(toFinancialWire) as FinancialWire<T>;
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, toFinancialWire(v)])
    ) as FinancialWire<T>;
  return value as FinancialWire<T>;
}
export function planWire(plan: FinancialPlan): FinancialPlanInput {
  return {
    ...toFinancialWire(plan),
    rates: plan.rates.map((r) => ({
      ...r,
      percent: moneyDecimal(BigInt(r.percent)),
    })),
  };
}
export function planContribution(plan: FinancialPlan) {
  const fixed = plan.fixed.reduce((n, r) => n + r.amount, 0n);
  const rates = BigInt(plan.rates.reduce((n, r) => n + r.percent, 0));
  const menuRevenue = plan.menus.reduce(
    (n, r) => n + r.netPrice * BigInt(r.units),
    0n
  );
  const menuCost = plan.menus.reduce(
    (n, r) => n + r.unitCost * BigInt(r.units),
    0n
  );
  return {
    fixed,
    numerator:
      plan.mode === "MENU"
        ? menuRevenue * (10000n - rates) - menuCost * 10000n
        : 10000n - rates,
    denominator: plan.mode === "MENU" ? menuRevenue * 10000n : 10000n,
    menuRevenue,
    menuCost,
  };
}
const maxZero = (n: bigint) => (n > 0n ? n : 0n);
/** Round required sales upward, so a displayed target cannot underfund costs. */
export function ceilRatio(numerator: bigint, denominator: bigint) {
  if (numerator < 0n || denominator <= 0n) throw Error("finance.errStored");
  return (numerator + denominator - 1n) / denominator;
}
function todayKey(now: Date) {
  const d = bangkokCalendarDate(now);
  return `${d.calendarYear}-${String(d.calendarMonth).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
}
export function operatingDates(
  plan: Pick<FinancialPlan, "openWeekdays" | "closedDates" | "extraOpenDates">,
  month: CalendarMonth
) {
  const bounds = calendarMonthBounds(month);
  return Array.from(
    { length: bounds.days },
    (_, i) => `${bounds.start.slice(0, 8)}${String(i + 1).padStart(2, "0")}`
  ).filter(
    (date) =>
      !plan.closedDates.includes(date) &&
      (plan.extraOpenDates.includes(date) ||
        plan.openWeekdays.includes(new Date(`${date}T00:00:00Z`).getUTCDay()))
  );
}
export function calculateFinancialTargets(
  plan: FinancialPlan,
  month: CalendarMonth,
  sales: readonly { date: string; netSatang: bigint }[],
  now = new Date(),
  businessDate?: string
) {
  if (businessDate !== undefined && !dateInput.safeParse(businessDate).success)
    throw Error("finance.errDate");
  const bounds = calendarMonthBounds(month),
    today = businessDate ?? todayKey(now);
  const phase =
    bounds.end < today
      ? ("past" as const)
      : bounds.start > today
        ? ("future" as const)
        : ("current" as const);
  const open = operatingDates(plan, month);
  const remaining = open.filter((d) => d >= today).length;
  const actualRows = sales.filter(
    (r) => r.date >= bounds.start && r.date <= bounds.end && r.date <= today
  );
  const actual = actualRows.reduce((n, r) => n + r.netSatang, 0n);
  const actualToday =
    phase === "current"
      ? actualRows
          .filter((r) => r.date === today)
          .reduce((n, r) => n + r.netSatang, 0n)
      : null;
  const contribution = planContribution(plan);
  const common = {
    phase,
    today,
    openDays: open.length,
    remainingOpenDays: remaining,
    elapsedOpenDays: open.filter((d) => d <= today).length,
    actual,
    actualToday,
    unplannedSalesDates: [
      ...new Set(
        actualRows
          .filter((r) => r.netSatang !== 0n && !open.includes(r.date))
          .map((r) => r.date)
      ),
    ],
    contribution,
  };
  if (!open.length)
    return {
      ...common,
      status: "unavailable" as const,
      reason: "finance.noOpenDays" as const,
    };
  if (contribution.denominator <= 0n || contribution.numerator <= 0n)
    return {
      ...common,
      status: "unavailable" as const,
      reason: "finance.nonPositiveContribution" as const,
    };
  const breakEven = ceilRatio(
    contribution.fixed * contribution.denominator,
    contribution.numerator
  );
  const target = ceilRatio(
    (contribution.fixed + plan.profitGoal) * contribution.denominator,
    contribution.numerator
  );
  const dailyBreakEven = ceilRatio(breakEven, BigInt(open.length));
  const dailyTarget = ceilRatio(target, BigInt(open.length));
  const todayOpen = phase === "current" && open.includes(today);
  return {
    ...common,
    status: "ready" as const,
    breakEven,
    target,
    dailyBreakEven,
    dailyTarget,
    todayBreakEven: todayOpen ? dailyBreakEven : null,
    todayTarget: todayOpen ? dailyTarget : null,
    todayGap: todayOpen ? actualToday! - dailyTarget : null,
    remainingDailyBreakEven: remaining
      ? ceilRatio(maxZero(breakEven - actual), BigInt(remaining))
      : null,
    remainingDailyTarget: remaining
      ? ceilRatio(maxZero(target - actual), BigInt(remaining))
      : null,
  };
}

/** FoodStory sales keep their existing 04:00 cutoff; manual sales use their dated day.
 * Cash and audit timestamps must continue to use the unshifted Bangkok date. */
export function salesBusinessDate(source: "POS" | "MANUAL", now = new Date()) {
  return todayKey(
    source === "POS" ? new Date(now.getTime() - 4 * 60 * 60 * 1000) : now
  );
}

const signedMoneyInput = z
  .union([z.string(), z.number()])
  .transform((v, ctx) => {
    try {
      const s = String(v).trim(),
        negative = s.startsWith("-");
      const n = satang(negative ? s.slice(1) : s);
      return negative ? -n : n;
    } catch {
      ctx.addIssue({ code: "custom", message: "finance.errAmount" });
      return z.NEVER;
    }
  });
export const cashReviewSchema = z
  .object({
    schemaVersion: z.literal(1),
    accounts: z
      .array(
        z
          .object({
            accountId: z.number().int().positive(),
            balance: signedMoneyInput,
            checked: z.literal(true),
          })
          .strict()
      )
      .max(200),
    physicalCash: moneyInput,
    obligations: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            name: label,
            kind: z.enum(["SUPPLIER", "WAGES", "RENT", "LOAN", "OTHER"]),
            amount: moneyInput,
          })
          .strict()
      )
      .max(200),
    taxReserve: moneyInput,
    workingBuffer: moneyInput,
    assetsComplete: z.literal(true),
    liabilitiesComplete: z.literal(true),
    statementCoverageChecked: z.literal(true),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (
      new Set(v.accounts.map((a) => a.accountId)).size !== v.accounts.length ||
      new Set(v.obligations.map((a) => a.id)).size !== v.obligations.length
    )
      ctx.addIssue({ code: "custom", message: "finance.errDuplicate" });
  });
export type CashReview = z.output<typeof cashReviewSchema>;
export type CashReviewInput = z.input<typeof cashReviewSchema>;
export const saveCashReviewSchema = z
  .object({
    businessId: z.number().int().positive(),
    fiscalMonthId: z.number().int().positive(),
    requestKey: z.string().uuid(),
    expectedVersion: z.number().int().min(0),
    asOfDate: dateInput,
    inputFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    config: cashReviewSchema,
  })
  .strict();
export type CashAccount = {
  id: number;
  code: string;
  name: string;
  accountType: string;
  active: boolean;
};
export function cashAccountRole(account: CashAccount) {
  if (account.accountType === "CREDIT_CARD") return "debt" as const;
  const kind = accountKind(account);
  if (!kind) return "unknown" as const;
  if (kind === "CASH") return "physical" as const;
  if (["GRAB", "LINEMAN", "SHOPEEFOOD", "DELIVERY"].includes(kind))
    return "receivable" as const;
  return "asset" as const;
}
/** Inputs are owner-confirmed balances; neither sales nor accounting profit is cash. */
export function calculateUsableCash(
  review: CashReview,
  accounts: readonly CashAccount[]
) {
  const active = accounts.filter((a) => a.active);
  if (active.some((a) => cashAccountRole(a) === "unknown"))
    throw Error("finance.errUnknownAccount");
  const expected = active.filter((a) =>
    ["asset", "debt"].includes(cashAccountRole(a))
  );
  return calculateReviewedCash(
    review,
    expected.map((a) => ({
      accountId: a.id,
      role: cashAccountRole(a) as "asset" | "debt",
    }))
  );
}
export const cashAccountSnapshotSchema = z
  .array(
    z
      .object({
        accountId: z.number().int().positive(),
        role: z.enum(["asset", "debt"]),
      })
      .strict()
  )
  .max(200)
  .refine(
    (rows) => new Set(rows.map((r) => r.accountId)).size === rows.length,
    "finance.errAccounts"
  );
/** Preserve reviewed account roles if an account is renamed or removed later. */
export function calculateReviewedCash(
  review: CashReview,
  expected: z.output<typeof cashAccountSnapshotSchema>
) {
  if (
    review.accounts.length !== expected.length ||
    new Set(review.accounts.map((a) => a.accountId)).size !==
      review.accounts.length ||
    review.accounts.some(
      (a) => !expected.some((e) => e.accountId === a.accountId)
    )
  )
    throw Error("finance.errAccounts");
  let assets = review.physicalCash,
    cardDebt = 0n;
  for (const account of review.accounts) {
    const role = expected.find((a) => a.accountId === account.accountId)!.role;
    if (role === "debt") {
      if (account.balance < 0n) throw Error("finance.errDebt");
      cardDebt += account.balance;
    } else assets += account.balance;
  }
  const obligations = review.obligations.reduce((n, r) => n + r.amount, 0n);
  const liabilities = cardDebt + obligations;
  const surplus =
    assets - liabilities - review.taxReserve - review.workingBuffer;
  return {
    assets,
    cardDebt,
    obligations,
    liabilities,
    taxReserve: review.taxReserve,
    workingBuffer: review.workingBuffer,
    withdrawable: maxZero(surplus),
    shortfall: maxZero(-surplus),
  };
}
