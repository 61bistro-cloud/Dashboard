import "server-only";
import { randomUUID } from "node:crypto";
import type { Prisma, Role } from "@prisma/client";
import type { z } from "zod";
import { bankDate } from "@/lib/revenue";
import { isSystemAdmin } from "@/lib/system-admin-policy";
import {
  saveFinancialPlanSchema,
  saveCashReviewSchema,
  planContribution,
  planWire,
  toFinancialWire,
  calculateUsableCash,
} from "@/lib/financial-health";
import {
  planPayloadHash,
  cashPayloadHash,
  decodeFinancialPlan,
  decodeCashReview,
} from "@/lib/financial-version";
import { getCashReviewInputs } from "@/lib/financial-data";

type Transaction = Prisma.TransactionClient;
type PlanSave = z.output<typeof saveFinancialPlanSchema>;
type CashSave = z.output<typeof saveCashReviewSchema>;

/** Call inside the guarded serializable transaction holding this Business row lock. */
async function financialActor(
  tx: Transaction,
  businessId: number,
  actorId: string,
  roles: Role[]
) {
  if (!Number.isSafeInteger(businessId) || businessId <= 0 || !actorId)
    throw Error("finance.errAccess");
  const actor = await tx.user.findUnique({
    where: { id: actorId },
    select: { id: true, email: true, role: true },
  });
  if (!actor || !roles.includes(actor.role)) throw Error("finance.errAccess");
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
  if (!business) throw Error("finance.errAccess");
  return actor;
}

async function assertPlanPeriodOpen(
  tx: Transaction,
  businessId: number,
  effectiveFrom: string
) {
  const year = Number(effectiveFrom.slice(0, 4)),
    month = Number(effectiveFrom.slice(5, 7));
  const months = await tx.fiscalMonth.findMany({
    where: {
      OR: [
        { calendarYear: { gt: year } },
        { calendarYear: year, calendarMonth: { gte: month } },
      ],
    },
    select: { id: true, calendarYear: true, calendarMonth: true },
  });
  if (
    months.filter((m) => m.calendarYear === year && m.calendarMonth === month)
      .length !== 1
  )
    throw Error("finance.errMonth");
  const next = await tx.financialPlanVersion.findFirst({
    where: { businessId, effectiveFrom: { gt: effectiveFrom } },
    orderBy: { effectiveFrom: "asc" },
    select: { effectiveFrom: true },
  });
  const affected = months
    .filter(
      (m) =>
        !next ||
        `${m.calendarYear}-${String(m.calendarMonth).padStart(2, "0")}-01` <
          next.effectiveFrom
    )
    .map((m) => m.id);
  if (
    await tx.monthlyClosing.findFirst({
      where: {
        businessId,
        fiscalMonthId: { in: affected },
        status: { not: "OPEN" },
      },
      select: { id: true },
    })
  )
    throw Error("finance.errClosed");
}

export async function publishFinancialPlan(
  tx: Transaction,
  data: PlanSave,
  actorId: string,
  now = new Date()
) {
  const actor = await financialActor(tx, data.businessId, actorId, [
    "OWNER",
    "ACCOUNTANT",
  ]);
  const hash = planPayloadHash(
    data.businessId,
    data.effectiveFrom,
    data.config
  );
  const existing = await tx.financialPlanVersion.findUnique({
    where: {
      businessId_requestKey: {
        businessId: data.businessId,
        requestKey: data.requestKey,
      },
    },
  });
  if (existing) {
    decodeFinancialPlan(existing);
    if (existing.payloadHash !== hash) throw Error("finance.errRequest");
    return {
      id: existing.id,
      version: existing.version,
      effectiveFrom: existing.effectiveFrom,
    };
  }
  const latest = await tx.financialPlanVersion.findFirst({
    where: { businessId: data.businessId },
    orderBy: { version: "desc" },
    select: { version: true },
  });
  if ((latest?.version ?? 0) !== data.expectedVersion)
    throw Error("finance.errStale");
  // Changing an already-started month requires an explicit owner decision.
  if (data.effectiveFrom < bankDate(now)) {
    if (actor.role !== "OWNER") throw Error("finance.errOwner");
    if (!data.allowHistorical) throw Error("finance.errHistorical");
  }
  await assertPlanPeriodOpen(tx, data.businessId, data.effectiveFrom);
  const c = planContribution(data.config),
    id = randomUUID(),
    version = (latest?.version ?? 0) + 1;
  await tx.financialPlanVersion.create({
    data: {
      businessId: data.businessId,
      id,
      version,
      effectiveFrom: data.effectiveFrom,
      businessType: data.config.businessType,
      mode: data.config.mode,
      fixedSatang: c.fixed,
      contributionNumerator: c.numerator,
      contributionDenominator: c.denominator,
      profitGoalSatang: data.config.profitGoal,
      config: planWire(data.config) as Prisma.InputJsonValue,
      requestKey: data.requestKey,
      payloadHash: hash,
      createdById: actor.id,
      createdAt: now,
    },
  });
  await tx.financialAudit.create({
    data: {
      businessId: data.businessId,
      id: randomUUID(),
      action: "PLAN_CREATE",
      targetId: id,
      planVersionId: id,
      version,
      payloadHash: hash,
      actorId: actor.id,
      createdAt: now,
    },
  });
  return { id, version, effectiveFrom: data.effectiveFrom };
}

