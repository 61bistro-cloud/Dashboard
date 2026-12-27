import * as crypto from "node:crypto";
import { z } from "zod";
import * as core from "../../lib/financial-health.ts";
import * as revenue from "../../lib/revenue.ts";
import * as policy from "../../lib/system-admin-policy.ts";
import { loadModules } from "./modules.mts";
import { revenueHarness } from "./revenue-db.mts";

export async function financeHarness() {
  const h = await revenueHarness();
  const queries: any[] = [];
  let failAudit = false;
  for (const name of [
    "financialPlanVersion",
    "cashPositionReview",
    "financialAudit",
  ]) {
    h.state[name] = [];
    const matches = (r: any, q: any): boolean =>
      Object.entries(q ?? {}).every(([k, v]: any) =>
        !(k in r) && k.includes("_")
          ? matches(r, v)
          : v && typeof v === "object"
            ? Object.entries(v).every(([op, x]: any) =>
                op === "gt"
                  ? r[k] > x
                  : op === "lte"
                    ? r[k] <= x
                    : op === "gte"
                      ? r[k] >= x
                      : false
              )
            : r[k] === v
      );
    h.db[name] = {
      findMany: async (q: any = {}) => {
        queries.push({ model: name, ...q });
        const rows = h.state[name].filter((r: any) => matches(r, q.where));
        const order = Array.isArray(q.orderBy) ? q.orderBy : [q.orderBy ?? {}];
        rows.sort((a: any, b: any) => {
          for (const o of order)
            for (const [k, d] of Object.entries(o)) {
              if (a[k] < b[k]) return d === "desc" ? 1 : -1;
              if (a[k] > b[k]) return d === "desc" ? -1 : 1;
            }
          return 0;
        });
        return rows.slice(0, q.take ?? rows.length).map((r: any) => ({ ...r }));
      },
      findFirst: async (q: any) =>
        (await h.db[name].findMany({ ...q, take: 1 }))[0] ?? null,
      findUnique: async (q: any) =>
        (await h.db[name].findMany({ ...q, take: 1 }))[0] ?? null,
      create: async ({ data }: any) => {
        if (name === "financialAudit" && failAudit) {
          failAudit = false;
          throw Error("Injected audit write failure");
        }
        if (
          h.state[name].some(
            (r: any) =>
              r.businessId === data.businessId &&
              (r.id === data.id ||
                (name !== "financialAudit" &&
                  (r.version === data.version ||
                    r.requestKey === data.requestKey)))
          )
        )
          throw Object.assign(Error("duplicate"), { code: "P2002" });
        const row = { createdAt: new Date("2026-12-27T00:00:00Z"), ...data };
        h.state[name].push(row);
        return { ...row };
      },
    };
  }
  const inputQueries: any[] = [];
  const inputs = async (bid: number, asOfDate: string) => {
    inputQueries.push({ bid, asOfDate });
    return {
      businessId: bid,
      asOfDate,
      monthId: 10,
      fingerprint: "a".repeat(64),
      accounts: [
        {
          id: 10,
          code: "KBANK",
          name: "Shop bank",
          active: true,
          accountType: "BANK",
        },
      ],
      accountSnapshot: [{ accountId: 10, role: "asset" as const }],
    };
  };
  const shared: any = {
    "node:crypto": crypto,
    "@/lib/financial-health": core,
    "@/lib/revenue": revenue,
    "@/lib/system-admin-policy": {
      isSystemAdmin: (user: any) => policy.isSystemAdmin(user, {}),
    },
  };
  const version = await loadModules("lib/financial-version.ts", shared);
  class ActionDate extends Date {
    constructor(value?: any) {
      super(value ?? "2027-01-02T00:00:00Z");
    }
  }
  const service = await loadModules(
    "lib/financial-service.ts",
    {
      ...shared,
      "@/lib/financial-version": version,
      "@/lib/financial-data": { getCashReviewInputs: inputs },
    },
    { Date: ActionDate }
  );
  const context = {
    actor: "alice",
    role: "OWNER",
    businessId: 1,
    loggedIn: true,
  };
  const refreshed: string[] = [];
  const guard = await loadModules("lib/revenue-action-server.ts", {
    ...shared,
    zod: { z },
    "@/lib/prisma": { prisma: h.db },
    "@/auth": {
      auth: async () =>
        context.loggedIn
          ? { user: { id: context.actor, role: context.role } }
          : null,
    },
    "@/lib/business": {
      requireBusiness: async () => ({ id: context.businessId }),
    },
    "next/cache": { revalidatePath: (path: string) => refreshed.push(path) },
  });
  const loadActions = async (implementation = service) =>
    loadModules("app/(app)/financial-plan/actions.ts", {
      "@/lib/financial-health": core,
      "@/lib/revenue-action-server": guard,
      "@/lib/financial-service": implementation,
    });
  const financeActions = await loadActions();
  const now = new Date("2026-12-27T00:00:00Z");
  const run = (fn: any) =>
    h.db.$transaction(fn, { isolationLevel: "Serializable" });
  const plan = (extra: any = {}) => ({
    businessId: 1,
    requestKey: crypto.randomUUID(),
    expectedVersion: 0,
    effectiveFrom: "2027-01-01",
    allowHistorical: false,
    config: {
      schemaVersion: 1,
      businessType: "RESTAURANT",
      mode: "PERCENT",
      fixed: [
        {
          id: crypto.randomUUID(),
          name: "Fixed",
          group: "occupancy",
          amount: "30000",
        },
      ],
      rates: [
        {
          id: crypto.randomUUID(),
          name: "Variable",
          group: "raw",
          percent: "40",
        },
      ],
      menus: [],
      openWeekdays: [1, 2, 3, 4, 5],
      closedDates: [],
      extraOpenDates: [],
      profitGoal: "18000",
      costsConfirmed: true,
    },
    ...extra,
  });
  const cash = (extra: any = {}) => ({
    businessId: 1,
    fiscalMonthId: 10,
    requestKey: crypto.randomUUID(),
    expectedVersion: 0,
    asOfDate: "2027-01-01",
    inputFingerprint: "a".repeat(64),
    config: {
      schemaVersion: 1,
      accounts: [{ accountId: 10, balance: "1000", checked: true }],
      physicalCash: "100",
      obligations: [],
      taxReserve: "100",
      workingBuffer: "200",
      assetsComplete: true,
      liabilitiesComplete: true,
      statementCoverageChecked: true,
    },
    ...extra,
  });
  return {
    ...h,
    queries,
    inputQueries,
    plan,
    cash,
    version,
    service,
    financeActions,
    loadActions,
    context,
    refreshed,
    selectBusiness: (id: number) => {
      context.businessId = id;
      h.select(id);
    },
    failAudit: () => {
      failAudit = true;
    },
    publish: (input: any, actor = "alice") =>
      run((tx: any) =>
        service.publishFinancialPlan(
          tx,
          core.saveFinancialPlanSchema.parse(input),
          actor,
          now
        )
      ),
    confirm: (input: any, actor = "alice") =>
      run((tx: any) =>
        service.confirmCashPosition(
          tx,
          core.saveCashReviewSchema.parse(input),
          actor,
          new Date("2027-01-02T00:00:00Z")
        )
      ),
  };
}
