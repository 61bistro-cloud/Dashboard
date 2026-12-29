/** Browser-safe review contracts. Every monetary field is integer satang text;
 * missing OCR fields stay null rather than becoming invented quantities or tax. */
import { z } from "zod";
import { dateInput } from "./revenue";

export const REVIEW_COST_GROUPS = [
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
export const MOVEMENT_KINDS = [
  "UNREVIEWED",
  "SALES_RECEIPT",
  "POS_SETTLEMENT",
  "OWNER_FUNDING",
  "OWNER_WITHDRAWAL",
  "INTERNAL_TRANSFER",
  "OPERATING_PAYMENT",
  "DEBT_RECEIPT",
  "DEBT_REPAYMENT",
  "TAX_PAYMENT",
  "ASSET_PURCHASE",
  "CUSTOMER_REFUND",
  "SUPPLIER_REFUND",
  "PERSONAL",
  "OTHER",
] as const;
export const movementKindSchema = z.enum(MOVEMENT_KINDS);
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(
      (value) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)
    );
export const reviewId = z.string().uuid();
export const reviewHash = z.string().regex(/^[a-f0-9]{64}$/);
export const reviewSatang = z
  .string()
  .regex(/^(0|[1-9]\d{0,9})$/)
  .refine((value) => BigInt(value) <= 9_999_999_900n);
const amount = reviewSatang.nullable();
export const receiptLineSchema = z
  .object({
    id: reviewId,
    description: text(500),
    quantity: z
      .string()
      .regex(/^(0|[1-9]\d{0,6})(\.\d{1,4})?$/)
      .nullable(),
    unit: text(40).nullable(),
    unitPriceSatang: amount,
    discountSatang: amount,
    amountSatang: amount,
    costGroup: z.enum(REVIEW_COST_GROUPS).nullable(),
    confidence: z.enum(["LOW", "MEDIUM", "HIGH", "OWNER"]),
    quote: text(500).nullable(),
  })
  .strict();
export const receiptPayloadSchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.enum([
      "PURCHASE",
      "PAYMENT_PROOF",
      "CREDIT_NOTE",
      "SALE",
      "UNKNOWN",
    ]),
    relevance: z.enum(["BUSINESS", "PERSONAL", "UNKNOWN"]),
    provider: z.enum([
      "MAKRO",
      "FRESHKET",
      "SHOPEE",
      "TRUEWALLET",
      "GENERAL",
      "CASH",
    ]),
    merchant: text(250).nullable(),
    merchantTaxId: z
      .string()
      .regex(/^\d{13}$/)
      .nullable(),
    reference: text(120).nullable(),
    documentDate: dateInput.nullable(),
    paymentDate: dateInput.nullable(),
    paymentMethod: z.enum(["CASH", "BANK", "WALLET", "CREDIT", "UNKNOWN"]),
    currency: z.literal("THB"),
    subtotalSatang: amount,
    discountSatang: amount,
    vatSatang: amount,
    grossSatang: amount,
    vatTreatment: z.enum(["GROSS_COST", "RECOVERABLE", "UNCONFIRMED"]),
    taxInvoiceConfirmed: z.boolean(),
    purpose: text(1000),
    costGroup: z.enum(REVIEW_COST_GROUPS).nullable(),
    items: z.array(receiptLineSchema).max(300),
    quotes: z.record(z.string().max(60), text(500)),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (new Set(v.items.map((i) => i.id)).size !== v.items.length)
      ctx.addIssue({ code: "custom", message: "review.errDuplicate" });
    if (
      v.vatTreatment === "RECOVERABLE" &&
      (!v.taxInvoiceConfirmed ||
        v.vatSatang === null ||
        !v.merchantTaxId ||
        !v.reference)
    )
      ctx.addIssue({ code: "custom", message: "review.errVat" });
  });
export type ReceiptPayload = z.output<typeof receiptPayloadSchema>;
export type MovementKind = z.output<typeof movementKindSchema>;
export const reviewScope = { businessId: z.number().int().positive() };
export const movementReviewSchema = z
  .object({
    ...reviewScope,
    bankTransactionId: z.number().int().positive(),
    expectedVersion: z.number().int().nonnegative(),
    expectedBankHash: reviewHash,
    kind: movementKindSchema,
    remark: text(1000),
  })
  .strict();
