import assert from "node:assert/strict";
import { test } from "node:test";
import * as crypto from "node:crypto";
import * as finance from "../lib/financial-health.ts";
import * as revenue from "../lib/revenue.ts";
import { loadModules } from "./helpers/modules.mts";

async function harness() {
  const queries: any[] = [],
    state: any = {
      fiscalMonth: [
        { id: 9, calendarYear: 2026, calendarMonth: 12 },
        { id: 10, calendarYear: 2027, calendarMonth: 1 },
        { id: 11, calendarYear: 2027, calendarMonth: 2 },
      ],
      bankAccount: [
        {
          id: 10,
          businessId: 1,
          code: "KBANK",
          name: "Shop bank",
          accountType: "BANK",
          active: true,
        },
        {
          id: 11,
          businessId: 1,
          code: "CASH",
          name: "Cash drawer",
          accountType: "BANK",
          active: true,
        },
        {
          id: 12,
          businessId: 1,
          code: "GRAB",
          name: "Held funds",
          accountType: "BANK",
          active: true,
        },
        {
          id: 20,
          businessId: 2,
          code: "SCB",
          name: "Foreign bank",
          accountType: "BANK",
          active: true,
        },
      ],
      bankTransaction: [
        {
          id: 1,
          businessId: 1,
          accountId: 10,
          date: new Date("2027-01-01T23:30:00Z"),
          deposit: 500,
          withdraw: 0,
          balanceAfter: 1500,
          categoryId: null,
        },
        {
          id: 2,
          businessId: 1,
          accountId: 10,
          date: new Date("2027-01-02T10:00:00Z"),
          deposit: 100,
          withdraw: 0,
          balanceAfter: 1600,
          categoryId: null,
        },
        {
          id: 3,
          businessId: 2,
          accountId: 20,
          date: new Date("2027-01-01T10:00:00Z"),
          deposit: 99999,
          withdraw: 0,
          balanceAfter: 99999,
          categoryId: null,
        },
      ],
      accountOpening: [
        {
          id: 1,
          businessId: 1,
          accountId: 10,
          fiscalMonthId: 10,
          amount: 1000,
        },
        {
          id: 2,
          businessId: 2,
          accountId: 20,
          fiscalMonthId: 10,
          amount: 99999,
        },
      ],
      revenueReceipt: [],
      financialPlanVersion: [],
      cashPositionReview: [],
      financialAudit: [],
    };
  let revision = "cost-v1";
  const missing = new Set<string>();
  const matches = (r: any, where: any): boolean =>
    Object.entries(where ?? {}).every(([key, v]: any) =>
      key === "OR"
        ? v.some((w: any) => matches(r, w))
        : v && typeof v === "object" && !(v instanceof Date)
          ? Object.entries(v).every(([op, n]: any) =>
              op === "lte"
                ? r[key] <= n
                : op === "gte"
                  ? r[key] >= n
                  : op === "lt"
                    ? r[key] < n
                    : op === "in"
                      ? n.includes(r[key])
                      : false
            )
          : r[key] === v
    );
  const db: any = {};
  for (const name of Object.keys(state)) {
    db[name] = {
      findMany: async (q: any = {}) => {
        queries.push({ name, ...q });
        if (missing.has(name))
          throw Object.assign(Error("missing schema"), { code: "P2021" });
        const rows = state[name].filter((r: any) => matches(r, q.where));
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
        (await db[name].findMany({ ...q, take: 1 }))[0] ?? null,
    };
  }
  db.$queryRaw = async () => [{ n: 0 }];
  const m = await loadModules("lib/financial-data.ts", {
    "node:crypto": crypto,
    "@/lib/prisma": { prisma: db },
    "@/lib/financial-health": finance,
    "@/lib/revenue": revenue,
    "@/lib/manual-cost-data": {
      getManualCostData: async (bid: number, mid: number, database: any) => {
        assert.equal(bid, 1);
        assert.equal(mid, 10);
        assert.equal(database, db);
        return { revision, payrollRevision: "payroll-v1" };
      },
    },
  });
  return {
    m,
    db,
    state,
    queries,
    missing,
    changeCosts: () => {
      revision = "cost-v2";
    },
  };
}
const now = new Date("2027-01-02T00:00:00Z");

test("cash input receipts preserve printed late statement dates, exclude other tenants and never count a delivery balance as cash", async () => {
  const h = await harness(),
    before = JSON.stringify(h.state);
  const inputs = await h.m.getCashReviewInputs(1, "2027-01-01", h.db, now);
  assert.equal(inputs.eligibleAccounts.length, 1);
  assert.equal(inputs.eligibleAccounts[0].id, 10);
  assert.equal(inputs.accountSnapshot[0].role, "asset");
  assert.equal(inputs.suggestions[0].latestDate, "2027-01-01");
  assert.equal(inputs.suggestions[0].suggestedBalance, 150000n);
  assert.ok(
    h.queries
      .filter((q) => q.name !== "fiscalMonth")
      .every((q) => q.where.businessId === 1)
  );
  const bankQuery = h.queries.find((q) => q.name === "bankTransaction");
  assert.equal(
    bankQuery.where.date.lte.toISOString(),
    "2027-01-01T23:59:59.999Z"
  );
  assert.equal(JSON.stringify(h.state), before);
});

test("same-day financial, cost and receipt changes invalidate inputs while foreign/future changes do not rewrite a past review", async () => {
  const h = await harness();
  const read = async () =>
    (await h.m.getCashReviewInputs(1, "2027-01-01", h.db, now)).fingerprint;
  const first = await read();
  h.state.bankTransaction[2].deposit += 1;
  h.state.bankTransaction[1].deposit += 1;
  assert.equal(await read(), first);
  h.state.bankTransaction[0].deposit += 1;
  const changed = await read();
  assert.notEqual(changed, first);
  h.changeCosts();
  const costs = await read();
  assert.notEqual(costs, changed);
  h.state.revenueReceipt.push({
    id: "receipt",
    businessId: 1,
    saleId: "sale",
    receivedDate: "2027-01-01",
    method: "TRANSFER",
    amountSatang: 10000n,
    deductionSatang: 0n,
    bankTransactionId: null,
    voidedAt: null,
  });
  assert.notEqual(await read(), costs);
  assert.notEqual(
    (await h.m.getCashReviewInputs(1, "2027-01-02", h.db, now)).fingerprint,
    await read()
  );
});

test("ambiguous last timestamps, absent statements and unknown accounts never create a false balance suggestion", async () => {
  const h = await harness();
  h.state.bankTransaction.push({
    ...h.state.bankTransaction[0],
    id: 4,
    balanceAfter: 1600,
  });
  let inputs = await h.m.getCashReviewInputs(1, "2027-01-01", h.db, now);
  assert.equal(inputs.suggestions[0].suggestedBalance, null);
  h.state.bankTransaction = h.state.bankTransaction.filter(
    (r: any) => r.businessId !== 1
  );
  h.state.bankAccount.push({
    id: 13,
    businessId: 1,
    code: "UNKNOWN",
    name: "Unclassified",
    accountType: "BANK",
    active: true,
  });
  inputs = await h.m.getCashReviewInputs(1, "2027-01-01", h.db, now);
  assert.equal(inputs.suggestions[0].suggestedBalance, null);
  assert.equal(inputs.suggestions[0].latestDate, null);
  assert.equal(inputs.unknownAccountIds.join(","), "13");
});

test("financial version reads select effective dates across future versions and expose the required cash as-of date", async () => {
  const h = await harness();
  h.state.financialPlanVersion.push(
    { businessId: 1, id: "old", version: 1, effectiveFrom: "2026-12-01" },
    { businessId: 1, id: "feb", version: 2, effectiveFrom: "2027-02-01" },
    { businessId: 1, id: "jan", version: 3, effectiveFrom: "2027-01-01" },
    { businessId: 2, id: "foreign", version: 99, effectiveFrom: "2027-01-01" }
  );
  h.state.cashPositionReview.push({
    businessId: 1,
    id: "previous-day",
    version: 1,
    asOfDate: "2027-01-01",
  });
  const jan = await h.m.getFinancialVersions(
    1,
    { calendarYear: 2027, calendarMonth: 1 },
    h.db,
    now
  );
  assert.equal(jan.effectivePlan.id, "jan");
  assert.equal(jan.latestPlanVersion, 3);
  assert.equal(jan.asOfDate, "2027-01-02");
  assert.equal(jan.cash.asOfDate, "2027-01-01");
  assert.ok(jan.plans.every((r: any) => r.businessId === 1));
  const feb = await h.m.getFinancialVersions(
    1,
    { calendarYear: 2027, calendarMonth: 2 },
    h.db,
    now
  );
  assert.equal(feb.effectivePlan.id, "feb");
  assert.equal(feb.asOfDate, null);
  assert.equal(feb.cash, null);
  h.missing.add("financialAudit");
  assert.equal(
    (
      await h.m.getFinancialVersions(
        1,
        { calendarYear: 2027, calendarMonth: 1 },
        h.db,
        now
      )
    ).available,
    false
  );
});

test("invalid scopes/dates, unbounded input sets and corrupt legacy fractions stop safely before a cash estimate", async () => {
  const h = await harness();
  await assert.rejects(
    () => h.m.getCashReviewInputs(undefined, "2027-01-01", h.db, now),
    /finance.errInput/
  );
  assert.equal(h.queries.length, 0);
  await assert.rejects(
    () => h.m.getCashReviewInputs(1, "2027-01-03", h.db, now),
    /finance.errDate/
  );
  await assert.rejects(
    () => h.m.getCashReviewInputs(1, "2027-02-30", h.db, now),
    /finance.errDate/
  );
  assert.equal(h.m.legacyFinancialSatang(0.1 + 0.2), 30n);
  for (const n of [NaN, Infinity, -1, 0.001, 100000000])
    assert.throws(() => h.m.legacyFinancialSatang(n), /finance.errStored/);
  assert.equal(h.m.legacyFinancialSatang(-1, true), -100n);
  h.db.bankTransaction.findMany = async () =>
    Array(50001).fill(h.state.bankTransaction[0]);
  await assert.rejects(
    () => h.m.getCashReviewInputs(1, "2027-01-01", h.db, now),
    /finance.errLimit/
  );
});
