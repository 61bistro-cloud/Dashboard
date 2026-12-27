import assert from "node:assert/strict";
import { test } from "node:test";
import { statementHarness } from "./helpers/statement-db.mts";
test("statement commit appends bank rows and exact source links without changing POS, costs or other tenants", async () => {
  const h = await statementHarness(),
    before = structuredClone({
      pos: h.state.posBill,
      cost: h.state.fixedCost,
      other: h.state.bankAccount.filter((r: any) => r.businessId === 2),
    }),
    draft = await h.prepare();
  const result = await h.commit(h.commitInput(draft.batchId));
  assert.equal(result.inserted, 2);
  assert.equal(result.skipped, 0);
  assert.equal(h.state.statementImportRow.length, 2);
  assert.equal(h.state.accountOpening.length, 0);
  for (const row of h.state.statementImportRow) {
    const bank = h.state.bankTransaction.find(
      (r: any) => r.id === row.bankTransactionId
    );
    assert.equal(row.businessId, 1);
    assert.equal(row.originalRow.description, bank.description);
    assert.equal(row.importedRow.balance, bank.balanceAfter.toFixed(2));
  }
  assert.deepEqual(
    {
      pos: h.state.posBill,
      cost: h.state.fixedCost,
      other: h.state.bankAccount.filter((r: any) => r.businessId === 2),
    },
    before
  );
});
test("same-batch retries are idempotent and changed selections cannot append a second result", async () => {
  const h = await statementHarness(),
    draft = await h.prepare(),
    input = h.commitInput(draft.batchId),
    first = await h.commit(input);
  assert.deepEqual(await h.commit(input), first);
  assert.equal(h.state.bankTransaction.length, 2);
  const changed = { ...input, rows: input.rows.slice(0, 1) };
  await assert.rejects(() => h.commit(changed), /statement.errRequest/);
  assert.equal(h.state.bankTransaction.length, 2);
  const repeated = await h.prepare();
  const replay = await h.commit(h.commitInput(repeated.batchId));
  assert.equal(replay.inserted, 0);
  assert.equal(replay.skipped, 2);
  assert.equal(h.state.statementImportRow.length, 2);
});

test("concurrent overlapping uploads serialize to one set of bank movements", async () => {
  const h = await statementHarness(),
    a = await h.prepare(),
    source = h.draft();
  source.fileHash = "b".repeat(64);
  const b = await h.prepare(source);
  const results = await Promise.all([
    h.commit(h.commitInput(a.batchId)),
    h.commit(h.commitInput(b.batchId)),
  ]);
  assert.equal(
    results.reduce((sum, r) => sum + r.inserted, 0),
    2
  );
  assert.equal(
    results.reduce((sum, r) => sum + r.skipped, 0),
    2
  );
  assert.equal(h.state.bankTransaction.length, 2);
  assert.equal(h.state.statementImportRow.length, 2);
});
test("original source facts prevent duplicate adjusted rows even when the bank re-exports a different PDF", async () => {
  const h = await statementHarness(),
    d = await h.prepare(),
    input = h.commitInput(d.batchId);
  input.rows[0].date = "2027-01-02";
  input.rows[0].description = "Reviewed description";
  await h.commit(input);
  const reexport = h.draft();
  reexport.fileHash = "b".repeat(64);
  const next = await h.prepare(reexport),
    result = await h.commit(h.commitInput(next.batchId));
  assert.equal(result.inserted, 0);
  assert.equal(h.state.bankTransaction.length, 2);
  const source = h.state.statementImportRow.find(
    (r: any) => r.sourceIndex === 0
  );
  assert.equal(source.adjusted, true);
  assert.equal(source.originalRow.date, "2027-01-01");
  assert.equal(source.importedRow.date, "2027-01-02");
});
test("fresh roles, membership, active accounts, calendar metadata and tenant-owned categories are required", async () => {
  const h = await statementHarness(),
    d = await h.prepare(),
    input = h.commitInput(d.batchId);
  for (const actor of ["staff", "bob"])
    await assert.rejects(() => h.commit(input, actor), /statement.errAccess/);
  await assert.rejects(
    () => h.commit({ ...input, accountId: 20 }),
    /statement.errScope/
  );
  await assert.rejects(
    () =>
      h.commit({
        ...input,
        rows: input.rows.map((r: any) => ({ ...r, categoryId: 2 })),
      }),
    /statement.errScope/
  );
  h.state.bankAccount[0].active = false;
  await assert.rejects(() => h.commit(input), /statement.errScope/);
  h.state.bankAccount[0].active = true;
  h.state.fiscalMonth.push({
    ...h.state.fiscalMonth.find((m: any) => m.id === 10),
    id: 99,
  });
  await assert.rejects(() => h.commit(input), /statement.errMonth/);
  assert.equal(h.state.bankTransaction.length, 0);
});
test("changed openings cannot be overwritten and a confirmed opening changes atomically with inserted rows", async () => {
  const h = await statementHarness(),
    d = await h.prepare(),
    input = h.commitInput(d.batchId, {
      setOpening: true,
      openingConfirmed: true,
    });
  h.state.accountOpening.push({
    id: 90,
    businessId: 1,
    accountId: 10,
    fiscalMonthId: 10,
    amount: 2000,
  });
  await assert.rejects(() => h.commit(input), /statement.errStaleOpening/);
  assert.equal(h.state.bankTransaction.length, 0);
  assert.equal(h.state.accountOpening[0].amount, 2000);
  const next = await h.prepare();
  const result = await h.commit(
    h.commitInput(next.batchId, { setOpening: true, openingConfirmed: true })
  );
  assert.equal(result.openingApplied, true);
  assert.equal(h.state.accountOpening[0].amount, 1000);
});
test("source-link and final-batch failures roll back every new bank row, opening and metadata change", async () => {
  for (const failed of ["statementImportRow", "statementImportBatch"]) {
    const h = await statementHarness(),
      d = await h.prepare(),
      before = structuredClone(h.state);
    h.fail(failed);
    await assert.rejects(
      () =>
        h.commit(
          h.commitInput(d.batchId, { setOpening: true, openingConfirmed: true })
        ),
      /Injected/
    );
    assert.deepEqual(h.state, before);
  }
});
test("closed periods and expired or corrupted drafts cannot create financial records", async () => {
  const h = await statementHarness(),
    d = await h.prepare(),
    input = h.commitInput(d.batchId);
  h.state.monthlyClosing.push({
    id: 1,
    businessId: 1,
    fiscalMonthId: 10,
    status: "APPROVED",
  });
  await assert.rejects(() => h.commit(input), /statement.errClosed/);
  h.state.monthlyClosing = [];
  await assert.rejects(
    () => h.commit(input, "alice", new Date("2027-01-04T00:00:00Z")),
    /statement.errExpired/
  );
  h.state.statementImportBatch[0].manifest.rows[0].deposit = "51.00";
  await assert.rejects(() => h.commit(input), /statement.errStored/);
  assert.equal(h.state.bankTransaction.length, 0);
});
test("bulk insertion maps returned IDs correctly even when PostgreSQL returns a different order and crosses a 500-row batch", async () => {
  const h = await statementHarness(),
    d = await h.prepare(h.draft(501)),
    result = await h.commit(h.commitInput(d.batchId));
  assert.equal(result.inserted, 501);
  assert.deepEqual(h.bulkSizes, [500, 1]);
  for (const link of h.state.statementImportRow) {
    const bank = h.state.bankTransaction.find(
      (r: any) => r.id === link.bankTransactionId
    );
    assert.equal(bank.description, link.originalRow.description);
  }
});
