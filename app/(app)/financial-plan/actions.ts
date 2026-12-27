"use server";
import type { z } from "zod";
import {
  saveFinancialPlanSchema,
  saveCashReviewSchema,
  FINANCIAL_ERROR_CODES,
} from "@/lib/financial-health";
import { revenueAction } from "@/lib/revenue-action-server";
import {
  publishFinancialPlan,
  confirmCashPosition,
} from "@/lib/financial-service";

export async function saveFinancialPlan(
  input: z.input<typeof saveFinancialPlanSchema>
) {
  return revenueAction(
    saveFinancialPlanSchema,
    input,
    ["OWNER", "ACCOUNTANT"],
    (tx, data, actor) => publishFinancialPlan(tx, data, actor),
    true,
    FINANCIAL_ERROR_CODES
  );
}
export async function saveCashReview(
  input: z.input<typeof saveCashReviewSchema>
) {
  return revenueAction(
    saveCashReviewSchema,
    input,
    ["OWNER"],
    (tx, data, actor) => confirmCashPosition(tx, data, actor),
    true,
    FINANCIAL_ERROR_CODES
  );
}
