import "server-only";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  STATEMENT_MAX_ROWS,
  statementSourceRowSchema,
  statementSelectedRowSchema,
  statementSourceKey,
} from "@/lib/statement-provenance";

export type StatementOrigin = {
  status: "tracked" | "adjusted" | "changed" | "invalid";
  fileName?: string;
  batchId?: string;
  sourceIndex?: number;
  importedAt?: string;
};
type Database = Prisma.TransactionClient;
function scope(...ids: number[]) {
  if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0))
    throw Error("statement.errScope");
}
function missing(error: unknown) {
  return ["P2021", "P2022"].includes(
    (error as { code?: string } | null)?.code ?? ""
  );
}
const batchMetadata = {
  businessId: true,
  id: true,
  accountId: true,
  fiscalMonthId: true,
  bank: true,
  fileName: true,
  fileHash: true,
  fileBytes: true,
  parserVersion: true,
  status: true,
  totalRows: true,
  selectedCount: true,
  insertedCount: true,
  skippedCount: true,
  excludedCount: true,
  openingApplied: true,
  createdAt: true,
  committedAt: true,
} as const;
function validMetadata(row: any) {
  return (
    typeof row.fileName === "string" &&
    row.fileName.length > 0 &&
    row.fileName.length <= 240 &&
    /^[a-f0-9]{64}$/.test(row.fileHash) &&
    row.parserVersion === 1 &&
    ["DRAFT", "COMMITTED"].includes(row.status) &&
    Number.isInteger(row.totalRows) &&
    row.totalRows > 0 &&
    row.totalRows <= STATEMENT_MAX_ROWS &&
    [
      row.selectedCount,
      row.insertedCount,
      row.skippedCount,
      row.excludedCount,
    ].every(
      (count) => Number.isInteger(count) && count >= 0 && count <= row.totalRows
    ) &&
    Number.isFinite(row.createdAt?.getTime?.()) &&
    (row.status === "DRAFT"
      ? row.selectedCount === 0 &&
        row.insertedCount === 0 &&
        row.skippedCount === 0 &&
        row.excludedCount === 0 &&
        row.committedAt === null &&
        row.openingApplied === false
      : Number.isFinite(row.committedAt?.getTime?.()) &&
        row.committedAt >= row.createdAt &&
        row.insertedCount + row.skippedCount === row.selectedCount &&
        row.selectedCount + row.excludedCount === row.totalRows)
  );
}
/** Small per-row metadata only: never join a complete file manifest once for every bank movement. */
export async function getStatementOrigins(
  businessId: number,
  monthId: number,
  accountId: number,
  db: Database = prisma
) {
  scope(businessId, monthId, accountId);
  try {
    const rows = await db.statementImportRow.findMany({
      where: {
        businessId,
        bankTransaction: { businessId, fiscalMonthId: monthId, accountId },
      },
      take: STATEMENT_MAX_ROWS + 1,
      select: {
        businessId: true,
        bankTransactionId: true,
        sourceIndex: true,
        sourceKey: true,
        originalRow: true,
        importedRow: true,
        adjusted: true,
        batch: { select: batchMetadata },
        bankTransaction: {
          select: {
            businessId: true,
            accountId: true,
            fiscalMonthId: true,
            date: true,
            description: true,
            deposit: true,
            withdraw: true,
            balanceAfter: true,
            channel: true,
          },
        },
      },
    });
    if (rows.length > STATEMENT_MAX_ROWS)
      return { available: false as const, reason: "limit" };
    const origins: Record<number, StatementOrigin> = {};
    for (const row of rows) {
      const batch = row.batch,
        bank = row.bankTransaction;
      if (
        row.businessId !== businessId ||
        batch.businessId !== businessId ||
        bank.businessId !== businessId ||
        batch.accountId !== accountId ||
        bank.accountId !== accountId ||
        batch.fiscalMonthId !== monthId ||
        bank.fiscalMonthId !== monthId
      )
        return { available: false as const, reason: "scope" };
      const original = statementSourceRowSchema.safeParse(row.originalRow),
        imported = statementSelectedRowSchema.safeParse(row.importedRow);
      if (
        !validMetadata(batch) ||
        batch.status !== "COMMITTED" ||
        !original.success ||
        !imported.success ||
        original.data.idx !== row.sourceIndex ||
        imported.data.idx !== row.sourceIndex ||
        row.sourceIndex >= batch.totalRows ||
        row.sourceKey !==
          statementSourceKey(
            businessId,
            accountId,
            monthId,
            batch.fileHash,
            row.sourceIndex
          )
      ) {
        origins[row.bankTransactionId] = { status: "invalid" };
        continue;
      }
      const snapshot = imported.data;
      const unchanged =
        bank.date.toISOString() ===
          `${snapshot.date}T${snapshot.time ?? "00:00"}:00.000Z` &&
        bank.description === snapshot.description &&
        bank.deposit === Number(snapshot.deposit) &&
        bank.withdraw === Number(snapshot.withdraw) &&
        bank.balanceAfter ===
          (snapshot.balance === null ? null : Number(snapshot.balance)) &&
        (bank.channel ?? "") === (snapshot.channel ?? "");
      origins[row.bankTransactionId] = {
        status: unchanged ? (row.adjusted ? "adjusted" : "tracked") : "changed",
        fileName: batch.fileName,
        batchId: batch.id,
        sourceIndex: row.sourceIndex,
        importedAt: batch.committedAt!.toISOString(),
      };
    }
    return { available: true as const, origins };
  } catch (error) {
    if (missing(error)) return { available: false as const, reason: "schema" };
    throw error;
  }
}