export async function confirmCashPosition(
  tx: Transaction,
  data: CashSave,
  actorId: string,
  now = new Date()
) {
  const actor = await financialActor(tx, data.businessId, actorId, ["OWNER"]);
  if (data.asOfDate > bankDate(now)) throw Error("finance.errDate");
  const month = await tx.fiscalMonth.findUnique({
    where: { id: data.fiscalMonthId },
    select: { calendarYear: true, calendarMonth: true },
  });
  if (
    !month ||
    !data.asOfDate.startsWith(
      `${month.calendarYear}-${String(month.calendarMonth).padStart(2, "0")}-`
    )
  )
    throw Error("finance.errMonth");
  const existing = await tx.cashPositionReview.findUnique({
    where: {
      businessId_requestKey: {
        businessId: data.businessId,
        requestKey: data.requestKey,
      },
    },
  });
  if (existing) {
    const old = decodeCashReview(existing);
    if (
      existing.payloadHash !==
      cashPayloadHash(
        data.businessId,
        data.asOfDate,
        data.inputFingerprint,
        data.config,
        old.accountSnapshot
      )
    )
      throw Error("finance.errRequest");
    return {
      id: existing.id,
      version: existing.version,
      asOfDate: existing.asOfDate,
    };
  }
  const latest = await tx.cashPositionReview.findFirst({
    where: { businessId: data.businessId },
    orderBy: { version: "desc" },
    select: { version: true },
  });
  if ((latest?.version ?? 0) !== data.expectedVersion)
    throw Error("finance.errStale");
  const inputs = await getCashReviewInputs(
    data.businessId,
    data.asOfDate,
    tx,
    now
  );
  if (inputs.monthId !== data.fiscalMonthId) throw Error("finance.errMonth");
  if (inputs.fingerprint !== data.inputFingerprint)
    throw Error("finance.errStale");
  const amount = calculateUsableCash(data.config, inputs.accounts);
  const hash = cashPayloadHash(
    data.businessId,
    data.asOfDate,
    inputs.fingerprint,
    data.config,
    inputs.accountSnapshot
  );
  const id = randomUUID(),
    version = (latest?.version ?? 0) + 1;
  await tx.cashPositionReview.create({
    data: {
      businessId: data.businessId,
      id,
      version,
      asOfDate: data.asOfDate,
      inputFingerprint: inputs.fingerprint,
      assetsSatang: amount.assets,
      liabilitiesSatang: amount.liabilities,
      taxReserveSatang: amount.taxReserve,
      workingBufferSatang: amount.workingBuffer,
      withdrawableSatang: amount.withdrawable,
      shortfallSatang: amount.shortfall,
      config: toFinancialWire(data.config) as Prisma.InputJsonValue,
      accountSnapshot: inputs.accountSnapshot,
      requestKey: data.requestKey,
      payloadHash: hash,
      createdById: actor.id,
      createdAt: now,
    },
  });
  await tx.financialAudit.create({
    data: {
      businessId: data.businessId,
      id: randomUUID(),
      action: "CASH_REVIEW_CREATE",
      targetId: id,
      cashReviewId: id,
      version,
      payloadHash: hash,
      actorId: actor.id,
      createdAt: now,
    },
  });
  return { id, version, asOfDate: data.asOfDate };
}
