import assert from "node:assert/strict";
import { test } from "node:test";
import * as crypto from "node:crypto";
import * as stream from "node:stream";
import ExcelJS from "exceljs";
import { z } from "zod";
import { loadModules } from "./helpers/modules.mts";
import { foodstoryBatchFixture } from "./helpers/foodstory-batch.mts";
async function fixture() {
  const f = await foodstoryBatchFixture();
  const m = await loadModules("lib/foodstory-ledger.ts", {
    "node:crypto": crypto,
    "node:stream": stream,
    exceljs: { default: ExcelJS },
    zod: { z },
  });
  const wire = await loadModules("lib/accounting-wire.ts", {
    "node:crypto": crypto,
  });
  let payload = await f.parse();
  const scope = { ...f.scope };
  const plan = (overrides = {}) =>
    m.planFoodstoryImport({
      payload,
      connectionId: "c1",
      effectiveFrom: "2027-01-01",
      existing: [],
      links: [],
      ...overrides,
    });
  const row = (overrides = {}) => ({
    id: "legacy",
    businessId: 1,
    ...m.foodstoryPosProjection(payload.bills[0], payload.branch.name),
    ...overrides,
  });
  const link = (r: any, overrides = {}) => ({
    businessId: 1,
    connectionId: "c1",
    externalKey: payload.bills[0].externalKey,
    invoiceId: payload.bills[0].invoiceId,
    posBillId: r.id,
    state: "TRACKED",
    version: 1,
    sourcePayloadHash: payload.bills[0].payloadHash,
    sourceData: payload.bills[0],
    projectionHash: m.foodstoryPosHash(r),
    materialized: m.foodstoryPosSnapshot(r),
    sourcePostedAt: new Date(payload.bills[0].postedAt),
    manualOverride: false,
    ...overrides,
  });
  return {
    f,
    m,
    wire,
    scope,
    get payload() {
      return payload;
    },
    set payload(v) {
      payload = v;
    },
    plan,
    row,
    link,
  };
}
test("stored FoodStory JSONB validates after key reordering and keeps tender/change outside sales", async () => {
  const h = await fixture();
  const reordered = JSON.parse(
    JSON.stringify(h.wire.accountingWire(h.payload))
  );
  const decoded = h.m.decodeFoodstoryPayload(reordered, h.scope);
  assert.equal(decoded.bills[0].revenueSatang, "10025");
  assert.equal(h.plan()[0].projection.netAmount, 100.25);
  assert.equal(h.plan()[0].operation, "INSERT");
  assert.equal(
    h.plan()[0].posBillId,
    "foodstory:" + decoded.bills[0].externalKey
  );
});
test("corrupt decision, totals, source scope, original hash, timestamp and option extension fail closed", async () => {
  const h = await fixture();
  for (const change of [
    (p: any) => (p.totalRevenueSatang = "1"),
    (p: any) => (p.scope.businessId = 2),
    (p: any) => (p.bills[0].decision = "NON_REVENUE"),
    (p: any) => (p.bills[0].issued.businessDate = "2027-01-02"),
    (p: any) => (p.bills[0].lines[0].options[0].extendedSatang = "1"),
    (p: any) => (p.bills[0].monetary.net_price = "1"),
  ]) {
    const copy = structuredClone(h.payload);
    change(copy);
    assert.throws(
      () => h.m.decodeFoodstoryPayload(copy, h.scope),
      /foodstory.errPayload/
    );
  }
});
test("a repeated tracked invoice stays unchanged while another business/account/branch stays separate", async () => {
  const h = await fixture(),
    r = h.row(),
    l = h.link(r);
  assert.equal(h.plan({ existing: [r], links: [l] })[0].operation, "UNCHANGED");
  assert.throws(
    () => h.plan({ existing: [h.row({ businessId: 2 })] }),
    /errScope/
  );
  const other = { ...h.scope, sourceAccountId: "different-account" };
  assert.notEqual(
    h.f.core.foodstoryInvoiceKey(other, h.payload.bills[0].invoiceId),
    h.payload.bills[0].externalKey
  );
});
test("historical manual bills block automatic insert; an exact owner claim attaches without altering the bill", async () => {
  const h = await fixture(),
    r = h.row(),
    b = h.payload.bills[0];
  assert.equal(h.plan({ existing: [r] })[0].reason, "LEGACY_OVERLAP");
  const decision = {
    externalKey: b.externalKey,
    sourcePayloadHash: b.payloadHash,
    resolution: "CLAIM",
    posBillId: r.id,
    expectedProjectionHash: h.m.foodstoryPosHash(r),
  };
  const before = structuredClone(r);
  const claimed = h.plan({ existing: [r], decisions: [decision] })[0];
  assert.equal(claimed.operation, "CLAIM");
  assert.equal(claimed.projection, null);
  assert.deepEqual(r, before);
  assert.equal(
    h.plan({ existing: [h.row({ netAmount: 90 })], decisions: [decision] })[0]
      .reason,
    "LEGACY_CHANGED"
  );
  const wrong = h.row({ netAmount: 90 });
  assert.equal(
    h.plan({
      existing: [wrong],
      decisions: [
        { ...decision, expectedProjectionHash: h.m.foodstoryPosHash(wrong) },
      ],
    })[0].reason,
    "LEGACY_AMOUNT"
  );
});
test("explicit separate-sale decisions are bound to every current overlapping manual bill", async () => {
  const h = await fixture(),
    r = h.row(),
    preview = h.plan({ existing: [r] })[0];
  const decision = {
    externalKey: preview.bill.externalKey,
    sourcePayloadHash: preview.bill.payloadHash,
    resolution: "NEW",
    overlapFingerprint: preview.overlapFingerprint,
  };
  assert.equal(
    h.plan({ existing: [r], decisions: [decision] })[0].operation,
    "INSERT"
  );
  assert.equal(
    h.plan({
      existing: [r, h.row({ id: "later-manual-entry" })],
      decisions: [decision],
    })[0].reason,
    "LEGACY_OVERLAP"
  );
});
test("unexpected owner edits and an older changed export require review, never silent overwrite", async () => {
  const h = await fixture(),
    r = h.row(),
    l = h.link(r);
  assert.equal(
    h.plan({ existing: [h.row({ netAmount: 50 })], links: [l] })[0].reason,
    "MANUAL_CHANGE"
  );
  h.f.invoice.net_price = h.f.invoice.total_price = "110.25";
  h.f.posting("2027-01-03");
  h.payload = await h.f.parse();
  assert.equal(h.plan({ existing: [r], links: [l] })[0].operation, "UPDATE");
  assert.equal(
    h.plan({
      existing: [r],
      links: [{ ...l, sourcePostedAt: new Date("2027-01-03T00:00:00Z") }],
    })[0].reason,
    "OLDER_SOURCE"
  );
});
test("owner-deleted sales remain suppressed and invoices before the activation date are not imported", async () => {
  const h = await fixture(),
    r = h.row(),
    l = h.link(r, {
      state: "OWNER_DELETED",
      posBillId: null,
      manualOverride: true,
    });
  assert.equal(h.plan({ links: [l] })[0].reason, "OWNER_DELETED");
  assert.equal(
    h.plan({ effectiveFrom: "2027-01-02" })[0].reason,
    "BEFORE_START"
  );
});
test("negative invoice net and refund tender require a source-version-bound owner decision", async () => {
  const h = await fixture();
  h.f.invoice.net_price = h.f.invoice.total_price = "-100.25";
  h.payload = await h.f.parse();
  assert.equal(h.payload.totalRevenueSatang, null);
  assert.equal(h.plan()[0].reason, "REFUND");
  const b = h.payload.bills[0],
    d = {
      externalKey: b.externalKey,
      sourcePayloadHash: b.payloadHash,
      resolution: "NEW",
      refundNetSatang: "-10025",
    };
  assert.equal(h.plan({ decisions: [d] })[0].projection.netAmount, -100.25);
  assert.throws(
    () => h.plan({ decisions: [{ ...d, sourcePayloadHash: "a".repeat(64) }] }),
    /errStale/
  );
  assert.equal(
    h.m.decodeFoodstoryPayload(h.payload, h.scope).reviewRequired,
    true
  );
});
