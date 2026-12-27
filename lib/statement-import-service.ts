import "server-only";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { z } from "zod";
import { accountKind, supportsStatement } from "@/lib/bank-account-options";
import { isSystemAdmin } from "@/lib/system-admin-policy";
import {
  STATEMENT_MANIFEST_VERSION,
  STATEMENT_MAX_ROWS,
  type prepareStatementSchema,
  type StatementCommit,
  decodeStatementBatch,
  statementManifestHash,
  statementSourceKey,
  statementAccountFingerprint,
  statementOpeningFingerprint,
  statementHash,
  validateStatementSelection,
  newStatementSeen,
  rememberStatementRow,
  isDuplicateStatementRow,
  statementSourceRowSchema,
} from "@/lib/statement-provenance";

type Database = Prisma.TransactionClient;
type Prepared = z.output<typeof prepareStatementSchema>;
const DRAFT_LIFETIME = 24 * 60 * 60 * 1000;

async function statementActor(
  db: Database,
  businessId: number,
  actorId: string
) {
  if (!Number.isSafeInteger(businessId) || businessId <= 0 || !actorId)
    throw Error("statement.errAccess");
  const actor = await db.user.findUnique({
    where: { id: actorId },
    select: { id: true, email: true, role: true },
  });
  if (!actor || !["OWNER", "ACCOUNTANT"].includes(actor.role))
    throw Error("statement.errAccess");
  const allowed = await db.business.findFirst({
    where: {
      id: businessId,
      active: true,
      ...(isSystemAdmin(actor)
        ? {}
        : { users: { some: { userId: actor.id } } }),
    },
    select: { id: true },
  });
  if (!allowed) throw Error("statement.errAccess");
  return actor;
}
async function context(
  db: Database,
  businessId: number,
  accountId: number,
  monthId: number
) {
  const account = await db.bankAccount.findFirst({
    where: { businessId, id: accountId, active: true },
    select: {
      id: true,
      code: true,
      name: true,
      accountType: true,
      active: true,
    },
  });
  if (!account || !supportsStatement(account))
    throw Error("statement.errScope");
  const month = await db.fiscalMonth.findUnique({
    where: { id: monthId },
    select: { calendarYear: true, calendarMonth: true },
  });
  if (!month) throw Error("statement.errMonth");
  const peers = await db.fiscalMonth.findMany({
    where: {
      calendarYear: month.calendarYear,
      calendarMonth: month.calendarMonth,
    },
    select: { id: true },
    take: 2,
  });
  if (peers.length !== 1 || peers[0].id !== monthId)
    throw Error("statement.errMonth");
  const closed = await db.monthlyClosing.findFirst({
    where: { businessId, fiscalMonthId: monthId, status: { not: "OPEN" } },
    select: { id: true },
  });
  if (closed) throw Error("statement.errClosed");
  const kind = accountKind(account),
    bank = kind === "KRUNGSRI" ? "BAY" : kind;
  const calendarMonth = `${month.calendarYear}-${String(month.calendarMonth).padStart(2, "0")}`;
  const opening = await db.accountOpening.findFirst({
    where: { businessId, accountId, fiscalMonthId: monthId },
    select: { id: true, amount: true },
  });
  return { account, bank, calendarMonth, month, opening };
}

async function originalSources(
  db: Database,
  businessId: number,
  accountId: number,
  fiscalMonthId: number,
  calendarMonth: string
) {
  const linked = await db.statementImportRow.findMany({
    where: { businessId, batch: { businessId, accountId, fiscalMonthId } },
    select: {
      sourceKey: true,
      originalRow: true,
      batch: { select: { status: true } },
    },
    take: STATEMENT_MAX_ROWS + 1,
  });
  if (linked.length > STATEMENT_MAX_ROWS) throw Error("statement.errLimit");
  const known = new Set(linked.map((r) => r.sourceKey)),
    seen = newStatementSeen();
  for (const source of linked) {
    const original = statementSourceRowSchema.safeParse(source.originalRow);
    if (
      !original.success ||
      source.batch.status !== "COMMITTED" ||
      !original.data.date.startsWith(calendarMonth + "-")
    )
      throw Error("statement.errStored");
    rememberStatementRow(seen, original.data);
  }
  return { known, seen };
}

