"use server";
import { z } from "zod";
import {
  saleSchema,
  receiptSchema,
  editSaleSchema,
  sourceSchema,
  voidSchema,
  matchSchema,
  bankDate,
  statementDate,
  saleBalance,
  splitSaleAmount,
} from "@/lib/revenue";
import {
  createSale,
  addReceipt,
  changeRevenueSource,
  assertManualDate,
  assertRevenueOpen,
  readSale,
  readBankCredit,
  digest,
} from "@/lib/revenue-service";
import {
  revenueAction,
  checkRevenuePassword,
} from "@/lib/revenue-action-server";
import { saleView, getRevenueRules, revenueRevision } from "@/lib/revenue-data";
const managers = ["OWNER", "ACCOUNTANT"] as const;
export async function createManualSale(input: z.input<typeof saleSchema>) {
  return revenueAction(
    saleSchema,
    input,
    [...managers],
    async (tx, data, actor) => {
      const sale = await createSale(tx, data.businessId, actor, data);
      return { id: sale.id };
    }
  );
}
export async function editManualSale(input: z.input<typeof editSaleSchema>) {
  return revenueAction(
    editSaleSchema,
    input,
    [...managers],
    async (tx, data, actor) => {
      const sale = await readSale(tx, data.businessId, data.id);
      if (sale.revision !== data.revision) throw Error("revenue.errStale");
      await assertRevenueOpen(tx, data.businessId, sale.saleDate);
      await assertManualDate(
        tx,
        data.businessId,
        data.saleDate,
        data.fiscalMonthId
      );
      if (data.amount <= 0n) throw Error("revenue.errAmount");
      if (data.saleDate > bankDate(new Date()))
        throw Error("revenue.errFuture");
      if (
        data.reference &&
        (await tx.manualSale.count({
          where: {
            businessId: data.businessId,
            voidedAt: null,
            id: { not: data.id },
            reference: { equals: data.reference, mode: "insensitive" },
          },
        }))
      )
        throw Error("revenue.errReference");
      const totals = splitSaleAmount(data.amount, data.vatIncluded);
      const financialChange =
        sale.saleDate !== data.saleDate ||
        sale.totalSatang !== totals.totalSatang ||
        sale.netSatang !== totals.netSatang;
      if (financialChange && sale.receipts.some((r) => !r.voidedAt))
        throw Error("revenue.errHasPayments");
      const balance = saleBalance(sale, sale.receipts);
      if (balance.remaining > 0n && !data.customerName && !data.reference)
        throw Error("revenue.errCustomer");
      await tx.manualSale.update({
        where: { businessId_id: { businessId: data.businessId, id: data.id } },
        data: {
          saleDate: data.saleDate,
          fiscalMonthId: data.fiscalMonthId,
          customerName: data.customerName,
          reference: data.reference,
          channel: data.channel,
          note: data.note,
          ...totals,
          revision: { increment: 1 },
          updatedById: actor,
        },
      });
      return { id: data.id };
    }
  );
}
export async function receiveManualSale(input: z.input<typeof receiptSchema>) {
  return revenueAction(
    receiptSchema,
    input,
    [...managers],
    async (tx, data, actor) => {
      const receipt = await addReceipt(tx, data.businessId, actor, data);
      return { id: receipt.id };
    }
  );
}
export async function setRevenueSource(input: z.input<typeof sourceSchema>) {
  return revenueAction(
    sourceSchema,
    input,
    ["OWNER"],
    async (tx, data, actor) => {
      await changeRevenueSource(tx, data.businessId, actor, data);
      return null;
    }
  );
}
export async function voidManualSale(input: z.input<typeof voidSchema>) {
  return revenueAction(
    voidSchema,
    input,
    [...managers],
    async (tx, data, actor) => {
      checkRevenuePassword(data.password);
      const sale = await readSale(tx, data.businessId, data.id);
      if (sale.revision !== data.revision) throw Error("revenue.errStale");
      await assertRevenueOpen(tx, data.businessId, sale.saleDate);
      if (sale.receipts.some((r) => !r.voidedAt))
        throw Error("revenue.errHasPayments");
      await tx.manualSale.update({
        where: { businessId_id: { businessId: data.businessId, id: data.id } },
        data: {
          voidedAt: new Date(),
          voidedById: actor,
          updatedById: actor,
          revision: { increment: 1 },
        },
      });
      return null;
    }
  );
}
export async function voidSaleReceipt(input: z.input<typeof voidSchema>) {
  return revenueAction(
    voidSchema,
    input,
    [...managers],
    async (tx, data, actor) => {
      checkRevenuePassword(data.password);
      const receipt = await tx.revenueReceipt.findUnique({
        where: { businessId_id: { businessId: data.businessId, id: data.id } },
      });
      if (!receipt || receipt.voidedAt || receipt.revision !== data.revision)
        throw Error("revenue.errStale");
      await assertRevenueOpen(tx, data.businessId, receipt.receivedDate);
      await tx.revenueReceipt.update({
        where: { businessId_id: { businessId: data.businessId, id: data.id } },
        data: {
          voidedAt: new Date(),
          voidedById: actor,
          updatedById: actor,
          revision: { increment: 1 },
        },
      });
      await tx.manualSale.update({
        where: {
          businessId_id: { businessId: data.businessId, id: receipt.saleId },
        },
        data: { revision: { increment: 1 }, updatedById: actor },
      });
      return null;
    }
  );
}
export async function matchSalesReceipts(input: z.input<typeof matchSchema>) {
  return revenueAction(
    matchSchema,
    input,
    [...managers],
    async (tx, data, actor) => {
      const { bank } = await readBankCredit(
        tx,
        data.businessId,
        data.bankTransactionId
      );
      const receivedDate = statementDate(bank.date);
      for (const allocation of data.allocations) {
        if (allocation.existingReceiptId) {
          const receipt = await tx.revenueReceipt.findUnique({
            where: {
              businessId_id: {
                businessId: data.businessId,
                id: allocation.existingReceiptId,
              },
            },
          });
          if (
            !receipt ||
            receipt.voidedAt ||
            receipt.saleId !== allocation.saleId
          )
            throw Error("revenue.errSale");
          if (receipt.bankTransactionId === bank.id) continue;
          if (
            receipt.bankTransactionId ||
            receipt.revision !== allocation.revision
          )
            throw Error("revenue.errStale");
          if (receipt.receivedDate > receivedDate || receipt.amountSatang <= 0n)
            throw Error("revenue.errPaymentDate");
          const { available } = await readBankCredit(
            tx,
            data.businessId,
            bank.id
          );
          if (receipt.amountSatang > available)
            throw Error("revenue.errBankLimit");
          await tx.revenueReceipt.update({
            where: {
              businessId_id: { businessId: data.businessId, id: receipt.id },
            },
            data: {
              bankTransactionId: bank.id,
              updatedById: actor,
              revision: { increment: 1 },
            },
          });
        } else
          await addReceipt(tx, data.businessId, actor, {
            id: allocation.id,
            saleId: allocation.saleId,
            amount: allocation.amount,
            deduction: allocation.deduction,
            receivedDate,
            method: "TRANSFER",
            note: allocation.note,
            bankTransactionId: bank.id,
          });
      }
      return null;
    }
  );
}
const candidatesSchema = z
  .object({
    businessId: z.number().int().positive(),
    bankTransactionId: z.number().int().positive(),
    search: z.string().trim().max(120).default(""),
    page: z.number().int().min(1).max(10000).default(1),
  })
  .strict();
