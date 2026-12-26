import "server-only";
import { createHash } from "node:crypto";
import type { FinancialPlanVersion, CashPositionReview } from "@prisma/client";
import {
  financialPlanSchema,
  cashReviewSchema,
  cashAccountSnapshotSchema,
  planContribution,
  planWire,
  toFinancialWire,
  calculateReviewedCash,
  monthStartInput,
  type FinancialPlan,
  type CashReview,
} from "@/lib/financial-health";
import { dateInput } from "@/lib/revenue";

export function financialHash(value: unknown) {
  return createHash("sha256")
    .update(
      JSON.stringify(value, (_key, v) =>
        typeof v === "bigint" ? v.toString() : v
      )
    )
    .digest("hex");
}
export function planPayloadHash(
  businessId: number,
  effectiveFrom: string,
  plan: FinancialPlan
) {
  return financialHash({
    kind: "financial-plan-v1",
    businessId,
    effectiveFrom,
    config: planWire(plan),
  });
}
export function cashPayloadHash(
  businessId: number,
  asOfDate: string,
  inputFingerprint: string,
  review: CashReview,
  accountSnapshot: ReturnType<typeof cashAccountSnapshotSchema.parse>
) {
  return financialHash({
    kind: "cash-position-v1",
    businessId,
    asOfDate,
    inputFingerprint,
    config: toFinancialWire(review),
    accountSnapshot,
  });
}

/** A corrupt or mismatched stored projection must never become a plausible target. */
export function decodeFinancialPlan(row: FinancialPlanVersion) {
  const parsed = financialPlanSchema.safeParse(row.config);
  if (!parsed.success || !monthStartInput.safeParse(row.effectiveFrom).success)
    throw Error("finance.errStored");
  const plan = parsed.data,
    c = planContribution(plan);
  if (
    row.businessType !== plan.businessType ||
    row.mode !== plan.mode ||
    row.fixedSatang !== c.fixed ||
    row.contributionNumerator !== c.numerator ||
    row.contributionDenominator !== c.denominator ||
    row.profitGoalSatang !== plan.profitGoal ||
    row.payloadHash !== planPayloadHash(row.businessId, row.effectiveFrom, plan)
  )
    throw Error("finance.errStored");
  return { plan, contribution: c };
}

/** Recompute with the roles recorded at review time, independently of later renames. */
export function decodeCashReview(row: CashPositionReview) {
  const parsed = cashReviewSchema.safeParse(row.config),
    snapshot = cashAccountSnapshotSchema.safeParse(row.accountSnapshot);
  if (
    !parsed.success ||
    !snapshot.success ||
    !dateInput.safeParse(row.asOfDate).success ||
    !/^[a-f0-9]{64}$/.test(row.inputFingerprint)
  )
    throw Error("finance.errStored");
  const review = parsed.data;
  let amount: ReturnType<typeof calculateReviewedCash>;
  try {
    amount = calculateReviewedCash(review, snapshot.data);
  } catch {
    throw Error("finance.errStored");
  }
  if (
    row.assetsSatang !== amount.assets ||
    row.liabilitiesSatang !== amount.liabilities ||
    row.taxReserveSatang !== amount.taxReserve ||
    row.workingBufferSatang !== amount.workingBuffer ||
    row.withdrawableSatang !== amount.withdrawable ||
    row.shortfallSatang !== amount.shortfall ||
    row.payloadHash !==
      cashPayloadHash(
        row.businessId,
        row.asOfDate,
        row.inputFingerprint,
        review,
        snapshot.data
      )
  )
    throw Error("finance.errStored");
  return { review, accountSnapshot: snapshot.data, amount };
}
