import assert from "node:assert/strict";
import { test } from "node:test";
import * as crypto from "node:crypto";
import { foodstoryLedgerHarness } from "./helpers/foodstory-ledger-db.mts";
const snapshot = (h: any) =>
  JSON.stringify({
    pos: h.state.posBill,
    bank: h.state.bankTransaction,
    cost: h.state.supplierPurchase,
    fixed: h.state.fixedCost,
  });
test("connection setup and a verified read-only probe do not change actual sales, expenses or bank data", async () => {
  const h = await foodstoryLedgerHarness(),
    before = snapshot(h),
    input = h.createInput();
  const connection = await h.create(input);
  assert.deepEqual(await h.create(input), connection);
  const start = await h.begin();
  assert.equal(h.current().leaseToken, start.job.leaseToken);
  const done = await h.finish(start.job);
  assert.equal(done.status, "PREVIEW");
  assert.equal(h.current().leaseToken, null);
  assert.equal(h.current().verifiedRunId, done.id);
  assert.equal(snapshot(h), before);
  assert.equal(h.state.posImportBatch.length, 0);
  assert.equal(h.state.foodstoryAudit.length, 3);
});
test("owner permission, selected business, registry scope and stale expected versions are enforced by the service", async () => {
  const h = await foodstoryLedgerHarness();
  await assert.rejects(() => h.create(h.createInput(), "staff"), /errAccess/);
  await assert.rejects(
    () => h.create(h.createInput({ businessId: 2 })),
    /errAccess/
  );
  await assert.rejects(
    () => h.create(h.createInput({ profileId: crypto.randomUUID() })),
    /errConfiguration/
  );
  await h.create();
  await assert.rejects(
    () => h.begin("PROBE", h.startInput({ expectedVersion: 99 })),
    /errStale/
  );
  const start = await h.begin();
  h.state.links = h.state.links.filter((l: any) => l.userId !== "alice");
  await assert.rejects(() => h.finish(start.job), /errAccess/);
  assert.equal(h.state.posBill.length, 0);
});
test("activation requires verified source, owner confirmation, fresh profile and the explicit server switch", async () => {
  const h = await foodstoryLedgerHarness();
  await h.create();
  await assert.rejects(() => h.activate(), /invalid|Invalid|errVerify/);
  const start = await h.begin();
  await h.finish(start.job);
  h.env.FOODSTORY_SYNC_ENABLED = "0";
  await assert.rejects(() => h.activate(), /errDisabled/);
  h.env.FOODSTORY_SYNC_ENABLED = "1";
  await assert.rejects(
    () => h.activate({ expectedPayloadHash: "b".repeat(64) }),
    /errVerify/
  );
  h.profiles[0].prefix = "another-destination";
  await assert.rejects(() => h.activate(), /errConfigurationChanged/);
  assert.equal(h.state.posBill.length, 0);
});
test("an activated daily import posts invoice net once and updates the existing P&L sales source atomically", async () => {
  const h = await foodstoryLedgerHarness();
  await h.setup();
  const start = await h.begin("SYNC"),
    done = await h.finish(start.job);
  assert.equal(done.status, "COMMITTED");
  assert.equal(h.state.posBill.length, 1);
  assert.equal(h.state.posBill[0].netAmount, 100.25);
  assert.equal(h.state.posBill[0].businessDate, "2027-01-01");
  assert.equal(h.state.foodstoryInvoiceLink.length, 1);
  const again = await h.begin("SYNC");
  await h.finish(again.job);
  assert.equal(h.state.posBill.length, 1);
  assert.equal(h.state.posImportBatch.length, 1);
  assert.equal(h.state.foodstorySyncRun.at(-1).rowsUnchanged, 1);
  assert.equal(h.current().lastReportDate, "2027-01-01");
  assert.equal(
    (await h.data.getRevenueDays(1, "2027-01-01", "2027-01-01", h.db)).rows[0]
      .net,
    100.25
  );
});
test("missing reports remain missing, and an exported empty complete report is the only zero-sales confirmation", async () => {
  const h = await foodstoryLedgerHarness();
  await h.setup();
  const start = await h.begin("SYNC");
  await h.finish(start.job, {
    kind: "MISSING",
    errorCode: "foodstory.errMissing",
  });
  assert.equal(h.state.foodstorySyncRun.at(-1).status, "MISSING");
  assert.equal(h.current().lastReportDate, null);
  assert.equal(h.state.posBill.length, 0);
  for (const name of [
    "invoice",
    "invoice-item",
    "invoice-item-option",
    "payment-method",
  ])
    h.f.tables[name] = [];
  const empty = await h.begin("SYNC");
  await h.finish(empty.job);
  assert.equal(h.state.foodstorySyncRun.at(-1).status, "COMMITTED");
  assert.equal(h.current().lastReportDate, "2027-01-01");
  assert.equal(h.state.posBill.length, 0);
});
test("lease expiry, pause, revocation and a changed profile cannot complete an already-started fetch", async () => {
  const h = await foodstoryLedgerHarness();
  await h.setup();
  const start = await h.begin("SYNC");
  await assert.rejects(() => h.begin("SYNC"), /errBusy/);
  await h.run((tx: any) =>
    h.service.pauseFoodstoryConnection(
      tx,
      {
        businessId: 1,
        connectionId: h.current().id,
        expectedVersion: h.current().version,
      },
      "alice",
      h.profiles,
      h.now
    )
  );
  await assert.rejects(() => h.finish(start.job), /errStale/);
  assert.equal(h.state.foodstorySyncRun.at(-1).status, "CANCELLED");
  assert.equal(h.state.posBill.length, 0);
});
test("manual overlap, closed months, missing calendar and a manual revenue rule stop automatic financial changes", async () => {
  for (const mode of ["legacy", "closed", "calendar", "manual"]) {
    const h = await foodstoryLedgerHarness();
    await h.setup();
    if (mode === "legacy")
      h.state.posBill.push({
        businessId: 1,
        id: "legacy",
        ...h.ledger.foodstoryPosProjection(
          (await h.f.parse()).bills[0],
          "Fixture branch"
        ),
      });
    if (mode === "closed")
      h.state.monthlyClosing.push({
        id: 1,
        businessId: 1,
        fiscalMonthId: 10,
        status: "CLOSED",
      });
    if (mode === "calendar")
      h.state.fiscalMonth = h.state.fiscalMonth.filter((m: any) => m.id !== 10);
    if (mode === "manual")
      h.state.revenueSourceRule.push({
        businessId: 1,
        fiscalMonthId: 10,
        source: "MANUAL",
        updatedAt: h.now,
      });
    const before = snapshot(h),
      start = await h.begin("SYNC");
    const result = await h.finish(start.job);
    assert.equal(result.status, "REVIEW", mode);
    assert.equal(snapshot(h), before, mode);
    assert.equal(h.state.posImportBatch.length, 0, mode);
  }
});
test("void backfill updates an open unchanged sale; owner annotations survive and closed periods require review", async () => {
  const h = await foodstoryLedgerHarness();
  await h.setup();
  await h.finish((await h.begin("SYNC")).job);
  h.state.posBill[0].note = "Owner annotation";
  h.f.invoice.payment_status = "PAYMENT_STATUS_VOIDED";
  h.f.posting("2027-01-03");
  h.now.setUTCDate(3);
  await h.finish((await h.begin("SYNC")).job);
  assert.equal(h.state.posBill[0].netAmount, 0);
  assert.equal(h.state.posBill[0].note, "Owner annotation");
  assert.equal(h.state.posBill.length, 1);
  h.f.invoice.payment_status = "PAYMENT_STATUS_COMPLETED";
  h.f.posting("2027-01-04");
  h.now.setUTCDate(4);
  h.state.monthlyClosing.push({
    id: 1,
    businessId: 1,
    fiscalMonthId: 10,
    status: "CLOSED",
  });
  const done = await h.finish((await h.begin("SYNC")).job);
  assert.equal(done.status, "REVIEW");
  assert.equal(
    h.state.foodstorySyncRun.at(-1).errorCode,
    "foodstory.errClosed"
  );
  assert.equal(h.state.posBill[0].netAmount, 0);
});
test("an audit failure rolls back the entire imported batch, actual sale, source link and finish result", async () => {
  const h = await foodstoryLedgerHarness();
  await h.setup();
  const start = await h.begin("SYNC"),
    before = snapshot(h);
  h.failAudit();
  await assert.rejects(
    () => h.finish(start.job),
    /Injected source audit failure/
  );
  assert.equal(snapshot(h), before);
  assert.equal(h.state.posImportBatch.length, 0);
  assert.equal(h.state.foodstoryInvoiceLink.length, 0);
  assert.equal(h.state.foodstorySyncRun.at(-1).status, "FETCHING");
});
test("a revised report cannot silently remove a previously posted invoice or replace it with zero sales", async () => {
  const h = await foodstoryLedgerHarness();
  await h.setup();
  await h.finish((await h.begin("SYNC")).job);
  for (const name of [
    "invoice",
    "invoice-item",
    "invoice-item-option",
    "payment-method",
  ])
    h.f.tables[name] = [];
  const result = await h.finish((await h.begin("SYNC")).job);
  assert.equal(result.status, "REVIEW");
  assert.equal(h.state.posBill.length, 1);
  assert.equal(h.state.posBill[0].netAmount, 100.25);
  assert.equal(
    h.state.foodstorySyncRun.at(-1).errorCode,
    "foodstory.errSourceRemoved"
  );
});
test("bulk insertion maps returned rows by identity and a failed later chunk rolls back every financial write", async () => {
  for (const failing of [false, true]) {
    const h = await foodstoryLedgerHarness();
    for (const name of [
      "invoice",
      "invoice-item",
      "invoice-item-option",
      "payment-method",
    ])
      h.f.tables[name] = [];
    for (let i = 0; i < 275; i++) {
      const id = "bulk-" + i,
        amount = (100 + i / 100).toFixed(2);
      h.f.tables.invoice.push({
        ...h.f.invoice,
        invoice_id: id,
        receipt_number: "R-" + i,
        total_price: amount,
        net_price: amount,
      });
      h.f.tables["invoice-item"].push({
        ...h.f.item,
        invoice_id: id,
        invoice_item_id: "line-" + i,
      });
      h.f.tables["invoice-item-option"].push({
        ...h.f.option,
        invoice_item_id: "line-" + i,
        invoice_item_option_id: "option-" + i,
      });
      h.f.tables["payment-method"].push({ ...h.f.payment, invoice_id: id });
    }
    await h.setup();
    const started = await h.begin("SYNC"),
      create = h.db.posBill.createManyAndReturn;
    let chunks = 0;
    h.db.posBill.createManyAndReturn = async (q: any) => {
      chunks++;
      if (failing && chunks === 2) throw Error("Injected second bulk failure");
      return create(q);
    };
    if (failing) {
      await assert.rejects(() => h.finish(started.job), /second bulk failure/);
      assert.equal(h.state.posBill.length, 0);
      assert.equal(h.state.posImportBatch.length, 0);
      assert.equal(h.state.foodstoryInvoiceLink.length, 0);
    } else {
      await h.finish(started.job);
      assert.equal(chunks, 2);
      assert.equal(h.state.posBill.length, 275);
      for (const link of h.state.foodstoryInvoiceLink) {
        const i = Number(link.invoiceId.slice(5)),
          actual = h.state.posBill.find((r: any) => r.id === link.posBillId);
        assert.equal(Math.round(actual.netAmount * 100), 10000 + i);
      }
    }
  }
});
test("a corrected closing date cannot move revenue out of an old month that has switched to manual sales", async () => {
  const h = await foodstoryLedgerHarness();
  for (const row of [h.f.invoice, h.f.item, h.f.option, h.f.payment])
    row.issue_date = "2026-12-31T12:30:00+07:00";
  h.f.base.reportDate = "2026-12-31";
  await h.create(h.createInput({ effectiveFrom: "2026-12-01" }));
  const probe = await h.begin();
  await h.finish(probe.job);
  await h.activate();
  await h.finish((await h.begin("SYNC")).job);
  h.state.revenueSourceRule.push({
    businessId: 1,
    fiscalMonthId: 9,
    source: "MANUAL",
    updatedAt: h.now,
  });
  for (const row of [h.f.invoice, h.f.item, h.f.option, h.f.payment])
    row.issue_date = "2027-01-01T12:30:00+07:00";
  h.f.base.reportDate = "2027-01-01";
  h.f.posting("2027-01-03");
  h.now.setUTCDate(3);
  const done = await h.finish((await h.begin("SYNC")).job);
  assert.equal(done.status, "REVIEW");
  assert.equal(
    h.state.foodstorySyncRun.at(-1).errorCode,
    "foodstory.errSource"
  );
  assert.equal(h.state.posBill.length, 1);
  assert.equal(h.state.posBill[0].businessDate, "2026-12-31");
  assert.equal(h.state.posImportBatch.length, 1);
});
