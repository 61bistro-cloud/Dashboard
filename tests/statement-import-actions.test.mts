import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { statementHarness } from "./helpers/statement-db.mts";
test("a re-exported preview flags previously adjusted source rows before asking to import again", async () => {
  const h = await statementHarness(),
    first = await h.bankActions.parseStatementPdf(h.form());
  const input = h.publicInput(first.batchId);
  input.rows[0].date = "2027-01-02";
  input.rows[0].description = "Reviewed text";
  assert.equal((await h.bankActions.importStatementRows(input)).inserted, 2);
  for (const bytes of ["synthetic-pdf-bytes", "different-reexport-bytes"]) {
    const form = h.form();
    form.set("file", new File([bytes], "reexport.pdf"));
    const preview = await h.bankActions.parseStatementPdf(form);
    assert.equal(preview.ok, true);
    assert.ok(preview.preview.every((row: any) => row.duplicate));
    assert.equal(h.state.bankTransaction.length, 2);
  }
});
test("public parse/save actions use real guarded services, keep originals and never store the PDF password", async () => {
  const h = await statementHarness(),
    form = h.form();
  form.set("password", "synthetic-password");
  const preview = await h.bankActions.parseStatementPdf(form);
  assert.equal(preview.ok, true);
  assert.ok(preview.batchId);
  assert.equal(h.state.bankTransaction.length, 0);
  assert.equal(h.state.statementImportBatch.length, 1);
  assert.equal(h.parser.calls[0].password, "synthetic-password");
  assert.ok(
    !JSON.stringify(h.state.statementImportBatch).includes("synthetic-password")
  );
  assert.equal(
    h.state.statementImportBatch[0].fileHash,
    createHash("sha256").update("synthetic-pdf-bytes").digest("hex")
  );
  const input = h.publicInput(preview.batchId),
    result = await h.bankActions.importStatementRows(input);
  assert.equal(result.ok, true);
  assert.equal(result.inserted, 2);
  assert.equal(h.state.statementImportRow.length, 2);
  assert.equal(h.state.accountOpening.length, 0);
  assert.deepEqual(await h.bankActions.importStatementRows(input), result);
  assert.equal(h.state.bankTransaction.length, 2);
  assert.ok(h.invalidated.includes("/cash-review"));
  assert.ok(h.invalidated.includes("/bank/imports"));
});
test("staff, deleted memberships and fresh role revocations cannot use a saved preview", async () => {
  for (const change of [
    (h: any) => (h.context.role = "STAFF"),
    (h: any) => (h.state.links = []),
    (h: any) =>
      (h.state.user.find((u: any) => u.id === "alice").role = "STAFF"),
  ]) {
    const h = await statementHarness(),
      preview = await h.bankActions.parseStatementPdf(h.form());
    change(h);
    const result = await h.bankActions.importStatementRows(
      h.publicInput(preview.batchId)
    );
    assert.equal(result.ok, false);
    assert.equal(h.state.bankTransaction.length, 0);
    assert.equal(h.state.statementImportBatch[0].status, "DRAFT");
  }
});
test("parser bank/month/account scope checks reject uploads before creating any financial record", async () => {
  const h = await statementHarness();
  h.parser.value.bank = "SCB";
  assert.equal((await h.bankActions.parseStatementPdf(h.form())).ok, false);
  h.parser.value.bank = "KBANK";
  const wrongMonth = h.form();
  wrongMonth.set("fiscalMonthId", "9");
  assert.equal((await h.bankActions.parseStatementPdf(wrongMonth)).ok, false);
  const foreign = h.form();
  foreign.set("accountId", "20");
  assert.equal((await h.bankActions.parseStatementPdf(foreign)).ok, false);
  h.state.bankAccount[0].code = "CASH";
  assert.equal((await h.bankActions.parseStatementPdf(h.form())).ok, false);
  assert.equal(h.state.statementImportBatch.length, 0);
  assert.equal(h.state.bankTransaction.length, 0);
});

