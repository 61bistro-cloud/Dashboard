import "server-only";
import {
  parseFoodstoryBatch,
  FOODSTORY_CATALOG_FILES,
} from "@/lib/foodstory-batch";
import {
  discoverFoodstoryBundles,
  foodstoryProfileFingerprint,
  type FoodstoryProfile,
} from "@/lib/foodstory-source";
import { withFoodstoryReadSource } from "@/lib/foodstory-transport";
import type {
  FoodstoryFetchJob,
  FoodstoryFetchResult,
} from "@/lib/foodstory-service";

/** Network I/O only, between the guarded start and guarded finish transactions. */
export async function fetchFoodstoryJob(
  job: FoodstoryFetchJob,
  profile: FoodstoryProfile,
  env: Record<string, string | undefined>,
  deadline = Date.now() + 240000
): Promise<FoodstoryFetchResult> {
  if (
    job.businessId !== profile.businessId ||
    job.profileId !== profile.id ||
    job.profileFingerprint !== foodstoryProfileFingerprint(profile)
  )
    throw Error("foodstory.errScope");
  try {
    const time = () => {
      if (!Number.isFinite(deadline) || Date.now() >= deadline)
        throw Error("foodstory.errTransportTimeout");
    };
    time();
    return await withFoodstoryReadSource(
      profile,
      env,
      async (source) => {
        time();
        const scope = {
          businessId: profile.businessId,
          sourceAccountId: profile.sourceAccountId,
          branchRef: profile.branchRef,
          prefix: profile.prefix,
        };
        const discovered = discoverFoodstoryBundles(
          scope,
          job.postingDate,
          job.formatVersion,
          await source.listRevenue(job.postingDate, job.formatVersion)
        );
        const bundle = discovered.find((b) => b.reportDate === job.reportDate);
        const otherReportDates = discovered
          .filter((b) => b.reportDate !== job.reportDate)
          .map((b) => b.reportDate);
        if (!bundle?.complete)
          return {
            kind: "MISSING",
            errorCode: "foodstory.errMissing",
            otherReportDates,
          };
        let total = 0;
        const files: { key: string; bytes: Uint8Array }[] = [];
        // A bounded stream is enforced in the adapter; the combined in-memory bundle has its own limit.
        for (const object of bundle.files) {
          time();
          const file = await source.readObject(object);
          total += file.bytes.byteLength;
          if (total > 20 * 1024 * 1024) throw Error("foodstory.errSize");
          files.push(file);
        }
        for (const name of FOODSTORY_CATALOG_FILES) {
          time();
          const file = await source.readCatalog(name);
          if (!file) {
            if (name === "branch")
              return {
                kind: "MISSING",
                errorCode: "foodstory.errMissingCatalog",
              };
            continue;
          }
          total += file.bytes.byteLength;
          if (total > 20 * 1024 * 1024) throw Error("foodstory.errSize");
          files.push(file);
        }
        // Catalog records remain source metadata; they never create purchases or expenses.
        const payload = await parseFoodstoryBatch({
          scope,
          postingDate: job.postingDate,
          reportDate: job.reportDate,
          version: job.formatVersion,
          files,
        });
        return { kind: "FOUND", payload, otherReportDates };
      },
      job.kind === "PROBE" ? "PROBE" : "SYNC"
    );
  } catch (error) {
    const message = (error as Error)?.message ?? "";
    const code = /^foodstory\.[A-Za-z0-9]+$/.test(message)
      ? message
      : "foodstory.errTransportUnavailable";
    return {
      kind: code === "foodstory.errTransportMissing" ? "MISSING" : "FAILED",
      errorCode: code,
    };
  }
}
