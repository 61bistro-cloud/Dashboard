import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { accountingDigest, accountingWire } from "@/lib/accounting-wire";
import { readEvidenceOcr } from "@/lib/evidence-match";
import { readDocumentReview } from "@/lib/document-review";
import { dateInput, satang } from "@/lib/revenue";
import {
  receiptPayloadSchema,
  receiptLineSchema,
  REVIEW_COST_GROUPS,
  type ReceiptPayload,
} from "@/lib/accounting-review-contract";

export {
  bankReviewSnapshot,
  bankReviewFacts,
  reviewLegacySatang,
} from "@/lib/bank-movement-facts";
import { reviewLegacySatang } from "@/lib/bank-movement-facts";
export const receiptPayloadHash = (
  businessId: number,
  id: string,
  sourceHash: string,
  payload: ReceiptPayload
) =>
  accountingDigest({
    kind: "receipt-review-v1",
    businessId,
    id,
    sourceHash,
    payload,
  });
export const receiptSourceSchema = z
  .object({
    schemaVersion: z.literal(1),
    businessId: z.number().int().positive(),
    fileId: z.number().int().positive(),
    driveFileId: z.string().min(1).max(500),
    webViewLink: z
      .string()
      .max(2000)
      .url()
      .refine((value) => {
        const u = new URL(value);
        return (
          u.protocol === "https:" &&
          ["drive.google.com", "docs.google.com"].includes(u.hostname) &&
          !u.username &&
          !u.password
        );
      }),
    name: z.string().max(500),
    kind: z.enum(["SLIP", "BILL"]),
    mimeType: z.string().max(200).nullable(),
    ocrText: z.string().max(16000).nullable(),
    contentHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
    qrHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
    legacyRefType: z.string().max(50).nullable(),
    legacyRefId: z.string().max(120).nullable(),
  })
  .strict();

export function receiptSource(file: {
  id: number;
  businessId: number;
  driveFileId: string;
  webViewLink: string;
  name: string;
  kind: string;
  mimeType: string | null;
  note: string | null;
}) {
  const ocr = readEvidenceOcr(file.note);
  return {
    schemaVersion: 1,
    businessId: file.businessId,
    fileId: file.id,
    driveFileId: file.driveFileId,
    webViewLink: file.webViewLink,
    name: file.name,
    kind: file.kind,
    mimeType: file.mimeType,
    ocrText: ocr?.text.slice(0, 16000) ?? null,
    contentHash:
      file.note
        ?.split("\n")
        .findLast((l) => /^DOCUMENT_CONTENT_SHA256:[a-f0-9]{64}$/.test(l))
        ?.slice("DOCUMENT_CONTENT_SHA256:".length) ?? null,
    qrHash:
      file.note
        ?.split("\n")
        .findLast((l) => /^DOCUMENT_QR_SHA256:[a-f0-9]{64}$/.test(l))
        ?.slice("DOCUMENT_QR_SHA256:".length) ?? null,
  };
}
const normalize = (v: string) =>
  v
    .normalize("NFKC")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