export async function salesReceiptCandidates(
  input: z.input<typeof candidatesSchema>
) {
  return revenueAction(
    candidatesSchema,
    input,
    [...managers],
    async (tx, data) => {
      const { bank, available } = await readBankCredit(
        tx,
        data.businessId,
        data.bankTransactionId,
        false
      );
      const closing = await tx.monthlyClosing.findUnique({
        where: {
          businessId_fiscalMonthId: {
            businessId: data.businessId,
            fiscalMonthId: bank.fiscalMonthId,
          },
        },
      });
      const sales = await tx.manualSale.findMany({
        where: {
          businessId: data.businessId,
          voidedAt: null,
          saleDate: { lte: statementDate(bank.date) },
          ...(data.search
            ? {
                OR: [
                  {
                    customerName: {
                      contains: data.search,
                      mode: "insensitive",
                    },
                  },
                  { reference: { contains: data.search, mode: "insensitive" } },
                  { id: data.search },
                ],
              }
            : {}),
        },
        include: { receipts: true },
        orderBy: [{ saleDate: "asc" }, { id: "asc" }],
        take: 100,
        skip: (data.page - 1) * 100,
      });
      const linked = await tx.revenueReceipt.findMany({
        where: {
          businessId: data.businessId,
          bankTransactionId: bank.id,
          voidedAt: null,
        },
        include: {
          sale: {
            select: { saleDate: true, customerName: true, reference: true },
          },
        },
      });
      const rules = await getRevenueRules(data.businessId, tx);
      return {
        closed: !!closing && closing.status !== "OPEN",
        bank: {
          id: bank.id,
          date: statementDate(bank.date),
          amount: Number(bank.deposit),
          available: Number(available) / 100,
          description: bank.description,
        },
        sales: sales.map(saleView),
        hasMore: sales.length === 100,
        linked: linked.map((r) => ({
          id: r.id,
          saleId: r.saleId,
          revision: r.revision,
          amount: Number(r.amountSatang) / 100,
          deduction: Number(r.deductionSatang) / 100,
          receivedDate: r.receivedDate,
          bankOrigin: r.bankOrigin,
          sale: r.sale,
        })),
        rules: rules.map((r) => ({
          fiscalMonthId: r.fiscalMonthId,
          source: r.source,
          fiscalMonth: r.fiscalMonth,
        })),
        revision: revenueRevision(rules),
      };
    },
    false
  );
}
export async function unmatchSalesReceipt(input: z.input<typeof voidSchema>) {
  return revenueAction(
    voidSchema,
    input,
    [...managers],
    async (tx, data, actor) => {
      checkRevenuePassword(data.password);
      const receipt = await tx.revenueReceipt.findUnique({
        where: { businessId_id: { businessId: data.businessId, id: data.id } },
      });
      if (
        !receipt ||
        receipt.voidedAt ||
        !receipt.bankTransactionId ||
        receipt.revision !== data.revision
      )
        throw Error("revenue.errStale");
      if (receipt.bankOrigin)
        await assertRevenueOpen(tx, data.businessId, receipt.receivedDate);
      await readBankCredit(tx, data.businessId, receipt.bankTransactionId);
      await tx.revenueReceipt.update({
        where: { businessId_id: { businessId: data.businessId, id: data.id } },
        data: {
          bankTransactionId: null,
          ...(receipt.bankOrigin
            ? { voidedAt: new Date(), voidedById: actor }
            : {}),
          updatedById: actor,
          revision: { increment: 1 },
        },
      });
      await tx.manualSale.update({
        where: {
          businessId_id: { businessId: data.businessId, id: receipt.saleId },
        },
        data: { updatedById: actor, revision: { increment: 1 } },
      });
      return null;
    }
  );
}