/** Only called with actual parser output inside the guarded Business-lock transaction. */
export async function prepareStatementImport(
  db: Database,
  data: Prepared,
  actorId: string,
  now = new Date()
) {
  const actor = await statementActor(db, data.businessId, actorId),
    scope = await context(
      db,
      data.businessId,
      data.accountId,
      data.fiscalMonthId
    );
  if (
    scope.bank !== data.bank ||
    scope.calendarMonth !== data.manifest.calendarMonth
  )
    throw Error("statement.errScope");
  const sources = await originalSources(
    db,
    data.businessId,
    data.accountId,
    data.fiscalMonthId,
    scope.calendarMonth
  );
  const duplicateIndices = data.manifest.rows
    .filter(
      (row) =>
        sources.known.has(
          statementSourceKey(
            data.businessId,
            data.accountId,
            data.fiscalMonthId,
            data.fileHash,
            row.idx
          )
        ) || isDuplicateStatementRow(sources.seen, row)
    )
    .map((row) => row.idx);
  const id = randomUUID();
  await db.statementImportBatch.create({
    data: {
      businessId: data.businessId,
      id,
      accountId: data.accountId,
      fiscalMonthId: data.fiscalMonthId,
      bank: data.bank,
      fileName: data.fileName,
      fileHash: data.fileHash,
      fileBytes: data.fileBytes,
      parserVersion: STATEMENT_MANIFEST_VERSION,
      manifest: data.manifest as Prisma.InputJsonValue,
      manifestHash: statementManifestHash(
        data.businessId,
        data.accountId,
        data.fiscalMonthId,
        data.bank,
        data.manifest,
        data.fileHash
      ),
      accountFingerprint: statementAccountFingerprint(scope.account),
      openingFingerprint: statementOpeningFingerprint(scope.opening),
      accountSnapshot: scope.account,
      totalRows: data.manifest.rows.length,
      createdById: actor.id,
      createdAt: now,
    },
  });
  return { batchId: id, duplicateIndices };
}

type Projection = {
  date: Date;
  description: string;
  deposit: number;
  withdraw: number;
  balanceAfter: number | null;
  channel: string | null;
};
function projectionKey(row: Projection) {
  return statementHash({
    date: row.date.toISOString(),
    description: row.description,
    deposit: row.deposit.toFixed(2),
    withdraw: row.withdraw.toFixed(2),
    balance: row.balanceAfter === null ? null : row.balanceAfter.toFixed(2),
    channel: row.channel ?? "",
  });
}

