import "server-only";
import { z } from "zod";
import type {
  parseFoodstoryBatch,
  FoodstoryScope,
} from "@/lib/foodstory-batch";
import { foodstoryInvoiceKey } from "@/lib/foodstory-batch";
import { accountingDigest, accountingWire } from "@/lib/accounting-wire";
import { foodstoryReviewEntrySchema } from "@/lib/foodstory-contract";

export type FoodstoryPayload = Awaited<ReturnType<typeof parseFoodstoryBatch>>;
export type FoodstoryBill = FoodstoryPayload["bills"][number];
const text = z.string().max(4000);
const identity = z
  .string()
  .min(1)
  .max(180)
  .regex(/^[^\s/\\\p{Default_Ignorable_Code_Point}\u0000-\u001f\u007f]+$/u);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const foodstoryDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (s) =>
      s >= "1900-01-01" &&
      s <= "9999-12-31" &&
      Number.isFinite(Date.parse(s + "T00:00:00Z")) &&
      new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s
  );
const instant = z.string().datetime({ precision: 3 });
const cents = z.string().regex(/^(?:0|-?[1-9]\d{0,11})$/);
const extended = z.string().regex(/^(?:0|-?[1-9]\d{0,31})$/);
const qty = z.number().int().min(0).max(99999999);
const monetary = z
  .object({
    subtotal_price: cents,
    item_discount_price: cents,
    bill_discount_price: cents,
    tax_price: cents,
    service_charge_price: cents,
    total_price: cents,
    delivery_price: cents,
    rounding_price: cents,
    net_price: cents,
  })
  .strict();
const billSchema = z
  .object({
    invoiceId: identity,
    receiptNumber: text,
    invoiceNumber: text,
    channel: text,
    posId: text,
    issued: z
      .object({
        instant,
        printedAt: instant,
        paymentDate: foodstoryDate,
        businessDate: foodstoryDate,
      })
      .strict(),
    status: z.enum(["PAYMENT_STATUS_COMPLETED", "PAYMENT_STATUS_VOIDED"]),
    revenueType: z.enum(["REVENUE_TYPE_REVENUE", "REVENUE_TYPE_NONE"]),
    monetary,
    decision: z.enum(["REVENUE", "VOID", "NON_REVENUE", "REVIEW_REFUND"]),
    revenueSatang: cents.nullable(),
    lines: z
      .array(
        z
          .object({
            id: identity,
            name: text,
            code: text,
            quantity: qty,
            status: z.enum(["ITEM_STATUS_COMPLETED", "ITEM_STATUS_VOIDED"]),
            priceSatang: cents,
            discountSatang: cents,
            netSatang: cents,
            options: z
              .array(
                z
                  .object({
                    id: identity,
                    name: text,
                    code: text,
                    itemQuantity: qty,
                    optionQuantity: qty,
                    priceSatang: cents,
                    extendedSatang: extended,
                  })
                  .strict()
              )
              .max(50000),
          })
          .strict()
      )
      .max(50000),
    payments: z
      .array(
        z
          .object({
            type: text,
            code: text,
            name: text,
            priceSatang: cents,
            status: z.enum([
              "PAYMENT_STATUS_COMPLETED",
              "PAYMENT_STATUS_VOIDED",
              "PAYMENT_STATUS_REFUNDED",
            ]),
          })
          .strict()
      )
      .max(50000),
    externalKey: hash,
    postedAt: instant,
    payloadHash: hash,
  })
  .strict();
const payloadSchema = z
  .object({
    schemaVersion: z.literal(1),
    scope: z
      .object({
        businessId: z.number().int().positive(),
        sourceAccountId: identity,
        branchRef: z.string().regex(/^FS[A-Za-z0-9]{1,80}$/),
        prefix: z.string().min(1).max(500),
      })
      .strict(),
    reportDate: foodstoryDate,
    postingDate: foodstoryDate,
    branch: z
      .object({ ref: text, code: text, name: text, currency: z.literal("THB") })
      .strict(),
    files: z
      .array(
        z
          .object({
            key: z.string().min(1).max(1000),
            bytes: z.number().int().min(1).max(10485760),
            hash,
          })
          .strict()
      )
      .min(5)
      .max(18),
    catalog: z
      .array(
        z
          .object({
            name: text,
            key: text,
            hash,
            rows: z.number().int().min(0).max(50000),
          })
          .strict()
      )
      .min(1)
      .max(14),
    catalogComplete: z.boolean(),
    bills: z.array(billSchema).max(50000),
    totalRevenueSatang: extended.nullable(),
    reviewRequired: z.boolean(),
  })
  .strict();
