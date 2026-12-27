"use server";
import { z } from "zod";
import {
  revenueAction,
  checkRevenuePassword,
} from "@/lib/revenue-action-server";
import {
  movementReviewSchema,
  createReceiptSchema,
  saveReceiptSchema,
  evidenceGroupSchema,
  evidenceGroupPreviewSchema,
  recognizeExpensePreviewSchema,
  recognizeExpenseSchema,
  rebaseExpenseTargetSchema,
  voidReviewSchema,
  reviewQueueSchema,
  receiptDetailSchema,
  REVIEW_ERROR_CODES,
} from "@/lib/accounting-review-contract";
import {
  saveMovementReview,
  createReceiptDraft,
  saveReceiptDraft,
  confirmEvidenceGroup,
  recognizeReceiptExpense,
  rebaseExpenseTarget,
  voidEvidenceGroup,
  reverseReceiptExpense,
} from "@/lib/accounting-review-service";
import { evidenceGroupPayloadHash } from "@/lib/accounting-review-hash";
import {
  getReviewWorkspace,
  getReviewReceiptDetail,
  requireAccountingReviewSchema,
} from "@/lib/accounting-review-data";
import { readEvidenceOcr, writeEvidenceOcr } from "@/lib/evidence-match";

const editors = ["OWNER", "ACCOUNTANT"] as const;
export async function saveBankMovement(
  input: z.input<typeof movementReviewSchema>
) {
  return revenueAction(
    movementReviewSchema,
    input,
    [...editors],
    (tx, data, actor) => saveMovementReview(tx, actor, data),
    true,
    REVIEW_ERROR_CODES
  );
}
export async function createDocumentDraft(
  input: z.input<typeof createReceiptSchema>
) {
  const prepared = await revenueAction(
    createReceiptSchema,
    input,
    [...editors],
    async (tx, data) => {
      await requireAccountingReviewSchema(tx);
      const file = await tx.driveFile.findFirst({
        where: {
          businessId: data.businessId,
          id: data.fileId,
          kind: { in: ["SLIP", "BILL"] },
        },
      });
      if (!file) throw Error("review.errDocument");
      const existing = await tx.receiptDraft.findUnique({
        where: {
          businessId_fileId: { businessId: data.businessId, fileId: file.id },
        },
        select: { id: true },
      });
      return {
        driveFileId: file.driveFileId,
        note: file.note,
        existing: !!existing,
      };
    },
    false,
    REVIEW_ERROR_CODES
  );
  if (!prepared.ok) return prepared;
  const original = prepared.value;
  let text: string | null = null;
  // Existing drafts are never replaced by another OCR/model pass. Original
  // Drive OCR remains the existing provider; no new AI is activated here.
  if (!original.existing && !readEvidenceOcr(original.note)) {
    try {
      const { readEvidenceText } = await import("@/lib/google");
      const result = await readEvidenceText(
        input.businessId,
        original.driveFileId
      );
      if (result.trim()) text = result.slice(0, 16000);
    } catch {
      /* Keep a manually editable draft if OCR is unavailable. */
    }
  }
  return revenueAction(
    createReceiptSchema,
    input,
    [...editors],
    async (tx, data, actor) => {
      const existing = await tx.receiptDraft.findUnique({
        where: {
          businessId_fileId: {
            businessId: data.businessId,
            fileId: data.fileId,
          },
        },
        select: { id: true },
      });
      if (
        !existing &&
        !(await tx.driveFile.findFirst({
          where: {
            businessId: data.businessId,
            id: data.fileId,
            driveFileId: original.driveFileId,
          },
          select: { id: true },
        }))
      )
        throw Error("review.errStale");
      if (!existing && text) {
        const saved = await tx.driveFile.updateMany({
          where: {
            businessId: data.businessId,
            id: data.fileId,
            driveFileId: original.driveFileId,
            note: original.note,
          },
          data: { note: writeEvidenceOcr(original.note, text) },
        });
        if (saved.count !== 1) throw Error("review.errStale");
      }
      return createReceiptDraft(tx, actor, data);
    },
    true,
    REVIEW_ERROR_CODES
  );
}
export async function saveDocumentDraft(
  input: z.input<typeof saveReceiptSchema>
) {
  return revenueAction(
    saveReceiptSchema,
    input,
    [...editors],
    (tx, data, actor) => saveReceiptDraft(tx, actor, data),
    true,
    REVIEW_ERROR_CODES
  );
}
const groupPreviewSchema = evidenceGroupPreviewSchema;
export async function previewGroupedEvidence(
  input: z.input<typeof groupPreviewSchema>
) {
  return revenueAction(
    groupPreviewSchema,
    input,
    [...editors],
    (tx, data, actor) => {
      const snapshot = data;
      return confirmEvidenceGroup(
        tx,
        actor,
        { ...snapshot, expectedHash: evidenceGroupPayloadHash(snapshot) },
        true
      );
    },
    false,
    REVIEW_ERROR_CODES
  );
}
export async function confirmGroupedEvidence(
  input: z.input<typeof evidenceGroupSchema>
) {
  return revenueAction(
    evidenceGroupSchema,
    input,
    [...editors],
    (tx, data, actor) => confirmEvidenceGroup(tx, actor, data),
    true,
    REVIEW_ERROR_CODES
  );
}
const expensePreviewSchema = recognizeExpensePreviewSchema;
export async function previewDocumentExpense(
  input: z.input<typeof expensePreviewSchema>
) {
  return revenueAction(
    expensePreviewSchema,
    input,
    ["OWNER"],
    (tx, data, actor) =>
      recognizeReceiptExpense(tx, actor, { ...data, confirmed: true }, true),
    false,
    REVIEW_ERROR_CODES
  );
}
export async function confirmDocumentExpense(
  input: z.input<typeof recognizeExpenseSchema>
) {
  return revenueAction(
    recognizeExpenseSchema,
    input,
    ["OWNER"],
    (tx, data, actor) => recognizeReceiptExpense(tx, actor, data),
    true,
    REVIEW_ERROR_CODES
  );
}
export async function confirmManualCostTotal(
  input: z.input<typeof rebaseExpenseTargetSchema>
) {
  return revenueAction(
    rebaseExpenseTargetSchema,
    input,
    ["OWNER"],
    (tx, data, actor) => rebaseExpenseTarget(tx, actor, data),
    true,
    REVIEW_ERROR_CODES
  );
}
export async function cancelGroupedEvidence(
  input: z.input<typeof voidReviewSchema>
) {
  return revenueAction(
    voidReviewSchema,
    input,
    ["OWNER"],
    (tx, data, actor) => voidEvidenceGroup(tx, actor, data),
    true,
    REVIEW_ERROR_CODES
  );
}
const reversalSchema = voidReviewSchema.extend({
  password: z.string().min(1).max(200),
  retainManualTotal: z.boolean().default(false),
});
export async function reverseDocumentExpense(
  input: z.input<typeof reversalSchema>
) {
  return revenueAction(
    reversalSchema,
    input,
    ["OWNER"],
    (tx, data, actor) => {
      checkRevenuePassword(data.password);
      const { password: _password, retainManualTotal, ...review } = data;
      return reverseReceiptExpense(tx, actor, review, retainManualTotal);
    },
    true,
    REVIEW_ERROR_CODES
  );
}
export async function loadReviewWorkspace(
  input: z.input<typeof reviewQueueSchema>
) {
  return revenueAction(
    reviewQueueSchema,
    input,
    [...editors],
    (tx, data) =>
      getReviewWorkspace(
        tx,
        data.businessId,
        data.fiscalMonthId,
        data.page,
        data.accountId
      ),
    false,
    REVIEW_ERROR_CODES
  );
}
export async function loadDocumentDetail(
  input: z.input<typeof receiptDetailSchema>
) {
  return revenueAction(
    receiptDetailSchema,
    input,
    [...editors],
    async (tx, data) => {
      await requireAccountingReviewSchema(tx);
      return getReviewReceiptDetail(tx, data.businessId, data.id);
    },
    false,
    REVIEW_ERROR_CODES
  );
}
