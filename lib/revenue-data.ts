import "server-only";
import type { ManualSale, RevenueReceipt } from "@prisma/client";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import {
  baht,
  monthStart,
  revenueSource,
  saleBalance,
  type RevenueRule,
} from "./revenue";
export const revenueRevision = (rules: RevenueRule[]) =>
  createHash("sha256")
    .update(
      JSON.stringify(
        [...rules]
          .sort((a, b) => a.fiscalMonthId - b.fiscalMonthId)
          .map((r) => [
            r.fiscalMonthId,
            r.source,
            new Date(r.updatedAt).toISOString(),
          ])
      )
    )
    .digest("hex");
export async function getRevenueRules(
  businessId: number,
  db: any = prisma
): Promise<RevenueRule[]> {
  return db.revenueSourceRule.findMany({
    where: { businessId },
    include: {
      fiscalMonth: { select: { calendarYear: true, calendarMonth: true } },
    },
  });
}
export type RevenueDay = {
  date: string;
  net: number;
  gross: number;
  discount: number;
  vat: number;
  count: number;
  source: "POS" | "MANUAL";
};
export async function getRevenueDays(
  businessId: number,
  from: string,
  to: string,
  db: any = prisma
) {
  const rules = await getRevenueRules(businessId, db);
  const [pos, sales] = await Promise.all([
    db.posBill.groupBy({
      by: ["businessDate"],
      where: { businessId, businessDate: { gte: from, lte: to } },
      _sum: {
        netAmount: true,
        grossAmount: true,
        totalDiscount: true,
        vatAmount: true,
      },
      _count: { id: true },
    }),
    rules.some((r) => r.source === "MANUAL" && monthStart(r.fiscalMonth) <= to)
      ? db.manualSale.findMany({
          where: {
            businessId,
            voidedAt: null,
            saleDate: { gte: from, lte: to },
          },
          select: {
            saleDate: true,
            netSatang: true,
            totalSatang: true,
            vatSatang: true,
          },
        })
      : [],
  ]);
  const daily = new Map<string, RevenueDay>();
  for (const row of pos)
    if (revenueSource(rules, row.businessDate) === "POS")
      daily.set(row.businessDate, {
        date: row.businessDate,
        net: row._sum.netAmount ?? 0,
        gross: row._sum.grossAmount ?? 0,
        discount: row._sum.totalDiscount ?? 0,
        vat: row._sum.vatAmount ?? 0,
        count: row._count.id,
        source: "POS",
      });
  const manual = new Map<
    string,
    { net: bigint; gross: bigint; vat: bigint; count: number }
  >();
  for (const row of sales)
    if (revenueSource(rules, row.saleDate) === "MANUAL") {
      const d = manual.get(row.saleDate) ?? {
        net: 0n,
        gross: 0n,
        vat: 0n,
        count: 0,
      };
      d.net += row.netSatang;
      d.gross += row.totalSatang;
      d.vat += row.vatSatang;
      d.count++;
      manual.set(row.saleDate, d);
    }
  for (const [date, d] of manual)
    daily.set(date, {
      date,
      net: baht(d.net),
      gross: baht(d.gross),
      discount: 0,
      vat: baht(d.vat),
      count: d.count,
      source: "MANUAL",
    });
  return {
    rules,
    rows: [...daily.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
}
export function saleView(sale: ManualSale & { receipts: RevenueReceipt[] }) {
  const b = saleBalance(sale, sale.receipts);
  return {
    id: sale.id,
    revision: sale.revision,
    fiscalMonthId: sale.fiscalMonthId,
    saleDate: sale.saleDate,
    customerName: sale.customerName,
    reference: sale.reference,
    channel: sale.channel,
    note: sale.note,
    amount: baht(sale.totalSatang),
    net: baht(sale.netSatang),
    vat: baht(sale.vatSatang),
    received: baht(b.received),
    deduction: baht(b.deduction),
    remaining: baht(b.remaining),
    status: b.status,
    receipts: sale.receipts
      .filter((r) => !r.voidedAt)
      .map((r) => ({
        id: r.id,
        revision: r.revision,
        receivedDate: r.receivedDate,
        amount: baht(r.amountSatang),
        deduction: baht(r.deductionSatang),
        method: r.method,
        note: r.note,
        bankTransactionId: r.bankTransactionId,
      })),
  };
}
export async function getManualSales(businessId: number, monthId?: number) {
  const sales = await prisma.manualSale.findMany({
    where: {
      businessId,
      ...(monthId ? { fiscalMonthId: monthId } : {}),
      voidedAt: null,
    },
    include: { receipts: true },
    orderBy: [{ saleDate: "desc" }, { id: "asc" }],
  });
  return sales.map(saleView);
}
export type ManualSaleView = ReturnType<typeof saleView>;
export async function getRevenueBreakdown(
  businessId: number,
  from: string,
  to: string,
  byChannel = true
) {
  const rules = await getRevenueRules(businessId);
  const source = revenueSource(rules, from);
  if (source === "MANUAL") {
    const rows = await prisma.manualSale.groupBy({
      by: ["channel"],
      where: { businessId, voidedAt: null, saleDate: { gte: from, lte: to } },
      _sum: { netSatang: true },
      _count: { id: true },
    });
    return rows.map((r) => ({
      channel: "revenue.channel." + r.channel,
      payment: "revenue.manual",
      count: r._count.id,
      amount: baht(r._sum.netSatang ?? 0n),
    }));
  }
  const rows = await prisma.posBill.groupBy({
    by: byChannel ? ["channel", "paymentType"] : ["paymentType"],
    where: { businessId, businessDate: { gte: from, lte: to } },
    _sum: { netAmount: true },
    _count: { id: true },
  });
  return rows.map((r) => ({
    channel: r.channel ?? "",
    payment: r.paymentType ?? "",
    count: r._count?.id ?? 0,
    amount: r._sum.netAmount ?? 0,
  }));
}
