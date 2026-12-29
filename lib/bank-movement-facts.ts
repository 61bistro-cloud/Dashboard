import "server-only";
import { accountingDigest } from "@/lib/accounting-wire";
export function reviewLegacySatang(value: number): bigint {
  const cents = Math.round(value * 100);
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    !Number.isSafeInteger(cents) ||
    Math.abs(value * 100 - cents) > 0.0001 ||
    cents > 9_999_999_900
  )
    throw Error("review.errStored");
  return BigInt(cents);
}
export function bankReviewSnapshot(row: {
  id: number;
  businessId: number;
  accountId: number;
  fiscalMonthId: number;
  date: Date;
  deposit: number;
  withdraw: number;
  description: string;
  note: string | null;
  categoryId: number | null;
  balanceAfter: number | null;
}) {
  const deposit = reviewLegacySatang(row.deposit),
    withdraw = reviewLegacySatang(row.withdraw);
  if (deposit > 0n === withdraw > 0n) throw Error("review.errBank");
  return {
    schemaVersion: 1,
    businessId: row.businessId,
    id: row.id,
    accountId: row.accountId,
    fiscalMonthId: row.fiscalMonthId,
    date: row.date.toISOString(),
    depositSatang: deposit.toString(),
    withdrawSatang: withdraw.toString(),
    description: row.description,
    note: row.note,
    categoryId: row.categoryId,
    balanceAfter: row.balanceAfter,
  };
}
export function bankReviewFacts(row: Parameters<typeof bankReviewSnapshot>[0]) {
  const snapshot = bankReviewSnapshot(row);
  return {
    snapshot,
    hash: accountingDigest(snapshot),
    direction:
      snapshot.depositSatang !== "0" ? ("IN" as const) : ("OUT" as const),
    amount: BigInt(snapshot.depositSatang) + BigInt(snapshot.withdrawSatang),
  };
}
