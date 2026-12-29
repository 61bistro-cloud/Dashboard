import "server-only";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { z } from "zod";
import { isSystemAdmin } from "@/lib/system-admin-policy";
import { accountingDigest } from "@/lib/accounting-wire";
import { assertRevenueOpen } from "@/lib/revenue-service";
import { bankDate, statementDate } from "@/lib/revenue";
import {
  assertMovementDirection,
  evidenceGroupTotals,
  receiptExpenseSatang,
  receiptReviewProblems,
  type movementReviewSchema,
  type createReceiptSchema,
  type saveReceiptSchema,
  type evidenceGroupSchema,
  type recognizeExpenseSchema,
  type rebaseExpenseTargetSchema,
  type voidReviewSchema,
} from "@/lib/accounting-review-contract";
import {
  bankReviewFacts,
  receiptSource,
  receiptSeed,
  receiptPayloadHash,
  decodeReceipt,
  receiptDocumentKey,
  receiptSourceSchema,
  safeReviewJson,
} from "@/lib/accounting-review-core";
import {
  requireAccountingReviewSchema,
  readReviewCostTarget,
  reviewReceiptSummary,
  costTargetKey,
} from "@/lib/accounting-review-data";
import { evidenceGroupPayloadHash } from "@/lib/accounting-review-hash";
export { evidenceGroupPayloadHash } from "@/lib/accounting-review-hash";
type DB = Prisma.TransactionClient;
const json = (v: unknown) => safeReviewJson(v) as Prisma.InputJsonValue;

/** All callers use a serializable transaction. Business locking also orders
 * partial allocation budgets, duplicate detection and native manual edits. */