test("guarded KTB/BBL previews retain selected-month provenance and its derived opening without writing bank rows", async () => {
  const h = await statementHarness();
  h.parser.value.rows = [
    {
      date: "2026-06-30",
      time: "10:00",
      description: "Old month",
      deposit: 100,
      withdraw: 0,
      balance: 105.65,
      channel: null,
    },
    {
      date: "2026-07-08",
      time: "10:00",
      description: "July",
      deposit: 0,
      withdraw: 100,
      balance: 5.65,
      channel: null,
    },
    {
      date: "2026-10-23",
      time: "10:00",
      description: "October",
      deposit: 200,
      withdraw: 0,
      balance: 205.65,
      channel: null,
    },
    {
      date: "2026-10-23",
      time: "10:01",
      description: "October payment",
      deposit: 0,
      withdraw: 200,
      balance: 5.65,
      channel: null,
    },
  ];
  for (const bank of ["KTB", "BBL"]) {
    h.parser.value.bank = bank;
    h.state.bankAccount[0].code = bank;
    const form = h.form();
    form.set("fiscalMonthId", "7");
    const result = await h.bankActions.parseStatementPdf(form);
    assert.equal(result.ok, true);
    assert.equal(result.selectedFileRows, 2);
    assert.equal(result.totalFileRows, 4);
    assert.equal(result.openingBalance, 5.65);
    const batch = h.state.statementImportBatch.find(
      (row: any) => row.id === result.batchId
    );
    assert.equal(batch.manifest.calendarMonth, "2026-10");
    assert.equal(batch.manifest.rows.length, 2);
    assert.equal(batch.manifest.openingBalance, "5.65");
  }
  assert.equal(h.state.bankTransaction.length, 0);
});
test("public save rejects tampered amounts, cross-period requests and unconfirmed or stale openings", async () => {
  const h = await statementHarness(),
    preview = await h.bankActions.parseStatementPdf(h.form()),
    input = h.publicInput(preview.batchId);
  const bad = {
    ...input,
    rows: input.rows.map((r: any) => ({ ...r, deposit: 999 })),
  };
  assert.equal(
    (await h.bankActions.importStatementRows(bad)).message,
    "statement.errRows"
  );
  assert.equal(
    (await h.bankActions.importStatementRows({ ...input, fiscalMonthId: 11 }))
      .message,
    "statement.errScope"
  );
  assert.equal(
    (
      await h.bankActions.importStatementRows({
        ...input,
        rows: input.rows.map((row: any) => ({ ...row, date: "2027-02-01" })),
      })
    ).message,
    "statement.errMonth"
  );
  assert.equal(
    (await h.bankActions.importStatementRows({ ...input, setOpening: true }))
      .ok,
    false
  );
  h.state.accountOpening.push({
    id: 90,
    businessId: 1,
    accountId: 10,
    fiscalMonthId: 10,
    amount: 2500,
  });
  assert.equal(
    (
      await h.bankActions.importStatementRows({
        ...input,
        setOpening: true,
        openingConfirmed: true,
      })
    ).message,
    "statement.errStaleOpening"
  );
  assert.equal(h.state.bankTransaction.length, 0);
  assert.equal(h.state.accountOpening[0].amount, 2500);
});
test("a business-cookie change cannot replay a different shop's preview even for an authorized second-shop owner", async () => {
  const h = await statementHarness(),
    preview = await h.bankActions.parseStatementPdf(h.form()),
    input = h.publicInput(preview.batchId);
  h.context.actor = "bob";
  h.selectBusiness(2);
  const result = await h.bankActions.importStatementRows(input);
  assert.equal(result.ok, false);
  assert.equal(result.message, "statement.errExpired");
  assert.equal(h.state.bankTransaction.length, 0);
});
test("source-write failures are rolled back and return a bounded error without private database text", async () => {
  const h = await statementHarness(),
    preview = await h.bankActions.parseStatementPdf(h.form()),
    input = h.publicInput(preview.batchId, {
      setOpening: true,
      openingConfirmed: true,
    });
  h.fail("statementImportBatch");
  const result = await h.bankActions.importStatementRows(input);
  assert.equal(result.ok, false);
  assert.equal(result.message, "revenue.errSave");
  assert.equal(h.state.bankTransaction.length, 0);
  assert.equal(h.state.statementImportRow.length, 0);
  assert.equal(h.state.accountOpening.length, 0);
  assert.equal(h.state.statementImportBatch[0].status, "DRAFT");
});
test("expired previews require re-review without replacing saved data", async () => {
  const h = await statementHarness(),
    preview = await h.bankActions.parseStatementPdf(h.form()),
    input = h.publicInput(preview.batchId);
  h.clock.now = new Date("2027-01-04T00:00:00Z");
  assert.equal(
    (await h.bankActions.importStatementRows(input)).message,
    "statement.errExpired"
  );
  assert.equal(h.state.bankTransaction.length, 0);
});
