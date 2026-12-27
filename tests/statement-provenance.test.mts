import assert from "node:assert/strict";
import { test } from "node:test";
import * as crypto from "node:crypto";
import { z } from "zod";
import * as revenue from "../lib/revenue.ts";
import * as financial from "../lib/financial-health.ts";
import { loadModules } from "./helpers/modules.mts";
const promise = loadModules("lib/statement-provenance.ts", {
  "node:crypto": crypto,
  zod: { z },
  "@/lib/revenue": revenue,
  "@/lib/financial-health": financial,
});
const raw = () => ({
  schemaVersion: 1,
  calendarMonth: "2027-01",
  openingBalance: 1000,
  rows: [
    {
      idx: 0,
      date: "2027-01-01",
      time: "10:00",
      description: "Customer",
      deposit: 50,
      withdraw: 0,
      balance: 1050,
      channel: "Mobile",
    },
    {
      idx: 1,
      date: "2027-01-01",
      time: "10:01",
      description: "Customer",
      deposit: 50,
      withdraw: 0,
      balance: 1100,
      channel: "Mobile",
    },
  ],
});
const request = (manifest: any, extra: any = {}) => ({
  businessId: 1,
  batchId: crypto.randomUUID(),
  accountId: 10,
  fiscalMonthId: 10,
  setOpening: false,
  openingConfirmed: false,
  openingBalance: null,
  rows: manifest.rows.map((r: any) => ({ ...r, categoryId: null, note: "" })),
  ...extra,
});
test("manifest validates true dates, times, directions and sequential source indices using canonical cents", async () => {
  const m = await promise,
    v = m.statementManifestSchema.parse(raw());
  assert.equal(v.rows[0].deposit, "50.00");
  assert.equal(v.openingBalance, "1000.00");
  for (const [field, value] of [
    ["date", "2027-02-01"],
    ["date", "2027-01-32"],
    ["time", "24:00"],
    ["deposit", "50.001"],
    ["withdraw", 1],
    ["idx", 3],
  ]) {
    const source: any = raw();
    source.rows[0][field as string] = value;
    assert.equal(m.statementManifestSchema.safeParse(source).success, false);
  }
});
test("money, running balances, times and channels cannot be changed behind an uploaded file token", async () => {
  const m = await promise,
    manifest = m.statementManifestSchema.parse(raw());
  for (const patch of [
    { deposit: 500 },
    { withdraw: 10 },
    { balance: 2000 },
    { time: "11:00" },
    { channel: "Other" },
  ]) {
    const input = request(manifest);
    input.rows[0] = { ...input.rows[0], ...patch };
    assert.throws(
      () =>
        m.validateStatementSelection(
          manifest,
          m.commitStatementSchema.parse(input)
        ),
      /statement.errRows/
    );
  }
});
test("date/description edits retain original facts, are visibly marked adjusted and never mutate input", async () => {
  const m = await promise,
    manifest = m.statementManifestSchema.parse(raw()),
    input = request(manifest);
  input.rows[0].date = "2027-01-02";
  input.rows[0].description = "Owner detail";
  const before = JSON.stringify({ manifest, input });
  const result = m.validateStatementSelection(
    manifest,
    m.commitStatementSchema.parse(input)
  );
  assert.equal(result.rows[0].adjusted, true);
  assert.equal(result.rows[1].adjusted, false);
  assert.equal(result.rows[0].original.description, "Customer");
  assert.equal(result.rows[0].original.date, "2027-01-01");
  assert.equal(JSON.stringify({ manifest, input }), before);
  input.rows[0].date = "2027-02-01";
  assert.throws(
    () =>
      m.validateStatementSelection(
        manifest,
        m.commitStatementSchema.parse(input)
      ),
    /statement.errMonth/
  );
});
test("opening balance use requires a deliberate confirmation and the exact parsed amount", async () => {
  const m = await promise,
    manifest = m.statementManifestSchema.parse(raw());
  assert.equal(
    m.commitStatementSchema.safeParse(
      request(manifest, { setOpening: true, openingBalance: 1000 })
    ).success,
    false
  );
  assert.doesNotThrow(() =>
    m.validateStatementSelection(
      manifest,
      m.commitStatementSchema.parse(
        request(manifest, {
          setOpening: true,
          openingConfirmed: true,
          openingBalance: 1000,
        })
      )
    )
  );
  assert.throws(
    () =>
      m.validateStatementSelection(
        manifest,
        m.commitStatementSchema.parse(
          request(manifest, {
            setOpening: true,
            openingConfirmed: true,
            openingBalance: 999,
          })
        )
      ),
    /statement.errOpening/
  );
  const without = { ...manifest, openingBalance: null };
  assert.throws(
    () =>
      m.validateStatementSelection(
        without,
        m.commitStatementSchema.parse(
          request(without, {
            setOpening: true,
            openingConfirmed: true,
            openingBalance: 1000,
          })
        )
      ),
    /statement.errOpening/
  );
});
test("duplicate selections, missing tokens, zero movements and unknown request fields fail without a partial payload", async () => {
  const m = await promise,
    manifest = m.statementManifestSchema.parse(raw()),
    input = request(manifest);
  input.rows = [input.rows[0], input.rows[0]];
  assert.throws(
    () =>
      m.validateStatementSelection(
        manifest,
        m.commitStatementSchema.parse(input)
      ),
    /statement.errRows/
  );
  assert.equal(
    m.commitStatementSchema.safeParse({
      ...request(manifest),
      batchId: undefined,
    }).success,
    false
  );
  assert.equal(
    m.commitStatementSchema.safeParse({ ...request(manifest), role: "OWNER" })
      .success,
    false
  );
  const zero = {
    ...manifest,
    rows: [{ ...manifest.rows[0], deposit: "0.00", withdraw: "0.00" }],
  };
  assert.throws(
    () =>
      m.validateStatementSelection(
        zero,
        m.commitStatementSchema.parse(request(zero))
      ),
    /statement.errRows/
  );
});
test("reordered retry selections have the same commit identity while changed categories/notes do not", async () => {
  const m = await promise,
    manifest = m.statementManifestSchema.parse(raw()),
    input = request(manifest);
  const a = m.validateStatementSelection(
    manifest,
    m.commitStatementSchema.parse(input)
  );
  const reordered = { ...input, rows: [...input.rows].reverse() };
  assert.equal(
    m.validateStatementSelection(
      manifest,
      m.commitStatementSchema.parse(reordered)
    ).commitHash,
    a.commitHash
  );
  const changed = {
    ...input,
    rows: input.rows.map((r: any) => ({ ...r, note: "Updated" })),
  };
  assert.notEqual(
    m.validateStatementSelection(
      manifest,
      m.commitStatementSchema.parse(changed)
    ).commitHash,
    a.commitHash
  );
});
test("source identities remain bound to business/account/month/file and source index after editable labels change", async () => {
  const m = await promise,
    hash = "a".repeat(64),
    base = m.statementSourceKey(1, 10, 10, hash, 0);
  for (const values of [
    [2, 10, 10, hash, 0],
    [1, 20, 10, hash, 0],
    [1, 10, 11, hash, 0],
    [1, 10, 10, "b".repeat(64), 0],
    [1, 10, 10, hash, 1],
  ])
    assert.notEqual(m.statementSourceKey(...values), base);
  const manifest = m.statementManifestSchema.parse(raw());
  assert.notEqual(
    m.statementManifestHash(1, 10, 10, "KBANK", manifest, hash),
    m.statementManifestHash(2, 10, 10, "KBANK", manifest, hash)
  );
  const account = {
    id: 10,
    code: "KBANK",
    name: "Shop bank",
    accountType: "BANK",
    active: true,
  };
  assert.notEqual(
    m.statementAccountFingerprint(account),
    m.statementAccountFingerprint({ ...account, active: false })
  );
  assert.notEqual(
    m.statementOpeningFingerprint(null),
    m.statementOpeningFingerprint({ id: 1, amount: 0 })
  );
});
test("balance-primary deduplication preserves legitimate same-amount receipts and the legacy missing-balance fallback", async () => {
  const m = await promise,
    s = m.newStatementSeen(),
    row = raw().rows[0];
  m.rememberStatementRow(s, row);
  assert.equal(
    m.isDuplicateStatementRow(s, { ...row, description: "Changed display" }),
    true
  );
  assert.equal(m.isDuplicateStatementRow(s, { ...row, balance: 1100 }), false);
  assert.equal(m.isDuplicateStatementRow(s, { ...row, time: "10:01" }), false);
  assert.equal(m.isDuplicateStatementRow(s, { ...row, balance: null }), true);
  const legacy = m.newStatementSeen();
  m.rememberStatementRow(legacy, { ...row, balance: null });
  assert.equal(m.isDuplicateStatementRow(legacy, row), true);
});
