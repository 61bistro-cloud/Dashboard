import "server-only";
import type { Prisma } from "@prisma/client";
import { assertRevenueOpen } from "./revenue-service";
/** Bank deletion must release its receipt links while retaining independent cash receipts. */
export async function bankRevenueLinks(
  tx: Prisma.TransactionClient,
  businessId: number,
  transactionIds: number[]
) {
  if (!transactionIds.length) return [];
  return tx.revenueReceipt.findMany({
    where: { businessId, bankTransactionId: { in: transactionIds } },
    orderBy: { id: "asc" },
  });
}
export async function detachBankRevenue(
  tx: Prisma.TransactionClient,
  businessId: number,
  transactionIds: number[]
) {
  const links = await bankRevenueLinks(tx, businessId, transactionIds);
  for (const receipt of links) {
    if (receipt.bankOrigin && !receipt.voidedAt)
      await assertRevenueOpen(tx, businessId, receipt.receivedDate);
    await tx.revenueReceipt.update({
      where: { businessId_id: { businessId, id: receipt.id } },
      data: {
        bankTransactionId: null,
        ...(receipt.bankOrigin && !receipt.voidedAt
          ? { voidedAt: new Date(), voidedById: "BANK_DELETION" }
          : {}),
        revision: { increment: 1 },
      },
    });
    await tx.manualSale.update({
      where: { businessId_id: { businessId, id: receipt.saleId } },
      data: { revision: { increment: 1 } },
    });
  }
}
