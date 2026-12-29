import "server-only";
import type { Prisma } from "@prisma/client";
/** Curated labels only. Actual P&L amounts remain in PosBill when source metadata is unavailable. */
export async function getFoodstoryPosLabels(
  db: Prisma.TransactionClient,
  businessId: number,
  ids: string[]
) {
  if (ids.length > 50) throw Error("foodstory.errLimit");
  if (!ids.length)
    return { available: true, byBill: new Map<string, string>() };
  try {
    const links = await db.foodstoryInvoiceLink.findMany({
      where: { businessId, posBillId: { in: ids } },
      select: { posBillId: true, receiptNumber: true, invoiceId: true },
      take: 50,
    });
    return {
      available: true,
      byBill: new Map(
        links.flatMap((row) =>
          row.posBillId
            ? [[row.posBillId, row.receiptNumber || row.invoiceId] as const]
            : []
        )
      ),
    };
  } catch (error) {
    if ((error as { code?: string }).code !== "P2021") throw error;
    return { available: false, byBill: new Map<string, string>() };
  }
}
