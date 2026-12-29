"use server";
import { z } from "zod";
import { revenueAction } from "@/lib/revenue-action-server";
import {
  FOODSTORY_ERRORS,
  createFoodstorySchema,
  startFoodstorySchema,
  activateFoodstorySchema,
  pauseFoodstorySchema,
  reviewFoodstorySchema,
} from "@/lib/foodstory-contract";
import {
  createFoodstoryConnection,
  beginFoodstoryRun,
  finishFoodstoryRun,
  activateFoodstoryConnection,
  pauseFoodstoryConnection,
  saveFoodstoryReview,
  commitFoodstoryReview,
  type FoodstoryFetchJob,
} from "@/lib/foodstory-service";
import {
  getFoodstorySettings,
  getFoodstoryPreview,
  findFoodstoryCandidate,
} from "@/lib/foodstory-data";
import {
  readFoodstoryProfiles,
  foodstoryProfileForBusiness,
} from "@/lib/foodstory-source";
import { fetchFoodstoryJob } from "@/lib/foodstory-fetch";
const readSchema = z
  .object({ businessId: z.number().int().positive() })
  .strict();
const previewSchema = readSchema
  .extend({
    runId: z.string().toLowerCase().uuid(),
    page: z.number().int().min(1).max(2500),
  })
  .strict();
const candidateSchema = readSchema
  .extend({
    runId: z.string().toLowerCase().uuid(),
    externalKey: z.string().regex(/^[a-f0-9]{64}$/),
    posBillId: z.string().trim().min(1).max(250),
  })
  .strict();
export async function readFoodstorySettings(input: z.input<typeof readSchema>) {
  return revenueAction(
    readSchema,
    input,
    ["OWNER", "ACCOUNTANT"],
    (tx, data) => getFoodstorySettings(tx, data.businessId, process.env),
    false,
    FOODSTORY_ERRORS
  );
}
export async function readFoodstoryPreview(
  input: z.input<typeof previewSchema>
) {
  return revenueAction(
    previewSchema,
    input,
    ["OWNER", "ACCOUNTANT"],
    (tx, data) =>
      getFoodstoryPreview(
        tx,
        data.businessId,
        data.runId,
        data.page,
        process.env
      ),
    false,
    FOODSTORY_ERRORS,
    60000
  );
}
export async function readFoodstoryCandidate(
  input: z.input<typeof candidateSchema>
) {
  return revenueAction(
    candidateSchema,
    input,
    ["OWNER", "ACCOUNTANT"],
    (tx, data) =>
      findFoodstoryCandidate(
        tx,
        data.businessId,
        data.runId,
        data.externalKey,
        data.posBillId,
        process.env
      ),
    false,
    FOODSTORY_ERRORS,
    60000
  );
}
export async function prepareFoodstory(
  input: z.input<typeof createFoodstorySchema>
) {
  return revenueAction(
    createFoodstorySchema,
    input,
    ["OWNER"],
    (tx, data, actor) =>
      createFoodstoryConnection(tx, data, actor, readFoodstoryProfiles()),
    true,
    FOODSTORY_ERRORS
  );
}
async function fetchForOwner(
  input: z.input<typeof startFoodstorySchema>,
  kind: "PROBE" | "RETRY"
) {
  const started = await revenueAction(
    startFoodstorySchema,
    input,
    ["OWNER"],
    (tx, data, actor) =>
      beginFoodstoryRun(
        tx,
        data,
        actor,
        readFoodstoryProfiles(),
        process.env,
        kind
      ),
    true,
    FOODSTORY_ERRORS
  );
  if (!started.ok) return started;
  if (!started.value.job)
    return {
      ok: true as const,
      value: { id: started.value.runId, status: started.value.status },
    };
  const job: FoodstoryFetchJob = started.value.job;
  const profile = foodstoryProfileForBusiness(
    readFoodstoryProfiles(),
    job.businessId,
    job.profileId
  );
  if (!profile)
    return { ok: false as const, message: "foodstory.errConfigurationChanged" };
  const result = await fetchFoodstoryJob(job, profile, process.env);
  // Re-enter native auth/business/role checks after I/O. Do not accept a job token from the client.
  return revenueAction(
    readSchema,
    { businessId: job.businessId },
    ["OWNER"],
    (tx, _data, actor) => {
      if (actor !== job.actorId) throw Error("foodstory.errAccess");
      return finishFoodstoryRun(
        tx,
        job,
        result,
        readFoodstoryProfiles(),
        process.env
      );
    },
    true,
    FOODSTORY_ERRORS,
    60000
  );
}
export async function probeFoodstory(
  input: z.input<typeof startFoodstorySchema>
) {
  return fetchForOwner(input, "PROBE");
}
export async function retryFoodstory(
  input: z.input<typeof startFoodstorySchema>
) {
  return fetchForOwner(input, "RETRY");
}
export async function activateFoodstory(
  input: z.input<typeof activateFoodstorySchema>
) {
  return revenueAction(
    activateFoodstorySchema,
    input,
    ["OWNER"],
    (tx, data, actor) =>
      activateFoodstoryConnection(
        tx,
        data,
        actor,
        readFoodstoryProfiles(),
        process.env
      ),
    true,
    FOODSTORY_ERRORS
  );
}
export async function pauseFoodstory(
  input: z.input<typeof pauseFoodstorySchema>
) {
  return revenueAction(
    pauseFoodstorySchema,
    input,
    ["OWNER"],
    (tx, data, actor) =>
      pauseFoodstoryConnection(tx, data, actor, [], new Date()),
    true,
    FOODSTORY_ERRORS
  );
}
export async function saveFoodstoryChecks(
  input: z.input<typeof reviewFoodstorySchema>
) {
  return revenueAction(
    reviewFoodstorySchema,
    input,
    ["OWNER"],
    (tx, data, actor) =>
      saveFoodstoryReview(tx, data, actor, readFoodstoryProfiles()),
    true,
    FOODSTORY_ERRORS,
    60000
  );
}
export async function confirmFoodstorySales(
  input: z.input<typeof reviewFoodstorySchema>
) {
  return revenueAction(
    reviewFoodstorySchema,
    input,
    ["OWNER"],
    (tx, data, actor) =>
      commitFoodstoryReview(
        tx,
        data,
        actor,
        readFoodstoryProfiles(),
        process.env
      ),
    true,
    FOODSTORY_ERRORS,
    60000
  );
}
