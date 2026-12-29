import "server-only";
import type { Prisma, CostTargetState } from "@prisma/client";
import { accountingDigest } from "@/lib/accounting-wire";
import {
  bankReviewFacts,
  decodeReceipt,
  reviewLegacySatang,
  receiptSourceSchema,
} from "@/lib/accounting-review-core";
import { accountingReviewSchemaState } from "@/lib/accounting-review-state";
import { evidenceGroupPayloadHash } from "@/lib/accounting-review-hash";
import {
  evidenceGroupSchema,
  evidenceGroupTotals,
  receiptReviewProblems,
  movementKindSchema,
  type ReviewWorkspace,
  type ReviewReceiptDetail,
  type ReviewCostTarget,
  type ReviewGroup,
  type ReviewBank,
} from "@/lib/accounting-review-contract";
import { readEvidenceOcr } from "@/lib/evidence-match";
import {
  categoryGroup,
  supplierGroup,
  supplierGroups,
  SUPPLIER_GROUP_MARKER,
} from "@/lib/cost-plan";
import { isPayrollExtraCategory } from "@/lib/flexible-costs";
type DB = Prisma.TransactionClient;

export {
  accountingReviewSchemaState,
  requireAccountingReviewSchema,
  actualExpenseRevision,
  reviewedBankSalesPermission,
} from "@/lib/accounting-review-state";
export const costTargetKey = (
  source: "supplier" | "category",
  sourceId: number,
  fiscalMonthId: number
) => `${source}:${sourceId}:${fiscalMonthId}`;
function targetProjection(
  target: {
    businessId: number;
    fiscalMonthId: number;
    key: string;
    source: "supplier" | "category";
    sourceId: number;
    legacyId: number | null;
    name: string;
    active: boolean;
    group: ReturnType<typeof categoryGroup>;
    amountSatang: string;
  },
  state: CostTargetState | null
) {
  const amountSatang = BigInt(target.amountSatang),
    projectionHash = accountingDigest(target);
  const hash = accountingDigest({
    projectionHash,
    stateVersion: state?.version ?? 0,
    allocatedSatang: state?.allocatedSatang ?? 0n,
  });
  return {
    target,
    amountSatang,
    projectionHash,
    hash,
    state,
    diverged:
      !!state &&
      (state.projectionHash !== projectionHash ||
        state.totalSatang !== amountSatang),
  };
}
export async function readReviewCostTarget(
  db: DB,
  businessId: number,
  fiscalMonthId: number,
  source: "supplier" | "category",
  sourceId: number
) {
  let name: string,
    active: boolean,
    group: ReturnType<typeof categoryGroup>,
    legacyId: number | null,
    value: number;
  if (source === "supplier") {
    const [supplier, purchase, categories] = await Promise.all([
      db.supplier.findFirst({ where: { businessId, id: sourceId } }),
      db.supplierPurchase.findFirst({
        where: { businessId, fiscalMonthId, supplierId: sourceId },
      }),
      db.fixedCostCategory.findMany({
        where: { businessId, icon: { startsWith: SUPPLIER_GROUP_MARKER } },
        take: 5001,
      }),
    ]);
    if (!supplier || categories.length > 5000) throw Error("review.errTarget");
    name = purchase?.nameOverride ?? supplier.name;
    active = supplier.active;
    group = supplierGroup(supplier, supplierGroups(categories));
    legacyId = purchase?.id ?? null;
    value = purchase?.amount ?? 0;
  } else {
    const [category, cost] = await Promise.all([
      db.fixedCostCategory.findFirst({ where: { businessId, id: sourceId } }),
      db.fixedCost.findFirst({
        where: { businessId, fiscalMonthId, categoryId: sourceId },
      }),
    ]);
    if (
      !category ||
      isPayrollExtraCategory(category.icon) ||
      category.icon?.startsWith(SUPPLIER_GROUP_MARKER)
    )
      throw Error("review.errTarget");
    name = category.name;
    active = category.active;
    group = categoryGroup(category);
    legacyId = cost?.id ?? null;
    value = cost?.amount ?? 0;
  }
  const amountSatang = reviewLegacySatang(value),
    key = costTargetKey(source, sourceId, fiscalMonthId);
  const target = {
    businessId,
    fiscalMonthId,
    key,
    source,
    sourceId,
    legacyId,
    name,
    active,
    group,
    amountSatang: amountSatang.toString(),
  };
  const state = await db.costTargetState.findUnique({
    where: { businessId_key: { businessId, key } },
  });
  return targetProjection(target, state);
}
export async function reviewReceiptSummary(
  db: DB,
  businessId: number,
  id: string
) {
  const row = await db.receiptDraft.findUnique({
    where: { businessId_id: { businessId, id } },
  });
  if (!row) throw Error("review.errDocument");
  return { row, payload: decodeReceipt(row) };
}
export async function getReviewCostTargets(
  db: DB,
  businessId: number,
  fiscalMonthId: number
): Promise<ReviewCostTarget[]> {
  const [suppliers, categories, purchases, costs, states] = await Promise.all([
    db.supplier.findMany({
      where: { businessId },
      orderBy: { id: "asc" },
      take: 501,
    }),
    db.fixedCostCategory.findMany({
      where: { businessId },
      orderBy: { id: "asc" },
      take: 501,
    }),
    db.supplierPurchase.findMany({
      where: { businessId, fiscalMonthId },
      take: 501,
    }),
    db.fixedCost.findMany({ where: { businessId, fiscalMonthId }, take: 501 }),
    db.costTargetState.findMany({
      where: { businessId, fiscalMonthId },
      take: 1001,
    }),
  ]);
  if (
    suppliers.length > 500 ||
    categories.length > 500 ||
    purchases.length > 500 ||
    costs.length > 500 ||
    states.length > 1000
  )
    throw Error("review.errLimit");
  const overrides = supplierGroups(categories),
    stateMap = new Map(states.map((s) => [s.key, s])),
    purchaseMap = new Map(purchases.map((p) => [p.supplierId, p])),
    costMap = new Map(costs.map((c) => [c.categoryId, c]));
  const initial = [
    ...suppliers.map((s) => {
      const p = purchaseMap.get(s.id);
      return {
        source: "supplier" as const,
        sourceId: s.id,
        name: p?.nameOverride ?? s.name,
        active: s.active,
        group: supplierGroup(s, overrides),
        amountSatang: reviewLegacySatang(p?.amount ?? 0).toString(),
        legacyId: p?.id ?? null,
      };
    }),
    ...categories
      .filter(
        (c) =>
          !isPayrollExtraCategory(c.icon) &&
          !c.icon?.startsWith(SUPPLIER_GROUP_MARKER)
      )
      .map((c) => {
        const row = costMap.get(c.id);
        return {
          source: "category" as const,
          sourceId: c.id,
          name: c.name,
          active: c.active,
          group: categoryGroup(c),
          amountSatang: reviewLegacySatang(row?.amount ?? 0).toString(),
          legacyId: row?.id ?? null,
        };
      }),
  ];
  return initial.map((t) => {
    const key = costTargetKey(t.source, t.sourceId, fiscalMonthId),
      p = targetProjection(
        { ...t, businessId, fiscalMonthId, key },
        stateMap.get(key) ?? null
      );
    return {
      source: t.source,
      sourceId: t.sourceId,
      name: t.name,
      active: t.active,
      group: t.group,
      amountSatang: t.amountSatang,
      allocatedSatang: (p.state?.allocatedSatang ?? 0n).toString(),
      hash: p.hash,
      version: p.state?.version ?? 0,
      diverged: p.diverged,
    };
  });
}
export async function getReviewReceiptDetail(
  db: DB,
  businessId: number,
  id: string
): Promise<ReviewReceiptDetail> {
  const { row, payload } = await reviewReceiptSummary(db, businessId, id),
    source = receiptSourceSchema.parse(row.source);
  const month = payload.documentDate
    ? await db.fiscalMonth.findFirst({
        where: {
          calendarYear: Number(payload.documentDate.slice(0, 4)),
          calendarMonth: Number(payload.documentDate.slice(5, 7)),
        },
        select: { id: true },
      })
    : null;
  const file = row.fileId
    ? await db.driveFile.findFirst({
        where: { businessId, id: row.fileId },
        select: { id: true },
      })
    : null;
  const recognitions = await db.expenseRecognition.findMany({
    where: { businessId, receiptId: id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 51,
  });
  if (recognitions.length > 50) throw Error("review.errLimit");
  return {
    id,
    businessId,
    version: row.version,
    status: row.status,
    fileId: row.fileId,
    sourceHash: row.sourceHash,
    payloadHash: row.payloadHash,
    payload,
    original: {
      name: source.name,
      url: source.webViewLink,
      text: source.ocrText,
      available: !!file,
    },
    fiscalMonthId: month?.id ?? null,
    targets: month ? await getReviewCostTargets(db, businessId, month.id) : [],
    recognitions: recognitions.map((r) => ({
      id: r.id,
      version: r.version,
      status: r.status,
      mode: r.mode,
      amountSatang: r.amountSatang.toString(),
      createdAt: r.createdAt.toISOString(),
      outcome: r.outcome,
    })),
  };
}
async function recentGroups(
  db: DB,
  businessId: number
): Promise<ReviewGroup[]> {
  const rows = await db.evidenceMatchGroup.findMany({
    where: { businessId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 20,
    include: {
      banks: { include: { bankTransaction: true } },
      documents: {
        include: {
          receipt: {
            select: { payloadHash: true, fileId: true, status: true },
          },
        },
      },
    },
  });
  return rows.map((row) => {
    let stale = false,
      totals = { cash: 0n, invoice: 0n, proof: 0n, adjustment: 0n },
      bankCount = 0,
      documentCount = 0;
    try {
      const data = evidenceGroupSchema.parse({
        ...(row.snapshot as object),
        expectedHash: row.payloadHash,
      });
      const { expectedHash, ...snapshot } = data;
      if (expectedHash !== evidenceGroupPayloadHash(snapshot))
        throw Error("review.errStored");
      totals = evidenceGroupTotals(data);
      bankCount = data.banks.length;
      documentCount = data.documents.length;
      stale =
        row.banks.length !== bankCount ||
        row.documents.length !== documentCount ||
        row.banks.some(
          (b) => bankReviewFacts(b.bankTransaction).hash !== b.bankHash
        ) ||
        row.documents.some(
          (d) =>
            d.receipt.payloadHash !== d.receiptHash ||
            !d.receipt.fileId ||
            !["READY", "POSTED"].includes(d.receipt.status)
        );
    } catch {
      stale = true;
    }
    return {
      id: row.id,
      version: row.version,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      cashSatang: totals.cash.toString(),
      invoiceSatang: totals.invoice.toString(),
      proofSatang: totals.proof.toString(),
      bankCount,
      documentCount,
      stale,
    };
  });
}
export async function getReviewWorkspace(
  db: DB,
  businessId: number,
  fiscalMonthId: number,
  page = 1,
  accountId?: number
): Promise<ReviewWorkspace> {
  const empty: ReviewWorkspace = {
    available: false,
    businessId,
    fiscalMonthId,
    page,
    hasMoreBanks: false,
    hasMoreFiles: false,
    invalidBankCount: 0,
    banks: [],
    documents: [],
    groups: [],
    files: [],
  };
  if ((await accountingReviewSchemaState(db)) !== "AVAILABLE") return empty;
  const [banks, files] = await Promise.all([
    db.bankTransaction.findMany({
      where: { businessId, fiscalMonthId, ...(accountId ? { accountId } : {}) },
      include: { account: { select: { name: true } } },
      orderBy: [{ date: "asc" }, { id: "asc" }],
      skip: (page - 1) * 50,
      take: 51,
    }),
    db.driveFile.findMany({
      where: { businessId, fiscalMonthId, kind: { in: ["SLIP", "BILL"] } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * 50,
      take: 51,
    }),
  ]);
  const bankPage = banks.slice(0, 50),
    filePage = files.slice(0, 50),
    bankIds = bankPage.map((b) => b.id),
    fileIds = filePage.map((f) => f.id);
  const [drafts, reviews, bankUse, groups] = await Promise.all([
    db.receiptDraft.findMany({
      where: { businessId, fileId: { in: fileIds } },
      take: 51,
    }),
    db.bankMovementReview.findMany({
      where: { businessId, bankTransactionId: { in: bankIds } },
      take: 51,
    }),
    db.evidenceBankAllocation.groupBy({
      by: ["bankTransactionId"],
      where: {
        businessId,
        bankTransactionId: { in: bankIds },
        group: { status: "CONFIRMED" },
      },
      _sum: { amountSatang: true },
    }),
    recentGroups(db, businessId),
  ]);
  const documentUse = await db.evidenceDocumentAllocation.groupBy({
    by: ["receiptId"],
    where: {
      businessId,
      receiptId: { in: drafts.map((r) => r.id) },
      group: { status: "CONFIRMED" },
    },
    _sum: { amountSatang: true },
  });
  const reviewMap = new Map(reviews.map((r) => [r.bankTransactionId, r])),
    bankUseMap = new Map(
      bankUse.map((r) => [r.bankTransactionId, r._sum.amountSatang ?? 0n])
    ),
    docUseMap = new Map(
      documentUse.map((r) => [r.receiptId, r._sum.amountSatang ?? 0n])
    ),
    fileMap = new Map(filePage.map((f) => [f.id, f]));
  const validBanks: ReviewBank[] = [];
  let invalidBankCount = 0;
  for (const row of bankPage) {
    try {
      const facts = bankReviewFacts(row),
        review = reviewMap.get(row.id);
      validBanks.push({
        id: row.id,
        date: row.date.toISOString(),
        description: row.description,
        accountName: row.account.name,
        hash: facts.hash,
        direction: facts.direction,
        amountSatang: facts.amount.toString(),
        remainingSatang: (
          facts.amount - (bankUseMap.get(row.id) ?? 0n)
        ).toString(),
        review: review
          ? {
              kind: movementKindSchema.parse(review.kind),
              remark: review.remark,
              version: review.version,
              stale: review.bankHash !== facts.hash,
            }
          : null,
      });
    } catch {
      invalidBankCount++;
    }
  }
  return {
    ...empty,
    available: true,
    hasMoreBanks: banks.length > 50,
    hasMoreFiles: files.length > 50,
    groups,
    invalidBankCount,
    banks: validBanks,
    documents: drafts.map((row) => {
      const p = decodeReceipt(row),
        file = row.fileId ? fileMap.get(row.fileId) : null;
      return {
        id: row.id,
        fileId: row.fileId,
        name: file?.name ?? receiptSourceSchema.parse(row.source).name,
        date: p.documentDate,
        kind: p.kind,
        provider: p.provider,
        merchant: p.merchant,
        amountSatang: p.grossSatang,
        remainingSatang:
          p.grossSatang !== null
            ? (BigInt(p.grossSatang) - (docUseMap.get(row.id) ?? 0n)).toString()
            : null,
        payloadHash: row.payloadHash,
        version: row.version,
        status: row.status,
        originalAvailable: !!file,
        problems: receiptReviewProblems(p),
      };
    }),
    files: filePage.map((f) => ({
      id: f.id,
      name: f.name,
      url: f.webViewLink,
      receiptId: drafts.find((d) => d.fileId === f.id)?.id ?? null,
      hasOcr: !!readEvidenceOcr(f.note),
    })),
  };
}
