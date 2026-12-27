import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  Prisma,
  FoodstoryConnection,
  FoodstorySyncRun,
  PosBill,
} from "@prisma/client";
import { isSystemAdmin } from "@/lib/system-admin-policy";
import { bankDate, revenueSource } from "@/lib/revenue";
import { getRevenueRules } from "@/lib/revenue-data";
import { assertRevenueOpen } from "@/lib/revenue-service";
import { accountingDigest, accountingWire } from "@/lib/accounting-wire";
import {
  createFoodstorySchema,
  startFoodstorySchema,
  activateFoodstorySchema,
  pauseFoodstorySchema,
  reviewFoodstorySchema,
  foodstoryOutcomeSchema,
} from "@/lib/foodstory-contract";
import {
  foodstoryProfileForBusiness,
  foodstoryProfileFingerprint,
  foodstorySyncEnabled,
  type FoodstoryProfile,
} from "@/lib/foodstory-source";
import {
  decodeFoodstoryPayload,
  planFoodstoryImport,
  foodstoryPosSnapshot,
  foodstoryPosHash,
  foodstorySourcePatch,
  type FoodstoryPayload,
  type FoodstoryPlanRow,
  type FoodstoryReview,
} from "@/lib/foodstory-ledger";

type DB = Prisma.TransactionClient;
const fail = (code: string): never => {
  throw Error("foodstory." + code);
};
const json = (value: unknown) => accountingWire(value) as Prisma.InputJsonValue;
const configSchema = z
  .object({
    schemaVersion: z.literal(1),
    formatVersion: z.union([z.literal(1), z.literal(2)]),
    ownershipConfirmed: z.boolean(),
    branchName: z.string().max(4000).nullable(),
  })
  .strict();
