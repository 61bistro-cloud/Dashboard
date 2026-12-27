import * as crypto from "node:crypto";
import { z } from "zod";
import * as revenue from "../../lib/revenue.ts";
import * as financial from "../../lib/financial-health.ts";
import * as options from "../../lib/bank-account-options.ts";
import * as policy from "../../lib/system-admin-policy.ts";
import { loadModules } from "./modules.mts";
import { revenueHarness } from "./revenue-db.mts";
export async function statementHarness() {
  const h = await revenueHarness();
  const context = {
    actor: "alice",
    role: "OWNER",
    businessId: 1,
    loggedIn: true,
  };
  const clock = { now: new Date("2027-01-02T00:00:00Z") };
  class StatementDate extends Date {
    constructor(value?: any) {
      super(value ?? clock.now.getTime());
    }
  }
  let failure: string | null = null,
    nextBankId = 1000;
  const queries: any[] = [],
    bulkSizes: number[] = [];
  const matches = (row: any, where: any = {}): boolean =>
    Object.entries(where).every(([k, v]: any) => {
      if (k === "batch")
        return matches(
          h.state.statementImportBatch.find(
            (b: any) => b.id === row.batchId && b.businessId === row.businessId
          ) ?? {},
          v
        );
      if (!(k in row) && k.includes("_")) return matches(row, v);
      if (v && typeof v === "object" && !(v instanceof Date))
        return Object.entries(v).every(([op, x]: any) =>
          op === "in"
            ? x.includes(row[k])
            : op === "not"
              ? row[k] !== x
              : op === "gte"
                ? row[k] >= x
                : op === "lt"
                  ? row[k] < x
                  : op === "lte"
                    ? row[k] <= x
                    : op === "gt"
                      ? row[k] > x
                      : false
        );
      return row[k] === v;
    });
  for (const name of [
    "accountOpening",
    "transactionCategory",
    "statementImportBatch",
    "statementImportRow",
  ]) {
    h.state[name] = [];
    h.db[name] = {
      findMany: async (q: any = {}) => {
        queries.push({ name, ...q });
        return h.state[name]
          .filter((r: any) => matches(r, q.where))
          .slice(0, q.take ?? Infinity)
          .map((r: any) => ({ ...r }));
      },
      findFirst: async (q: any) => (await h.db[name].findMany(q))[0] ?? null,
      findUnique: async (q: any) => (await h.db[name].findMany(q))[0] ?? null,
      create: async ({ data }: any) => {
        if (failure === name) {
          failure = null;
          throw Error("Injected " + name + " failure");
        }
        const row =
          name === "statementImportBatch"
            ? {
                status: "DRAFT",
                selectedCount: 0,
                insertedCount: 0,
                skippedCount: 0,
                excludedCount: 0,
                openingApplied: false,
                commitHash: null,
                committedAt: null,
                committedById: null,
                ...data,
              }
            : name === "accountOpening"
              ? { id: 100 + h.state[name].length, ...data }
              : { ...data };
        if (
          h.state[name].some(
            (r: any) =>
              r.businessId === row.businessId &&
              ((row.id && r.id === row.id) ||
                (name === "statementImportRow" &&
                  (r.sourceKey === row.sourceKey ||
                    r.bankTransactionId === row.bankTransactionId)))
          )
        )
          throw Object.assign(Error("duplicate"), { code: "P2002" });
        h.state[name].push(row);
        return { ...row };
      },
      createMany: async ({ data }: any) => {
        for (const row of data) await h.db[name].create({ data: row });
        return { count: data.length };
      },
      updateMany: async ({ where, data }: any) => {
        if (failure === name) {
          failure = null;
          throw Error("Injected " + name + " failure");
        }
        const rows = h.state[name].filter((r: any) => matches(r, where));
        for (const row of rows) Object.assign(row, data);
        return { count: rows.length };
      },
    };
  }
  // Honor Prisma select for base readers so stored snapshots contain precisely the selected fields.
  const project = (row: any, selection: any): any =>
    Object.fromEntries(
      Object.entries(selection)
        .filter(([, value]) => value === true || !!(value as any)?.select)
        .map(([key, value]: any) => {
          if (value === true) return [key, row[key]];
          const related =
            key === "batch"
              ? h.state.statementImportBatch.find(
                  (b: any) =>
                    b.id === row.batchId && b.businessId === row.businessId
                )
              : row[key];
          return [key, project(related ?? {}, value.select)];
        })
    );
  for (const model of Object.values(h.db) as any[]) {
    if (!model?.findMany) continue;
    const read = model.findMany;
    model.findMany = async (q: any = {}) => {
      const rows = await read(q);
      return q.select ? rows.map((r: any) => project(r, q.select)) : rows;
    };
  }
  h.db.bankTransaction.createManyAndReturn = async ({ data, select }: any) => {
    bulkSizes.push(data.length);
    const rows = [];
    for (const input of data) {
      const row = { id: nextBankId++, ...input };
      await h.db.bankTransaction.create({ data: row });
      rows.push(
        Object.fromEntries(Object.keys(select).map((k) => [k, row[k]]))
      );
    }
    return rows.reverse();
  };
  h.state.bankAccount.push(
    {
      id: 10,
      businessId: 1,
      code: "KBANK",
      name: "Shop bank",
      accountType: "BANK",
      active: true,
    },
    {
      id: 20,
      businessId: 2,
      code: "SCB",
      name: "Other bank",
      accountType: "BANK",
      active: true,
    }
  );
  h.state.transactionCategory.push(
    { id: 1, businessId: 1, name: "Sales", kind: "INCOME" },
    { id: 2, businessId: 2, name: "Other shop", kind: "INCOME" }
  );
  const core = await loadModules("lib/statement-provenance.ts", {
    "node:crypto": crypto,
    zod: { z },
    "@/lib/revenue": revenue,
    "@/lib/financial-health": financial,
  });
  const service = await loadModules(
    "lib/statement-import-service.ts",
    {
      "node:crypto": crypto,
      "@/lib/bank-account-options": options,
      "@/lib/system-admin-policy": {
        isSystemAdmin: (user: any) => policy.isSystemAdmin(user, {}),
      },
      "@/lib/statement-provenance": core,
    },
    { Date: StatementDate }
  );
  const now = new Date("2027-01-02T00:00:00Z");
  const draft = (count = 2) => ({
    businessId: 1,
    accountId: 10,
    fiscalMonthId: 10,
    bank: "KBANK",
    fileName: "statement.pdf",
    fileHash: "a".repeat(64),
    fileBytes: 1000,
    manifest: {
      schemaVersion: 1,
      calendarMonth: "2027-01",
      openingBalance: 1000,
      rows: Array.from({ length: count }, (_, idx) => ({
        idx,
        date: "2027-01-01",
        time: "10:00",
        description: "Receipt " + idx,
        deposit: 50,
        withdraw: 0,
        balance: 1050 + idx * 50,
        channel: "Mobile",
      })),
    },
  });
  const run = (operation: any) =>
    h.db.$transaction(operation, { isolationLevel: "Serializable" });
  const prepare = (input: any = draft(), actor = "alice") =>
    run((db: any) =>
      service.prepareStatementImport(
        db,
        core.prepareStatementSchema.parse(input),
        actor,
        now
      )
    );
  const commitInput = (id: string, patch: any = {}) => {
    const batch = h.state.statementImportBatch.find((r: any) => r.id === id);
    return {
      businessId: 1,
      batchId: id,
      accountId: 10,
      fiscalMonthId: 10,
      setOpening: false,
      openingConfirmed: false,
      openingBalance: batch.manifest.openingBalance,
      rows: batch.manifest.rows.map((r: any) => ({
        ...r,
        categoryId: 1,
        note: "",
      })),
      ...patch,
    };
  };
  const commit = (input: any, actor = "alice", clock = now) =>
    run((db: any) =>
      service.commitStatementImport(
        db,
        core.commitStatementSchema.parse(input),
        actor,
        clock
      )
    );
  const parser = {
    value: {
      ok: true,
      bank: "KBANK",
      rows: draft().manifest.rows.map(({ idx, ...r }: any) => r),
      openingBalance: 1000,
      rawText: [],
    },
    calls: [] as any[],
  };
  const shared = {
    zod: { z },
    "@/lib/prisma": { prisma: h.db },
    "@/lib/bank-account-options": options,
    "@/auth": {
      auth: async () =>
        context.loggedIn
          ? { user: { id: context.actor, role: context.role } }
          : null,
    },
    "@/lib/business": {
      requireBusiness: async () => ({ id: context.businessId }),
    },
    "@/lib/system-admin-policy": {
      isSystemAdmin: (user: any) => policy.isSystemAdmin(user, {}),
    },
    "next/cache": { revalidatePath: (p: string) => h.invalidated.push(p) },
  };
  const guard = await loadModules("lib/revenue-action-server.ts", {
    ...shared,
    "node:crypto": crypto,
  });
  const bankActions = await loadModules("app/(app)/bank/actions.ts", {
    ...shared,
    "@/lib/revenue-action-server": guard,
    "@/lib/statement-import-service": service,
    "@/lib/statement-provenance": core,
    "@/lib/bank-revenue-deletion": h.deletion,
    "@/lib/kbank-parser": {
      parseKbankPdf: async (bytes: ArrayBuffer, password: string) => {
        parser.calls.push({ bytes: bytes.byteLength, password });
        return parser.value;
      },
      suggestCategoryName: () => null,
    },
  });
  const form = () => {
    const f = new FormData();
    f.set("file", new File(["synthetic-pdf-bytes"], "statement.pdf"));
    f.set("accountId", "10");
    f.set("fiscalMonthId", "10");
    return f;
  };
  const publicInput = (batchId: string, patch: any = {}) => {
    const { businessId, ...input } = commitInput(batchId, patch);
    return input;
  };
  return {
    ...h,
    core,
    service,
    queries,
    bulkSizes,
    now,
    draft,
    prepare,
    commitInput,
    commit,
    fail: (name: string) => {
      failure = name;
    },
    context,
    clock,
    parser,
    bankActions,
    form,
    publicInput,
    selectBusiness: (id: number) => {
      context.businessId = id;
      h.select(id);
    },
  };
}