const fail = (code = "errPayload"): never => {
  throw Error("foodstory." + code);
};
function canonicalBill(bill: FoodstoryBill) {
  const {
    externalKey: _key,
    postedAt: _posted,
    payloadHash: _hash,
    ...canonical
  } = bill;
  return canonical;
}
/** Validate stored JSONB independently of its declared totals, decision and digest. */
export function decodeFoodstoryBill(
  value: unknown,
  scope: FoodstoryScope
): FoodstoryBill {
  const p = billSchema.safeParse(value);
  if (!p.success) return fail();
  const b = p.data;
  if (
    b.externalKey !== foodstoryInvoiceKey(scope, b.invoiceId) ||
    accountingDigest(canonicalBill(b)) !== b.payloadHash
  )
    return fail();
  const wall = new Date(b.issued.printedAt),
    actual = new Date(b.issued.instant);
  const day = new Date(wall);
  if (wall.getUTCHours() < 4) day.setUTCDate(day.getUTCDate() - 1);
  if (
    wall.getTime() - actual.getTime() !== 7 * 3600000 ||
    b.issued.paymentDate !== wall.toISOString().slice(0, 10) ||
    b.issued.businessDate !== day.toISOString().slice(0, 10) ||
    new Date(b.postedAt) < actual
  )
    return fail();
  const m = b.monetary;
  if (
    BigInt(m.total_price) +
      BigInt(m.delivery_price) +
      BigInt(m.rounding_price) !==
    BigInt(m.net_price)
  )
    return fail();
  const refund =
    BigInt(m.net_price) < 0n ||
    b.payments.some(
      (p) =>
        p.type === "REFUND" ||
        p.status === "PAYMENT_STATUS_REFUNDED" ||
        BigInt(p.priceSatang) < 0n
    );
  const decision =
    b.status === "PAYMENT_STATUS_VOIDED"
      ? "VOID"
      : b.revenueType === "REVENUE_TYPE_NONE"
        ? "NON_REVENUE"
        : refund
          ? "REVIEW_REFUND"
          : "REVENUE";
  if (
    b.decision !== decision ||
    b.revenueSatang !==
      (decision === "REVIEW_REFUND"
        ? null
        : decision === "REVENUE"
          ? m.net_price
          : "0") ||
    (b.status === "PAYMENT_STATUS_COMPLETED" &&
      (!b.lines.length || !b.payments.length))
  )
    return fail();
  const lineIds = new Set<string>(),
    optionIds = new Set<string>();
  for (const line of b.lines) {
    if (lineIds.has(line.id)) return fail();
    lineIds.add(line.id);
    for (const o of line.options) {
      if (
        optionIds.has(o.id) ||
        o.itemQuantity !== line.quantity ||
        BigInt(o.extendedSatang) !==
          BigInt(o.priceSatang) *
            BigInt(o.itemQuantity) *
            BigInt(o.optionQuantity)
      )
        return fail();
      optionIds.add(o.id);
    }
  }
  return b;
}
export function decodeFoodstoryPayload(
  value: unknown,
  scope: FoodstoryScope
): FoodstoryPayload {
  const p = payloadSchema.safeParse(value);
  if (!p.success) return fail();
  const v = p.data;
  if (
    accountingDigest(v.scope) !== accountingDigest(scope) ||
    v.branch.ref !== scope.branchRef ||
    v.reportDate > v.postingDate
  )
    return fail();
  const keys = new Set<string>();
  const bills = v.bills.map((b) => {
    const checked = decodeFoodstoryBill(b, scope);
    const postedDate = new Date(new Date(b.postedAt).getTime() + 7 * 3600000)
      .toISOString()
      .slice(0, 10);
    if (
      keys.has(b.externalKey) ||
      postedDate !== v.postingDate ||
      (b.issued.paymentDate !== v.reportDate &&
        b.issued.businessDate !== v.reportDate)
    )
      return fail();
    keys.add(b.externalKey);
    return checked;
  });
  const review = bills.some((b) => b.revenueSatang === null);
  const total = review
    ? null
    : bills.reduce((n, b) => n + BigInt(b.revenueSatang!), 0n).toString();
  if (v.reviewRequired !== review || v.totalRevenueSatang !== total)
    return fail();
  return { ...v, bills };
}

