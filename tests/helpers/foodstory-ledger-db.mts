import * as crypto from "node:crypto";
import * as stream from "node:stream";
import ExcelJS from "exceljs";
import { z } from "zod";
import { revenueHarness } from "./revenue-db.mts";
import { foodstoryBatchFixture } from "./foodstory-batch.mts";
import { loadModules } from "./modules.mts";
import * as admin from "../../lib/system-admin-policy.ts";
export async function foodstoryLedgerHarness() {
  const h = await revenueHarness(),
    f = await foodstoryBatchFixture();
  let failAudit = false,
    serial = 0;
  const queries: any[] = [];
  const matches = (row: any, where: any = {}): boolean =>
    Object.entries(where).every(([key, value]: any) => {
      if (key === "OR") return value.some((w: any) => matches(row, w));
      if (key === "AND") return value.every((w: any) => matches(row, w));
      if (key === "posBill") {
        const actual = h.state.posBill.find(
          (r: any) => r.businessId === row.businessId && r.id === row.posBillId
        );
        return actual ? matches(actual, value.is) : false;
      }
      if (key === "sourceData" && value?.path) {
        let current = row.sourceData;
        for (const part of value.path) current = current?.[part];
        return current === value.equals;
      }
      if (key.includes("_") && !(key in row)) return matches(row, value);
      if (value === null) return row[key] == null;
      if (value && typeof value === "object" && !(value instanceof Date))
        return Object.entries(value).every(([op, v]: any) =>
          op === "in"
            ? v.includes(row[key])
            : op === "not"
              ? row[key] !== v
              : op === "gt"
                ? row[key] > v
                : op === "gte"
                  ? row[key] >= v
                  : op === "lt"
                    ? row[key] < v
                    : op === "lte"
                      ? row[key] <= v
                      : false
        );
      return row[key] === value;
    });
  for (const name of [
    "foodstoryConnection",
    "foodstorySyncRun",
    "foodstoryInvoiceLink",
    "foodstoryAudit",
    "posImportBatch",
  ]) {
    h.state[name] = [];
    h.db[name] = {
      findMany: async (q: any = {}) => {
        queries.push({ model: name, ...q });
        const rows = h.state[name].filter((r: any) => matches(r, q.where));
        for (const [key, direction] of Object.entries(q.orderBy ?? {}))
          rows.sort((a: any, b: any) =>
            a[key] < b[key]
              ? direction === "desc"
                ? 1
                : -1
              : a[key] > b[key]
                ? direction === "desc"
                  ? -1
                  : 1
                : 0
          );
        return rows
          .slice(
            q.skip ?? 0,
            q.take == null ? undefined : (q.skip ?? 0) + q.take
          )
          .map((r: any) => ({ ...r }));
      },
      findUnique: async (q: any) =>
        (await h.db[name].findMany({ ...q, take: 1 }))[0] ?? null,
      findFirst: async (q: any) =>
        (await h.db[name].findMany({ ...q, take: 1 }))[0] ?? null,
      create: async ({ data }: any) => {
        if (name === "foodstoryAudit" && failAudit) {
          failAudit = false;
          throw Error("Injected source audit failure");
        }
        if (
          h.state[name].some(
            (r: any) =>
              r.businessId === data.businessId &&
              ((data.id && r.id === data.id) ||
                (data.requestKey && r.requestKey === data.requestKey))
          )
        )
          throw Object.assign(Error("duplicate"), { code: "P2002" });
        const row = {
          id: name === "posImportBatch" ? ++serial : crypto.randomUUID(),
          version: 1,
          status: name === "foodstoryConnection" ? "PENDING" : "FETCHING",
          verifiedRunId: null,
          verifiedAt: null,
          activatedAt: null,
          activatedById: null,
          leaseToken: null,
          leaseStartedAt: null,
          leaseUntil: null,
          lastReceivedAt: null,
          lastBookedAt: null,
          lastReportDate: null,
          lastErrorCode: null,
          sourceFingerprint: null,
          payloadHash: null,
          payload: null,
          decisions: null,
          rowsTotal: 0,
          rowsInserted: 0,
          rowsUpdated: 0,
          rowsUnchanged: 0,
          rowsSkipped: 0,
          rowsReview: 0,
          errorCode: null,
          finishedAt: null,
          state: "TRACKED",
          manualOverride: false,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        h.state[name].push(row);
        return { ...row };
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const row of h.state[name])
          if (matches(row, where)) {
            count++;
            for (const [k, v] of Object.entries(data))
              row[k] =
                v && typeof v === "object" && "increment" in v
                  ? row[k] + (v as any).increment
                  : v;
          }
        return { count };
      },
      update: async ({ where, data }: any) => {
        const row = h.state[name].find((r: any) => matches(r, where));
        if (!row) throw Error("missing " + name);
        await h.db[name].updateMany({ where, data });
        return { ...row };
      },
    };
    h.db[name].createMany = async ({ data }: any) => {
      for (const row of data) await h.db[name].create({ data: row });
      return { count: data.length };
    };
    h.db[name].delete = async ({ where }: any) => {
      const index = h.state[name].findIndex((r: any) => matches(r, where));
      if (index < 0) throw Error("missing delete");
      return h.state[name].splice(index, 1)[0];
    };
  }
  h.db.posBill.createManyAndReturn = async ({ data }: any) => {
    const rows = [];
    for (const row of data) rows.push(await h.db.posBill.create({ data: row }));
    return rows.reverse();
  };
  const deps = {
    "node:crypto": crypto,
    "node:stream": stream,
    exceljs: { default: ExcelJS },
    zod: { z },
    "@/lib/revenue": await import("../../lib/revenue.ts"),
    "@/lib/revenue-data": h.data,
    "@/lib/revenue-service": h.service,
    "@/lib/system-admin-policy": {
      isSystemAdmin: (actor: any) => admin.isSystemAdmin(actor, {}),
    },
  };
  class FixtureDate extends Date {
    constructor(value?: any) {
      super(value ?? "2027-01-02T00:00:00Z");
    }
  }
  const service = await loadModules("lib/foodstory-service.ts", deps, {
      Date: FixtureDate,
    }),
    ledger = await loadModules("lib/foodstory-ledger.ts", deps, {
      Date: FixtureDate,
    });
  const profiles = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      ...f.scope,
      activationApproved: true,
      transport: {
        kind: "S3",
        bucket: "synthetic-source",
        region: "ap-southeast-1",
        accessKeyIdRef: "FOODSTORY_A_ACCESS",
        secretAccessKeyRef: "FOODSTORY_A_SECRET",
      },
    },
  ];
  const env = { FOODSTORY_SYNC_ENABLED: "1" },
    now = new Date("2027-01-02T00:00:00Z");
  const run = (operation: any) =>
    h.db.$transaction(operation, { isolationLevel: "Serializable" });
  const createInput = (extra = {}) => ({
    businessId: 1,
    profileId: profiles[0].id,
    effectiveFrom: "2027-01-01",
    formatVersion: 1,
    requestKey: crypto.randomUUID(),
    ...extra,
  });
  const create = (input = createInput(), actor = "alice") =>
    run((tx: any) =>
      service.createFoodstoryConnection(tx, input, actor, profiles, now)
    );
  const current = () => h.state.foodstoryConnection[0];
  const startInput = (extra = {}) => ({
    businessId: 1,
    connectionId: current().id,
    expectedVersion: current().version,
    postingDate: f.base.postingDate,
    reportDate: f.base.reportDate,
    requestKey: crypto.randomUUID(),
    ...extra,
  });
  const begin = (kind = "PROBE", input = startInput(), actor = "alice") =>
    run((tx: any) =>
      service.beginFoodstoryRun(tx, input, actor, profiles, env, kind, now)
    );
  const finish = async (job: any, result: any = undefined) =>
    run(async (tx: any) =>
      service.finishFoodstoryRun(
        tx,
        job,
        result ?? {
          kind: "FOUND",
          payload: await f.parse(),
          otherReportDates: [],
        },
        profiles,
        env,
        now
      )
    );
  const digest = (await loadModules("lib/accounting-wire.ts", deps))
    .accountingDigest;
  const activate = (extra = {}, actor = "alice") =>
    run((tx: any) => {
      const verified = h.state.foodstorySyncRun.find(
        (r: any) => r.id === current().verifiedRunId
      );
      return service.activateFoodstoryConnection(
        tx,
        {
          businessId: 1,
          connectionId: current().id,
          expectedVersion: current().version,
          verifiedRunId: current().verifiedRunId,
          expectedRunVersion: verified?.version,
          expectedPayloadHash: verified?.payloadHash,
          expectedDecisionsHash: digest(verified?.decisions ?? []),
          ownershipConfirmed: true,
          ...extra,
        },
        actor,
        profiles,
        env,
        now
      );
    });
  const setup = async () => {
    await create();
    const started = await begin();
    await finish(started.job);
    await activate();
    return current();
  };
  return {
    ...h,
    f,
    service,
    ledger,
    profiles,
    env,
    now,
    queries,
    run,
    createInput,
    create,
    current,
    startInput,
    begin,
    finish,
    activate,
    setup,
    moduleDeps: deps,
    failAudit: () => {
      failAudit = true;
    },
  };
}
