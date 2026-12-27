import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { parseFoodstoryBuffer } from "../lib/foodstory-parser.ts";
import { fixture } from "./fixtures/foodstory/helpers.mts";
import { loadModules } from "./helpers/modules.mts";
import * as crypto from "node:crypto";
import * as stream from "node:stream";
import ExcelJS from "exceljs";
import { z } from "zod";
async function harness(role = "OWNER", realParser = false) {
  let state = {
    bills: [
      {
        businessId: 1,
        id: "bill1",
        netAmount: 10,
        importBatchId: 1,
        businessDate: "2026-10-01",
      },
      {
        businessId: 2,
        id: "bill1",
        netAmount: 999,
        importBatchId: 2,
        businessDate: "2026-10-01",
      },
    ],
    batches: [
      { id: 1, businessId: 1 },
      { id: 2, businessId: 2 },
    ] as any[],
  };
  let fail = false,
    parseCalls = 0;
  const invalidated: string[] = [];
  const tx: any = {
    $queryRaw: async (_q: any, bid: number) => {
      assert.equal(bid, 1);
      return [{ id: 1 }];
    },
    user: {
      findUnique: async () => ({
        id: "user1",
        role,
        email: "test@example.com",
      }),
    },
    business: { findFirst: async () => ({ id: 1 }) },
    fiscalMonth: { findFirst: async () => ({ id: 1 }) },
    monthlyClosing: { findUnique: async () => null },
    foodstoryConnection: { findMany: async () => [] },
    foodstoryInvoiceLink: { findMany: async () => [] },
    posBill: {
      findMany: async ({ where }: any) =>
        state.bills.filter(
          (b) => b.businessId === where.businessId && where.id.in.includes(b.id)
        ),
      upsert: async ({ where, update, create }: any) => {
        if (fail && create.id === "bill101")
          throw Error("simulated later-chunk failure");
        const key = where.businessId_id;
        const row = state.bills.find(
          (b) => b.businessId === key.businessId && b.id === key.id
        );
        if (row) Object.assign(row, update);
        else state.bills.push(create);
      },
    },
    posImportBatch: {
      create: async ({ data }: any) => {
        const row = { id: 3, ...data };
        state.batches.push(row);
        return row;
      },
      update: async ({ where, data }: any) =>
        Object.assign(
          state.batches.find((b) => b.id === where.id),
          data
        ),
    },
  };
  const prisma = {
    $transaction: async (fn: any, options: any) => {
      assert.equal(options.isolationLevel, "Serializable");
      const before = structuredClone(state);
      try {
        return await fn(tx);
      } catch (e) {
        state = before;
        throw e;
      }
    },
  };
  const dependencies: any = {
    "node:crypto": crypto,
    "node:stream": stream,
    exceljs: { default: ExcelJS },
    zod: { z },
    "@/auth": {
      auth: async () =>
        role === "NONE" ? null : { user: { id: "user1", role } },
    },
    "@/lib/business": { requireBusiness: async () => ({ id: 1 }) },
    "@/lib/prisma": { prisma },
    "@/lib/revenue-data": {
      getRevenueRules: async () => [],
      revenueRevision: () => "test",
    },
    "@/lib/revenue": { revenueSource: () => "POS" },
    "@/lib/foodstory-parser": {
      parseFoodstoryBuffer: (buffer: ArrayBuffer) => {
        parseCalls++;
        if (realParser) return parseFoodstoryBuffer(buffer);
        return {
          rows: Array.from({ length: 150 }, (_, i) => ({
            id: "bill" + (i + 1),
            netAmount: 100,
            businessDate: "2026-10-01",
          })),
          errors: [],
          totalDataRows: 150,
        };
      },
    },
    "next/cache": { revalidatePath: (p: string) => invalidated.push(p) },
  };
  const revenue = await import("../lib/revenue.ts");
  const service = await loadModules("lib/revenue-service.ts", {
    ...dependencies,
    "./revenue": revenue,
    "./revenue-data": dependencies["@/lib/revenue-data"],
  });
  dependencies["@/lib/revenue-service"] = service;
  const m = await loadModules("app/(app)/pos-sales/actions.ts", dependencies, {
    process: { env: {} },
  });
  const run = (businessId = 1, content: Buffer | string = "fixture") => {
    const fd = new FormData();
    fd.set("businessId", String(businessId));
    fd.set("file", new File([content], "sales.xlsx"));
    return m.importPosBills(fd);
  };
  return {
    run,
    state: () => state,
    fail: () => {
      fail = true;
    },
    invalidated,
    parseCalls: () => parseCalls,
  };
}
test("POS import saves all chunks atomically and reimports without duplicating bills", async () => {
  const h = await harness();
  const result = await h.run();
  assert.equal(result.ok, true);
  assert.equal(result.inserted, 149);
  assert.equal(result.updated, 1);
  assert.equal(h.state().bills.length, 151);
  assert.equal(h.state().bills.find((b) => b.businessId === 2)!.netAmount, 999);
  const again = await h.run();
  assert.equal(again.inserted, 0);
  assert.equal(again.updated, 150);
  assert.equal(h.state().bills.length, 151);
  assert.ok(h.invalidated.includes("/cost-setup"));
  assert.ok(h.invalidated.includes("/monthly-pl"));
});
test("a later chunk failure restores original bills and leaves no partial batch or report refresh", async () => {
  const h = await harness();
  const before = structuredClone(h.state());
  h.fail();
  const result = await h.run();
  assert.equal(result.ok, false);
  assert.deepEqual(h.state(), before);
  assert.deepEqual(h.invalidated, []);
});
test("an old tab targeting a different business cannot parse or write POS data", async () => {
  const h = await harness();
  const before = structuredClone(h.state());
  assert.equal((await h.run(2)).ok, false);
  assert.deepEqual(h.state(), before);
  assert.equal(h.parseCalls(), 0);
});
test("staff and unauthenticated users cannot import POS sales", async () => {
  for (const role of ["STAFF", "NONE"]) {
    const h = await harness(role);
    const before = structuredClone(h.state());
    assert.equal((await h.run()).ok, false);
    assert.deepEqual(h.state(), before);
    assert.equal(h.parseCalls(), 0);
  }
});