// These are the actual sales fields read by the existing P&L and POS reports.
export const FOODSTORY_POS_FIELDS = [
  "paidAt",
  "paymentDate",
  "businessDate",
  "posId",
  "invoiceNo",
  "grossAmount",
  "itemDiscount",
  "billDiscount",
  "totalAmount",
  "serviceCharge",
  "vatAmount",
  "voucherAmount",
  "voucherDiscount",
  "roundingAmount",
  "shippingFee",
  "grandTotal",
  "tip",
  "refund",
  "totalDiscount",
  "netAmount",
  "orderType",
  "paymentType",
  "paymentMethod",
  "channel",
  "branch",
  "lineManAdjustDate",
  "lineManAdjustAmt",
] as const;
/** Updates touch only fields supplied by the Batch Revenue contract. Manual annotations remain intact. */
export const FOODSTORY_SOURCE_FIELDS = [
  "paidAt",
  "paymentDate",
  "businessDate",
  "posId",
  "invoiceNo",
  "grossAmount",
  "itemDiscount",
  "billDiscount",
  "totalAmount",
  "serviceCharge",
  "vatAmount",
  "roundingAmount",
  "shippingFee",
  "grandTotal",
  "totalDiscount",
  "netAmount",
  "paymentType",
  "paymentMethod",
  "channel",
  "branch",
] as const;
export function foodstorySourcePatch(
  projection: ReturnType<typeof foodstoryPosProjection>
) {
  return Object.fromEntries(
    FOODSTORY_SOURCE_FIELDS.map((key) => [key, projection[key]])
  );
}
export function foodstoryPosSnapshot(row: Record<string, unknown>) {
  return accountingWire(
    Object.fromEntries(
      FOODSTORY_POS_FIELDS.map((key) => [key, row[key] ?? null])
    )
  );
}
export const foodstoryPosHash = (row: Record<string, unknown>) =>
  accountingDigest(foodstoryPosSnapshot(row));