async function actorScope(
  db: DB,
  businessId: number,
  actorId: string,
  owner = false
) {
  await db.$queryRaw`SELECT id FROM "Business" WHERE id=${businessId} FOR UPDATE`;
  const actor = await db.user.findUnique({
    where: { id: actorId },
    select: { id: true, role: true, email: true },
  });
  if (
    !actor ||
    !(owner ? ["OWNER"] : ["OWNER", "ACCOUNTANT"]).includes(actor.role)
  )
    throw Error("review.errAccess");
  const owned = await db.business.findFirst({
    where: {
      id: businessId,
      active: true,
      ...(isSystemAdmin(actor)
        ? {}
        : { users: { some: { userId: actor.id } } }),
    },
    select: { id: true },
  });
  if (!owned) throw Error("review.errAccess");
  await requireAccountingReviewSchema(db);
}
async function audit(
  db: DB,
  businessId: number,
  actorId: string,
  action: string,
  targetId: string,
  version: number,
  payload: unknown
) {
  const value = json(payload);
  await db.accountingReviewAudit.create({
    data: {
      businessId,
      id: randomUUID(),
      actorId,
      action,
      targetId,
      version,
      payload: value,
      payloadHash: accountingDigest(value),
    },
  });
}
async function scopedBank(db: DB, businessId: number, id: number) {
  const row = await db.bankTransaction.findFirst({ where: { businessId, id } });
  if (!row) throw Error("review.errBank");
  return { row, ...bankReviewFacts(row) };
}
export async function saveMovementReview(
  db: DB,
  actorId: string,
  input: z.output<typeof movementReviewSchema>
) {
  const { businessId, bankTransactionId } = input;
  await actorScope(db, businessId, actorId);
  const bank = await scopedBank(db, businessId, bankTransactionId);
  if (bank.hash !== input.expectedBankHash) throw Error("review.errStale");
  await assertRevenueOpen(db, businessId, statementDate(bank.row.date));
  assertMovementDirection(input.kind, bank.direction);
  const current = await db.bankMovementReview.findUnique({
    where: { businessId_bankTransactionId: { businessId, bankTransactionId } },
  });
  if ((current?.version ?? 0) !== input.expectedVersion)
    throw Error("review.errStale");
  if (
    !["SALES_RECEIPT", "UNREVIEWED"].includes(input.kind) &&
    (await db.revenueReceipt.findFirst({
      where: { businessId, bankTransactionId, voidedAt: null },
      select: { id: true },
    }))
  )
    throw Error("review.errSalesLinked");
  const data = {
    kind: input.kind,
    remark: input.remark,
    bankHash: bank.hash,
    snapshot: json(bank.snapshot),
    updatedById: actorId,
  };
  const row = current
    ? await db.bankMovementReview.update({
        where: {
          businessId_bankTransactionId: { businessId, bankTransactionId },
        },
        data: { ...data, version: { increment: 1 } },
      })
    : await db.bankMovementReview.create({
        data: { businessId, bankTransactionId, ...data },
      });
  await audit(
    db,
    businessId,
    actorId,
    "BANK_CLASSIFY",
    String(bankTransactionId),
    row.version,
    { ...data, snapshot: bank.snapshot }
  );
  return { version: row.version, bankHash: bank.hash };
}
export async function createReceiptDraft(
  db: DB,
  actorId: string,
  input: z.output<typeof createReceiptSchema>
) {
  const { businessId, fileId } = input;
  await actorScope(db, businessId, actorId);
  const file = await db.driveFile.findFirst({
    where: { businessId, id: fileId, kind: { in: ["SLIP", "BILL"] } },
  });
  if (!file) throw Error("review.errDocument");
  const existing = await db.receiptDraft.findUnique({
    where: { businessId_fileId: { businessId, fileId } },
  });
  if (existing) {
    decodeReceipt(existing);
    return { id: existing.id, version: existing.version };
  }
  const id = randomUUID(),
    source = receiptSourceSchema.parse({
      ...receiptSource(file),
      legacyRefType: file.refType,
      legacyRefId: file.refId,
    }),
    sourceHash = accountingDigest(source),
    payload = receiptSeed(file);
  const row = await db.receiptDraft.create({
    data: {
      businessId,
      id,
      fileId,
      source: json(source),
      sourceHash,
      payload: json(payload),
      payloadHash: receiptPayloadHash(businessId, id, sourceHash, payload),
      createdById: actorId,
      updatedById: actorId,
    },
  });
  // A new-style draft owns this evidence's editing path, but never silently
  // removes an existing bank/purchase link. Adoption happens at confirmation.
  if (!file.refType)
    await db.driveFile.updateMany({
      where: { businessId, id: fileId, refType: null, refId: file.refId },
      data: { refType: "RECEIPT_DRAFT", refId: id },
    });
  await audit(db, businessId, actorId, "RECEIPT_CREATE", id, row.version, {
    sourceHash,
    payloadHash: row.payloadHash,
  });
  return { id, version: row.version };
}
export async function saveReceiptDraft(
  db: DB,
  actorId: string,
  input: z.output<typeof saveReceiptSchema>
) {
  await actorScope(db, input.businessId, actorId);
  const { row, payload: oldPayload } = await reviewReceiptSummary(
    db,
    input.businessId,
    input.id
  );
  if (
    row.version !== input.expectedVersion ||
    row.sourceHash !== input.expectedSourceHash
  )
    throw Error("review.errStale");
  if (
    row.status === "POSTED" ||
    (await db.expenseRecognition.findFirst({
      where: { businessId: input.businessId, activeReceiptId: row.id },
      select: { id: true },
    }))
  )
    throw Error("review.errPosted");
  if (
    !row.fileId ||
    !(await db.driveFile.findFirst({
      where: { businessId: input.businessId, id: row.fileId },
      select: { id: true },
    }))
  )
    throw Error("review.errOriginalMissing");
  if (oldPayload.documentDate)
    await assertRevenueOpen(db, input.businessId, oldPayload.documentDate);
  if (input.payload.documentDate) {
    if (input.payload.documentDate > bankDate(new Date()))
      throw Error("review.errFuture");
    await assertRevenueOpen(db, input.businessId, input.payload.documentDate);
  }
  if (input.ready && receiptReviewProblems(input.payload).length)
    throw Error("review.errIncomplete");
  const hash = receiptPayloadHash(
    row.businessId,
    row.id,
    row.sourceHash,
    input.payload
  );
  const updated = await db.receiptDraft.updateMany({
    where: {
      businessId: row.businessId,
      id: row.id,
      version: row.version,
      status: row.status,
      payloadHash: row.payloadHash,
    },
    data: {
      version: { increment: 1 },
      status: input.ready ? "READY" : "DRAFT",
      payload: json(input.payload),
      payloadHash: hash,
      updatedById: actorId,
    },
  });
  if (updated.count !== 1) throw Error("review.errStale");
  await audit(
    db,
    row.businessId,
    actorId,
    "RECEIPT_EDIT",
    row.id,
    row.version + 1,
    {
      previousHash: row.payloadHash,
      payloadHash: hash,
      ready: input.ready,
      payload: input.payload,
    }
  );
  return { id: row.id, version: row.version + 1, payloadHash: hash };
}
export async function confirmEvidenceGroup(
  db: DB,
  actorId: string,
  input: z.output<typeof evidenceGroupSchema>,
  previewOnly = false
) {
  const { expectedHash, ...data } = input,
    { businessId, id } = data;
  await actorScope(db, businessId, actorId);
  const hash = evidenceGroupPayloadHash(data);
  if (hash !== expectedHash) throw Error("review.errStale");
  const existing = await db.evidenceMatchGroup.findUnique({
    where: { businessId_id: { businessId, id } },
  });
  if (existing) {
    if (existing.payloadHash !== hash || existing.status !== "CONFIRMED")
      throw Error("review.errStale");
    return { id, version: existing.version, replayed: true };
  }
  const totals = evidenceGroupTotals(data);
  for (const allocation of data.banks) {
    const bank = await scopedBank(db, businessId, allocation.bankTransactionId);
    if (bank.hash !== allocation.bankHash || bank.direction !== data.direction)
      throw Error("review.errStale");
    await assertRevenueOpen(db, businessId, statementDate(bank.row.date));
    const used = await db.evidenceBankAllocation.aggregate({
      where: {
        businessId,
        bankTransactionId: bank.row.id,
        group: { status: "CONFIRMED" },
      },
      _sum: { amountSatang: true },
    });
    if (
      (used._sum.amountSatang ?? 0n) + BigInt(allocation.amountSatang) >
      bank.amount
    )
      throw Error("review.errBankLimit");
    // Unadopted legacy links are still claims on this bank row. Do not hide
    // another document merely because it predates the allocation journal.
    const legacy = await db.driveFile.findMany({
      where: { businessId, refType: "BANK_TX", refId: String(bank.row.id) },
      select: { id: true },
      take: 51,
    });
    if (legacy.length > 50) throw Error("review.errLimit");
    const own = await db.receiptDraft.findMany({
      where: { businessId, id: { in: data.documents.map((d) => d.receiptId) } },
      select: { fileId: true },
    });
    if (legacy.some((f) => !own.some((d) => d.fileId === f.id)))
      throw Error("review.errLegacyLink");
  }
  for (const allocation of data.documents) {
    const { row, payload } = await reviewReceiptSummary(
      db,
      businessId,
      allocation.receiptId
    );
    if (
      !["READY", "POSTED"].includes(row.status) ||
      row.payloadHash !== allocation.receiptHash ||
      !row.fileId ||
      !payload.grossSatang ||
      payload.relevance !== "BUSINESS"
    )
      throw Error("review.errDocument");
    if (
      (allocation.role === "PAYMENT_PROOF") !==
        (payload.kind === "PAYMENT_PROOF") ||
      (allocation.role === "INVOICE" &&
        !(data.direction === "OUT" ? ["PURCHASE"] : ["SALE"]).includes(
          payload.kind
        ))
    )
      throw Error("review.errDirection");
    if (payload.documentDate)
      await assertRevenueOpen(db, businessId, payload.documentDate);
    const used = await db.evidenceDocumentAllocation.aggregate({
      where: { businessId, receiptId: row.id, group: { status: "CONFIRMED" } },
      _sum: { amountSatang: true },
    });
    if (
      (used._sum.amountSatang ?? 0n) + BigInt(allocation.amountSatang) >
      BigInt(payload.grossSatang)
    )
      throw Error("review.errDocumentLimit");
    const file = await db.driveFile.findFirst({
      where: { businessId, id: row.fileId },
    });
    if (!file) throw Error("review.errOriginalMissing");
    if (file.refType && !["BANK_TX", "RECEIPT_DRAFT"].includes(file.refType))
      throw Error("review.errLegacyLink");
    if (
      file.refType === "BANK_TX" &&
      !data.banks.some((b) => String(b.bankTransactionId) === file.refId)
    )
      throw Error("review.errLegacyLink");
    if (file.refType === "BANK_TX" && !previewOnly) {
      const changed = await db.driveFile.updateMany({
        where: {
          businessId,
          id: file.id,
          refType: file.refType,
          refId: file.refId,
        },
        data: { refType: "RECEIPT_DRAFT", refId: row.id },
      });
      if (changed.count !== 1) throw Error("review.errStale");
    }
  }
  // A payment proof and its invoices cannot both already claim actual costs.
  const active = await db.expenseRecognition.findMany({
    where: {
      businessId,
      status: "APPROVED",
      receiptId: { in: data.documents.map((d) => d.receiptId) },
    },
    select: { receiptId: true },
  });
  const recognized = new Set(active.map((r) => r.receiptId));
  if (
    data.documents.some(
      (d) => d.role === "PAYMENT_PROOF" && recognized.has(d.receiptId)
    ) &&
    data.documents.some(
      (d) => d.role === "INVOICE" && recognized.has(d.receiptId)
    )
  )
    throw Error("review.errProofExpense");
  if (previewOnly)
    return {
      id,
      version: 0,
      replayed: false,
      previewHash: hash,
      totals: json(totals),
    };
  await db.evidenceMatchGroup.create({
    data: {
      businessId,
      id,
      direction: data.direction,
      snapshot: json(data),
      payloadHash: hash,
      createdById: actorId,
    },
  });
  await db.evidenceBankAllocation.createMany({
    data: data.banks.map((b) => ({
      businessId,
      groupId: id,
      ...b,
      amountSatang: BigInt(b.amountSatang),
    })),
  });
  await db.evidenceDocumentAllocation.createMany({
    data: data.documents.map((d) => ({
      businessId,
      groupId: id,
      ...d,
      amountSatang: BigInt(d.amountSatang),
    })),
  });
  await audit(db, businessId, actorId, "EVIDENCE_GROUP_CONFIRM", id, 1, {
    payloadHash: hash,
    totals,
  });
  return { id, version: 1, replayed: false };
}

