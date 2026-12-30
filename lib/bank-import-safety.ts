import "server-only";
import { createHash } from "node:crypto";

export function statementMoney(value: number) {
  const cents = Math.round(value * 100);
  return (
    Number.isFinite(value) &&
    Number.isSafeInteger(cents) &&
    Math.abs(cents - value * 100) < 0.000001
  );
}

/** Optimistic revision of the current opening row, including absent vs zero.
 * This is not an authorization token; native server guards authorize writes. */
export function bankOpeningRevision(
  businessId: number,
  accountId: number,
  fiscalMonthId: number,
  opening: { businessId: number; amount: number } | null
) {
  if (
    opening &&
    (opening.businessId !== businessId || !statementMoney(opening.amount))
  )
    throw Error("bank.errOpeningScope");
  return createHash("sha256")
    .update(
      JSON.stringify({
        version: 1,
        businessId,
        accountId,
        fiscalMonthId,
        exists: !!opening,
        amountSatang: opening ? Math.round(opening.amount * 100) : null,
      })
    )
    .digest("hex");
}

export const BANK_IMPORT_ERRORS = [
  "บัญชีนี้ไม่รองรับนำเข้า Statement กรุณาเลือกธนาคารที่รองรับ",
  "ไม่พบบัญชีนี้ในธุรกิจปัจจุบัน",
  "ไม่พบเดือนนี้",
  "ไม่พบหมวดนี้ในธุรกิจปัจจุบัน",
  "รายการในไฟล์ไม่ตรงกับเดือนที่เลือก กรุณาเลือกเดือนให้ตรงก่อนนำเข้า",
  "bank.errOpeningStale",
  "bank.errOpeningScope",
  "bank.errClosed",
] as const;