export const createReceiptSchema = z
  .object({
    ...reviewScope,
    fileId: z.number().int().positive(),
  })
  .strict();
export const saveReceiptSchema = z
  .object({
    ...reviewScope,
    id: reviewId,
    expectedVersion: z.number().int().positive(),
    expectedSourceHash: reviewHash,
    payload: receiptPayloadSchema,
    ready: z.boolean(),
  })
  .strict();
const bankAllocation = z
  .object({
    bankTransactionId: z.number().int().positive(),
    bankHash: reviewHash,
    amountSatang: reviewSatang.refine((v) => BigInt(v) > 0n),
  })
  .strict();
const documentAllocation = z
  .object({
    receiptId: reviewId,
    receiptHash: reviewHash,
    role: z.enum(["INVOICE", "PAYMENT_PROOF"]),
    amountSatang: reviewSatang.refine((v) => BigInt(v) > 0n),
  })
  .strict();
const evidenceGroupBaseSchema = z
  .object({
    ...reviewScope,
    id: reviewId,
    direction: z.enum(["IN", "OUT"]),
    banks: z.array(bankAllocation).min(1).max(50),
    documents: z.array(documentAllocation).min(1).max(50),
    adjustments: z
      .array(
        z
          .object({
            kind: z.enum(["FEE", "WITHHOLDING", "DISCOUNT", "OTHER"]),
            amountSatang: reviewSatang.refine((v) => BigInt(v) > 0n),
            reason: text(500).refine((v) => v.length > 0),
          })
          .strict()
      )
      .max(20),
    note: text(1000),
    expectedHash: reviewHash,
  })
  .strict();
function uniqueGroupAllocations(
  v: {
    banks: { bankTransactionId: number }[];
    documents: { receiptId: string }[];
  },
  ctx: z.RefinementCtx
) {
  if (
    new Set(v.banks.map((b) => b.bankTransactionId)).size !== v.banks.length ||
    new Set(v.documents.map((d) => d.receiptId)).size !== v.documents.length
  )
    ctx.addIssue({ code: "custom", message: "review.errDuplicate" });
}
export const evidenceGroupSchema = evidenceGroupBaseSchema.superRefine(
  uniqueGroupAllocations
);
export const evidenceGroupPreviewSchema = evidenceGroupBaseSchema
  .omit({ expectedHash: true })
  .superRefine(uniqueGroupAllocations);
export const expenseTargetSchema = z
  .object({
    source: z.enum(["supplier", "category"]),
    sourceId: z.number().int().positive(),
    expectedHash: reviewHash,
    amountSatang: reviewSatang.refine((v) => BigInt(v) > 0n),
  })
  .strict();
const recognizeExpenseBaseSchema = z
  .object({
    ...reviewScope,
    id: reviewId,
    receiptId: reviewId,
    expectedReceiptHash: reviewHash,
    fiscalMonthId: z.number().int().positive(),
    mode: z.enum(["LINK_EXISTING", "ADD_NEW"]),
    targets: z.array(expenseTargetSchema).min(1).max(20),
    confirmed: z.literal(true),
  })
  .strict();
function uniqueExpenseTargets(
  v: { targets: { source: string; sourceId: number }[] },
  ctx: z.RefinementCtx
) {
  if (
    new Set(v.targets.map((t) => `${t.source}:${t.sourceId}`)).size !==
    v.targets.length
  )
    ctx.addIssue({ code: "custom", message: "review.errDuplicate" });
}
export const recognizeExpenseSchema =
  recognizeExpenseBaseSchema.superRefine(uniqueExpenseTargets);
export const recognizeExpensePreviewSchema = recognizeExpenseBaseSchema
  .omit({ confirmed: true })
  .superRefine(uniqueExpenseTargets);
export const rebaseExpenseTargetSchema = z
  .object({
    ...reviewScope,
    fiscalMonthId: z.number().int().positive(),
    source: z.enum(["supplier", "category"]),
    sourceId: z.number().int().positive(),
    expectedVersion: z.number().int().positive(),
    expectedHash: reviewHash,
    reason: text(500).refine((v) => v.length > 0),
    confirmed: z.literal(true),
  })
  .strict();
export const voidReviewSchema = z
  .object({
    ...reviewScope,
    id: reviewId,
    expectedVersion: z.number().int().positive(),
    reason: text(500).refine((v) => v.length > 0),
  })
  .strict();