async function assertReceiptExpenseNotDuplicated(
  db: DB,
  businessId: number,
  receiptId: string
) {
  const allocations = await db.evidenceDocumentAllocation.findMany({
    where: { businessId, receiptId, group: { status: "CONFIRMED" } },
    select: { groupId: true, role: true },
    take: 101,
  });
  if (allocations.length > 100) throw Error("review.errLimit");
  for (const allocation of allocations) {
    const peers = await db.evidenceDocumentAllocation.findMany({
      where: { businessId, groupId: allocation.groupId },
      select: { receiptId: true, role: true },
      take: 51,
    });
    if (peers.length > 50) throw Error("review.errLimit");
    if (
      allocation.role === "PAYMENT_PROOF" &&
      peers.some((p) => p.role === "INVOICE")
    )
      throw Error("review.errUseInvoice");
    const proofIds = peers
      .filter((p) => p.role === "PAYMENT_PROOF" && p.receiptId !== receiptId)
      .map((p) => p.receiptId);
    if (
      proofIds.length &&
      (await db.expenseRecognition.findFirst({
        where: { businessId, status: "APPROVED", receiptId: { in: proofIds } },
        select: { id: true },
      }))
    )
      throw Error("review.errProofExpense");
  }
}
async function writeTargetAmount(
  db: DB,
  businessId: number,
  fiscalMonthId: number,
  source: "supplier" | "category",
  sourceId: number,
  amount: bigint
) {
  if (amount < 0n || amount > 9_999_999_900n) throw Error("review.errAmount");
  const legacyAmount = Number(amount) / 100;
  if (source === "supplier") {
    if (amount === 0n)
      await db.supplierPurchase.deleteMany({
        where: { businessId, fiscalMonthId, supplierId: sourceId },
      });
    else {
      const changed = await db.supplierPurchase.updateMany({
        where: { businessId, fiscalMonthId, supplierId: sourceId },
        data: { amount: legacyAmount },
      });
      if (!changed.count)
        await db.supplierPurchase.create({
          data: {
            businessId,
            fiscalMonthId,
            supplierId: sourceId,
            amount: legacyAmount,
          },
        });
    }
  } else {
    if (amount === 0n)
      await db.fixedCost.deleteMany({
        where: { businessId, fiscalMonthId, categoryId: sourceId },
      });
    else {
      const changed = await db.fixedCost.updateMany({
        where: { businessId, fiscalMonthId, categoryId: sourceId },
        data: { amount: legacyAmount },
      });
      if (!changed.count)
        await db.fixedCost.create({
          data: {
            businessId,
            fiscalMonthId,
            categoryId: sourceId,
            amount: legacyAmount,
          },
        });
    }
  }
}
async function writeTargetState(
  db: DB,
  current: Awaited<ReturnType<typeof readReviewCostTarget>>,
  allocatedSatang: bigint
) {
  const t = current.target;
  return db.costTargetState.upsert({
    where: { businessId_key: { businessId: t.businessId, key: t.key } },
    create: {
      businessId: t.businessId,
      key: t.key,
      source: t.source,
      sourceId: t.sourceId,
      fiscalMonthId: t.fiscalMonthId,
      projectionHash: current.projectionHash,
      totalSatang: current.amountSatang,
      allocatedSatang,
    },
    update: {
      version: { increment: 1 },
      projectionHash: current.projectionHash,
      totalSatang: current.amountSatang,
      allocatedSatang,
    },
  });
}
export async function recognizeReceiptExpense(
  db: DB,
  actorId: string,
  input: z.output<typeof recognizeExpenseSchema>,
  previewOnly = false
) {
  const { businessId, id } = input;
  await actorScope(db, businessId, actorId, true);
  const requestHash = accountingDigest({
    kind: "recognize-expense-v1",
    ...input,
  });
  const existing = await db.expenseRecognition.findUnique({
    where: { businessId_id: { businessId, id } },
  });
  if (existing) {
    if (
      existing.requestHash !== requestHash ||
      existing.status !== "APPROVED" ||
      accountingDigest(existing.outcome) !== existing.outcomeHash
    )
      throw Error("review.errStale");
    return { id, replayed: true, outcome: existing.outcome };
  }
  const { row, payload } = await reviewReceiptSummary(
    db,
    businessId,
    input.receiptId
  );
  if (row.payloadHash !== input.expectedReceiptHash || row.status !== "READY")
    throw Error("review.errStale");
  const amount = receiptExpenseSatang(payload);
  if (payload.documentDate! > bankDate(new Date()))
    throw Error("review.errFuture");
  const month = await assertRevenueOpen(db, businessId, payload.documentDate!);
  if (month.id !== input.fiscalMonthId) throw Error("review.errMonth");
  if (!row.fileId) throw Error("review.errOriginalMissing");
  const file = await db.driveFile.findFirst({
    where: { businessId, id: row.fileId },
  });
  if (!file) throw Error("review.errOriginalMissing");
  if (receiptSourceSchema.parse(row.source).driveFileId !== file.driveFileId)
    throw Error("review.errStale");
  if (file.refType === "PURCHASE") {
    const legacy = await db.supplierPurchase.findFirst({
      where: { businessId, id: Number(file.refId), fiscalMonthId: month.id },
    });
    if (
      input.mode !== "LINK_EXISTING" ||
      !legacy ||
      input.targets.length !== 1 ||
      input.targets[0].source !== "supplier" ||
      input.targets[0].sourceId !== legacy.supplierId
    )
      throw Error("review.errLegacyExpense");
  } else if (
    file.refType &&
    !["BANK_TX", "RECEIPT_DRAFT"].includes(file.refType)
  )
    throw Error("review.errLegacyExpense");
  if (input.targets.reduce((s, t) => s + BigInt(t.amountSatang), 0n) !== amount)
    throw Error("review.errExpenseTotal");
  await assertReceiptExpenseNotDuplicated(db, businessId, row.id);
  const sourceKey = accountingDigest({
      kind: "drive-expense-source-v1",
      driveFileId: file.driveFileId,
    }),
    documentKey = receiptDocumentKey(payload);
  const original = receiptSourceSchema.parse(row.source),
    currentSource = receiptSource(file);
  if (
    original.contentHash &&
    currentSource.contentHash &&
    original.contentHash !== currentSource.contentHash
  )
    throw Error("review.errStale");
  const contentKey = original.contentHash ?? currentSource.contentHash;
  if (
    await db.expenseRecognition.findFirst({
      where: {
        businessId,
        status: "APPROVED",
        OR: [
          { activeReceiptId: row.id },
          { sourceKey },
          ...(contentKey ? [{ contentKey }] : []),
          ...(documentKey ? [{ documentKey }] : []),
        ],
      },
      select: { id: true },
    })
  )
    throw Error("review.errDuplicate");
  const permittedGroups = new Set(
    [payload.costGroup, ...payload.items.map((i) => i.costGroup)].filter(
      Boolean
    )
  );
  const planned = [];
  for (const item of input.targets) {
    const target = await readReviewCostTarget(
      db,
      businessId,
      month.id,
      item.source,
      item.sourceId
    );
    if (target.hash !== item.expectedHash) throw Error("review.errStale");
    if (target.diverged) throw Error("review.errCostChanged");
    if (
      !permittedGroups.has(target.target.group) ||
      (input.mode === "ADD_NEW" && !target.target.active)
    )
      throw Error("review.errTarget");
    const part = BigInt(item.amountSatang),
      allocated = target.state?.allocatedSatang ?? 0n;
    if (
      input.mode === "LINK_EXISTING" &&
      allocated + part > target.amountSatang
    )
      throw Error("review.errCostLimit");
    const after = target.amountSatang + (input.mode === "ADD_NEW" ? part : 0n);
    if (after > 9_999_999_900n) throw Error("review.errAmount");
    planned.push({ item, target, part, allocated, after });
  }
  if (previewOnly)
    return {
      id,
      replayed: false,
      outcome: json({
        schemaVersion: 1,
        receiptId: row.id,
        mode: input.mode,
        fiscalMonthId: month.id,
        amountSatang: amount,
        deltaSatang: input.mode === "ADD_NEW" ? amount : 0n,
        targets: planned.map((p) => ({
          source: p.item.source,
          sourceId: p.item.sourceId,
          name: p.target.target.name,
          group: p.target.target.group,
          beforeSatang: p.target.amountSatang,
          afterSatang: p.after,
          amountSatang: p.part,
        })),
      }),
    };
  // All permissions, periods, source identities and budgets have passed before
  // the first financial write. The caller transaction rolls back the full set.
  const allocations = [];
  for (const p of planned) {
    if (input.mode === "ADD_NEW")
      await writeTargetAmount(
        db,
        businessId,
        month.id,
        p.item.source,
        p.item.sourceId,
        p.after
      );
    const updated = await readReviewCostTarget(
      db,
      businessId,
      month.id,
      p.item.source,
      p.item.sourceId
    );
    if (updated.amountSatang !== p.after) throw Error("review.errStored");
    const state = await writeTargetState(db, updated, p.allocated + p.part);
    allocations.push({
      source: p.item.source,
      sourceId: p.item.sourceId,
      key: p.target.target.key,
      group: p.target.target.group,
      amountSatang: p.part.toString(),
      name: p.target.target.name,
      beforeSatang: p.target.amountSatang.toString(),
      afterSatang: p.after.toString(),
      beforeHash: p.target.projectionHash,
      afterHash: updated.projectionHash,
      stateVersion: state.version,
    });
  }
  const outcome = json({
    schemaVersion: 1,
    mode: input.mode,
    receiptId: row.id,
    receiptHash: row.payloadHash,
    fiscalMonthId: month.id,
    amountSatang: amount.toString(),
    allocations,
  });
  await db.expenseRecognition.create({
    data: {
      businessId,
      id,
      receiptId: row.id,
      activeReceiptId: row.id,
      fiscalMonthId: month.id,
      mode: input.mode,
      sourceKey,
      contentKey,
      documentKey,
      requestHash,
      receiptHash: row.payloadHash,
      amountSatang: amount,
      allocations: json(allocations),
      outcome,
      outcomeHash: accountingDigest(outcome),
      createdById: actorId,
    },
  });
  await db.receiptDraft.update({
    where: { businessId_id: { businessId, id: row.id } },
    data: { status: "POSTED", version: { increment: 1 }, updatedById: actorId },
  });
  await audit(db, businessId, actorId, "EXPENSE_RECOGNIZE", id, 1, outcome);
  return { id, replayed: false, outcome };
}
export async function rebaseExpenseTarget(
  db: DB,
  actorId: string,
  input: z.output<typeof rebaseExpenseTargetSchema>
) {
  await actorScope(db, input.businessId, actorId, true);
  const month = await db.fiscalMonth.findUnique({
    where: { id: input.fiscalMonthId },
  });
  if (!month) throw Error("review.errMonth");
  await assertRevenueOpen(
    db,
    input.businessId,
    `${month.calendarYear}-${String(month.calendarMonth).padStart(2, "0")}-01`
  );
  const current = await readReviewCostTarget(
    db,
    input.businessId,
    month.id,
    input.source,
    input.sourceId
  );
  if (
    !current.state ||
    current.state.version !== input.expectedVersion ||
    current.hash !== input.expectedHash
  )
    throw Error("review.errStale");
  const state = await writeTargetState(
    db,
    current,
    current.state.allocatedSatang
  );
  await audit(
    db,
    input.businessId,
    actorId,
    "COST_MANUAL_REBASE",
    current.target.key,
    state.version,
    {
      reason: input.reason,
      previousProjection: current.state.projectionHash,
      projectionHash: current.projectionHash,
      totalSatang: current.amountSatang,
      allocatedSatang: state.allocatedSatang,
    }
  );
  return { version: state.version };
}
export async function voidEvidenceGroup(
  db: DB,
  actorId: string,
  input: z.output<typeof voidReviewSchema>
) {
  await actorScope(db, input.businessId, actorId, true);
  const row = await db.evidenceMatchGroup.findUnique({
    where: { businessId_id: { businessId: input.businessId, id: input.id } },
  });
  if (
    !row ||
    row.status !== "CONFIRMED" ||
    row.version !== input.expectedVersion
  )
    throw Error("review.errStale");
  await db.evidenceMatchGroup.update({
    where: { businessId_id: { businessId: input.businessId, id: input.id } },
    data: {
      status: "VOID",
      version: { increment: 1 },
      voidedAt: new Date(),
      voidedById: actorId,
    },
  });
  await audit(
    db,
    input.businessId,
    actorId,
    "EVIDENCE_GROUP_VOID",
    input.id,
    row.version + 1,
    { reason: input.reason, payloadHash: row.payloadHash }
  );
  return { id: input.id };
}