export async function getStatementImportHistory(
  businessId: number,
  monthId: number,
  accountId: number,
  cursor: string | null = null,
  db: Database = prisma
) {
  scope(businessId, monthId, accountId);
  if (cursor && !z.string().uuid().safeParse(cursor).success)
    throw Error("statement.errInput");
  try {
    const where = { businessId, fiscalMonthId: monthId, accountId };
    const after = cursor
      ? await db.statementImportBatch.findFirst({
          where: { ...where, id: cursor },
          select: { id: true, createdAt: true },
        })
      : null;
    if (cursor && !after) throw Error("statement.errExpired");
    const records = await db.statementImportBatch.findMany({
      where: {
        ...where,
        ...(after
          ? {
              OR: [
                { createdAt: { lt: after.createdAt } },
                { createdAt: after.createdAt, id: { lt: after.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 21,
      select: { ...batchMetadata, _count: { select: { rows: true } } },
    });
    const page = records.slice(0, 20);
    return {
      available: true as const,
      rows: page.map((row) => {
        if (!validMetadata(row) || row._count.rows > row.insertedCount)
          return { status: "invalid" as const, id: row.id };
        return {
          ...row,
          createdAt: row.createdAt.toISOString(),
          committedAt: row.committedAt?.toISOString() ?? null,
          status: row.status as "DRAFT" | "COMMITTED",
          deletedCount: row.insertedCount - row._count.rows,
        };
      }),
      nextCursor: records.length > 20 ? page.at(-1)!.id : null,
    };
  } catch (error) {
    if (missing(error)) return { available: false as const };
    throw error;
  }
}

export async function getStatementImportDetails(
  businessId: number,
  monthId: number,
  accountId: number,
  batchId: string,
  afterIndex = -1,
  db: Database = prisma
) {
  scope(businessId, monthId, accountId);
  if (
    !z.string().uuid().safeParse(batchId).success ||
    !Number.isInteger(afterIndex) ||
    afterIndex < -1 ||
    afterIndex >= STATEMENT_MAX_ROWS
  )
    throw Error("statement.errInput");
  try {
    const batch = await db.statementImportBatch.findFirst({
      where: { businessId, id: batchId, accountId, fiscalMonthId: monthId },
      select: { ...batchMetadata, _count: { select: { rows: true } } },
    });
    if (!batch) return { available: true as const, found: false as const };
    if (!validMetadata(batch) || batch._count.rows > batch.insertedCount)
      return {
        available: true as const,
        found: true as const,
        valid: false as const,
      };
    const rows = await db.statementImportRow.findMany({
      where: { businessId, batchId, sourceIndex: { gt: afterIndex } },
      orderBy: { sourceIndex: "asc" },
      take: 101,
      select: {
        bankTransactionId: true,
        sourceIndex: true,
        originalRow: true,
        importedRow: true,
        adjusted: true,
      },
    });
    const page = rows.slice(0, 100);
    return {
      available: true as const,
      found: true as const,
      valid: true as const,
      batch: {
        ...batch,
        createdAt: batch.createdAt.toISOString(),
        committedAt: batch.committedAt?.toISOString() ?? null,
        deletedCount: batch.insertedCount - batch._count.rows,
      },
      rows: page.map((row) => {
        const original = statementSourceRowSchema.safeParse(row.originalRow),
          imported = statementSelectedRowSchema.safeParse(row.importedRow);
        return !original.success ||
          !imported.success ||
          original.data.idx !== row.sourceIndex ||
          imported.data.idx !== row.sourceIndex ||
          row.sourceIndex >= batch.totalRows
          ? { valid: false as const, sourceIndex: row.sourceIndex }
          : {
              valid: true as const,
              sourceIndex: row.sourceIndex,
              bankTransactionId: row.bankTransactionId,
              original: original.data,
              imported: imported.data,
              adjusted: row.adjusted,
            };
      }),
      nextIndex: rows.length > 100 ? page.at(-1)!.sourceIndex : null,
    };
  } catch (error) {
    if (missing(error)) return { available: false as const };
    throw error;
  }
}
