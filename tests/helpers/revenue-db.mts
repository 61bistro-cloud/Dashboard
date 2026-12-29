import * as crypto from "node:crypto";
import { z } from "zod";
import * as costPlan from "../../lib/cost-plan.ts";
import * as statementCosts from "../../lib/statement-costs.ts";
import * as rules from "../../lib/revenue.ts";
import * as admin from "../../lib/system-admin-policy.ts";
import { loadModules } from "./modules.mts";
export const uuid = () => crypto.randomUUID();
class FixedDate extends Date {
  constructor(value?: any) {
    super(value ?? "2026-12-09T12:00:00Z");
  }
}
export async function revenueHarness() {
  const months = Array.from({ length: 12 }, (_, i) => ({
    id: i + 1,
    monthIndex: i + 1,
    calendarYear: i < 9 ? 2026 : 2027,
    calendarMonth: ((i + 3) % 12) + 1,
    daysInMonth: new Date(
      Date.UTC(i < 9 ? 2026 : 2027, ((i + 3) % 12) + 1, 0)
    ).getUTCDate(),
    label: `month ${i + 1}`,
    fullLabel: `month ${i + 1}`,
  }));
  const state: any = {
    business: [
      { id: 1, active: true },
      { id: 2, active: true },
    ],
    user: [
      { id: "alice", email: "alice@example.com", role: "OWNER" },
      { id: "bob", email: "bob@example.com", role: "OWNER" },
      { id: "staff", email: "staff@example.com", role: "STAFF" },
    ],
    links: [
      { userId: "alice", businessId: 1 },
      { userId: "staff", businessId: 1 },
      { userId: "bob", businessId: 2 },
    ],
    fiscalMonth: months,
    revenueSourceRule: [],
    manualSale: [],
    revenueReceipt: [],
    monthlyClosing: [],
    posBill: [],
    bankTransaction: [],
    bankAccount: [],
    supplierPurchase: [],
    supplier: [],
    employeePayroll: [],
    payrollExtra: [],
    fixedCost: [],
    fixedCostCategory: [],
    driveFile: [],
    employee: [],
    posImportBatch: [],
  };
  let actor = "alice",
    sessionRole = "OWNER",
    currentBusiness = 1,
    loggedIn = true,
    clock = 0,
    writes = 0;
  const invalidated: string[] = [];
  const augment = (name: string, row: any, include: any) =>
    name === "fiscalMonth" && include?.year
      ? { ...row, year: { id: 1, yearBE: 2569, label: "2569" } }
      : name === "revenueSourceRule"
        ? {
            ...row,
            fiscalMonth: months.find((m) => m.id === row.fiscalMonthId),
          }
        : name === "fixedCost" && include?.category
          ? {
              ...row,
              category:
                row.category ??
                state.fixedCostCategory.find(
                  (c: any) =>
                    c.id === row.categoryId && c.businessId === row.businessId
                ),
            }
          : name === "manualSale" && include?.receipts
            ? {
                ...row,
                receipts: state.revenueReceipt.filter(
                  (r: any) =>
                    r.businessId === row.businessId && r.saleId === row.id
                ),
              }
            : name === "revenueReceipt" && include?.sale
              ? {
                  ...row,
                  sale: state.manualSale.find(
                    (s: any) =>
                      s.businessId === row.businessId && s.id === row.saleId
                  ),
                }
              : { ...row };
  function matches(row: any, where: any = {}): boolean {
    return Object.entries(where).every(([key, value]: any) => {
      if (key === "OR") return value.some((w: any) => matches(row, w));
      if (key === "AND") return value.every((w: any) => matches(row, w));
      if (key === "users")
        return state.links.some(
          (l: any) => l.businessId === row.id && l.userId === value.some.userId
        );
      if (key.includes("_") && typeof value === "object" && !(key in row))
        return matches(row, value);
      if (value === null) return row[key] == null;
      if (value && typeof value === "object" && !(value instanceof Date))
        return Object.entries(value).every(([op, v]: any) =>
          op === "in"
            ? v.includes(row[key])
            : op === "not"
              ? row[key] !== v
              : op === "gte"
                ? row[key] >= v
                : op === "lte"
                  ? row[key] <= v
                  : op === "lt"
                    ? row[key] < v
                    : op === "gt"
                      ? row[key] > v
                      : op === "equals"
                        ? String(row[key]).toLowerCase() ===
                          String(v).toLowerCase()
                        : op === "contains"
                          ? String(row[key] ?? "")
                              .toLowerCase()
                              .includes(String(v).toLowerCase())
                          : op === "mode"
                            ? true
                            : false
        );
      return row[key] === value;
    });
  }
  const db: any = {};
  for (const name of Object.keys(state).filter((k) => k !== "links"))
    db[name] = {
      findMany: async ({
        where = {},
        include,
        select,
        orderBy,
        skip = 0,
        take,
        distinct,
      }: any = {}) => {
        let rows = state[name].filter((r: any) => matches(r, where));
        if (orderBy) {
          const order = Array.isArray(orderBy) ? orderBy : [orderBy];
          rows = [...rows].sort((a: any, b: any) => {
            for (const o of order)
              for (const [k, v] of Object.entries(o)) {
                if (a[k] < b[k]) return v === "desc" ? 1 : -1;
                if (a[k] > b[k]) return v === "desc" ? -1 : 1;
              }
            return 0;
          });
        }
        if (distinct) {
          const keys = Array.isArray(distinct) ? distinct : [distinct];
          const seen = new Set();
          rows = rows.filter((r: any) => {
            const key = keys.map((k: string) => r[k]).join("|");
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
        }
        return rows
          .slice(skip, take == null ? undefined : skip + take)
          .map((r: any) => augment(name, r, include ?? select));
      },
      findFirst: async (q: any) => {
        const rows = await db[name].findMany(q);
        return rows[0] ?? null;
      },
      findUnique: async (q: any) => {
        const rows = await db[name].findMany(q);
        return rows[0] ?? null;
      },
      count: async (q: any = {}) => (await db[name].findMany(q)).length,
      create: async ({ data }: any) => {
        writes++;
        if (
          state[name].some(
            (r: any) =>
              r.businessId === data.businessId && r.id === data.id && data.id
          )
        )
          throw Object.assign(Error("duplicate"), { code: "P2002" });
        const row = {
          revision: 1,
          voidedAt: null,
          bankTransactionId: null,
          bankOrigin: false,
          vatSatang: 0n,
          deductionSatang: 0n,
          createdAt: new Date(),
          updatedAt: new Date(Date.UTC(2026, 11, 9, 0, 0, clock++)),
          ...data,
        };
        state[name].push(row);
        return { ...row };
      },
      update: async ({ where, data }: any) => {
        const row = state[name].find((r: any) => matches(r, where));
        if (!row) throw Error("missing update " + name);
        writes++;
        for (const [k, v] of Object.entries(data))
          row[k] =
            v && typeof v === "object" && "increment" in v
              ? row[k] + (v as any).increment
              : v;
        row.updatedAt = new Date(Date.UTC(2026, 11, 9, 0, 0, clock++));
        return { ...row };
      },
      upsert: async ({ where, create, update }: any) =>
        state[name].some((r: any) => matches(r, where))
          ? db[name].update({ where, data: update })
          : db[name].create({ data: create }),
      deleteMany: async ({ where }: any) => {
        const old = state[name].length;
        state[name] = state[name].filter((r: any) => !matches(r, where));
        writes++;
        return { count: old - state[name].length };
      },
      aggregate: async ({ where = {}, _sum = {} }: any) => {
        const rows = state[name].filter((r: any) => matches(r, where));
        return {
          _sum: Object.fromEntries(
            Object.keys(_sum).map((k) => [
              k,
              rows.reduce(
                (sum: any, r: any) =>
                  sum + (r[k] ?? (typeof sum === "bigint" ? 0n : 0)),
                name === "manualSale" || name === "revenueReceipt" ? 0n : 0
              ),
            ])
          ),
        };
      },
      groupBy: async ({ by, where = {}, _sum = {}, _count }: any) => {
        const groups = new Map();
        for (const row of state[name].filter((r: any) => matches(r, where))) {
          const key = by.map((k: string) => row[k]).join("|");
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(row);
        }
        return [...groups.values()].map((rows: any[]) => ({
          ...Object.fromEntries(by.map((k: string) => [k, rows[0][k]])),
          _count: { id: rows.length },
          _sum: Object.fromEntries(
            Object.keys(_sum).map((k) => [
              k,
              rows.reduce(
                (sum: any, r: any) =>
                  sum + (r[k] ?? (typeof sum === "bigint" ? 0n : 0)),
                name === "manualSale" || name === "revenueReceipt" ? 0n : 0
              ),
            ])
          ),
        }));
      },
    };
  db.fiscalYear = {
    findUnique: async () => ({ id: 1, yearBE: 2569, label: "2569", months }),
  };
  db.$queryRaw = async (strings: any, ...values: any[]) => {
    if (
      !String(strings[0]).includes('"Business"') ||
      values[0] !== currentBusiness
    )
      throw Error("unexpected lock");
    return [{ id: currentBusiness }];
  };
  let tail = Promise.resolve();
  db.$transaction = (fn: any, options: any) => {
    const run = tail.then(async () => {
      if (options?.isolationLevel !== "Serializable")
        throw Error("not serializable");
      const snapshot = structuredClone(state);
      try {
        return await fn(db);
      } catch (e) {
        for (const k of Object.keys(state)) state[k] = snapshot[k];
        throw e;
      }
    });
    tail = run.then(
      () => {},
      () => {}
    );
    return run;
  };
  const shared: any = {
    zod: { z },
    "@/lib/cost-plan": costPlan,
    "@/lib/statement-costs": statementCosts,
    "node:crypto": crypto,
    "@/lib/prisma": { prisma: db },
    "@/lib/revenue": rules,
    "./revenue": rules,
    "@/auth": {
      auth: async () =>
        loggedIn
          ? { user: { id: actor, role: sessionRole, isSystemAdmin: true } }
          : null,
    },
    "@/lib/business": {
      requireBusiness: async () => ({ id: currentBusiness }),
    },
    "@/lib/system-admin-policy": {
      isSystemAdmin: (u: any) => admin.isSystemAdmin(u, {}),
    },
    "next/cache": { revalidatePath: (p: string) => invalidated.push(p) },
  };
  const data = await loadModules("lib/revenue-data.ts", shared);
  const service = await loadModules(
    "lib/revenue-service.ts",
    {
      ...shared,
      "./revenue-data": data,
    },
    { Date: FixedDate }
  );
  const guard = await loadModules("lib/revenue-action-server.ts", shared, {
    process: { env: { APPROVE_PASSWORD: "test-approval" } },
  });
  const actions = await loadModules(
    "app/(app)/sales/actions.ts",
    {
      ...shared,
      "@/lib/revenue-data": data,
      "@/lib/revenue-service": service,
      "@/lib/revenue-action-server": guard,
    },
    { Date: FixedDate }
  );
  const deletion = await loadModules("lib/bank-revenue-deletion.ts", {
    ...shared,
    "./revenue-service": service,
  });
  const pl = await loadModules("lib/pl-calc.ts", {
    ...shared,
    "@/lib/revenue-data": data,
  });
  return {
    state,
    db,
    actions,
    data,
    service,
    deletion,
    pl,
    invalidated,
    moduleDeps: {
      ...shared,
      "@/lib/revenue-data": data,
      "@/lib/revenue-service": service,
    },
    writes: () => writes,
    actor: (id: string, role = "OWNER") => {
      actor = id;
      sessionRole = role;
    },
    select: (id: number) => {
      currentBusiness = id;
    },
    logout: () => {
      loggedIn = false;
    },
    async manual(monthId = 7, businessId = 1) {
      const revision = data.revenueRevision(
        await data.getRevenueRules(businessId)
      );
      return actions.setRevenueSource({
        businessId,
        fiscalMonthId: monthId,
        source: "MANUAL",
        revision,
      });
    },
    sale: (extra: any = {}) => ({
      businessId: 1,
      id: uuid(),
      fiscalMonthId: 7,
      saleDate: "2026-10-28",
      customerName: "Customer A",
      reference: "INV-1",
      channel: "TRANSFER",
      amount: "10000",
      vatIncluded: false,
      note: "",
      ...extra,
    }),
    bank: (id = 1, amount = 10000, extra: any = {}) => {
      state.bankTransaction.push({
        id,
        businessId: 1,
        fiscalMonthId: 8,
        accountId: 10,
        date: new Date("2026-11-04T00:00:00Z"),
        deposit: amount,
        withdraw: 0,
        description: "Customer payment",
        account: { id: 10, accountType: "BANK" },
        category: { kind: "INCOME" },
        ...extra,
      });
    },
  };
}
