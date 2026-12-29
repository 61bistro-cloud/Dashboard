import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
const referenceTables = {
  BANK_TX: "bankTransaction",
  PURCHASE: "supplierPurchase",
  FIXED_COST: "fixedCost",
  CLOSING: "monthlyClosing",
  POS: "posBill",
} as const;
/** Count original documents, not metadata copies. Reusing one original for a
 * saved cost and a bank transaction must not leave a fictitious task behind.
 * Dangling references and another business's records do not resolve a task. */
export async function countPendingEvidence(
  businessId: number,
  fiscalMonthId: number,
  db: Prisma.TransactionClient = prisma
) {
  const originals = await db.driveFile.findMany({
    where: {
      businessId,
      fiscalMonthId,
      kind: { in: ["SLIP", "BILL"] },
      refType: null,
    },
    select: { driveFileId: true },
    distinct: ["driveFileId"],
  });
  let pending = 0;
  for (let offset = 0; offset < originals.length; offset += 500) {
    const ids = originals
      .slice(offset, offset + 500)
      .map((file) => file.driveFileId);
    const links = await db.driveFile.findMany({
      where: {
        businessId,
        driveFileId: { in: ids },
        refType: { in: Object.keys(referenceTables) },
        refId: { not: null },
      },
      select: { driveFileId: true, refType: true, refId: true },
    });
    const valid = new Set<string>();
    await Promise.all(
      Object.entries(referenceTables).map(async ([type, table]) => {
        const references = [
          ...new Set(
            links.filter((f) => f.refType === type).map((f) => f.refId!)
          ),
        ];
        if (type === "POS") {
          if (!references.length) return;
          const rows = await db.posBill.findMany({
            where: { businessId, id: { in: references } },
            select: { id: true },
          });
          for (const row of rows) valid.add(`POS:${row.id}`);
        } else {
          const numeric = references
            .filter(
              (id) => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))
            )
            .map(Number);
          if (!numeric.length) return;
          const model = db[table] as typeof db.bankTransaction;
          const rows = await model.findMany({
            where: { businessId, id: { in: numeric } },
            select: { id: true },
          });
          for (const row of rows) valid.add(`${type}:${row.id}`);
        }
      })
    );
    const used = new Set(
      links
        .filter((f) => valid.has(`${f.refType}:${f.refId}`))
        .map((f) => f.driveFileId)
    );
    pending += ids.filter((id) => !used.has(id)).length;
  }
  return pending;
}