export const reviewQueueSchema = z
  .object({
    ...reviewScope,
    fiscalMonthId: z.number().int().positive(),
    page: z.number().int().min(1).max(1000).default(1),
    accountId: z.number().int().positive().optional(),
  })
  .strict();
export const receiptDetailSchema = z
  .object({ ...reviewScope, id: reviewId })
  .strict();
export type ReviewBank = {
  id: number;
  date: string;
  description: string;
  accountName: string;
  hash: string;
  direction: "IN" | "OUT";
  amountSatang: string;
  remainingSatang: string;
  review: {
    kind: MovementKind;
    remark: string;
    version: number;
    stale: boolean;
  } | null;
};
export type ReviewDocument = {
  id: string;
  fileId: number | null;
  name: string;
  date: string | null;
  kind: ReceiptPayload["kind"];
  provider: ReceiptPayload["provider"];
  merchant: string | null;
  amountSatang: string | null;
  remainingSatang: string | null;
  payloadHash: string;
  version: number;
  status: string;
  originalAvailable: boolean;
  problems: string[];
};
export type ReviewCostTarget = {
  source: "supplier" | "category";
  sourceId: number;
  name: string;
  group: (typeof REVIEW_COST_GROUPS)[number];
  amountSatang: string;
  allocatedSatang: string;
  hash: string;
  version: number;
  diverged: boolean;
  active: boolean;
};
export type ReviewGroup = {
  id: string;
  version: number;
  status: string;
  createdAt: string;
  cashSatang: string;
  invoiceSatang: string;
  proofSatang: string;
  bankCount: number;
  documentCount: number;
  stale: boolean;
};
export type ReviewWorkspace = {
  available: boolean;
  businessId: number;
  fiscalMonthId: number;
  page: number;
  hasMoreBanks: boolean;
  hasMoreFiles: boolean;
  invalidBankCount: number;
  banks: ReviewBank[];
  documents: ReviewDocument[];
  groups: ReviewGroup[];
  files: {
    id: number;
    name: string;
    url: string;
    receiptId: string | null;
    hasOcr: boolean;
  }[];
};
export type ReviewReceiptDetail = {
  id: string;
  businessId: number;
  version: number;
  status: string;
  fileId: number | null;
  sourceHash: string;
  payloadHash: string;
  payload: ReceiptPayload;
  original: {
    name: string;
    url: string;
    text: string | null;
    available: boolean;
  };
  fiscalMonthId: number | null;
  targets: ReviewCostTarget[];
  recognitions: {
    id: string;
    version: number;
    status: string;
    mode: string;
    amountSatang: string;
    createdAt: string;
    outcome: unknown;
  }[];
};

export function receiptReviewProblems(payload: ReceiptPayload): string[] {
  const v = receiptPayloadSchema.parse(payload),
    flags: string[] = [];
  if (v.relevance !== "BUSINESS") flags.push("business_relevance");
  if (!v.documentDate) flags.push("date");
  if (!v.grossSatang || BigInt(v.grossSatang) <= 0n) flags.push("amount");
  if (v.kind === "UNKNOWN") flags.push("kind");
  if (v.kind === "PAYMENT_PROOF" && !v.purpose) flags.push("purpose");
  if (v.vatTreatment === "UNCONFIRMED") flags.push("vat_treatment");
  if (
    v.grossSatang !== null &&
    v.subtotalSatang !== null &&
    v.discountSatang !== null &&
    v.vatSatang !== null &&
    BigInt(v.subtotalSatang) -
      BigInt(v.discountSatang) +
      BigInt(v.vatSatang) !==
      BigInt(v.grossSatang)
  )
    flags.push("total_mismatch");
  if (
    v.vatSatang !== null &&
    v.grossSatang !== null &&
    BigInt(v.vatSatang) > BigInt(v.grossSatang)
  )
    flags.push("vat_exceeds_total");
  // Partial item extraction is allowed, but a complete claimed item total must reconcile.
  if (
    v.items.length &&
    v.items.every((i) => i.amountSatang !== null) &&
    v.subtotalSatang !== null &&
    v.items.reduce((s, i) => s + BigInt(i.amountSatang!), 0n) !==
      BigInt(v.subtotalSatang)
  )
    flags.push("items_mismatch");
  for (const item of v.items) {
    if (
      item.quantity !== null &&
      item.unitPriceSatang !== null &&
      item.amountSatang !== null
    ) {
      const [whole, fraction = ""] = item.quantity.split(".");
      const scale = 10n ** BigInt(fraction.length);
      const quantity = BigInt(whole) * scale + BigInt(fraction || "0");
      const priced =
        (quantity * BigInt(item.unitPriceSatang) + scale / 2n) / scale;
      if (
        priced - BigInt(item.discountSatang ?? "0") !==
        BigInt(item.amountSatang)
      )
        flags.push("line_amount_mismatch");
    }
  }
  return [...new Set(flags)];
}
export function receiptProblems(payload: ReceiptPayload): string[] {
  const flags = receiptReviewProblems(payload);
  if (!["PURCHASE", "PAYMENT_PROOF"].includes(payload.kind)) flags.push("kind");
  if (
    !payload.costGroup &&
    (!payload.items.length || payload.items.some((i) => !i.costGroup))
  )
    flags.push("category");
  return [...new Set(flags)];
}
export function receiptExpenseSatang(payload: ReceiptPayload): bigint {
  if (receiptProblems(payload).length) throw Error("review.errIncomplete");
  const gross = BigInt(payload.grossSatang!);
  const result =
    payload.vatTreatment === "RECOVERABLE"
      ? gross - BigInt(payload.vatSatang!)
      : gross;
  if (result <= 0n) throw Error("review.errAmount");
  return result;
}

