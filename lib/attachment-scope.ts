import "server-only";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
export const attachmentReferenceSchema = z
  .object({
    businessId: z.number().int().positive(),
    refType: z.enum(["BANK_TX", "PURCHASE", "FIXED_COST", "CLOSING", "POS"]),
    refId: z.string().trim().min(1).max(200),
    fiscalMonthId: z.number().int().positive().nullable(),
  })
  .strict();
export const ATTACHMENT_ERRORS = [
  "workflow.attachmentScope",
  "workflow.attachmentMonth",
  "workflow.attachmentType",
] as const;
export async function assertAttachmentTarget(
  db: Prisma.TransactionClient,
  input: z.output<typeof attachmentReferenceSchema>
) {
  const month = input.fiscalMonthId
    ? await db.fiscalMonth.findUnique({
        where: { id: input.fiscalMonthId },
        select: { calendarYear: true, calendarMonth: true },
      })
    : null;
  if (input.fiscalMonthId && !month) throw Error("workflow.attachmentMonth");
  let owned = false;
  if (input.refType === "POS") {
    const bill = await db.posBill.findFirst({
      where: { businessId: input.businessId, id: input.refId },
      select: { businessDate: true },
    });
    owned =
      !!bill &&
      (!month ||
        bill.businessDate.startsWith(
          `${month.calendarYear}-${String(month.calendarMonth).padStart(2, "0")}-`
        ));
  } else if (
    /^[1-9]\d*$/.test(input.refId) &&
    Number.isSafeInteger(Number(input.refId))
  ) {
    const where = {
      businessId: input.businessId,
      id: Number(input.refId),
      ...(input.fiscalMonthId ? { fiscalMonthId: input.fiscalMonthId } : {}),
    };
    owned = !!(input.refType === "BANK_TX"
      ? await db.bankTransaction.findFirst({ where, select: { id: true } })
      : input.refType === "PURCHASE"
        ? await db.supplierPurchase.findFirst({ where, select: { id: true } })
        : input.refType === "FIXED_COST"
          ? await db.fixedCost.findFirst({ where, select: { id: true } })
          : await db.monthlyClosing.findFirst({ where, select: { id: true } }));
  }
  if (!owned) throw Error("workflow.attachmentScope");
  return {
    monthFolder: month
      ? `${month.calendarYear}-${String(month.calendarMonth).padStart(2, "0")}`
      : null,
  };
}