test("real desktop and mobile XLSX imports upsert the same bills without affecting unrelated sales", async () => {
  const h = await harness("OWNER", true);
  const original = structuredClone(h.state().bills);
  const first = await h.run(1, fixture("desktop-shared"));
  assert.equal(first.ok, true);
  assert.equal(first.inserted, 3);
  assert.equal(first.updated, 0);
  const financials = h.state().bills.map(({ importBatchId, ...b }) => b);
  const again = await h.run(1, fixture("mobile-inline-whitespace"));
  assert.equal(again.ok, true);
  assert.equal(again.inserted, 0);
  assert.equal(again.updated, 3);
  assert.equal(h.state().bills.length, 5);
  assert.deepEqual(h.state().bills.slice(0, 2), original);
  assert.deepEqual(
    h.state().bills.map(({ importBatchId, ...b }) => b),
    financials
  );
});

test("corrupt XLSX returns an import error without opening a transaction or touching existing bills", async () => {
  const h = await harness("OWNER", true);
  const before = structuredClone(h.state());
  const result = await h.run(1, Buffer.from("PK corrupt"));
  assert.equal(result.ok, false);
  assert.deepEqual(h.state(), before);
  assert.deepEqual(h.invalidated, []);
});

const originalDesktopPath = process.env.FOODSTORY_DESKTOP_FIXTURE;
const originalMobilePath = process.env.FOODSTORY_MOBILE_FIXTURE;
test(
  "private original desktop/mobile exports import identical bills and reimport without duplicates",
  {
    skip: !originalDesktopPath || !originalMobilePath,
  },
  async () => {
    const h = await harness("OWNER", true);
    const untouched = JSON.stringify(h.state().bills);
    const first = await h.run(1, readFileSync(originalDesktopPath!));
    assert.equal(first.ok, true);
    assert.equal(first.errored, 0);
    assert.ok(first.inserted > 0);
    const canonical = () =>
      JSON.stringify(h.state().bills.map(({ importBatchId, ...bill }) => bill));
    const desktop = canonical();
    const mobile = await h.run(1, readFileSync(originalMobilePath!));
    assert.equal(mobile.ok, true);
    assert.equal(mobile.errored, 0);
    assert.equal(mobile.inserted, 0);
    assert.equal(mobile.updated, first.inserted);
    // Boolean checks avoid dumping private bills to CI output on a failure.
    assert.ok(canonical() === desktop, "Original exports differ after import");
    assert.ok(JSON.stringify(h.state().bills.slice(0, 2)) === untouched);
    assert.equal(h.state().bills.length, first.inserted + 2);
  }
);
