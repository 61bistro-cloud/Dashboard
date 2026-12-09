/** Browser-safe sales and receipt rules. Money is represented in integer satang. */
import { z } from "zod";
export type RevenueSource = "POS" | "MANUAL";
export type RevenueRule = {
  fiscalMonthId: number;
  source: string;
  updatedAt: Date | string;
  fiscalMonth: { calendarYear: number; calendarMonth: number };
};
export const monthStart = (m: {
  calendarYear: number;
  calendarMonth: number;
}) => `${m.calendarYear}-${String(m.calendarMonth).padStart(2, "0")}-01`;
export function revenueSource(
  rules: RevenueRule[],
  date: string
): RevenueSource {
  const rule = rules
    .filter((r) => monthStart(r.fiscalMonth) <= date)
    .sort((a, b) =>
      monthStart(b.fiscalMonth).localeCompare(monthStart(a.fiscalMonth))
    )[0];
  if (rule && rule.source !== "POS" && rule.source !== "MANUAL")
    throw Error("revenue.errStored");
  return rule?.source === "MANUAL" ? "MANUAL" : "POS";
}
export function satang(input: string | number): bigint {
  const raw = String(input).trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw))
    throw Error("revenue.errAmount");
  const [whole, fraction = ""] = raw.replaceAll(",", "").split(".");
  const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (amount > 9_999_999_999n) throw Error("revenue.errAmount");
  return amount;
}
export const moneyInput = z
  .union([z.string(), z.number()])
  .transform((value, ctx) => {
    try {
      return satang(value);
    } catch {
      ctx.addIssue({ code: "custom", message: "revenue.errAmount" });
      return z.NEVER;
    }
  });
export const dateInput = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(value + "T00:00:00Z");
    return (
      Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === value
    );
  }, "revenue.errDate");
export const channelInput = z.enum(["CASH", "TRANSFER", "DELIVERY", "OTHER"]);
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(
      (v) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(v),
      "revenue.errInput"
    );
const id = z.string().uuid();
const businessId = z.number().int().positive();
export const receiptFields = {
  id,
  saleId: id,
  amount: moneyInput,
  deduction: moneyInput.default(0n),
  receivedDate: dateInput,
  method: channelInput,
  note: text(1000).default(""),
  bankTransactionId: z.number().int().positive().optional(),
};
export const receiptSchema = z
  .object({ businessId, ...receiptFields })
  .strict();
export const saleSchema = z
  .object({
    businessId,
    id,
    fiscalMonthId: businessId,
    saleDate: dateInput,
    customerName: text(120).default(""),
    reference: text(100).default(""),
    channel: channelInput,
    amount: moneyInput,
    vatIncluded: z.boolean().default(false),
    note: text(1000).default(""),
    initialReceipt: z
      .object({ ...receiptFields, saleId: id.optional() })
      .strict()
      .optional(),
    confirmedBankSale: z.boolean().default(false),
  })
  .strict();
export const editSaleSchema = saleSchema
  .omit({ initialReceipt: true, confirmedBankSale: true })
  .extend({ revision: z.number().int().positive() });
export const sourceSchema = z
  .object({
    businessId,
    fiscalMonthId: businessId,
    source: z.enum(["POS", "MANUAL"]),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export const voidSchema = z
  .object({
    businessId,
    id,
    revision: z.number().int().positive(),
    password: z.string().min(1),
  })
  .strict();
export const allocationSchema = z
  .object({
    id,
    saleId: id,
    amount: moneyInput,
    deduction: moneyInput.default(0n),
    note: text(1000).default(""),
    existingReceiptId: id.optional(),
    revision: z.number().int().positive().optional(),
  })
  .strict();
export const matchSchema = z
  .object({
    businessId,
    bankTransactionId: businessId,
    allocations: z.array(allocationSchema).min(1).max(50),
  })
  .strict()
  .refine(
    (v) =>
      new Set(v.allocations.map((a) => a.existingReceiptId ?? a.id)).size ===
      v.allocations.length,
    "revenue.errDuplicate"
  );
export type SaleInput = z.output<typeof saleSchema>;
export type ReceiptInput = z.output<typeof receiptSchema>;
export function splitSaleAmount(total: bigint, vatIncluded: boolean) {
  const net = vatIncluded ? (total * 100n + 53n) / 107n : total;
  return { netSatang: net, vatSatang: total - net, totalSatang: total };
}
export function saleBalance(
  sale: { totalSatang: bigint },
  receipts: {
    amountSatang: bigint;
    deductionSatang: bigint;
    voidedAt?: unknown;
  }[]
) {
  const active = receipts.filter((r) => !r.voidedAt);
  const received = active.reduce((s, r) => s + r.amountSatang, 0n),
    deduction = active.reduce((s, r) => s + r.deductionSatang, 0n);
  const remaining = sale.totalSatang - received - deduction;
  if (remaining < 0n) throw Error("revenue.errStored");
  return {
    received,
    deduction,
    remaining,
    status:
      remaining === 0n
        ? "PAID"
        : received + deduction > 0n
          ? "PARTIAL"
          : "UNPAID",
  };
}
export const baht = (value: bigint) => Number(value) / 100;
export function bankDate(date: Date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}
export function validateReceipt(
  saleDate: string,
  total: bigint,
  settled: bigint,
  input: { amount: bigint; deduction: bigint; receivedDate: string }
) {
  if (
    input.amount < 0n ||
    input.deduction < 0n ||
    input.amount + input.deduction <= 0n ||
    input.amount + input.deduction > total - settled
  )
    throw Error("revenue.errOverpayment");
  if (input.receivedDate < saleDate) throw Error("revenue.errPaymentDate");
}

/** Existing bank parsers store printed Thai wall-clock dates with a Z suffix.
 * Keep their calendar date intact; applying UTC+7 again moves late credits. */
export const statementDate = (date: Date) => date.toISOString().slice(0, 10);
