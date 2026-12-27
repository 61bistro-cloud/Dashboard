import "server-only";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { ParsedBill } from "@/lib/foodstory-parser";
import { isSystemAdmin } from "@/lib/system-admin-policy";
import { assertRevenueOpen } from "@/lib/revenue-service";
import { accountingDigest, accountingWire } from "@/lib/accounting-wire";
import { foodstoryPosHash } from "@/lib/foodstory-ledger";
type DB = Prisma.TransactionClient;
export async function lockPosActor(
  tx: DB,
  businessId: number,
  actorId: string
) {
  await tx.$queryRaw`SELECT id FROM "Business" WHERE id=${businessId} FOR UPDATE`;
  const actor = await tx.user.findUnique({
    where: { id: actorId },
    select: { id: true, email: true, role: true },
  });
  if (!actor || !["OWNER", "ACCOUNTANT"].includes(actor.role))
    throw Error("revenue.errAccess");
  const business = await tx.business.findFirst({
    where: {
      id: businessId,
      active: true,
      ...(isSystemAdmin(actor)
        ? {}
        : { users: { some: { userId: actor.id } } }),
    },
    select: { id: true },
  });
  if (!business) throw Error("revenue.errAccess");
}
/** An Excel upload cannot overwrite or duplicate a tracked provider invoice. */
export async function filterConnectedPosRows(
  tx: DB,
  businessId: number,
  rows: ParsedBill[]
) {
  if (!rows.length) return { rows, skipped: 0 };
  const ids = rows.map((r) => r.id),
    dates = [...new Set(rows.map((r) => r.businessDate))];
  if (dates.length > 366) throw Error("foodstory.errLimit");
  const connections = await tx.foodstoryConnection.findMany({
    where: {
      businessId,
      OR: [
        { status: "ACTIVE" },
        { status: "PAUSED", activatedAt: { not: null } },
      ],
    },
  });
  const links = await tx.foodstoryInvoiceLink.findMany({
    where: {
      businessId,
      OR: [
        { invoiceId: { in: ids } },
        { receiptNumber: { in: ids } },
        { posBillId: { in: ids } },
        ...dates.map((date) => ({
          sourceData: { path: ["issued", "businessDate"], equals: date },
        })),
      ],
    },
    take: 50001,
  });
  if (links.length > 50000) throw Error("foodstory.errLimit");
  const byIdentifier = new Map<string, typeof links>();
  const linkedDates = new Set<string>();
  for (const link of links) {
    const source = link.sourceData as unknown as {
      issued?: { businessDate?: unknown };
    };
    if (
      typeof source?.issued?.businessDate !== "string" ||
      accountingDigest(link.materialized) !== link.projectionHash
    )
      throw Error("foodstory.errPayload");
    linkedDates.add(source.issued.businessDate);
    for (const id of new Set(
      [link.invoiceId, link.receiptNumber, link.posBillId].filter(
        (s): s is string => Boolean(s)
      )
    )) {
      const matches = byIdentifier.get(id) ?? [];
      matches.push(link);
      byIdentifier.set(id, matches);
    }
  }
  const actual = await tx.posBill.findMany({
      where: {
        businessId,
        id: { in: links.flatMap((l) => (l.posBillId ? [l.posBillId] : [])) },
      },
    }),
    actualById = new Map(actual.map((r) => [r.id, r]));
  let skipped = 0;
  const allowed: ParsedBill[] = [];
  for (const row of rows) {
    const candidates = byIdentifier.get(row.id) ?? [];
    if (candidates.length) {
      if (candidates.length !== 1) throw Error("foodstory.errTrackedSale");
      const link = candidates[0],
        current = link.posBillId ? actualById.get(link.posBillId) : null;
      const original = (current ?? link.materialized) as unknown as Record<
        string,
        unknown
      >;
      const same =
        row.businessDate === original.businessDate &&
        row.paymentDate === original.paymentDate &&
        new Date(row.paidAt).getTime() ===
          new Date(original.paidAt as string).getTime() &&
        [
          "netAmount",
          "grandTotal",
          "grossAmount",
          "itemDiscount",
          "billDiscount",
        ].every(
          (key) =>
            Number.isFinite(Number(original[key])) &&
            Math.round(Number(original[key]) * 100) ===
              Math.round(Number(row[key as keyof ParsedBill]) * 100)
        );
      if (!same || (link.state === "TRACKED" && !current))
        throw Error("foodstory.errTrackedSale");
      skipped++;
      continue;
    }
    if (
      connections.some(
        (c) =>
          row.businessDate >= c.effectiveFrom &&
          (c.status === "ACTIVE" || linkedDates.has(row.businessDate))
      )
    )
      throw Error("foodstory.errAutomaticOverlap");
    allowed.push(row);
  }
  return { rows: allowed, skipped };
}
export async function assertPosPeriods(
  tx: DB,
  businessId: number,
  rows: ParsedBill[]
) {
  const old = await tx.posBill.findMany({
    where: { businessId, id: { in: rows.map((r) => r.id) } },
    select: { businessDate: true },
  });
  for (const date of new Set([
    ...rows.map((r) => r.businessDate),
    ...old.map((r) => r.businessDate),
  ]))
    await assertRevenueOpen(tx, businessId, date);
}
/** Password/scope/fresh role and open-period checks precede this in the native delete action. */
export async function suppressDeletedFoodstoryBills(
  tx: DB,
  businessId: number,
  ids: string[],
  actorId: string,
  now = new Date()
) {
  const links = await tx.foodstoryInvoiceLink.findMany({
    where: { businessId, posBillId: { in: ids } },
    take: 50001,
  });
  if (links.length > 50000) throw Error("foodstory.errLimit");
  const connections = await tx.foodstoryConnection.findMany({
    where: {
      businessId,
      id: { in: [...new Set(links.map((l) => l.connectionId))] },
    },
  });
  for (const connection of connections) {
    await tx.foodstorySyncRun.updateMany({
      where: { businessId, connectionId: connection.id, status: "FETCHING" },
      data: {
        status: "CANCELLED",
        errorCode: "foodstory.errPaused",
        finishedAt: now,
        version: { increment: 1 },
      },
    });
    await tx.foodstoryConnection.update({
      where: { businessId_id: { businessId, id: connection.id } },
      data: {
        status: "PAUSED",
        leaseToken: null,
        leaseStartedAt: null,
        leaseUntil: null,
        version: { increment: 1 },
        updatedAt: now,
      },
    });
  }
  for (const link of links) {
    if (accountingDigest(link.materialized) !== link.projectionHash)
      throw Error("foodstory.errPayload");
    const actual = await tx.posBill.findUnique({
      where: { businessId_id: { businessId, id: link.posBillId! } },
    });
    if (!actual) throw Error("foodstory.errStale");
    const details = {
      schemaVersion: 1,
      externalKey: link.externalKey,
      sourcePayloadHash: link.sourcePayloadHash,
      deletedProjectionHash: foodstoryPosHash(actual),
      netSatang: String(Math.round(actual.netAmount * 100)),
    };
    const changed = await tx.foodstoryInvoiceLink.updateMany({
      where: { businessId, id: link.id, version: link.version },
      data: {
        posBillId: null,
        state: "OWNER_DELETED",
        manualOverride: true,
        version: { increment: 1 },
        updatedAt: now,
      },
    });
    if (changed.count !== 1) throw Error("foodstory.errStale");
    await tx.foodstoryAudit.create({
      data: {
        businessId,
        id: randomUUID(),
        connectionId: link.connectionId,
        runId: link.lastRunId,
        invoiceLinkId: link.id,
        action: "OWNER_DELETE",
        actorId,
        details: accountingWire(details) as Prisma.InputJsonValue,
        payloadHash: accountingDigest(details),
        createdAt: now,
      },
    });
  }
}