/** Invoice totals and payment proof totals describe different sides of the
 * same payment. They must never be added together as two expenses. */
export function evidenceGroupTotals(
  group: Pick<
    z.output<typeof evidenceGroupSchema>,
    "banks" | "documents" | "adjustments"
  >
) {
  const cash = group.banks.reduce((s, b) => s + BigInt(b.amountSatang), 0n),
    invoice = group.documents
      .filter((d) => d.role === "INVOICE")
      .reduce((s, d) => s + BigInt(d.amountSatang), 0n),
    proof = group.documents
      .filter((d) => d.role === "PAYMENT_PROOF")
      .reduce((s, d) => s + BigInt(d.amountSatang), 0n),
    adjustment = group.adjustments.reduce(
      (s, a) => s + BigInt(a.amountSatang),
      0n
    );
  if (proof > 0n && proof !== cash) throw Error("review.errProofTotal");
  if (invoice > 0n && invoice !== cash + adjustment)
    throw Error("review.errInvoiceTotal");
  if (invoice === 0n && adjustment > 0n) throw Error("review.errInvoiceTotal");
  return { cash, invoice, proof, adjustment };
}
export function assertMovementDirection(
  kind: MovementKind,
  direction: "IN" | "OUT"
) {
  const incoming = [
    "SALES_RECEIPT",
    "POS_SETTLEMENT",
    "OWNER_FUNDING",
    "DEBT_RECEIPT",
    "SUPPLIER_REFUND",
  ];
  const outgoing = [
    "OWNER_WITHDRAWAL",
    "OPERATING_PAYMENT",
    "DEBT_REPAYMENT",
    "TAX_PAYMENT",
    "ASSET_PURCHASE",
    "CUSTOMER_REFUND",
  ];
  if (
    (incoming.includes(kind) && direction !== "IN") ||
    (outgoing.includes(kind) && direction !== "OUT")
  )
    throw Error("review.errDirection");
}

export const REVIEW_ERROR_CODES = [
  "review.errAccess",
  "review.errAmount",
  "review.errBank",
  "review.errBankLimit",
  "review.errCostChanged",
  "review.errCostLimit",
  "review.errDirection",
  "review.errDocument",
  "review.errDocumentLimit",
  "review.errDuplicate",
  "review.errExpenseTotal",
  "review.errFuture",
  "review.errIncomplete",
  "review.errInvoiceTotal",
  "review.errLegacyExpense",
  "review.errLegacyLink",
  "review.errLimit",
  "review.errMonth",
  "review.errOriginalMissing",
  "review.errPosted",
  "review.errProofExpense",
  "review.errProofTotal",
  "review.errSalesLinked",
  "review.errStale",
  "review.errStored",
  "review.errTarget",
  "review.errUnavailable",
  "review.errUseInvoice",
  "review.errVat",
] as const;