/** Every mutation is called inside the serializable Business-row lock and rechecks the actor. */
export async function assertFoodstoryOwner(
  tx: DB,
  businessId: number,
  actorId: string
) {
  if (!Number.isSafeInteger(businessId) || businessId < 1 || !actorId)
    return fail("errAccess");
  const actor = await tx.user.findUnique({
    where: { id: actorId },
    select: { id: true, email: true, role: true },
  });
  if (!actor || actor.role !== "OWNER") return fail("errAccess");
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
  if (!business) return fail("errAccess");
  return actor;
}
function decodedConnection(
  row: FoodstoryConnection,
  profile: FoodstoryProfile
) {
  const parsed = configSchema.safeParse(row.config);
  if (
    !parsed.success ||
    !["PENDING", "ACTIVE", "PAUSED"].includes(row.status) ||
    row.businessId !== profile.businessId ||
    row.profileId !== profile.id ||
    row.sourceAccountId !== profile.sourceAccountId ||
    row.branchRef !== profile.branchRef ||
    row.profileFingerprint !== foodstoryProfileFingerprint(profile) ||
    !Number.isSafeInteger(row.version) ||
    row.version < 1
  )
    return fail("errConfigurationChanged");
  if (
    row.status === "ACTIVE" &&
    (!parsed.data.ownershipConfirmed ||
      !row.verifiedRunId ||
      !row.verifiedAt ||
      !row.activatedById ||
      !row.activatedAt)
  )
    return fail("errPayload");
  return parsed.data;
}
async function selectedConnection(
  tx: DB,
  businessId: number,
  connectionId: string,
  profiles: FoodstoryProfile[]
) {
  const row = await tx.foodstoryConnection.findUnique({
    where: { businessId_id: { businessId, id: connectionId } },
  });
  if (!row) return fail("errConnection");
  const profile = foodstoryProfileForBusiness(
    profiles,
    businessId,
    row.profileId
  );
  if (!profile) return fail("errConfigurationChanged");
  return { row, profile, config: decodedConnection(row, profile) };
}
async function audit(
  tx: DB,
  businessId: number,
  connectionId: string,
  actorId: string,
  action: string,
  details: Record<string, unknown>,
  now: Date,
  runId: string | null = null,
  invoiceLinkId: string | null = null
) {
  await tx.foodstoryAudit.create({
    data: {
      businessId,
      id: randomUUID(),
      connectionId,
      runId,
      invoiceLinkId,
      actorId,
      action,
      details: json(details),
      payloadHash: accountingDigest(details),
      createdAt: now,
    },
  });
}
async function updateConnection(
  tx: DB,
  row: FoodstoryConnection,
  data: Prisma.FoodstoryConnectionUpdateManyMutationInput
) {
  const changed = await tx.foodstoryConnection.updateMany({
    where: { businessId: row.businessId, id: row.id, version: row.version },
    data: { ...data, version: { increment: 1 } },
  });
  if (changed.count !== 1) return fail("errStale");
}
const releaseLease = {
  leaseToken: null,
  leaseStartedAt: null,
  leaseUntil: null,
};
export async function createFoodstoryConnection(
  tx: DB,
  raw: z.output<typeof createFoodstorySchema>,
  actorId: string,
  profiles: FoodstoryProfile[],
  now = new Date()
) {
  const input = createFoodstorySchema.parse(raw);
  await assertFoodstoryOwner(tx, input.businessId, actorId);
  const profile = foodstoryProfileForBusiness(
    profiles,
    input.businessId,
    input.profileId
  );
  if (!profile) return fail("errConfiguration");
  const fingerprint = foodstoryProfileFingerprint(profile),
    payloadHash = accountingDigest({
      ...input,
      profileFingerprint: fingerprint,
    });
  const prior = await tx.foodstoryConnection.findUnique({
    where: {
      businessId_requestKey: {
        businessId: input.businessId,
        requestKey: input.requestKey,
      },
    },
  });
  if (prior) {
    decodedConnection(prior, profile);
    if (prior.payloadHash !== payloadHash) return fail("errRequest");
    return { id: prior.id, version: prior.version };
  }
  // Preparing a profile never imports historical sales or creates calendar metadata.
  await assertRevenueOpen(tx, input.businessId, input.effectiveFrom);
  if (
    await tx.foodstoryConnection.findFirst({
      where: { businessId: input.businessId, profileId: profile.id },
      select: { id: true },
    })
  )
    return fail("errExists");
  const id = randomUUID();
  await tx.foodstoryConnection.create({
    data: {
      businessId: input.businessId,
      id,
      profileId: profile.id,
      sourceAccountId: profile.sourceAccountId,
      branchRef: profile.branchRef,
      effectiveFrom: input.effectiveFrom,
      profileFingerprint: fingerprint,
      config: json({
        schemaVersion: 1,
        formatVersion: input.formatVersion,
        ownershipConfirmed: false,
        branchName: null,
      }),
      requestKey: input.requestKey,
      payloadHash,
      createdById: actorId,
      createdAt: now,
      updatedAt: now,
    },
  });
  await audit(
    tx,
    input.businessId,
    id,
    actorId,
    "CONNECTION_CREATED",
    {
      schemaVersion: 1,
      effectiveFrom: input.effectiveFrom,
      formatVersion: input.formatVersion,
      profileFingerprint: fingerprint,
    },
    now
  );
  return { id, version: 1 };
}
export type FoodstoryFetchJob = {
  businessId: number;
  connectionId: string;
  runId: string;
  leaseToken: string;
  actorId: string;
  profileId: string;
  profileFingerprint: string;
  postingDate: string;
  reportDate: string;
  formatVersion: 1 | 2;
  kind: "PROBE" | "SYNC" | "RETRY";
};
export async function beginFoodstoryRun(
  tx: DB,
  raw: z.output<typeof startFoodstorySchema>,
  actorId: string,
  profiles: FoodstoryProfile[],
  env: Record<string, string | undefined>,
  kind: FoodstoryFetchJob["kind"],
  now = new Date()
): Promise<{ job: FoodstoryFetchJob | null; runId: string; status: string }> {
  const input = startFoodstorySchema.parse(raw);
  await assertFoodstoryOwner(tx, input.businessId, actorId);
  if (!["PROBE", "SYNC", "RETRY"].includes(kind)) return fail("errInput");
  const { row, profile, config } = await selectedConnection(
    tx,
    input.businessId,
    input.connectionId,
    profiles
  );
  if (input.postingDate > bankDate(now)) return fail("errFuture");
  if (kind !== "PROBE" && !profile.activationApproved)
    return fail("errApproval");
  if (
    kind !== "PROBE" &&
    (!foodstorySyncEnabled(env) ||
      row.status !== "ACTIVE" ||
      row.activatedById !== actorId)
  )
    return fail("errDisabled");
  const prior = await tx.foodstorySyncRun.findUnique({
    where: {
      businessId_requestKey: {
        businessId: input.businessId,
        requestKey: input.requestKey,
      },
    },
  });
  if (prior) {
    if (
      prior.connectionId !== row.id ||
      prior.kind !== kind ||
      prior.postingDate !== input.postingDate ||
      prior.reportDate !== input.reportDate ||
      prior.profileFingerprint !== row.profileFingerprint
    )
      return fail("errRequest");
    // A retry of a finished request only reads its result. Expired requests need a fresh retry key.
    if (prior.status !== "FETCHING")
      return { job: null, runId: prior.id, status: prior.status };
    return fail("errBusy");
  }
  if (row.version !== input.expectedVersion) return fail("errStale");
  if (row.leaseUntil && row.leaseUntil > now) return fail("errBusy");
  if (row.leaseToken) {
    await tx.foodstorySyncRun.updateMany({
      where: {
        businessId: input.businessId,
        connectionId: row.id,
        leaseToken: row.leaseToken,
        status: "FETCHING",
      },
      data: {
        status: "CANCELLED",
        version: { increment: 1 },
        finishedAt: now,
        errorCode: "foodstory.errExpired",
      },
    });
  }
  const id = randomUUID(),
    leaseToken = randomUUID();
  await tx.foodstorySyncRun.create({
    data: {
      businessId: input.businessId,
      id,
      connectionId: row.id,
      kind,
      postingDate: input.postingDate,
      reportDate: input.reportDate,
      profileFingerprint: row.profileFingerprint,
      requestKey: input.requestKey,
      leaseToken,
      createdById: actorId,
      createdAt: now,
    },
  });
  await updateConnection(tx, row, {
    leaseToken,
    leaseStartedAt: now,
    leaseUntil: new Date(now.getTime() + 5 * 60000),
    lastErrorCode: null,
    updatedAt: now,
  });
  await audit(
    tx,
    input.businessId,
    row.id,
    actorId,
    kind === "PROBE" ? "PROBE_STARTED" : "RUN_STARTED",
    {
      schemaVersion: 1,
      postingDate: input.postingDate,
      reportDate: input.reportDate,
    },
    now,
    id
  );
  return {
    runId: id,
    status: "FETCHING",
    job: {
      businessId: input.businessId,
      connectionId: row.id,
      runId: id,
      leaseToken,
      actorId,
      profileId: profile.id,
      profileFingerprint: row.profileFingerprint,
      postingDate: input.postingDate,
      reportDate: input.reportDate,
      formatVersion: config.formatVersion,
      kind,
    },
  };
}
export function decodeHistoricalFoodstoryRun(
  run: FoodstorySyncRun,
  connection: Pick<
    FoodstoryConnection,
    "businessId" | "id" | "sourceAccountId" | "branchRef"
  >
) {
  const raw = run.payload as unknown as { scope?: { prefix?: unknown } };
  if (typeof raw?.scope?.prefix !== "string") return fail("errPayload");
  const payload = decodeFoodstoryPayload(run.payload, {
    businessId: connection.businessId,
    sourceAccountId: connection.sourceAccountId,
    branchRef: connection.branchRef,
    prefix: raw.scope.prefix,
  });
  if (
    run.businessId !== connection.businessId ||
    run.connectionId !== connection.id ||
    run.postingDate !== payload.postingDate ||
    run.reportDate !== payload.reportDate ||
    run.rowsTotal !== payload.bills.length ||
    run.payloadHash !==
      accountingDigest({
        connectionId: run.connectionId,
        profileFingerprint: run.profileFingerprint,
        payload,
      }) ||
    run.sourceFingerprint !== accountingDigest(payload.files)
  )
    return fail("errPayload");
  return payload;
}
function decodeRun(run: FoodstorySyncRun, profile: FoodstoryProfile) {
  if (run.profileFingerprint !== foodstoryProfileFingerprint(profile))
    return fail("errConfigurationChanged");
  const payload = decodeHistoricalFoodstoryRun(run, {
    businessId: profile.businessId,
    id: run.connectionId,
    sourceAccountId: profile.sourceAccountId,
    branchRef: profile.branchRef,
  });
  if (payload.scope.prefix !== profile.prefix)
    return fail("errConfigurationChanged");
  return payload;
}
export async function readFoodstoryPlan(
  tx: DB,
  connection: FoodstoryConnection,
  payload: FoodstoryPayload,
  decisions: FoodstoryReview[] = []
) {
  const dates = [...new Set(payload.bills.map((b) => b.issued.businessDate))],
    keys = payload.bills.map((b) => b.externalKey);
  const links = await tx.foodstoryInvoiceLink.findMany({
    where: {
      businessId: connection.businessId,
      OR: [
        { externalKey: { in: keys } },
        { posBill: { is: { businessDate: { in: dates } } } },
      ],
    },
    take: 50001,
  });
  const ids = links.flatMap((l) => (l.posBillId ? [l.posBillId] : []));
  const existing = await tx.posBill.findMany({
    where: {
      businessId: connection.businessId,
      OR: [{ businessDate: { in: dates } }, { id: { in: ids } }],
    },
    take: 50001,
  });
  if (links.length > 50000 || existing.length > 50000) return fail("errLimit");
  const previous = await tx.foodstorySyncRun.findFirst({
    where: {
      businessId: connection.businessId,
      connectionId: connection.id,
      reportDate: payload.reportDate,
      status: "COMMITTED",
    },
    orderBy: { finishedAt: "desc" },
  });
  let sourceProblem: string | null = null;
  if (previous) {
    const original = decodeHistoricalFoodstoryRun(previous, connection),
      outcome = foodstoryOutcomeSchema.parse(previous.outcome),
      supplied = new Set(payload.bills.map((b) => b.externalKey));
    if (
      accountingDigest(outcome) !== previous.outcomeHash ||
      outcome.rows.length !== original.bills.length
    )
      return fail("errPayload");
    if (
      outcome.rows.some(
        (r) => r.operation !== "SKIP" && !supplied.has(r.externalKey)
      )
    )
      sourceProblem = "foodstory.errSourceRemoved";
  }
  return {
    rows: planFoodstoryImport({
      payload,
      connectionId: connection.id,
      effectiveFrom: connection.effectiveFrom,
      existing,
      links,
      decisions,
    }),
    existing,
    sourceProblem,
  };
}
async function writeFoodstoryPlan(
  tx: DB,
  connection: FoodstoryConnection,
  run: FoodstorySyncRun,
  payload: FoodstoryPayload,
  rows: FoodstoryPlanRow[],
  existing: PosBill[],
  actorId: string,
  now: Date
) {
  if (rows.some((r) => r.operation === "REVIEW")) return fail("errReview");
  const revenueRules = await getRevenueRules(connection.businessId, tx),
    dates = new Set<string>();
  for (const r of rows)
    if (r.operation === "INSERT" || r.operation === "UPDATE") {
      dates.add(r.bill.issued.businessDate);
      if (r.link)
        dates.add(
          (r.link.sourceData as FoodstoryPayload["bills"][number]).issued
            .businessDate
        );
    }
  for (const date of dates) {
    await assertRevenueOpen(tx, connection.businessId, date);
    if (revenueSource(revenueRules, date) !== "POS") return fail("errSource");
  }
  const inserted = rows.filter((r) => r.operation === "INSERT").length,
    updated = rows.filter((r) => r.operation === "UPDATE").length,
    unchanged = rows.filter(
      (r) => r.operation === "UNCHANGED" || r.operation === "CLAIM"
    ).length,
    skipped = rows.filter((r) => r.operation === "SKIP").length;
  const batch =
    inserted + updated
      ? await tx.posImportBatch.create({
          data: {
            businessId: connection.businessId,
            fileName: `FoodStory · ${connection.branchRef} · ${payload.reportDate}`,
            rowsTotal: rows.length,
            rowsInserted: inserted,
            rowsUpdated: updated,
            rowsSkipped: unchanged + skipped,
            uploadedById: actorId,
            createdAt: now,
          },
        })
      : null;
  const actualById = new Map(existing.map((row) => [row.id, row]));
  const newRows = rows.filter((r) => r.operation === "INSERT");
  for (let offset = 0; offset < newRows.length; offset += 250) {
    const part = newRows.slice(offset, offset + 250),
      expected = new Set(part.map((r) => r.posBillId!));
    const created = await tx.posBill.createManyAndReturn({
      data: part.map((row) => ({
        businessId: connection.businessId,
        id: row.posBillId!,
        ...row.projection!,
        importBatchId: batch!.id,
      })),
    });
    // PostgreSQL RETURNING order is not an invoice identity.
    if (created.length !== part.length) return fail("errStale");
    for (const actual of created) {
      if (
        actual.businessId !== connection.businessId ||
        !expected.delete(actual.id)
      )
        return fail("errStale");
      actualById.set(actual.id, actual);
    }
  }
  const newLinks: Prisma.FoodstoryInvoiceLinkCreateManyInput[] = [],
    audits: Prisma.FoodstoryAuditCreateManyInput[] = [];
  const unchangedGroups = new Map<
    string,
    { ids: string[]; version: number; sourcePostedAt: Date }
  >();
  for (const row of rows) {
    if (row.operation === "SKIP") continue;
    let actual = row.posBillId ? actualById.get(row.posBillId) : null;
    if (row.operation === "UPDATE") {
      actual = await tx.posBill.update({
        where: {
          businessId_id: {
            businessId: connection.businessId,
            id: row.posBillId!,
          },
        },
        data: {
          ...foodstorySourcePatch(row.projection!),
          importBatchId: batch!.id,
        },
      });
      actualById.set(actual.id, actual);
    }
    if (!actual) return fail("errStale");
    const sourcePostedAt =
      row.link && row.link.sourcePostedAt > new Date(row.bill.postedAt)
        ? row.link.sourcePostedAt
        : new Date(row.bill.postedAt);
    if (row.operation === "UNCHANGED" && row.link) {
      const key = `${row.link.version}:${sourcePostedAt.toISOString()}`,
        group = unchangedGroups.get(key) ?? {
          ids: [],
          version: row.link.version,
          sourcePostedAt,
        };
      group.ids.push(row.link.id);
      unchangedGroups.set(key, group);
      continue;
    }
    const data = {
      sourcePayloadHash: row.bill.payloadHash,
      sourceData: json(row.bill),
      projectionHash: foodstoryPosHash(actual),
      materialized: json(foodstoryPosSnapshot(actual)),
      lastRunId: run.id,
      sourcePostedAt,
      manualOverride: false,
      updatedAt: now,
    };
    let linkId;
    if (row.link) {
      linkId = row.link.id;
      const changed = await tx.foodstoryInvoiceLink.updateMany({
        where: {
          businessId: connection.businessId,
          id: linkId,
          version: row.link.version,
        },
        data: { ...data, version: { increment: 1 } },
      });
      if (changed.count !== 1) return fail("errStale");
    } else {
      linkId = randomUUID();
      newLinks.push({
        businessId: connection.businessId,
        id: linkId,
        connectionId: connection.id,
        sourceAccountId: connection.sourceAccountId,
        branchRef: connection.branchRef,
        invoiceId: row.bill.invoiceId,
        externalKey: row.bill.externalKey,
        receiptNumber: row.bill.receiptNumber,
        posBillId: actual.id,
        ...data,
      });
    }
    const details = {
      schemaVersion: 1,
      externalKey: row.bill.externalKey,
      sourcePayloadHash: row.bill.payloadHash,
      projectionHash: data.projectionHash,
      netSatang: String(Math.round(actual.netAmount * 100)),
    };
    audits.push({
      businessId: connection.businessId,
      id: randomUUID(),
      connectionId: connection.id,
      runId: run.id,
      invoiceLinkId: linkId,
      actorId,
      action:
        row.operation === "CLAIM"
          ? "INVOICE_CLAIM"
          : row.operation === "UPDATE"
            ? "INVOICE_UPDATE"
            : "INVOICE_INSERT",
      details: json(details),
      payloadHash: accountingDigest(details),
      createdAt: now,
    });
  }
  for (const group of unchangedGroups.values())
    for (let offset = 0; offset < group.ids.length; offset += 250) {
      const ids = group.ids.slice(offset, offset + 250);
      const changed = await tx.foodstoryInvoiceLink.updateMany({
        where: {
          businessId: connection.businessId,
          connectionId: connection.id,
          id: { in: ids },
          version: group.version,
        },
        data: {
          lastRunId: run.id,
          sourcePostedAt: group.sourcePostedAt,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      if (changed.count !== ids.length) return fail("errStale");
    }
  for (let offset = 0; offset < newLinks.length; offset += 250)
    await tx.foodstoryInvoiceLink.createMany({
      data: newLinks.slice(offset, offset + 250),
    });
  for (let offset = 0; offset < audits.length; offset += 250)
    await tx.foodstoryAudit.createMany({
      data: audits.slice(offset, offset + 250),
    });
  const outcome = foodstoryOutcomeSchema.parse({
    schemaVersion: 1,
    rows: rows.map((r) => ({
      externalKey: r.bill.externalKey,
      sourcePayloadHash: r.bill.payloadHash,
      operation: r.operation,
      reason: r.reason,
      posBillId: r.posBillId,
      netSatang:
        r.operation === "SKIP"
          ? null
          : String(Math.round(actualById.get(r.posBillId!)!.netAmount * 100)),
    })),
  });
  return {
    counts: {
      rowsInserted: inserted,
      rowsUpdated: updated,
      rowsUnchanged: unchanged,
      rowsSkipped: skipped,
      rowsReview: 0,
    },
    outcome: json(outcome),
    outcomeHash: accountingDigest(outcome),
  };
}
export type FoodstoryFetchResult =
  | { kind: "FOUND"; payload: FoodstoryPayload; otherReportDates: string[] }
  | {
      kind: "MISSING" | "FAILED";
      errorCode: string;
      otherReportDates?: string[];
    };
export async function finishFoodstoryRun(
  tx: DB,
  job: FoodstoryFetchJob,
  result: FoodstoryFetchResult,
  profiles: FoodstoryProfile[],
  env: Record<string, string | undefined>,
  now = new Date()
) {
  await assertFoodstoryOwner(tx, job.businessId, job.actorId);
  const { row, profile, config } = await selectedConnection(
    tx,
    job.businessId,
    job.connectionId,
    profiles
  );
  const run = await tx.foodstorySyncRun.findUnique({
    where: { businessId_id: { businessId: job.businessId, id: job.runId } },
  });
  if (
    !run ||
    run.status !== "FETCHING" ||
    run.connectionId !== row.id ||
    run.leaseToken !== job.leaseToken ||
    row.leaseToken !== job.leaseToken ||
    !row.leaseUntil ||
    row.leaseUntil <= now ||
    job.profileId !== profile.id ||
    job.profileFingerprint !== row.profileFingerprint ||
    run.profileFingerprint !== row.profileFingerprint ||
    run.kind !== job.kind ||
    run.createdById !== job.actorId ||
    run.postingDate !== job.postingDate ||
    run.reportDate !== job.reportDate ||
    config.formatVersion !== job.formatVersion
  )
    return fail("errStale");
  if (job.kind !== "PROBE" && !profile.activationApproved)
    return fail("errApproval");
  if (
    job.kind !== "PROBE" &&
    (!foodstorySyncEnabled(env) ||
      row.status !== "ACTIVE" ||
      row.activatedById !== job.actorId)
  )
    return fail("errDisabled");
  if (result.kind !== "FOUND") {
    const code = /^foodstory\.[A-Za-z0-9]+$/.test(result.errorCode)
      ? result.errorCode
      : "foodstory.errTransportUnavailable";
    await tx.foodstorySyncRun.update({
      where: { businessId_id: { businessId: job.businessId, id: run.id } },
      data: {
        status: result.kind,
        errorCode: code,
        finishedAt: now,
        version: { increment: 1 },
      },
    });
    await updateConnection(tx, row, {
      ...releaseLease,
      lastErrorCode: code,
      ...([
        "foodstory.errTransportAuth",
        "foodstory.errTransportHostKey",
      ].includes(code)
        ? { status: "PAUSED", verifiedRunId: null, verifiedAt: null }
        : {}),
      updatedAt: now,
    });
    await audit(
      tx,
      job.businessId,
      row.id,
      job.actorId,
      "RUN_FAILED",
      { schemaVersion: 1, status: result.kind, errorCode: code },
      now,
      run.id
    );
    return { id: run.id, status: result.kind, version: run.version + 1 };
  }
  const payload = decodeFoodstoryPayload(result.payload, {
    businessId: profile.businessId,
    sourceAccountId: profile.sourceAccountId,
    branchRef: profile.branchRef,
    prefix: profile.prefix,
  });
  if (
    payload.postingDate !== job.postingDate ||
    payload.reportDate !== job.reportDate
  )
    return fail("errScope");
  const sourceFingerprint = accountingDigest(payload.files),
    payloadHash = accountingDigest({
      connectionId: row.id,
      profileFingerprint: row.profileFingerprint,
      payload,
    }),
    current = await readFoodstoryPlan(tx, row, payload);
  const reviews = current.rows.filter((r) => r.operation === "REVIEW").length;
  let status = job.kind === "PROBE" ? "PREVIEW" : "REVIEW";
  let counts = {
    rowsInserted: 0,
    rowsUpdated: 0,
    rowsUnchanged: 0,
    rowsSkipped: 0,
    rowsReview: reviews,
  };
  let recorded: {} | { outcome: Prisma.InputJsonValue; outcomeHash: string } =
    {};
  if (job.kind !== "PROBE" && !reviews && !current.sourceProblem) {
    // Closed/manual-source periods become a review, without writing a partial batch.
    try {
      // The writer validates BOTH the old and new sale periods before its first
      // financial write. Keep a single check so cross-month corrections cannot
      // miss an old month that has switched to manual sales.
      const result = await writeFoodstoryPlan(
        tx,
        row,
        run,
        payload,
        current.rows,
        current.existing,
        job.actorId,
        now
      );
      counts = result.counts;
      recorded = { outcome: result.outcome, outcomeHash: result.outcomeHash };
      status = "COMMITTED";
    } catch (error) {
      const code = (error as Error).message;
      if (
        ![
          "revenue.errClosed",
          "revenue.errMonth",
          "foodstory.errSource",
        ].includes(code)
      )
        throw error;
      await tx.foodstorySyncRun.update({
        where: { businessId_id: { businessId: job.businessId, id: run.id } },
        data: {
          payload: json(payload),
          payloadHash,
          sourceFingerprint,
          rowsTotal: payload.bills.length,
          rowsReview: payload.bills.length,
          status: "REVIEW",
          errorCode:
            code === "revenue.errClosed"
              ? "foodstory.errClosed"
              : code === "revenue.errMonth"
                ? "foodstory.errMonth"
                : code,
          finishedAt: now,
          version: { increment: 1 },
        },
      });
      await updateConnection(tx, row, {
        ...releaseLease,
        lastReceivedAt: now,
        lastErrorCode:
          code === "revenue.errClosed"
            ? "foodstory.errClosed"
            : code === "revenue.errMonth"
              ? "foodstory.errMonth"
              : code,
        updatedAt: now,
      });
      await audit(
        tx,
        job.businessId,
        row.id,
        job.actorId,
        "RUN_REVIEW",
        { schemaVersion: 1, payloadHash, reason: code },
        now,
        run.id
      );
      return { id: run.id, status: "REVIEW", version: run.version + 1 };
    }
  }
  await tx.foodstorySyncRun.update({
    where: { businessId_id: { businessId: job.businessId, id: run.id } },
    data: {
      payload: json(payload),
      payloadHash,
      sourceFingerprint,
      rowsTotal: payload.bills.length,
      ...counts,
      ...recorded,
      status,
      errorCode: current.sourceProblem,
      finishedAt: now,
      version: { increment: 1 },
    },
  });
  await updateConnection(tx, row, {
    ...releaseLease,
    lastReceivedAt: now,
    lastErrorCode:
      current.sourceProblem ?? (reviews ? "foodstory.errReview" : null),
    config: json({ ...config, branchName: payload.branch.name }),
    ...(job.kind === "PROBE" ? { verifiedRunId: run.id, verifiedAt: now } : {}),
    ...(status === "COMMITTED"
      ? {
          lastBookedAt: now,
          lastReportDate:
            payload.reportDate >= row.effectiveFrom &&
            (!row.lastReportDate || payload.reportDate > row.lastReportDate)
              ? payload.reportDate
              : row.lastReportDate,
        }
      : {}),
    updatedAt: now,
  });
  await audit(
    tx,
    job.businessId,
    row.id,
    job.actorId,
    job.kind === "PROBE"
      ? "PROBE_FINISHED"
      : status === "COMMITTED"
        ? "RUN_COMMIT"
        : "RUN_REVIEW",
    {
      schemaVersion: 1,
      payloadHash,
      rowsTotal: payload.bills.length,
      ...counts,
      sourceProblem: current.sourceProblem,
      discoveredBackfillDates: result.otherReportDates.slice(0, 31),
    },
    now,
    run.id
  );
  return { id: run.id, status, version: run.version + 1 };
}
export async function activateFoodstoryConnection(
  tx: DB,
  raw: z.output<typeof activateFoodstorySchema>,
  actorId: string,
  profiles: FoodstoryProfile[],
  env: Record<string, string | undefined>,
  now = new Date()
) {
  const input = activateFoodstorySchema.parse(raw);
  await assertFoodstoryOwner(tx, input.businessId, actorId);
  const { row, profile, config } = await selectedConnection(
    tx,
    input.businessId,
    input.connectionId,
    profiles
  );
  if (!foodstorySyncEnabled(env)) return fail("errDisabled");
  if (!profile.activationApproved) return fail("errApproval");
  if (row.version !== input.expectedVersion || row.leaseToken)
    return fail("errStale");
  if (
    row.verifiedRunId !== input.verifiedRunId ||
    !row.verifiedAt ||
    row.verifiedAt < new Date(now.getTime() - 24 * 3600000)
  )
    return fail("errVerify");
  const run = await tx.foodstorySyncRun.findUnique({
    where: {
      businessId_id: { businessId: input.businessId, id: input.verifiedRunId },
    },
  });
  if (
    !run ||
    run.connectionId !== row.id ||
    run.kind !== "PROBE" ||
    !["PREVIEW", "COMMITTED"].includes(run.status) ||
    run.version !== input.expectedRunVersion ||
    run.payloadHash !== input.expectedPayloadHash ||
    accountingDigest(run.decisions ?? []) !== input.expectedDecisionsHash
  )
    return fail("errVerify");
  const payload = decodeRun(run, profile),
    decisions = reviewFoodstorySchema.shape.decisions.parse(
      run.decisions ?? []
    ),
    preview = await readFoodstoryPlan(tx, row, payload, decisions);
  if (preview.sourceProblem) return fail("errSourceRemoved");
  if (preview.rows.some((r) => r.operation === "REVIEW"))
    return fail("errReview");
  await assertRevenueOpen(tx, input.businessId, row.effectiveFrom);
  if (
    revenueSource(
      await getRevenueRules(input.businessId, tx),
      row.effectiveFrom
    ) !== "POS"
  )
    return fail("errSource");
  await updateConnection(tx, row, {
    status: "ACTIVE",
    config: json({ ...config, ownershipConfirmed: true }),
    activatedAt: now,
    activatedById: actorId,
    lastErrorCode: null,
    updatedAt: now,
  });
  await audit(
    tx,
    input.businessId,
    row.id,
    actorId,
    "ACTIVATED",
    {
      schemaVersion: 1,
      verifiedRunId: run.id,
      payloadHash: run.payloadHash,
      effectiveFrom: row.effectiveFrom,
      ownershipConfirmed: true,
    },
    now,
    run.id
  );
  return { id: row.id, version: row.version + 1 };
}
export async function pauseFoodstoryConnection(
  tx: DB,
  raw: z.output<typeof pauseFoodstorySchema>,
  actorId: string,
  profiles: FoodstoryProfile[],
  now = new Date()
) {
  const input = pauseFoodstorySchema.parse(raw);
  await assertFoodstoryOwner(tx, input.businessId, actorId);
  // Pausing remains available when server configuration changed or sync is off.
  const row = await tx.foodstoryConnection.findUnique({
    where: {
      businessId_id: { businessId: input.businessId, id: input.connectionId },
    },
  });
  if (!row || row.version !== input.expectedVersion) return fail("errStale");
  await tx.foodstorySyncRun.updateMany({
    where: {
      businessId: input.businessId,
      connectionId: row.id,
      status: "FETCHING",
    },
    data: {
      status: "CANCELLED",
      errorCode: "foodstory.errPaused",
      finishedAt: now,
      version: { increment: 1 },
    },
  });
  await updateConnection(tx, row, {
    status: "PAUSED",
    ...releaseLease,
    updatedAt: now,
  });
  await audit(
    tx,
    input.businessId,
    row.id,
    actorId,
    "PAUSED",
    { schemaVersion: 1 },
    now
  );
  return { id: row.id, version: row.version + 1 };
}
export async function commitFoodstoryReview(
  tx: DB,
  raw: z.output<typeof reviewFoodstorySchema>,
  actorId: string,
  profiles: FoodstoryProfile[],
  env: Record<string, string | undefined>,
  now = new Date()
) {
  const input = reviewFoodstorySchema.parse(raw);
  await assertFoodstoryOwner(tx, input.businessId, actorId);
  const { row, profile } = await selectedConnection(
    tx,
    input.businessId,
    input.connectionId,
    profiles
  );
  const run = await tx.foodstorySyncRun.findUnique({
    where: { businessId_id: { businessId: input.businessId, id: input.runId } },
  });
  if (
    !run ||
    run.connectionId !== row.id ||
    run.payloadHash !== input.expectedPayloadHash
  )
    return fail("errStale");
  if (run.status === "COMMITTED") {
    decodeHistoricalFoodstoryRun(run, row);
    const outcome = foodstoryOutcomeSchema.parse(run.outcome);
    if (accountingDigest(outcome) !== run.outcomeHash)
      return fail("errPayload");
    if (
      accountingDigest(run.decisions ?? []) !==
      accountingDigest(input.decisions)
    )
      return fail("errRequest");
    return { id: run.id, status: run.status, version: run.version };
  }
  if (!profile.activationApproved) return fail("errApproval");
  if (
    !foodstorySyncEnabled(env) ||
    row.status !== "ACTIVE" ||
    row.activatedById !== actorId
  )
    return fail("errDisabled");
  if (
    row.version !== input.expectedVersion ||
    (row.leaseUntil && row.leaseUntil > now)
  )
    return fail("errStale");
  if (
    run.version !== input.expectedRunVersion ||
    !["PREVIEW", "REVIEW"].includes(run.status)
  )
    return fail("errStale");
  const payload = decodeRun(run, profile),
    current = await readFoodstoryPlan(tx, row, payload, input.decisions);
  if (current.sourceProblem) return fail("errSourceRemoved");
  const result = await writeFoodstoryPlan(
      tx,
      row,
      run,
      payload,
      current.rows,
      current.existing,
      actorId,
      now
    ),
    counts = result.counts;
  await tx.foodstorySyncRun.update({
    where: { businessId_id: { businessId: input.businessId, id: run.id } },
    data: {
      status: "COMMITTED",
      decisions: json(input.decisions),
      ...counts,
      outcome: result.outcome,
      outcomeHash: result.outcomeHash,
      finishedAt: now,
      errorCode: null,
      version: { increment: 1 },
    },
  });
  await updateConnection(tx, row, {
    ...releaseLease,
    lastBookedAt: now,
    lastReportDate:
      payload.reportDate >= row.effectiveFrom &&
      (!row.lastReportDate || payload.reportDate > row.lastReportDate)
        ? payload.reportDate
        : row.lastReportDate,
    lastErrorCode: null,
    updatedAt: now,
  });
  await audit(
    tx,
    input.businessId,
    row.id,
    actorId,
    input.decisions.length ? "REVIEW_DECISION" : "RUN_COMMIT",
    {
      schemaVersion: 1,
      payloadHash: run.payloadHash,
      decisions: input.decisions,
      ...counts,
    },
    now,
    run.id
  );
  return { id: run.id, status: "COMMITTED", version: run.version + 1 };
}
/** Resolve a probe before activation, retaining an editable review without posting any sale. */
export async function saveFoodstoryReview(
  tx: DB,
  raw: z.output<typeof reviewFoodstorySchema>,
  actorId: string,
  profiles: FoodstoryProfile[],
  now = new Date()
) {
  const input = reviewFoodstorySchema.parse(raw);
  await assertFoodstoryOwner(tx, input.businessId, actorId);
  const { row, profile } = await selectedConnection(
    tx,
    input.businessId,
    input.connectionId,
    profiles
  );
  if (row.version !== input.expectedVersion || row.leaseToken)
    return fail("errStale");
  const run = await tx.foodstorySyncRun.findUnique({
    where: { businessId_id: { businessId: input.businessId, id: input.runId } },
  });
  if (
    !run ||
    run.connectionId !== row.id ||
    run.payloadHash !== input.expectedPayloadHash ||
    run.version !== input.expectedRunVersion ||
    !["PREVIEW", "REVIEW"].includes(run.status)
  )
    return fail("errStale");
  const payload = decodeRun(run, profile),
    current = await readFoodstoryPlan(tx, row, payload, input.decisions);
  const reviews = current.rows.filter((r) => r.operation === "REVIEW").length;
  await tx.foodstorySyncRun.update({
    where: { businessId_id: { businessId: input.businessId, id: run.id } },
    data: {
      decisions: json(input.decisions),
      rowsReview: reviews,
      version: { increment: 1 },
    },
  });
  await updateConnection(tx, row, { updatedAt: now });
  await audit(
    tx,
    input.businessId,
    row.id,
    actorId,
    "REVIEW_DECISION",
    {
      schemaVersion: 1,
      draft: true,
      payloadHash: run.payloadHash,
      decisions: input.decisions,
      rowsReview: reviews,
    },
    now,
    run.id
  );
  return { id: run.id, status: run.status, version: run.version + 1, reviews };
}
export {
  decodeRun as decodeFoodstoryRun,
  decodedConnection as decodeFoodstoryConnection,
};
