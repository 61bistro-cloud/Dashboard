import "server-only";
import { reviewedBankSalesPermission } from "@/lib/accounting-review-state";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { getRevenueRules, revenueRevision } from "./revenue-data";
import {
  monthStart,
  revenueSource,
  splitSaleAmount,
  saleBalance,
  validateReceipt,
  bankDate,
  statementDate,
  satang,
  type SaleInput,
  type ReceiptInput,
} from "./revenue";
const digest = (v: unknown) =>
  createHash("sha256")
    .update(
      JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x))
    )
    .digest("hex");
type DB = Prisma.TransactionClient;
export async function assertRevenueOpen(
  db: DB,
  businessId: number,
  date: string
) {
  const [y, m] = date.split("-").map(Number);
  const month = await db.fiscalMonth.findFirst({
    where: { calendarYear: y, calendarMonth: m },
  });
  if (!month) throw Error("revenue.errMonth");
  const closed = await db.monthlyClosing.findUnique({
    where: {
      businessId_fiscalMonthId: { businessId, fiscalMonthId: month.id },
    },
  });
  if (closed && closed.status !== "OPEN") throw Error("revenue.errClosed");
  return month;
}
export async function assertManualDate(
  db: DB,
  businessId: number,
  date: string,
  monthId: number
) {
  const month = await assertRevenueOpen(db, businessId, date);
  if (month.id !== monthId) throw Error("revenue.errMonth");
  if (revenueSource(await getRevenueRules(businessId, db), date) !== "MANUAL")
    throw Error("revenue.errSource");
  return month;
}
async function readSale(db: DB, businessId: number, id: string) {
  const sale = await db.manualSale.findUnique({
    where: { businessId_id: { businessId, id } },
    include: { receipts: true },
  });
  if (!sale || sale.voidedAt) throw Error("revenue.errSale");
  return sale;
}
export async function readBankCredit(
  db: DB,
  businessId: number,
  id: number,
  requireOpen = true
) {
  const bank = await db.bankTransaction.findFirst({
    where: { businessId, id },
    include: { account: true, category: true },
  });
  if (
    !bank ||
    bank.deposit <= 0 ||
    bank.withdraw !== 0 ||
    bank.account.accountType === "CREDIT_CARD"
  )
    throw Error("revenue.errBank");
  if (requireOpen)
    await assertRevenueOpen(db, businessId, statementDate(bank.date));
  await reviewedBankSalesPermission(db, businessId, id);
  const used = await db.revenueReceipt.aggregate({
    where: { businessId, bankTransactionId: id, voidedAt: null },
    _sum: { amountSatang: true },
  });
  return {
    bank,
    available: satang(bank.deposit) - (used._sum.amountSatang ?? 0n),
  };
}
export async function addReceipt(
  db: DB,
  businessId: number,
  actor: string,
  input: Omit<ReceiptInput, "businessId">
) {
  if (input.receivedDate > bankDate(new Date()))
    throw Error("revenue.errFuture");
  const key = digest(input);
  const existing = await db.revenueReceipt.findUnique({
    where: { businessId_id: { businessId, id: input.id } },
  });
  if (existing) {
    if (existing.creationKey !== key || existing.voidedAt)
      throw Error("revenue.errStale");
    return existing;
  }
  const sale = await readSale(db, businessId, input.saleId);
  const balance = saleBalance(sale, sale.receipts);
  validateReceipt(
    sale.saleDate,
    sale.totalSatang,
    sale.totalSatang - balance.remaining,
    input
  );
  await assertRevenueOpen(db, businessId, input.receivedDate);
  if (input.bankTransactionId) {
    const { bank, available } = await readBankCredit(
      db,
      businessId,
      input.bankTransactionId
    );
    if (statementDate(bank.date) !== input.receivedDate)
      throw Error("revenue.errPaymentDate");
    if (input.amount <= 0n || input.amount > available)
      throw Error("revenue.errBankLimit");
    if (bank.category?.kind === "TRANSFER") throw Error("revenue.errTransfer");
  }
  const receipt = await db.revenueReceipt.create({
    data: {
      businessId,
      id: input.id,
      saleId: sale.id,
      amountSatang: input.amount,
      deductionSatang: input.deduction,
      receivedDate: input.receivedDate,
      method: input.method,
      note: input.note,
      bankTransactionId: input.bankTransactionId ?? null,
      bankOrigin: !!input.bankTransactionId,
      creationKey: key,
      createdById: actor,
      updatedById: actor,
    },
  });
  await db.manualSale.update({
    where: { businessId_id: { businessId, id: sale.id } },
    data: { revision: { increment: 1 }, updatedById: actor },
  });
  return receipt;
}
export async function createSale(
  db: DB,
  businessId: number,
  actor: string,
  input: SaleInput
) {
  const key = digest(input);
  const existing = await db.manualSale.findUnique({
    where: { businessId_id: { businessId, id: input.id } },
  });
  if (existing) {
    if (existing.creationKey !== key || existing.voidedAt)
      throw Error("revenue.errStale");
    return existing;
  }
  if (input.amount <= 0n) throw Error("revenue.errAmount");
  if (
    input.reference &&
    (await db.manualSale.count({
      where: {
        businessId,
        voidedAt: null,
        reference: { equals: input.reference, mode: "insensitive" },
      },
    }))
  )
    throw Error("revenue.errReference");
  if (input.saleDate > bankDate(new Date())) throw Error("revenue.errFuture");
  await assertManualDate(db, businessId, input.saleDate, input.fiscalMonthId);
  const paid = input.initialReceipt
    ? input.initialReceipt.amount + input.initialReceipt.deduction
    : 0n;
  if (paid < input.amount && !input.customerName && !input.reference)
    throw Error("revenue.errCustomer");
  if (input.initialReceipt?.bankTransactionId && !input.confirmedBankSale)
    throw Error("revenue.errConfirmBank");
  const sale = await db.manualSale.create({
    data: {
      businessId,
      id: input.id,
      fiscalMonthId: input.fiscalMonthId,
      saleDate: input.saleDate,
      customerName: input.customerName,
      reference: input.reference,
      channel: input.channel,
      note: input.note,
      ...splitSaleAmount(input.amount, input.vatIncluded),
      creationKey: key,
      createdById: actor,
      updatedById: actor,
    },
  });
  if (input.initialReceipt)
    await addReceipt(db, businessId, actor, {
      ...input.initialReceipt,
      saleId: sale.id,
    });
  return sale;
}
export async function changeRevenueSource(
  db: DB,
  businessId: number,
  actor: string,
  input: { fiscalMonthId: number; source: "POS" | "MANUAL"; revision: string }
) {
  const rules = await getRevenueRules(businessId, db);
  if (revenueRevision(rules) !== input.revision)
    throw Error("revenue.errStale");
  const month = await db.fiscalMonth.findUnique({
    where: { id: input.fiscalMonthId },
  });
  if (!month) throw Error("revenue.errMonth");
  const from = monthStart(month);
  const next = rules
    .map((r) => monthStart(r.fiscalMonth))
    .filter((d) => d > from)
    .sort()[0];
  const affected = await db.fiscalMonth.findMany({});
  const affectedIds = affected
    .filter((m) => monthStart(m) >= from && (!next || monthStart(m) < next))
    .map((m) => m.id);
  if (
    await db.monthlyClosing.count({
      where: {
        businessId,
        fiscalMonthId: { in: affectedIds },
        status: { not: "OPEN" },
      },
    })
  )
    throw Error("revenue.errClosed");
  const range = { gte: from, ...(next ? { lt: next } : {}) };
  if (
    input.source === "MANUAL" &&
    (await db.posBill.count({ where: { businessId, businessDate: range } }))
  )
    throw Error("revenue.errExistingPos");
  if (
    input.source === "POS" &&
    (await db.manualSale.count({
      where: { businessId, voidedAt: null, saleDate: range },
    }))
  )
    throw Error("revenue.errExistingManual");
  await db.revenueSourceRule.upsert({
    where: {
      businessId_fiscalMonthId: { businessId, fiscalMonthId: month.id },
    },
    create: {
      businessId,
      fiscalMonthId: month.id,
      source: input.source,
      updatedById: actor,
    },
    update: { source: input.source, updatedById: actor },
  });
}
export { readSale, digest };