export function foodstoryPosProjection(
  b: FoodstoryBill,
  branch: string,
  refundNet?: string
) {
  if (b.decision === "REVIEW_REFUND" && !cents.safeParse(refundNet).success)
    return fail("errRefund");
  const net = b.decision === "REVIEW_REFUND" ? refundNet! : b.revenueSatang!;
  const zero = b.decision === "VOID" || b.decision === "NON_REVENUE";
  const amount = (key: keyof FoodstoryBill["monetary"]) =>
    zero ? 0 : Number(BigInt(b.monetary[key])) / 100;
  return {
    paidAt: new Date(b.issued.printedAt),
    paymentDate: b.issued.paymentDate,
    businessDate: b.issued.businessDate,
    posId: b.posId || null,
    invoiceNo: b.invoiceNumber || null,
    grossAmount: amount("subtotal_price"),
    itemDiscount: amount("item_discount_price"),
    billDiscount: amount("bill_discount_price"),
    totalAmount: amount("total_price"),
    serviceCharge: amount("service_charge_price"),
    vatAmount: amount("tax_price"),
    voucherAmount: 0,
    voucherDiscount: 0,
    roundingAmount: amount("rounding_price"),
    shippingFee: amount("delivery_price"),
    grandTotal: Number(BigInt(net)) / 100,
    tip: 0,
    refund: 0,
    totalDiscount: zero
      ? 0
      : Number(
          BigInt(b.monetary.item_discount_price) +
            BigInt(b.monetary.bill_discount_price)
        ) / 100,
    netAmount: Number(BigInt(net)) / 100,
    orderType: null,
    paymentType:
      [...new Set(b.payments.map((p) => p.type))].join(" / ") || null,
    paymentMethod:
      [...new Set(b.payments.map((p) => p.name).filter(Boolean))].join(" / ") ||
      null,
    channel: b.channel || null,
    tableNo: null,
    customerCount: null,
    customerName: null,
    note: null,
    promotionType: null,
    promotionCode: null,
    openedBy: null,
    closedBy: null,
    branch,
    lineManAdjustDate: null,
    lineManAdjustAmt: 0,
  };
}
export type FoodstoryExistingBill = Record<string, unknown> & {
  businessId: number;
  id: string;
  businessDate: string;
};
export type FoodstoryExistingLink = {
  id: string;
  businessId: number;
  connectionId: string;
  externalKey: string;
  invoiceId: string;
  posBillId: string | null;
  state: string;
  version: number;
  sourcePayloadHash: string;
  sourceData: unknown;
  projectionHash: string;
  materialized: unknown;
  sourcePostedAt: Date;
  manualOverride: boolean;
};
export const foodstoryReviewSchema = foodstoryReviewEntrySchema;
export type FoodstoryReview = z.output<typeof foodstoryReviewSchema>;
export type FoodstoryPlanRow = {
  bill: FoodstoryBill;
  operation: "INSERT" | "CLAIM" | "UPDATE" | "UNCHANGED" | "SKIP" | "REVIEW";
  posBillId: string | null;
  projection: ReturnType<typeof foodstoryPosProjection> | null;
  reason: string | null;
  candidates: { id: string; hash: string }[];
  overlapFingerprint: string;
  link: FoodstoryExistingLink | null;
};
/** Pure preview. The caller must re-run it with fresh rows inside the locked commit transaction. */
export function planFoodstoryImport(input: {
  payload: FoodstoryPayload;
  connectionId: string;
  effectiveFrom: string;
  existing: FoodstoryExistingBill[];
  links: FoodstoryExistingLink[];
  decisions?: FoodstoryReview[];
}) {
  const { payload, existing, links, connectionId, effectiveFrom } = input,
    businessId = payload.scope.businessId;
  if (
    !foodstoryDate.safeParse(effectiveFrom).success ||
    existing.some((r) => r.businessId !== businessId) ||
    links.some((l) => l.businessId !== businessId)
  )
    return fail("errScope");
  const byId = new Map(existing.map((r) => [r.id, r])),
    linkedIds = new Set(links.map((l) => l.posBillId).filter(Boolean)),
    byExternal = new Map(
      links
        .filter((l) => l.connectionId === connectionId)
        .map((l) => [l.externalKey, l])
    ),
    decisions = new Map<string, FoodstoryReview>(),
    sourceKeys = new Map(
      payload.bills.map((b) => [b.externalKey, b.payloadHash])
    );
  if (
    byId.size !== existing.length ||
    byExternal.size !==
      links.filter((l) => l.connectionId === connectionId).length
  )
    return fail();
  for (const raw of input.decisions ?? []) {
    const parsed = foodstoryReviewSchema.safeParse(raw);
    if (
      !parsed.success ||
      decisions.has(raw.externalKey) ||
      sourceKeys.get(raw.externalKey) !== raw.sourcePayloadHash
    )
      return fail("errStale");
    decisions.set(raw.externalKey, parsed.data);
  }
  const unlinkedByDate = new Map<string, FoodstoryExistingBill[]>();
  for (const row of existing)
    if (!linkedIds.has(row.id)) {
      const group = unlinkedByDate.get(row.businessDate) ?? [];
      group.push(row);
      unlinkedByDate.set(row.businessDate, group);
    }
  const overlaps = new Map(
    [...unlinkedByDate].map(([day, rows]) => {
      const candidates = rows
        .map((r) => ({ id: r.id, hash: foodstoryPosHash(r) }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return [
        day,
        { candidates, fingerprint: accountingDigest(candidates) },
      ] as const;
    })
  );
  const empty = {
    candidates: [] as { id: string; hash: string }[],
    fingerprint: accountingDigest([]),
  };
  const claimed = new Set<string>();
  return payload.bills.map((b): FoodstoryPlanRow => {
    const decision = decisions.get(b.externalKey),
      link = byExternal.get(b.externalKey) ?? null,
      overlap = unlinkedByDate.get(b.issued.businessDate) ?? [];
    const { candidates, fingerprint: overlapFingerprint } =
      overlaps.get(b.issued.businessDate) ?? empty;
    const result = (
      operation: FoodstoryPlanRow["operation"],
      reason: string | null,
      posBillId: string | null = null,
      projection: FoodstoryPlanRow["projection"] = null
    ): FoodstoryPlanRow => ({
      bill: b,
      operation,
      reason,
      posBillId,
      projection,
      candidates,
      overlapFingerprint,
      link,
    });
    if (b.issued.businessDate < effectiveFrom)
      return result("SKIP", "BEFORE_START");
    if (link) {
      const original = decodeFoodstoryBill(link.sourceData, payload.scope);
      if (
        link.invoiceId !== b.invoiceId ||
        original.payloadHash !== link.sourcePayloadHash ||
        accountingDigest(link.materialized) !== link.projectionHash ||
        !Number.isFinite(link.sourcePostedAt.getTime()) ||
        link.sourcePostedAt < new Date(original.postedAt)
      )
        return fail();
      if (link.state === "OWNER_DELETED" && link.posBillId === null)
        return result("SKIP", "OWNER_DELETED");
      const current = link.posBillId ? byId.get(link.posBillId) : null;
      if (!current) return result("REVIEW", "MISSING_SALE");
      const changed =
        link.manualOverride ||
        foodstoryPosHash(current) !== link.projectionHash;
      const accepted =
        decision?.resolution === "ACCEPT_SOURCE" &&
        decision.posBillId === current.id &&
        decision.expectedProjectionHash === foodstoryPosHash(current);
      if (changed && !accepted)
        return result("REVIEW", "MANUAL_CHANGE", current.id);
      if (
        new Date(b.postedAt) < link.sourcePostedAt &&
        b.payloadHash !== link.sourcePayloadHash
      )
        return result("REVIEW", "OLDER_SOURCE", current.id);
      if (
        new Date(b.postedAt).getTime() === link.sourcePostedAt.getTime() &&
        b.payloadHash !== link.sourcePayloadHash &&
        !accepted
      )
        return result("REVIEW", "SOURCE_VERSION", current.id);
      if (b.payloadHash === link.sourcePayloadHash && !changed)
        return result("UNCHANGED", null, current.id);
      if (
        b.decision === "REVIEW_REFUND" &&
        decision?.refundNetSatang === undefined
      )
        return result("REVIEW", "REFUND", current.id);
      return result(
        "UPDATE",
        null,
        current.id,
        foodstoryPosProjection(
          b,
          payload.branch.name,
          decision?.refundNetSatang
        )
      );
    }
    if (
      b.decision === "REVIEW_REFUND" &&
      decision?.refundNetSatang === undefined
    )
      return result("REVIEW", "REFUND");
    if (decision?.resolution === "CLAIM") {
      const current = decision.posBillId ? byId.get(decision.posBillId) : null;
      if (
        !current ||
        linkedIds.has(current.id) ||
        claimed.has(current.id) ||
        current.businessDate !== b.issued.businessDate ||
        decision.expectedProjectionHash !== foodstoryPosHash(current)
      )
        return result("REVIEW", "LEGACY_CHANGED");
      const expected = foodstoryPosProjection(
        b,
        payload.branch.name,
        decision.refundNetSatang
      );
      // A claim attaches provenance without rewriting an existing bill. Amount/time disagreement needs correction first.
      if (
        current.paymentDate !== expected.paymentDate ||
        new Date(current.paidAt as Date).getTime() !==
          expected.paidAt.getTime() ||
        [
          "grossAmount",
          "itemDiscount",
          "billDiscount",
          "grandTotal",
          "netAmount",
        ].some(
          (k) =>
            Math.round(Number(current[k]) * 100) !==
            Math.round(Number(expected[k as keyof typeof expected]) * 100)
        )
      )
        return result("REVIEW", "LEGACY_AMOUNT", current.id);
      claimed.add(current.id);
      return result("CLAIM", null, current.id);
    }
    if (
      overlap.length &&
      !(
        decision?.resolution === "NEW" &&
        decision.overlapFingerprint === overlapFingerprint
      )
    )
      return result("REVIEW", "LEGACY_OVERLAP");
    const id = "foodstory:" + b.externalKey;
    if (byId.has(id)) return result("REVIEW", "IDENTITY_COLLISION");
    return result(
      "INSERT",
      null,
      id,
      foodstoryPosProjection(b, payload.branch.name, decision?.refundNetSatang)
    );
  });
}
