import "server-only";
import type {
  Prisma,
  FoodstoryConnection,
  FoodstorySyncRun,
} from "@prisma/client";
import { accountingDigest } from "@/lib/accounting-wire";
import {
  reviewFoodstorySchema,
  foodstoryOutcomeSchema,
  type FoodstoryConnectionSummary,
  type FoodstoryRunSummary,
  type FoodstorySettings,
  type FoodstoryPreview,
} from "@/lib/foodstory-contract";
import {
  readFoodstoryProfiles,
  foodstoryProfileFingerprint,
  foodstorySyncEnabled,
  type FoodstoryProfile,
} from "@/lib/foodstory-source";
import {
  decodeFoodstoryRun,
  decodeHistoricalFoodstoryRun,
  readFoodstoryPlan,
} from "@/lib/foodstory-service";
import { foodstoryPosHash } from "@/lib/foodstory-ledger";
type DB = Prisma.TransactionClient;
const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
const metadata = {
  businessId: true,
  id: true,
  connectionId: true,
  kind: true,
  status: true,
  version: true,
  postingDate: true,
  reportDate: true,
  payloadHash: true,
  rowsTotal: true,
  rowsInserted: true,
  rowsUpdated: true,
  rowsUnchanged: true,
  rowsSkipped: true,
  rowsReview: true,
  errorCode: true,
  createdAt: true,
  finishedAt: true,
} satisfies Prisma.FoodstorySyncRunSelect;
export function foodstoryRunSummary(
  row: Pick<FoodstorySyncRun, keyof typeof metadata>
): FoodstoryRunSummary {
  return {
    id: row.id,
    connectionId: row.connectionId,
    kind: row.kind,
    status: row.status,
    version: row.version,
    postingDate: row.postingDate,
    reportDate: row.reportDate,
    payloadHash: row.payloadHash,
    rowsTotal: row.rowsTotal,
    rowsInserted: row.rowsInserted,
    rowsUpdated: row.rowsUpdated,
    rowsUnchanged: row.rowsUnchanged,
    rowsSkipped: row.rowsSkipped,
    rowsReview: row.rowsReview,
    errorCode: row.errorCode,
    createdAt: new Date(row.createdAt).toISOString(),
    finishedAt: iso(row.finishedAt),
  };
}
function registry(env: Record<string, string | undefined>) {
  try {
    return { profiles: readFoodstoryProfiles(env), error: false };
  } catch {
    return { profiles: [] as FoodstoryProfile[], error: true };
  }
}
export function foodstoryConnectionSummary(
  row: FoodstoryConnection,
  profiles: FoodstoryProfile[],
  now = new Date()
): FoodstoryConnectionSummary {
  if (!["PENDING", "ACTIVE", "PAUSED"].includes(row.status))
    throw Error("foodstory.errPayload");
  const profile = profiles.find(
      (p) => p.businessId === row.businessId && p.id === row.profileId
    ),
    available = Boolean(
      profile && foodstoryProfileFingerprint(profile) === row.profileFingerprint
    );
  const config =
    row.config && typeof row.config === "object" && !Array.isArray(row.config)
      ? row.config
      : {};
  return {
    id: row.id,
    branchRef: row.branchRef,
    branchName:
      typeof config.branchName === "string" ? config.branchName : null,
    status: row.status as FoodstoryConnectionSummary["status"],
    version: row.version,
    effectiveFrom: row.effectiveFrom,
    verifiedRunId: row.verifiedRunId,
    verifiedAt: iso(row.verifiedAt),
    lastReceivedAt: iso(row.lastReceivedAt),
    lastBookedAt: iso(row.lastBookedAt),
    lastReportDate: row.lastReportDate,
    lastErrorCode: available
      ? row.lastErrorCode
      : "foodstory.errConfigurationChanged",
    busy: Boolean(row.leaseUntil && row.leaseUntil > now),
    profileAvailable: available,
    activationApproved: Boolean(profile?.activationApproved),
  };
}
/** Guard the current user/business before calling. Metadata lists never load saved invoice payloads. */
export async function getFoodstorySettings(
  tx: DB,
  businessId: number,
  env: Record<string, string | undefined>,
  now = new Date()
): Promise<FoodstorySettings> {
  const source = registry(env);
  const [connections, runs] = await Promise.all([
    tx.foodstoryConnection.findMany({
      where: { businessId },
      orderBy: { createdAt: "asc" },
      take: 101,
    }),
    tx.foodstorySyncRun.findMany({
      where: { businessId },
      select: metadata,
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
  ]);
  if (connections.length > 100) throw Error("foodstory.errLimit");
  return {
    available: true,
    enabled: foodstorySyncEnabled(env) && !source.error,
    configurationError: source.error,
    profiles: source.profiles
      .filter((p) => p.businessId === businessId)
      .map((p) => ({
        id: p.id,
        branchRef: p.branchRef,
        connected: connections.some((c) => c.profileId === p.id),
      })),
    connections: connections.map((c) =>
      foodstoryConnectionSummary(c, source.profiles, now)
    ),
    runs: runs.map(foodstoryRunSummary),
  };
}
export async function getFoodstoryPreview(
  tx: DB,
  businessId: number,
  runId: string,
  page: number,
  env: Record<string, string | undefined>
): Promise<FoodstoryPreview> {
  if (!Number.isInteger(page) || page < 1 || page > 2500)
    throw Error("foodstory.errInput");
  const run = await tx.foodstorySyncRun.findUnique({
    where: { businessId_id: { businessId, id: runId } },
  });
  if (
    !run ||
    !run.payload ||
    !["PREVIEW", "REVIEW", "COMMITTED"].includes(run.status)
  )
    throw Error("foodstory.errReview");
  const connection = await tx.foodstoryConnection.findUnique({
    where: { businessId_id: { businessId, id: run.connectionId } },
  });
  const profiles = registry(env).profiles,
    profile = connection
      ? profiles.find(
          (p) => p.businessId === businessId && p.id === connection.profileId
        )
      : null;
  if (!connection) throw Error("foodstory.errConnection");
  if (run.status === "COMMITTED") {
    const payload = decodeHistoricalFoodstoryRun(run, connection),
      outcome = foodstoryOutcomeSchema.parse(run.outcome),
      bills = new Map(payload.bills.map((b) => [b.externalKey, b])),
      seen = new Set<string>();
    if (
      outcome.rows.length !== run.rowsTotal ||
      accountingDigest(outcome) !== run.outcomeHash
    )
      throw Error("foodstory.errPayload");
    for (const row of outcome.rows) {
      const bill = bills.get(row.externalKey);
      if (
        !bill ||
        bill.payloadHash !== row.sourcePayloadHash ||
        seen.has(row.externalKey) ||
        (row.operation === "SKIP"
          ? row.netSatang !== null || row.reason === null
          : row.netSatang === null ||
            row.posBillId === null ||
            row.reason !== null)
      )
        throw Error("foodstory.errPayload");
      seen.add(row.externalKey);
    }
    const counts = {
      INSERT: run.rowsInserted,
      UPDATE: run.rowsUpdated,
      SKIP: run.rowsSkipped,
    };
    for (const [op, n] of Object.entries(counts))
      if (outcome.rows.filter((r) => r.operation === op).length !== n)
        throw Error("foodstory.errPayload");
    if (
      outcome.rows.filter(
        (r) => r.operation === "CLAIM" || r.operation === "UNCHANGED"
      ).length !== run.rowsUnchanged
    )
      throw Error("foodstory.errPayload");
    const decisions = reviewFoodstorySchema.shape.decisions.parse(
        run.decisions ?? []
      ),
      pageSize = 20;
    return {
      connection: foodstoryConnectionSummary(connection, profiles),
      run: foodstoryRunSummary(run),
      totalRows: outcome.rows.length,
      page,
      pageSize,
      decisions,
      decisionsHash: accountingDigest(decisions),
      rows: outcome.rows
        .slice((page - 1) * pageSize, page * pageSize)
        .map((r) => {
          const bill = bills.get(r.externalKey)!;
          return {
            ...r,
            invoiceId: bill.invoiceId,
            receiptNumber: bill.receiptNumber,
            businessDate: bill.issued.businessDate,
            expectedProjectionHash: null,
            overlapFingerprint: accountingDigest([]),
            candidates: [],
            candidatesTotal: 0,
          };
        }),
    };
  }
  if (!profile) throw Error("foodstory.errConfigurationChanged");
  const payload = decodeFoodstoryRun(run, profile),
    decisions = reviewFoodstorySchema.shape.decisions.parse(
      run.decisions ?? []
    ),
    plan = await readFoodstoryPlan(tx, connection, payload, decisions),
    existing = new Map(plan.existing.map((r) => [r.id, r])),
    pageSize = 20;
  return {
    connection: foodstoryConnectionSummary(connection, profiles),
    run: {
      ...foodstoryRunSummary(run),
      errorCode: plan.sourceProblem ?? run.errorCode,
    },
    totalRows: plan.rows.length,
    page,
    pageSize,
    decisions,
    decisionsHash: accountingDigest(decisions),
    rows: plan.rows.slice((page - 1) * pageSize, page * pageSize).map((r) => ({
      externalKey: r.bill.externalKey,
      sourcePayloadHash: r.bill.payloadHash,
      invoiceId: r.bill.invoiceId,
      receiptNumber: r.bill.receiptNumber,
      businessDate: r.bill.issued.businessDate,
      netSatang: r.bill.revenueSatang,
      recordedNetSatang:
        r.posBillId && existing.has(r.posBillId)
          ? String(Math.round(existing.get(r.posBillId)!.netAmount * 100))
          : null,
      operation: r.operation,
      reason: r.reason,
      posBillId: r.posBillId,
      expectedProjectionHash:
        r.posBillId && existing.has(r.posBillId)
          ? foodstoryPosHash(existing.get(r.posBillId)!)
          : null,
      overlapFingerprint: r.overlapFingerprint,
      candidates: r.candidates.slice(0, 20).map((c) => {
        const actual = existing.get(c.id)!;
        return {
          ...c,
          netSatang: String(Math.round(actual.netAmount * 100)),
          businessDate: actual.businessDate,
        };
      }),
      candidatesTotal: r.candidates.length,
    })),
  };
}
export async function findFoodstoryCandidate(
  tx: DB,
  businessId: number,
  runId: string,
  externalKey: string,
  posBillId: string,
  env: Record<string, string | undefined>
) {
  const run = await tx.foodstorySyncRun.findUnique({
    where: { businessId_id: { businessId, id: runId } },
  });
  if (!run || !["PREVIEW", "REVIEW"].includes(run.status))
    throw Error("foodstory.errReview");
  const connection = await tx.foodstoryConnection.findUnique({
      where: { businessId_id: { businessId, id: run.connectionId } },
    }),
    profiles = readFoodstoryProfiles(env),
    profile = connection
      ? profiles.find(
          (p) => p.businessId === businessId && p.id === connection.profileId
        )
      : null;
  if (!connection || !profile) throw Error("foodstory.errConfigurationChanged");
  const payload = decodeFoodstoryRun(run, profile),
    plan = await readFoodstoryPlan(
      tx,
      connection,
      payload,
      reviewFoodstorySchema.shape.decisions.parse(run.decisions ?? [])
    ),
    row = plan.rows.find((r) => r.bill.externalKey === externalKey),
    candidate = row?.candidates.find((c) => c.id === posBillId),
    actual = candidate
      ? plan.existing.find((r) => r.id === candidate.id)
      : null;
  if (!candidate || !actual) throw Error("foodstory.errCandidate");
  return {
    ...candidate,
    netSatang: String(Math.round(actual.netAmount * 100)),
    businessDate: actual.businessDate,
  };
}
