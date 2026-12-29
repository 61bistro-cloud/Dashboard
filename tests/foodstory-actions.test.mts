import assert from "node:assert/strict";
import { test } from "node:test";
import { foodstoryActionsHarness } from "./helpers/foodstory-actions.mts";
const stateText = (value: unknown) =>
  JSON.stringify(value, (_key, v) => (typeof v === "bigint" ? String(v) : v));
test("native FoodStory actions deny signed-out/staff/accountant mutations and foreign scopes before source I/O", async () => {
  for (const role of ["NONE", "STAFF", "ACCOUNTANT"]) {
    const h = await foodstoryActionsHarness();
    h.context.role = role;
    h.context.loggedIn = role !== "NONE";
    const result = await h.actions.prepareFoodstory(h.createInput());
    assert.equal(result.ok, false);
    assert.equal(h.state.foodstoryConnection.length, 0);
    assert.equal(h.network.length, 0);
  }
  const h = await foodstoryActionsHarness();
  await h.create();
  h.context.businessId = 2;
  const result = await h.actions.probeFoodstory(h.startInput());
  assert.equal(result.ok, false);
  assert.equal(h.network.length, 0);
  assert.equal(h.state.foodstorySyncRun.length, 0);
});
test("read-only probe is native-owner guarded even with sync off and returns no credentials or job token", async () => {
  const h = await foodstoryActionsHarness();
  await h.create();
  h.actionEnv.FOODSTORY_SYNC_ENABLED = "0";
  const result = await h.actions.probeFoodstory(h.startInput());
  assert.equal(result.ok, true);
  assert.equal(result.value.status, "PREVIEW");
  assert.equal(h.network.length, 1);
  assert.equal(h.state.posBill.length, 0);
  assert.doesNotMatch(
    JSON.stringify(result),
    /leaseToken|sourceAccountId|transport|FOODSTORY_A|prefix|secret/i
  );
  const settings = await h.actions.readFoodstorySettings({ businessId: 1 });
  assert.equal(settings.ok, true);
  assert.equal(settings.value.enabled, false);
  assert.doesNotMatch(
    JSON.stringify(settings),
    /FOODSTORY_A|sourceAccountId|bucket|transport|synthetic-source|leaseToken/
  );
});
test("business switch, membership removal and role revocation during source I/O prevent financial completion", async () => {
  for (const mode of ["business", "membership", "role"]) {
    const h = await foodstoryActionsHarness();
    await h.setup();
    h.onFetch(() => {
      if (mode === "business") h.context.businessId = 2;
      if (mode === "membership")
        h.state.links = h.state.links.filter((l: any) => l.userId !== "alice");
      if (mode === "role")
        h.state.user.find((u: any) => u.id === "alice").role = "STAFF";
    });
    const result = await h.actions.retryFoodstory(h.startInput());
    assert.equal(h.network.length, 1, mode);
    assert.equal(result.ok, false, mode);
    assert.equal(h.state.posBill.length, 0, mode);
    assert.equal(h.state.foodstoryInvoiceLink.length, 0, mode);
  }
});
test("metadata readers scope history, omit invoice blobs and never turn missing ledger schema into zero sales", async () => {
  const h = await foodstoryActionsHarness();
  await h.setup();
  await h.finish((await h.begin("SYNC")).job);
  h.state.foodstorySyncRun.push({
    ...h.state.foodstorySyncRun[0],
    businessId: 2,
    id: "22222222-2222-4222-8222-222222222222",
  });
  const settings = await h.actions.readFoodstorySettings({ businessId: 1 });
  assert.equal(settings.ok, true);
  assert.equal(settings.value.runs.length, 2);
  assert.doesNotMatch(
    JSON.stringify(settings.value),
    /invoice-001|Extra rice|sourceData|materialized/
  );
  const query = h.queries.find(
    (q: any) => q.model === "foodstorySyncRun" && q.select
  );
  assert.equal(query.select.payload, undefined);
  const foreign = await h.actions.readFoodstoryPreview({
    businessId: 1,
    runId: "22222222-2222-4222-8222-222222222222",
    page: 1,
  });
  assert.equal(foreign.ok, false);
  h.db.foodstoryConnection.findMany = async () => {
    throw Object.assign(Error("missing source table"), { code: "P2021" });
  };
  const missing = await h.actions.readFoodstorySettings({ businessId: 1 });
  assert.equal(missing.ok, false);
  assert.equal(missing.message, "revenue.errUnavailable");
  assert.equal(h.state.posBill[0].netAmount, 100.25);
});
test("Excel reimport recognizes a tracked invoice and skips it without reparenting, overwriting or duplicating sales", async () => {
  const h = await foodstoryActionsHarness();
  await h.setup();
  await h.finish((await h.begin("SYNC")).job);
  const original = structuredClone(h.state.posBill[0]);
  h.context.rows = [{ ...original, id: h.f.invoice.invoice_id }];
  const result = await h.pos.importPosBills(h.form());
  assert.equal(result.ok, true);
  assert.equal(result.skipped, 1);
  assert.equal(result.inserted, 0);
  assert.equal(result.updated, 0);
  assert.equal(h.state.posBill.length, 1);
  assert.equal(stateText(h.state.posBill[0]), stateText(original));
  h.context.rows = [
    { ...original, id: h.f.invoice.invoice_id, netAmount: 999 },
  ];
  assert.equal((await h.pos.importPosBills(h.form())).ok, false);
  assert.equal(stateText(h.state.posBill[0]), stateText(original));
  h.context.rows = [{ ...original, id: "unknown-manual-id" }];
  const unknown = await h.pos.importPosBills(h.form());
  assert.equal(unknown.ok, false);
  assert.match(unknown.message, /AutomaticOverlap/);
  assert.equal(h.state.posBill.length, 1);
});
test("pausing allows Excel fallback on a new untracked day but does not permit duplicate unknown bills on a tracked day", async () => {
  const h = await foodstoryActionsHarness();
  await h.setup();
  await h.finish((await h.begin("SYNC")).job);
  await h.actions.pauseFoodstory({
    businessId: 1,
    connectionId: h.current().id,
    expectedVersion: h.current().version,
  });
  const original = structuredClone(h.state.posBill[0]);
  h.context.rows = [{ ...original, id: "other-id" }];
  assert.equal((await h.pos.importPosBills(h.form())).ok, false);
  h.context.rows = [
    {
      ...original,
      id: "new-day",
      businessDate: "2027-01-02",
      paymentDate: "2027-01-02",
      paidAt: new Date("2027-01-02T12:30:00Z"),
    },
  ];
  const next = await h.pos.importPosBills(h.form());
  assert.equal(next.ok, true);
  assert.equal(next.inserted, 1);
  assert.equal(h.state.posBill.length, 2);
});
test("password deletion checks current scope, fresh roles, actual displayed count and closed periods before touching data", async () => {
  const h = await foodstoryActionsHarness();
  await h.setup();
  await h.finish((await h.begin("SYNC")).job);
  const batch = h.state.posImportBatch[0],
    input = {
      id: batch.id,
      businessId: 1,
      expectedCount: 1,
      password: "fixture-delete-password",
    },
    before = structuredClone(h.state.posBill);
  for (const change of [
    { password: "wrong" },
    { businessId: 2 },
    { expectedCount: 2 },
  ])
    assert.equal(
      (await h.pos.deletePosBatch({ ...input, ...change })).ok,
      false
    );
  h.state.monthlyClosing.push({
    id: 1,
    businessId: 1,
    fiscalMonthId: 10,
    status: "CLOSED",
  });
  assert.equal((await h.pos.deletePosBatch(input)).ok, false);
  h.state.monthlyClosing = [];
  h.state.user.find((u: any) => u.id === "alice").role = "STAFF";
  assert.equal((await h.pos.deletePosBatch(input)).ok, false);
  assert.deepEqual(h.state.posBill, before);
  assert.equal(h.current().status, "ACTIVE");
});
test("confirmed owner deletion pauses the connector, retains immutable history, and never resurrects the removed invoice", async () => {
  const h = await foodstoryActionsHarness();
  await h.setup();
  await h.finish((await h.begin("SYNC")).job);
  const batch = h.state.posImportBatch[0],
    run = h.state.foodstorySyncRun.at(-1),
    result = await h.pos.deletePosBatch({
      id: batch.id,
      businessId: 1,
      expectedCount: 1,
      password: "fixture-delete-password",
    });
  assert.equal(result.ok, true);
  assert.equal(result.deletedBills, 1);
  assert.equal(h.state.posBill.length, 0);
  assert.equal(h.current().status, "PAUSED");
  assert.equal(h.state.foodstoryInvoiceLink[0].state, "OWNER_DELETED");
  assert.equal(h.state.foodstoryInvoiceLink[0].posBillId, null);
  const history = await h.actions.readFoodstoryPreview({
    businessId: 1,
    runId: run.id,
    page: 1,
  });
  assert.equal(history.ok, true);
  assert.equal(history.value.rows[0].netSatang, "10025");
  assert.equal(history.value.rows[0].operation, "INSERT");
  const probe = await h.begin("PROBE");
  await h.finish(probe.job);
  await h.activate();
  await h.finish((await h.begin("SYNC")).job);
  assert.equal(h.state.posBill.length, 0);
  assert.equal(h.state.foodstorySyncRun.at(-1).rowsSkipped, 1);
});
test("owner review of legacy overlap is saved without money changes, then claims the original bill once after activation", async () => {
  const h = await foodstoryActionsHarness();
  await h.create();
  const payload = await h.f.parse();
  h.state.posBill.push({
    businessId: 1,
    id: h.f.invoice.invoice_id,
    ...h.ledger.foodstoryPosProjection(payload.bills[0], payload.branch.name),
    importBatchId: 10,
  });
  const original = structuredClone(h.state.posBill),
    started = await h.begin();
  await h.finish(started.job);
  const preview = await h.actions.readFoodstoryPreview({
    businessId: 1,
    runId: started.runId,
    page: 1,
  });
  assert.equal(preview.ok, true);
  const row = preview.value.rows[0],
    candidate = row.candidates[0];
  const decision = {
    externalKey: row.externalKey,
    sourcePayloadHash: row.sourcePayloadHash,
    resolution: "CLAIM",
    posBillId: candidate.id,
    expectedProjectionHash: candidate.hash,
    overlapFingerprint: undefined,
  };
  const check = {
    businessId: 1,
    connectionId: h.current().id,
    expectedVersion: h.current().version,
    runId: started.runId,
    expectedRunVersion: preview.value.run.version,
    expectedPayloadHash: preview.value.run.payloadHash,
    decisions: [decision],
    confirm: true,
  };
  const saved = await h.actions.saveFoodstoryChecks(check);
  assert.equal(saved.ok, true);
  assert.equal(stateText(h.state.posBill), stateText(original));
  await h.activate();
  const run = h.state.foodstorySyncRun[0];
  const commitInput = {
    ...check,
    expectedVersion: h.current().version,
    expectedRunVersion: run.version,
  };
  const committed = await h.actions.confirmFoodstorySales(commitInput);
  assert.equal(committed.ok, true);
  assert.equal(h.state.posBill.length, 1);
  assert.equal(stateText(h.state.posBill), stateText(original));
  assert.equal(
    h.state.foodstoryInvoiceLink[0].posBillId,
    h.f.invoice.invoice_id
  );
  assert.equal(h.state.posImportBatch.length, 0);
  const repeat = await h.actions.confirmFoodstorySales(commitInput);
  assert.equal(repeat.ok, true);
  assert.equal(h.state.posBill.length, 1);
});
test("a changed invoice with the same export timestamp is reviewed, with current and source amounts bound to explicit owner confirmation", async () => {
  const h = await foodstoryActionsHarness();
  await h.setup();
  await h.finish((await h.begin("SYNC")).job);
  h.f.invoice.total_price = h.f.invoice.net_price = "110.25";
  const started = await h.begin("SYNC"),
    done = await h.finish(started.job);
  assert.equal(done.status, "REVIEW");
  assert.equal(h.state.posBill[0].netAmount, 100.25);
  const preview = await h.actions.readFoodstoryPreview({
      businessId: 1,
      runId: done.id,
      page: 1,
    }),
    row = preview.value.rows[0];
  assert.equal(row.reason, "SOURCE_VERSION");
  assert.equal(row.recordedNetSatang, "10025");
  assert.equal(row.netSatang, "11025");
  const input = {
    businessId: 1,
    connectionId: h.current().id,
    expectedVersion: h.current().version,
    runId: done.id,
    expectedRunVersion: preview.value.run.version,
    expectedPayloadHash: preview.value.run.payloadHash,
    decisions: [
      {
        externalKey: row.externalKey,
        sourcePayloadHash: row.sourcePayloadHash,
        resolution: "ACCEPT_SOURCE",
        posBillId: row.posBillId,
        expectedProjectionHash: row.expectedProjectionHash,
      },
    ],
    confirm: true,
  };
  const result = await h.actions.confirmFoodstorySales(input);
  assert.equal(result.ok, true);
  assert.equal(h.state.posBill.length, 1);
  assert.equal(h.state.posBill[0].netAmount, 110.25);
  assert.equal((await h.actions.confirmFoodstorySales(input)).ok, true);
  assert.equal(h.state.posBill[0].netAmount, 110.25);
});
test("global enablement does not authorize an unverified profile, and operator revocation during I/O blocks posting", async () => {
  const h = await foodstoryActionsHarness();
  h.profiles[0].activationApproved = false;
  h.actionEnv.FOODSTORY_CONNECTIONS_JSON = JSON.stringify(h.profiles);
  await h.create();
  const started = await h.begin("PROBE");
  await h.finish(started.job);
  await assert.rejects(() => h.activate(), /errApproval/);
  assert.equal(h.state.posBill.length, 0);
  const active = await foodstoryActionsHarness();
  await active.setup();
  active.onFetch(() => {
    active.actionEnv.FOODSTORY_CONNECTIONS_JSON = JSON.stringify(
      active.profiles.map((p: any) => ({ ...p, activationApproved: false }))
    );
  });
  const denied = await active.actions.retryFoodstory(active.startInput());
  assert.equal(denied.ok, false);
  assert.equal(denied.message, "foodstory.errApproval");
  assert.equal(active.state.posBill.length, 0);
});
