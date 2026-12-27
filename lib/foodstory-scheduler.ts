import "server-only";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { bankDate } from "@/lib/revenue";
import {
  foodstorySyncEnabled,
  readFoodstoryProfiles,
  foodstoryProfileForBusiness,
  foodstoryProfileFingerprint,
} from "@/lib/foodstory-source";
import { beginFoodstoryRun, finishFoodstoryRun } from "@/lib/foodstory-service";
import { fetchFoodstoryJob } from "@/lib/foodstory-fetch";
function offset(date: string, days: number) {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
/** Bounded pilot worker. Schedule only after schema, per-account samples and activation are approved. */
export async function processFoodstorySchedule(
  db: PrismaClient,
  env: Record<string, string | undefined>,
  clock = () => new Date()
) {
  const result = {
    enabled: foodstorySyncEnabled(env),
    processed: 0,
    committed: 0,
    review: 0,
    missing: 0,
    failed: 0,
  };
  if (!result.enabled) return result;
  const profiles = readFoodstoryProfiles(env).filter(
      (p) => p.activationApproved
    ),
    now = clock(),
    today = bankDate(now),
    reportDate = offset(today, -1),
    deadline = Date.now() + 210000;
  if (!profiles.length) return result;
  const connections = await db.foodstoryConnection.findMany({
    where: {
      status: "ACTIVE",
      business: { active: true },
      OR: profiles.map((p) => ({
        businessId: p.businessId,
        profileId: p.id,
        sourceAccountId: p.sourceAccountId,
        branchRef: p.branchRef,
        profileFingerprint: foodstoryProfileFingerprint(p),
      })),
    },
    orderBy: { updatedAt: "asc" },
    take: 5,
    select: {
      businessId: true,
      id: true,
      effectiveFrom: true,
      profileId: true,
    },
  });
  type Task = {
    businessId: number;
    connectionId: string;
    profileId: string;
    postingDate: string;
    reportDate: string;
    effectiveFrom: string;
  };
  const queue: Task[] = [],
    seen = new Set<string>();
  const enqueue = (task: Task) => {
    const key = JSON.stringify([
      task.businessId,
      task.connectionId,
      task.postingDate,
      task.reportDate,
    ]);
    if (task.reportDate >= task.effectiveFrom && !seen.has(key)) {
      seen.add(key);
      queue.push(task);
    }
  };
  for (const c of connections)
    enqueue({
      businessId: c.businessId,
      connectionId: c.id,
      profileId: c.profileId,
      effectiveFrom: c.effectiveFrom,
      postingDate: today,
      reportDate,
    });
  // Retry a bounded recent gap after each business has had its current report checked.
  for (const c of connections) {
    const start = offset(reportDate, -13),
      runs = await db.foodstorySyncRun.findMany({
        where: {
          businessId: c.businessId,
          connectionId: c.id,
          status: "COMMITTED",
          reportDate: { gte: start, lte: reportDate },
        },
        select: { reportDate: true },
        take: 1000,
      });
    const complete = new Set(runs.map((r) => r.reportDate));
    for (let date = start; date < reportDate; date = offset(date, 1))
      if (date >= c.effectiveFrom && !complete.has(date)) {
        enqueue({
          businessId: c.businessId,
          connectionId: c.id,
          profileId: c.profileId,
          effectiveFrom: c.effectiveFrom,
          postingDate: offset(date, 1),
          reportDate: date,
        });
        break;
      }
  }
  for (let n = 0; n < queue.length && n < 10 && Date.now() < deadline; n++) {
    const task = queue[n],
      profile = foodstoryProfileForBusiness(
        profiles,
        task.businessId,
        task.profileId
      );
    if (!profile) {
      result.failed++;
      continue;
    }
    try {
      const begun = await db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Business" WHERE id=${task.businessId} FOR UPDATE`;
          const row = await tx.foodstoryConnection.findUnique({
            where: {
              businessId_id: {
                businessId: task.businessId,
                id: task.connectionId,
              },
            },
          });
          if (!row || row.status !== "ACTIVE" || !row.activatedById)
            throw Error("foodstory.errDisabled");
          return beginFoodstoryRun(
            tx,
            {
              businessId: task.businessId,
              connectionId: row.id,
              expectedVersion: row.version,
              postingDate: task.postingDate,
              reportDate: task.reportDate,
              requestKey: randomUUID(),
            },
            row.activatedById,
            readFoodstoryProfiles(env),
            env,
            "SYNC",
            clock()
          );
        },
        { isolationLevel: "Serializable", timeout: 60000 }
      );
      if (!begun.job) continue;
      const fetched = await fetchFoodstoryJob(
        begun.job,
        profile,
        env,
        deadline
      );
      const done = await db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Business" WHERE id=${task.businessId} FOR UPDATE`;
          return finishFoodstoryRun(
            tx,
            begun.job!,
            fetched,
            readFoodstoryProfiles(env),
            env,
            clock()
          );
        },
        { isolationLevel: "Serializable", timeout: 60000 }
      );
      result.processed++;
      if (done.status === "COMMITTED") result.committed++;
      else if (done.status === "REVIEW") result.review++;
      else if (done.status === "MISSING") result.missing++;
      else result.failed++;
      for (const date of fetched.otherReportDates ?? [])
        enqueue({ ...task, postingDate: task.postingDate, reportDate: date });
    } catch {
      result.failed++;
    }
  }
  return result;
}
