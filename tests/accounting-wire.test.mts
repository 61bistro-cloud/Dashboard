import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { test } from "node:test";
import { loadModules } from "./helpers/modules.mts";
const fixture = () =>
  loadModules("lib/accounting-wire.ts", { "node:crypto": crypto });
test("JSONB roundtrips retain exact integer money, dates and stable fingerprints despite object key order", async () => {
  const h = await fixture(),
    value = {
      createdAt: new Date("2027-01-01T00:00:00Z"),
      amountSatang: 12345n,
      config: { z: 1, a: true },
    };
  const wire = h.accountingWire(value);
  assert.equal(
    JSON.stringify(wire),
    '{"amountSatang":"12345","config":{"a":true,"z":1},"createdAt":"2027-01-01T00:00:00.000Z"}'
  );
  const stored = JSON.parse(
    '{"createdAt":"2027-01-01T00:00:00.000Z","config":{"z":1,"a":true},"amountSatang":"12345"}'
  );
  assert.equal(h.accountingDigest(stored), h.accountingDigest(value));
});
test("arrays retain order, unknown remains null and shared noncyclic snapshots remain valid", async () => {
  const h = await fixture(),
    shared = { amount: "100.25" };
  assert.equal(h.accountingWire(null), null);
  assert.equal(
    JSON.stringify(h.accountingWire([shared, shared])),
    '[{"amount":"100.25"},{"amount":"100.25"}]'
  );
  assert.notEqual(h.accountingDigest([1, 2]), h.accountingDigest([2, 1]));
});
test("missing/nonfinite values, invalid dates and binary source buffers cannot turn into credible empty snapshots", async () => {
  const h = await fixture();
  for (const value of [
    undefined,
    NaN,
    Infinity,
    new Date("invalid"),
    Buffer.from("private source bytes"),
    new Map(),
    [undefined],
    Array(1),
  ])
    assert.throws(() => h.accountingWire(value), /accounting.errWire/);
});
test("cyclic or excessively nested data and executable serialization hooks are rejected", async () => {
  const h = await fixture(),
    cyclic: any = {};
  cyclic.self = cyclic;
  let nested: any = {};
  for (let i = 0; i < 70; i++) nested = { nested };
  let called = false;
  for (const value of [
    cyclic,
    nested,
    {
      toJSON: () => {
        called = true;
        return {};
      },
    },
  ])
    assert.throws(() => h.accountingWire(value), /accounting.errWire/);
  assert.equal(called, false);
});