function labelledMoney(text: string, label: RegExp): string | null {
  const values = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    if (!label.test(line)) continue;
    const numbers = line.match(/(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}\b/g) ?? [];
    if (numbers.length !== 1) continue;
    try {
      values.add(satang(numbers[0]).toString());
    } catch {
      /* leave ambiguous fields empty */
    }
  }
  return values.size === 1 ? [...values][0] : null;
}
export function receiptSeed(
  file: Parameters<typeof receiptSource>[0]
): ReceiptPayload {
  const source = receiptSource(file),
    ocr = readEvidenceOcr(file.note),
    review = readDocumentReview(file.note);
  const raw = source.ocrText ?? "",
    normalized = normalize(raw);
  const slip = /โอนเงิน|โอนสำเร็จ|transfer.*success|ผู้โอน|ผู้รับโอน/i.test(
    raw
  );
  const invoice = /ใบเสร็จ|ใบกำกับภาษี|receipt|tax invoice/i.test(raw);
  const items: ReceiptPayload["items"] = [];
  // Extract only explicit quantity/unit/unit-price/line-total columns. Generic
  // amounts or payment slips cannot manufacture stock items or quantity 1.
  if (invoice && !slip)
    for (const line of raw.split(/\r?\n/)) {
      if (
        /รวม|ส่วนลด|total|discount|vat|ภาษี|จำนวนเงิน|ชำระ|เงินทอน/i.test(line)
      )
        continue;
      const m = line
        .trim()
        .match(
          /^(?:\d{6,14}\s+)?(.{2,180}?)\s+(\d+(?:\.\d{1,4})?)\s+(กก\.?|กิโลกรัม|ชิ้น|แพ็ค|แพ็ก|ลัง|กล่อง|ถุง|ขวด|kg|g|pcs?|pack|box|bag|btl)\s+([\d,]+\.\d{2})\s+([\d,]+\.\d{2})$/i
        );
      if (!m || items.length >= 300) continue;
      try {
        items.push(
          receiptLineSchema.parse({
            id: randomUUID(),
            description: m[1].trim(),
            quantity: String(Number(m[2])),
            unit: m[3],
            unitPriceSatang: satang(m[4]).toString(),
            discountSatang: null,
            amountSatang: satang(m[5]).toString(),
            costGroup: null,
            confidence: "MEDIUM",
            quote: line.trim().slice(0, 500),
          })
        );
      } catch {
        /* retain the original rather than accepting a malformed price */
      }
    }
  const group =
    review?.group &&
    REVIEW_COST_GROUPS.includes(
      review.group as (typeof REVIEW_COST_GROUPS)[number]
    )
      ? (review.group as (typeof REVIEW_COST_GROUPS)[number])
      : null;
  let gross: string | null = null;
  try {
    if (ocr?.amount != null) gross = reviewLegacySatang(ocr.amount).toString();
  } catch {
    /* owner can correct an out-of-range OCR result */
  }
  const date =
    ocr?.date && dateInput.safeParse(ocr.date).success ? ocr.date : null;
  return receiptPayloadSchema.parse({
    schemaVersion: 1,
    kind:
      slip && !invoice
        ? "PAYMENT_PROOF"
        : invoice && !slip
          ? "PURCHASE"
          : "UNKNOWN",
    relevance: "UNKNOWN",
    provider: /freshket|เฟรชเก็ต/i.test(normalized)
      ? "FRESHKET"
      : /makro|แม็คโคร|แมคโคร/i.test(normalized)
        ? "MAKRO"
        : /shopee|ช้อปปี้/i.test(normalized)
          ? "SHOPEE"
          : /truemoney|truewallet|ทรูมันนี่/i.test(normalized)
            ? "TRUEWALLET"
            : "GENERAL",
    merchant: review?.merchant?.slice(0, 250) ?? null,
    merchantTaxId: null,
    reference: review?.reference?.slice(0, 120) ?? null,
    documentDate: date,
    paymentDate: slip ? date : null,
    paymentMethod: slip ? "BANK" : "UNKNOWN",
    currency: "THB",
    grossSatang: gross,
    subtotalSatang: labelledMoney(
      raw,
      /ยอดก่อนภาษี|ก่อนภาษีมูลค่าเพิ่ม|subtotal|taxable amount/i
    ),
    discountSatang: labelledMoney(raw, /ส่วนลด(?:รวม)?|total discount/i),
    vatSatang: labelledMoney(raw, /ภาษีมูลค่าเพิ่ม|\bvat(?:\s*7\s*%)?/i),
    vatTreatment: "GROSS_COST",
    taxInvoiceConfirmed: false,
    purpose: ocr?.remark?.slice(0, 1000) ?? "",
    costGroup: group,
    items,
    quotes: Object.fromEntries(
      Object.entries(review?.quotes ?? {})
        .slice(0, 30)
        .map(([k, v]) => [k.slice(0, 60), v.slice(0, 500)])
    ),
  });
}
export function decodeReceipt(row: {
  businessId: number;
  id: string;
  source: unknown;
  sourceHash: string;
  payload: unknown;
  payloadHash: string;
}) {
  const payload = receiptPayloadSchema.safeParse(row.payload);
  const source = receiptSourceSchema.safeParse(row.source);
  if (
    !payload.success ||
    !source.success ||
    source.data.businessId !== row.businessId ||
    accountingDigest(row.source) !== row.sourceHash ||
    receiptPayloadHash(row.businessId, row.id, row.sourceHash, payload.data) !==
      row.payloadHash
  )
    throw Error("review.errStored");
  return payload.data;
}
export function receiptDocumentKey(payload: ReceiptPayload): string | null {
  if (
    !payload.merchantTaxId ||
    !payload.reference ||
    !payload.documentDate ||
    payload.kind !== "PURCHASE"
  )
    return null;
  return accountingDigest({
    kind: "purchase-invoice-v1",
    vendor: payload.merchantTaxId,
    reference: normalize(payload.reference),
    date: payload.documentDate,
  });
}
export function safeReviewJson(value: unknown) {
  const result = accountingWire(value);
  if (Buffer.byteLength(JSON.stringify(result)) > 300_000)
    throw Error("review.errLimit");
  return result;
}
