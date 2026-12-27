import assert from "node:assert/strict";
import { test } from "node:test";
import * as crypto from "node:crypto";
import { z } from "zod";
import * as revenue from "../lib/revenue.ts";
import * as financial from "../lib/financial-health.ts";
import { loadModules } from "./helpers/modules.mts";
const id = "11111111-1111-4111-8111-111111111111",
  hash = "a".repeat(64);
async function fixture() {
  const core = await loadModules("lib/statement-provenance.ts", {
    "node:crypto": crypto,
    zod: { z },
    "@/lib/revenue": revenue,
    "@/lib/financial-health": financial,
  });
  const original = core.statementSourceRowSchema.parse({
    idx: 0,
    date: "2027-01-01",
    time: "10:00",
    description: "Customer",
    deposit: 50,
    withdraw: 0,
    balance: 1050,
    channel: "Mobile",
  });
  const imported = { ...original, categoryId: 1, note: "" };
  const batch = {
    businessId: 1,
    id,
    accountId: 10,
    fiscalMonthId: 10,
    bank: "KBANK",
    fileName: "sample.pdf",
    fileHash: hash,
    fileBytes: 1000,
    parserVersion: 1,
    status: "COMMITTED",
    totalRows: 2,
    selectedCount: 2,
    insertedCount: 2,
    skippedCount: 0,
    excludedCount: 0,
    openingApplied: false,
    createdAt: new Date("2027-01-02T00:00:00Z"),
    committedAt: new Date("2027-01-02T00:00:00Z"),
    _count: { rows: 1 },
  };
  const bank = {
    businessId: 1,
    accountId: 10,
    fiscalMonthId: 10,
    date: new Date("2027-01-01T10:00:00Z"),
    description: "Customer",
    deposit: 50,
    withdraw: 0,
    balanceAfter: 1050,
    channel: "Mobile",
  };
  const link = {
    businessId: 1,
    bankTransactionId: 100,
    sourceIndex: 0,
    sourceKey: core.statementSourceKey(1, 10, 10, hash, 0),
    originalRow: original,
    importedRow: imported,
    adjusted: false,
    batch,
    bankTransaction: bank,
  };
  const state: any = {
      batch,
      links: [link],
      history: [batch],
      detailRows: [link],
      failure: null,
    },
    queries: any[] = [];
  const read = (model: string, q: any) => {
    queries.push({ model, ...q });
    assert.equal(q.where.businessId, 1);
    if (state.failure) throw state.failure;
  };
  const db = {
    statementImportRow: {
      findMany: async (q: any) => {
        read("rows", q);
        return q.where.bankTransaction ? state.links : state.detailRows;
      },
    },
    statementImportBatch: {
      findFirst: async (q: any) => {
        read("batch-one", q);
        return q.where.id === state.batch.id ? state.batch : null;
      },
      findMany: async (q: any) => {
        read("batch-list", q);
        return state.history;
      },
    },
  };
  const data = await loadModules("lib/statement-import-data.ts", {
    zod: { z },
    "@/lib/prisma": { prisma: db },
    "@/lib/statement-provenance": core,
  });
  return { state, queries, data, bank, link, db, core };
}
test("source reads bind every query to the selected tenant/account/month without loading repeated full manifests", async () => {
  const h = await fixture(),
    result = await h.data.getStatementOrigins(1, 10, 10);
  assert.equal(result.available, true);
  assert.equal(result.origins[100].status, "tracked");
  assert.equal(result.origins[100].fileName, "sample.pdf");
  const q = h.queries[0];
  assert.equal(q.where.bankTransaction.businessId, 1);
  assert.equal(q.where.bankTransaction.accountId, 10);
  assert.equal(q.where.bankTransaction.fiscalMonthId, 10);
  assert.equal(q.take, 10001);
  assert.ok(!q.select.batch.select.manifest);
});
test("pre-import edits remain distinct from later financial edits; category/remark changes do not erase file provenance", async () => {
  const h = await fixture();
  h.link.adjusted = true;
  h.link.importedRow = {
    ...h.link.importedRow,
    description: "Reviewed",
    date: "2027-01-02",
  };
  h.bank.description = "Reviewed";
  h.bank.date = new Date("2027-01-02T10:00:00Z");
  assert.equal(
    (await h.data.getStatementOrigins(1, 10, 10)).origins[100].status,
    "adjusted"
  );
  Object.assign(h.bank, { note: "Owner remark", categoryId: 99 });
  assert.equal(
    (await h.data.getStatementOrigins(1, 10, 10)).origins[100].status,
    "adjusted"
  );
  h.bank.deposit = 51;
  assert.equal(
    (await h.data.getStatementOrigins(1, 10, 10)).origins[100].status,
    "changed"
  );
});
test("foreign or malformed source metadata cannot leak a filename or masquerade as a checked source", async () => {
  const h = await fixture();
  h.link.batch.businessId = 2;
  h.link.batch.fileName = "PRIVATE-other-shop.pdf";
  const other = await h.data.getStatementOrigins(1, 10, 10);
  assert.equal(other.available, false);
  assert.ok(!JSON.stringify(other).includes("PRIVATE"));
  h.link.batch.businessId = 1;
  h.link.originalRow = { bad: "invalid" };
  const invalid = await h.data.getStatementOrigins(1, 10, 10);
  assert.equal(invalid.origins[100].status, "invalid");
  assert.deepEqual(Object.keys(invalid.origins[100]), ["status"]);
});
test("missing schema is unavailable while an empty installed history is empty, and unexpected database errors stay visible", async () => {
  const h = await fixture();
  for (const code of ["P2021", "P2022"]) {
    h.state.failure = { code };
    assert.equal(
      (await h.data.getStatementOrigins(1, 10, 10)).available,
      false
    );
    assert.equal(
      (await h.data.getStatementImportHistory(1, 10, 10)).available,
      false
    );
  }
  h.state.failure = null;
  h.state.history = [];
  const empty = await h.data.getStatementImportHistory(1, 10, 10);
  assert.equal(empty.available, true);
  assert.equal(empty.rows.length, 0);
  h.state.failure = Error("database unavailable");
  await assert.rejects(
    () => h.data.getStatementOrigins(1, 10, 10),
    /database unavailable/
  );
});
test("bounded reads and invalid scopes cannot produce a false empty source map", async () => {
  const h = await fixture();
  h.state.links = Array(10001).fill(h.link);
  const limited = await h.data.getStatementOrigins(1, 10, 10);
  assert.equal(limited.available, false);
  assert.equal(limited.reason, "limit");
  h.queries.length = 0;
  await assert.rejects(
    () => h.data.getStatementOrigins(0, 10, 10),
    /statement.errScope/
  );
  assert.equal(h.queries.length, 0);
});
test("history uses a scoped keyset cursor and reports deleted links without changing the recorded import counts", async () => {
  const h = await fixture();
  h.state.history = Array.from({ length: 21 }, (_, i) => ({
    ...h.state.batch,
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  }));
  const first = await h.data.getStatementImportHistory(1, 10, 10);
  assert.equal(first.rows.length, 20);
  assert.equal(first.nextCursor, h.state.history[19].id);
  assert.equal(first.rows[0].deletedCount, 1);
  assert.equal(first.rows[0].insertedCount, 2);
  h.state.batch = h.state.history[19];
  await h.data.getStatementImportHistory(1, 10, 10, first.nextCursor);
  const q = h.queries.findLast((r) => r.model === "batch-list");
  assert.equal(q.take, 21);
  assert.equal(q.where.accountId, 10);
  assert.equal(q.where.fiscalMonthId, 10);
  assert.ok(q.where.OR);
  assert.ok(!q.select.manifest);
  await assert.rejects(
    () =>
      h.data.getStatementImportHistory(
        1,
        10,
        10,
        "22222222-2222-4222-8222-222222222222"
      ),
    /statement.errExpired/
  );
});
test("details validate original/imported facts, bound row pages and reject foreign batch cursors", async () => {
  const h = await fixture();
  Object.assign(h.state.batch, {
    totalRows: 101,
    selectedCount: 101,
    insertedCount: 101,
    _count: { rows: 101 },
  });
  h.state.detailRows = Array.from({ length: 101 }, (_, i) => ({
    ...h.link,
    sourceIndex: i,
    originalRow: { ...h.link.originalRow, idx: i },
    importedRow: { ...h.link.importedRow, idx: i },
  }));
  const detail = await h.data.getStatementImportDetails(1, 10, 10, id);
  assert.equal(detail.valid, true);
  assert.equal(detail.rows.length, 100);
  assert.equal(detail.nextIndex, 99);
  assert.equal(detail.rows[0].original.deposit, "50.00");
  const q = h.queries.findLast((r) => r.model === "rows");
  assert.equal(q.where.batchId, id);
  assert.equal(q.take, 101);
  assert.equal(q.where.sourceIndex.gt, -1);
  h.state.detailRows = [{ ...h.link, importedRow: { bad: "corrupt" } }];
  assert.equal(
    (await h.data.getStatementImportDetails(1, 10, 10, id)).rows[0].valid,
    false
  );
  assert.equal(
    (
      await h.data.getStatementImportDetails(
        1,
        10,
        10,
        "22222222-2222-4222-8222-222222222222"
      )
    ).found,
    false
  );
});

