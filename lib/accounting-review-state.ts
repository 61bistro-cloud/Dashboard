import "server-only";
import type { Prisma } from "@prisma/client";
import { accountingDigest } from "@/lib/accounting-wire";
import { bankReviewFacts } from "@/lib/bank-movement-facts";
type DB = Prisma.TransactionClient;
/** Inspect capabilities without issuing a query against a missing relation: a
 * caught missing-table error would still abort a PostgreSQL transaction. */
export async function accountingReviewSchemaState(db: DB) {
  const result = await db.$queryRaw<
    { n: number }[]
  >`SELECT count(*)::int AS n FROM unnest(ARRAY[
    'BankMovementReview','ReceiptDraft','EvidenceMatchGroup','EvidenceBankAllocation',
    'EvidenceDocumentAllocation','CostTargetState','ExpenseRecognition','AccountingReviewAudit'
  ]) AS t(name) WHERE to_regclass(quote_ident(t.name)) IS NOT NULL`;
  const n = result[0]?.n;
  if (n === 8) return "AVAILABLE" as const;
  if (n === 0) return "ABSENT" as const;
  return "PARTIAL" as const;
}
export async function requireAccountingReviewSchema(db: DB) {
  if ((await accountingReviewSchemaState(db)) !== "AVAILABLE")
    throw Error("review.errUnavailable");
}
export async function actualExpenseRevision(
  db: DB,
  businessId: number,
  fiscalMonthId: number | number[]
) {
  const state = await accountingReviewSchemaState(db);
  if (state === "ABSENT") return null;
  if (state !== "AVAILABLE") throw Error("finance.errInputs");
  const rows = await db.expenseRecognition.findMany({
    where: {
      businessId,
      fiscalMonthId: {
        in: Array.isArray(fiscalMonthId) ? fiscalMonthId : [fiscalMonthId],
      },
    },
    select: {
      id: true,
      version: true,
      status: true,
      receiptHash: true,
      outcomeHash: true,
    },
    orderBy: { id: "asc" },
    take: 50_001,
  });
  if (rows.length > 50_000) throw Error("finance.errLimit");
  return rows.length
    ? accountingDigest({ kind: "actual-expense-revisions-v1", rows })
    : null;
}
export async function reviewedBankSalesPermission(
  db: DB,
  businessId: number,
  bankTransactionId: number
) {
  const state = await accountingReviewSchemaState(db);
  if (state === "ABSENT") return;
  if (state !== "AVAILABLE") throw Error("revenue.errUnavailable");
  const review = await db.bankMovementReview.findUnique({
    where: { businessId_bankTransactionId: { businessId, bankTransactionId } },
  });
  if (!review) return;
  const bank = await db.bankTransaction.findFirst({
    where: { businessId, id: bankTransactionId },
  });
  if (
    !bank ||
    bankReviewFacts(bank).hash !== review.bankHash ||
    !["UNREVIEWED", "SALES_RECEIPT"].includes(review.kind)
  )
    throw Error("revenue.errTransfer");
}

export async function receiptDraftOwnsFile(
  db: DB,
  businessId: number,
  fileId: number
) {
  const state = await accountingReviewSchemaState(db);
  if (state === "ABSENT") return false;
  if (state !== "AVAILABLE") throw Error("review.errUnavailable");
  return !!(await db.receiptDraft.findFirst({
    where: { businessId, fileId },
    select: { id: true },
  }));
}