/** Appends bank rows, source links and optional reviewed opening in one serializable transaction. */
export async function commitStatementImport(
  db: Database,
  data: StatementCommit,
  actorId: string,
  now = new Date()
) {
  const actor = await statementActor(db, data.businessId, actorId);
  const batch = await db.statementImportBatch.findUnique({
    where: { businessId_id: { businessId: data.businessId, id: data.batchId } },
  });
  if (!batch) throw Error("statement.errExpired");
  if (
    batch.accountId !== data.accountId ||
    batch.fiscalMonthId !== data.fiscalMonthId
  )
    throw Error("statement.errScope");
  const decoded = decodeStatementBatch(batch),
    selection = validateStatementSelection(decoded.manifest, data);
  if (batch.status === "COMMITTED") {
    if (batch.commitHash !== selection.commitHash)
      throw Error("statement.errRequest");
    return {
      batchId: batch.id,
      inserted: batch.insertedCount,
      skipped: batch.skippedCount,
      excluded: batch.excludedCount,
      openingApplied: batch.openingApplied,
    };
  }
  if (
    !Number.isFinite(batch.createdAt.getTime()) ||
    now.getTime() - batch.createdAt.getTime() > DRAFT_LIFETIME
  )
    throw Error("statement.errExpired");
  const scope = await context(
    db,
    data.businessId,
    data.accountId,
    data.fiscalMonthId
  );
  if (
    scope.calendarMonth !== decoded.manifest.calendarMonth ||
    scope.bank !== batch.bank ||
    statementAccountFingerprint(scope.account) !== batch.accountFingerprint
  )
    throw Error("statement.errScope");
  if (
    data.setOpening &&
    statementOpeningFingerprint(scope.opening) !== batch.openingFingerprint
  )
    throw Error("statement.errStaleOpening");
  const categoryIds = [
    ...new Set(
      selection.rows.flatMap((row) =>
        row.categoryId === null ? [] : [row.categoryId]
      )
    ),
  ];
  if (categoryIds.length) {
    const owned = await db.transactionCategory.findMany({
      where: { businessId: data.businessId, id: { in: categoryIds } },
      select: { id: true },
    });
    if (owned.length !== categoryIds.length) throw Error("statement.errScope");
  }
  const start = new Date(`${scope.calendarMonth}-01T00:00:00Z`),
    end = new Date(
      Date.UTC(scope.month.calendarYear, scope.month.calendarMonth, 1)
    );
  const existing = await db.bankTransaction.findMany({
    where: {
      businessId: data.businessId,
      accountId: data.accountId,
      date: { gte: start, lt: end },
    },
    select: {
      id: true,
      date: true,
      description: true,
      deposit: true,
      withdraw: true,
      balanceAfter: true,
    },
    take: STATEMENT_MAX_ROWS + 1,
  });
  if (existing.length > STATEMENT_MAX_ROWS) throw Error("statement.errLimit");
  const { known, seen: originalSeen } = await originalSources(
      db,
      data.businessId,
      data.accountId,
      data.fiscalMonthId,
      scope.calendarMonth
    ),
    seen = newStatementSeen();
  for (const r of existing)
    rememberStatementRow(seen, {
      date: r.date.toISOString().slice(0, 10),
      time: r.date.toISOString().slice(11, 16),
      description: r.description,
      deposit: r.deposit,
      withdraw: r.withdraw,
      balance: r.balanceAfter,
    });
  const insert: typeof selection.rows = [];
  let skipped = 0;
  for (const row of selection.rows) {
    const key = statementSourceKey(
      data.businessId,
      data.accountId,
      data.fiscalMonthId,
      batch.fileHash,
      row.idx
    );
    if (
      known.has(key) ||
      isDuplicateStatementRow(seen, row) ||
      isDuplicateStatementRow(originalSeen, row.original)
    ) {
      skipped++;
      continue;
    }
    rememberStatementRow(seen, row);
    rememberStatementRow(originalSeen, row.original);
    known.add(key);
    insert.push(row);
  }
  for (let offset = 0; offset < insert.length; offset += 500) {
    const rows = insert.slice(offset, offset + 500);
    const targets = rows.map((row) => ({
      businessId: data.businessId,
      fiscalMonthId: data.fiscalMonthId,
      accountId: data.accountId,
      categoryId: row.categoryId,
      date: new Date(`${row.date}T${row.time ?? "00:00"}:00Z`),
      description: row.description,
      deposit: Number(row.deposit),
      withdraw: Number(row.withdraw),
      balanceAfter: row.balance === null ? null : Number(row.balance),
      channel: row.channel || null,
      note: row.note || null,
      createdById: actor.id,
    }));
    const created = await db.bankTransaction.createManyAndReturn({
      data: targets,
      select: {
        id: true,
        date: true,
        description: true,
        deposit: true,
        withdraw: true,
        balanceAfter: true,
        channel: true,
      },
    });
    if (created.length !== targets.length) throw Error("statement.errStored");
    const byKey = new Map(created.map((row) => [projectionKey(row), row.id]));
    if (byKey.size !== created.length) throw Error("statement.errStored");
    await db.statementImportRow.createMany({
      data: rows.map((row, index) => {
        const bankId = byKey.get(projectionKey(targets[index]));
        if (!bankId) throw Error("statement.errStored");
        const { original, adjusted, ...imported } = row;
        return {
          businessId: data.businessId,
          id: randomUUID(),
          batchId: batch.id,
          bankTransactionId: bankId,
          sourceIndex: row.idx,
          sourceKey: statementSourceKey(
            data.businessId,
            data.accountId,
            data.fiscalMonthId,
            batch.fileHash,
            row.idx
          ),
          originalRow: original,
          importedRow: imported,
          adjusted,
        };
      }),
    });
  }
  if (data.setOpening) {
    const amount = Number(data.openingBalance);
    if (scope.opening) {
      const changed = await db.accountOpening.updateMany({
        where: {
          businessId: data.businessId,
          id: scope.opening.id,
          accountId: data.accountId,
          fiscalMonthId: data.fiscalMonthId,
        },
        data: { amount },
      });
      if (changed.count !== 1) throw Error("statement.errStaleOpening");
    } else
      await db.accountOpening.create({
        data: {
          businessId: data.businessId,
          accountId: data.accountId,
          fiscalMonthId: data.fiscalMonthId,
          amount,
        },
      });
  }
  const result = {
    batchId: batch.id,
    inserted: insert.length,
    skipped,
    excluded: batch.totalRows - selection.rows.length,
    openingApplied: data.setOpening,
  };
  const completed = await db.statementImportBatch.updateMany({
    where: { businessId: data.businessId, id: batch.id, status: "DRAFT" },
    data: {
      status: "COMMITTED",
      selectedCount: selection.rows.length,
      insertedCount: result.inserted,
      skippedCount: result.skipped,
      excludedCount: result.excluded,
      openingApplied: result.openingApplied,
      commitHash: selection.commitHash,
      committedAt: now,
      committedById: actor.id,
    },
  });
  if (completed.count !== 1) throw Error("statement.errRequest");
  return result;
}