test("corrupt import counts, timestamps and row bounds are unavailable rather than credible source history", async () => {
  for (const patch of [
    { insertedCount: -1 },
    { skippedCount: 0.5 },
    { selectedCount: 1 },
    { excludedCount: 1 },
    { committedAt: new Date("2027-01-01T00:00:00Z") },
    { status: "DRAFT", committedAt: null },
  ]) {
    const h = await fixture();
    Object.assign(h.state.batch, patch);
    assert.equal(
      (await h.data.getStatementOrigins(1, 10, 10)).origins[100].status,
      "invalid"
    );
    assert.equal(
      (await h.data.getStatementImportHistory(1, 10, 10)).rows[0].status,
      "invalid"
    );
    assert.equal(
      (await h.data.getStatementImportDetails(1, 10, 10, id)).valid,
      false
    );
  }
  const h = await fixture();
  h.link.sourceIndex = 2;
  h.link.originalRow.idx = 2;
  h.link.importedRow.idx = 2;
  h.link.sourceKey = h.core.statementSourceKey(1, 10, 10, hash, 2);
  assert.equal(
    (await h.data.getStatementOrigins(1, 10, 10)).origins[100].status,
    "invalid"
  );
  assert.equal(
    (await h.data.getStatementImportDetails(1, 10, 10, id)).rows[0].valid,
    false
  );
});