export async function reverseReceiptExpense(
  db: DB,
  actorId: string,
  input: z.output<typeof voidReviewSchema>,
  retainManualTotal = false
) {
  await actorScope(db, input.businessId, actorId, true);
  const { businessId, id } = input;
  const row = await db.expenseRecognition.findUnique({
    where: { businessId_id: { businessId, id } },
  });
  if (
    !row ||
    row.status !== "APPROVED" ||
    row.version !== input.expectedVersion ||
    accountingDigest(row.outcome) !== row.outcomeHash
  )
    throw Error("review.errStale");
  const month = await db.fiscalMonth.findUnique({
    where: { id: row.fiscalMonthId },
  });
  if (!month) throw Error("review.errMonth");
  await assertRevenueOpen(
    db,
    businessId,
    `${month.calendarYear}-${String(month.calendarMonth).padStart(2, "0")}-01`
  );
  const { row: receipt } = await reviewReceiptSummary(
    db,
    businessId,
    row.receiptId
  );
  if (
    receipt.status !== "POSTED" ||
    receipt.payloadHash !== row.receiptHash ||
    !Array.isArray(row.allocations)
  )
    throw Error("review.errStored");
  if (retainManualTotal) {
    const released: { key: string; amountSatang: bigint; version: number }[] =
      [];
    let releasedTotal = 0n;
    for (const raw of row.allocations) {
      const a = raw as Record<string, unknown>;
      if (
        !a ||
        !["supplier", "category"].includes(String(a.source)) ||
        !Number.isSafeInteger(a.sourceId) ||
        typeof a.amountSatang !== "string" ||
        !/^[1-9]\d{0,9}$/.test(a.amountSatang)
      )
        throw Error("review.errStored");
      const key = costTargetKey(
          a.source as "supplier" | "category",
          a.sourceId as number,
          month.id
        ),
        part = BigInt(a.amountSatang);
      if (released.some((r) => r.key === key)) throw Error("review.errStored");
      const state = await db.costTargetState.findUnique({
        where: { businessId_key: { businessId, key } },
      });
      if (!state || state.allocatedSatang < part)
        throw Error("review.errStored");
      releasedTotal += part;
      released.push({ key, amountSatang: part, version: state.version });
    }
    if (
      !released.length ||
      released.length > 20 ||
      releasedTotal !== row.amountSatang
    )
      throw Error("review.errStored");
    for (const r of released) {
      const updated = await db.costTargetState.updateMany({
        where: { businessId, key: r.key, version: r.version },
        data: {
          version: { increment: 1 },
          allocatedSatang: { decrement: r.amountSatang },
        },
      });
      if (updated.count !== 1) throw Error("review.errStale");
    }
    return finishExpenseReversal(db, actorId, row, input.reason, {
      retainManualTotal: true,
      released,
    });
  }
  const planned = [];
  let total = 0n;
  for (const raw of row.allocations) {
    const a = raw as Record<string, unknown>;
    if (
      !a ||
      !["supplier", "category"].includes(String(a.source)) ||
      !Number.isSafeInteger(a.sourceId) ||
      typeof a.amountSatang !== "string" ||
      !/^[1-9]\d{0,9}$/.test(a.amountSatang)
    )
      throw Error("review.errStored");
    const part = BigInt(a.amountSatang),
      source = a.source as "supplier" | "category",
      sourceId = a.sourceId as number;
    const current = await readReviewCostTarget(
      db,
      businessId,
      month.id,
      source,
      sourceId
    );
    if (current.diverged || !current.state)
      throw Error("review.errCostChanged");
    if (
      current.state.allocatedSatang < part ||
      (row.mode === "ADD_NEW" && current.amountSatang < part)
    )
      throw Error("review.errCostLimit");
    total += part;
    planned.push({
      current,
      source,
      sourceId,
      part,
      after: current.amountSatang - (row.mode === "ADD_NEW" ? part : 0n),
    });
  }
  if (
    !planned.length ||
    planned.length > 20 ||
    total !== row.amountSatang ||
    new Set(planned.map((p) => p.current.target.key)).size !== planned.length ||
    !["ADD_NEW", "LINK_EXISTING"].includes(row.mode)
  )
    throw Error("review.errStored");
  const reversal = [];
  for (const p of planned) {
    if (row.mode === "ADD_NEW")
      await writeTargetAmount(
        db,
        businessId,
        month.id,
        p.source,
        p.sourceId,
        p.after
      );
    const updated = await readReviewCostTarget(
      db,
      businessId,
      month.id,
      p.source,
      p.sourceId
    );
    if (updated.amountSatang !== p.after) throw Error("review.errStored");
    const state = await writeTargetState(
      db,
      updated,
      p.current.state!.allocatedSatang - p.part
    );
    reversal.push({
      key: p.current.target.key,
      amountSatang: p.part,
      beforeSatang: p.current.amountSatang,
      afterSatang: p.after,
      version: state.version,
    });
  }
  return finishExpenseReversal(db, actorId, row, input.reason, {
    retainManualTotal: false,
    reversal,
  });
}
async function finishExpenseReversal(
  db: DB,
  actorId: string,
  row: {
    businessId: number;
    id: string;
    receiptId: string;
    version: number;
    outcomeHash: string;
  },
  reason: string,
  details: unknown
) {
  const { businessId, id } = row;
  await db.expenseRecognition.update({
    where: { businessId_id: { businessId, id } },
    data: {
      status: "VOID",
      version: { increment: 1 },
      activeReceiptId: null,
      sourceKey: null,
      contentKey: null,
      documentKey: null,
      voidedAt: new Date(),
      voidedById: actorId,
    },
  });
  await db.receiptDraft.update({
    where: { businessId_id: { businessId, id: row.receiptId } },
    data: { status: "READY", version: { increment: 1 }, updatedById: actorId },
  });
  await audit(db, businessId, actorId, "EXPENSE_REVERSE", id, row.version + 1, {
    reason,
    originalOutcomeHash: row.outcomeHash,
    details,
  });
  return { id };
}

/** The original snapshot and recognized actual expense survive metadata removal.
 * This runs atomically before the existing DriveFile deletion, never in Drive. */
export async function detachReceiptOriginal(
  db: DB,
  businessId: number,
  fileId: number,
  actorId: string
) {
  await actorScope(db, businessId, actorId);
  const row = await db.receiptDraft.findUnique({
    where: { businessId_fileId: { businessId, fileId } },
  });
  if (!row) return;
  await db.receiptDraft.update({
    where: { businessId_id: { businessId, id: row.id } },
    data: { fileId: null, version: { increment: 1 }, updatedById: actorId },
  });
  await audit(
    db,
    businessId,
    actorId,
    "RECEIPT_ORIGINAL_DETACH",
    row.id,
    row.version + 1,
    {
      fileId,
      sourceHash: row.sourceHash,
      payloadHash: row.payloadHash,
      status: row.status,
    }
  );
}
