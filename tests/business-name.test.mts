import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { isSystemAdmin } from "../lib/system-admin-policy.ts";
import { loadModules } from "./helpers/modules.mts";

const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const operatorId = "cmpy7rtcv0000vfxkln0xtx4h";
async function harness() {
  let state = {
    users: [
      { id: "owner1", email: "one@example.com", role: "OWNER" },
      { id: "owner2", email: "two@example.com", role: "OWNER" },
      { id: operatorId, email: "operator@example.com", role: "OWNER" },
    ],
    links: [
      { userId: "owner1", businessId: 1 },
      { userId: "owner2", businessId: 2 },
    ],
    businesses: [
      {
        id: 1,
        name: "ร้านเดิม",
        slug: "shop-one",
        active: true,
        googleRefreshToken: "private-one",
        lineChannelToken: "line-one",
      },
      {
        id: 2,
        name: "Other shop",
        slug: "shop-two",
        active: true,
        googleRefreshToken: "private-two",
        lineChannelToken: "line-two",
      },
    ],
    financials: [
      { businessId: 1, netAmount: 100 },
      { businessId: 2, netAmount: 999 },
    ],
  };
  let actor: any = { id: "owner1", role: "OWNER", isSystemAdmin: false };
  let selectedId = 1,
    zeroCount = false,
    failCode = "";
  const writes: any[] = [],
    invalidated: any[] = [];
  const matches = (b: any, where: any) =>
    b.id === where.id &&
    b.active === where.active &&
    (where.name === undefined || b.name === where.name) &&
    (!where.users ||
      state.links.some(
        (l) =>
          l.businessId === b.id &&
          l.userId === where.users.some.userId &&
          state.users.some(
            (u) => u.id === l.userId && u.role === where.users.some.user.role
          )
      ));
  const db = {
    user: {
      findUnique: async ({ where }: any) =>
        state.users.find((u) => u.id === where.id) ?? null,
    },
    business: {
      findFirst: async ({ where }: any) =>
        state.businesses.find((b) => matches(b, where)) ?? null,
      updateMany: async ({ where, data }: any) => {
        assert.deepEqual(Object.keys(data), ["name"]);
        if (zeroCount) return { count: 0 };
        const b = state.businesses.find((b) => matches(b, where));
        if (!b) return { count: 0 };
        Object.assign(b, data);
        writes.push(plain({ where, data }));
        return { count: 1 };
      },
    },
  };
  const prisma = {
    $transaction: async (fn: any, options: any) => {
      assert.equal(options.isolationLevel, "Serializable");
      if (failCode)
        throw Object.assign(Error("database unavailable"), { code: failCode });
      const before = plain(state);
      try {
        return await fn(db);
      } catch (e) {
        state = before;
        throw e;
      }
    },
  };
  const actions = await loadModules("app/(app)/business-name-actions.ts", {
    zod: { z },
    "@/auth": { auth: async () => (actor ? { user: actor } : null) },
    "@/lib/prisma": { prisma },
    "@/lib/system-admin-policy": { isSystemAdmin },
    "@/lib/business": {
      requireBusiness: async () => {
        const b = state.businesses.find((b) => b.id === selectedId);
        if (!b) throw Error("No current business");
        return b;
      },
    },
    "next/cache": {
      revalidatePath: (...args: any[]) => invalidated.push(args),
    },
  });
  return {
    run: (overrides: any = {}) =>
      actions.renameOwnBusiness({
        businessId: 1,
        expectedName: "ร้านเดิม",
        name: "  ร้านใหม่ Kamlai  ",
        ...overrides,
      }),
    state: () => state,
    writes,
    invalidated,
    setActor: (value: any) => {
      actor = value;
    },
    select: (id: number) => {
      selectedId = id;
    },
    zero: () => {
      zeroCount = true;
    },
    fail: (code: string) => {
      failCode = code;
    },
  };
}

test("an owner changes only their selected shop's name, preserving IDs, integrations, other shops and financial data", async () => {
  const h = await harness(),
    before = plain(h.state());
  const result = await h.run();
  assert.equal(result.ok, true);
  assert.equal(result.name, "ร้านใหม่ Kamlai");
  before.businesses[0].name = "ร้านใหม่ Kamlai";
  assert.deepEqual(h.state(), before);
  assert.deepEqual(h.invalidated, [["/", "layout"]]);
});

test("anonymous users, accountants and staff cannot rename any shop", async () => {
  for (const actor of [
    null,
    { id: "owner1", role: "STAFF" },
    { id: "owner1", role: "ACCOUNTANT" },
  ]) {
    const h = await harness(),
      before = plain(h.state());
    h.setActor(actor);
    assert.equal((await h.run()).ok, false);
    assert.deepEqual(h.state(), before);
    assert.equal(h.writes.length, 0);
  }
});

test("a foreign business ID and a switched-business stale tab cannot write", async () => {
  for (const switched of [false, true]) {
    const h = await harness(),
      before = plain(h.state());
    if (switched) h.select(2);
    const result = await h.run(
      switched ? {} : { businessId: 2, expectedName: "Other shop" }
    );
    assert.equal(result.ok, false);
    assert.equal(result.refresh, true);
    assert.deepEqual(h.state(), before);
    assert.equal(h.writes.length, 0);
  }
});

test("forged system-admin flags cannot rename a different tenant even with a forged current-business selection", async () => {
  const h = await harness(),
    before = plain(h.state());
  h.setActor({ id: "owner1", role: "OWNER", isSystemAdmin: true });
  h.select(2);
  assert.equal(
    (await h.run({ businessId: 2, expectedName: "Other shop" })).ok,
    false
  );
  assert.deepEqual(h.state(), before);
});

test("membership revocation, live role changes and inactive businesses stop old owner sessions", async () => {
  for (const change of ["membership", "role", "deleted", "inactive"]) {
    const h = await harness();
    if (change === "membership") h.state().links = [];
    if (change === "role") h.state().users[0].role = "ACCOUNTANT";
    if (change === "deleted") h.state().users.shift();
    if (change === "inactive") h.state().businesses[0].active = false;
    const before = plain(h.state());
    assert.equal((await h.run()).ok, false);
    assert.deepEqual(h.state(), before);
  }
});

test("real system operators can rename their selected business without a membership link", async () => {
  const h = await harness();
  h.setActor({ id: operatorId, role: "OWNER", isSystemAdmin: true });
  h.select(2);
  assert.equal(
    (await h.run({ businessId: 2, expectedName: "Other shop" })).ok,
    true
  );
  assert.equal(h.state().businesses[0].name, "ร้านเดิม");
});

test("blank, invisible, oversized, control-character and forged inputs are rejected", async () => {
  for (const input of [
    { name: "  " },
    { name: "\u200b\u2060" },
    { name: "x".repeat(81) },
    { name: "shop\nname" },
    { businessId: "1" },
    { slug: "other" },
  ]) {
    const h = await harness(),
      before = plain(h.state());
    assert.equal((await h.run(input)).ok, false);
    assert.deepEqual(h.state(), before);
    assert.equal(h.writes.length, 0);
  }
});

test("stale names, lost compare-and-set races and serializable conflicts cannot overwrite a newer name", async () => {
  for (const change of ["name", "race", "transaction"]) {
    const h = await harness();
    if (change === "name") h.state().businesses[0].name = "ชื่อจากอีกหน้าต่าง";
    if (change === "race") h.zero();
    if (change === "transaction") h.fail("P2034");
    const before = plain(h.state());
    const result = await h.run();
    assert.equal(result.ok, false);
    assert.equal(result.refresh, true);
    assert.deepEqual(h.state(), before);
    assert.equal(h.invalidated.length, 0);
  }
});

test("unchanged names do not write, and database failures preserve the original name", async () => {
  const h = await harness();
  assert.equal((await h.run({ name: "ร้านเดิม" })).ok, true);
  assert.equal(h.writes.length, 0);
  const failing = await harness(),
    before = plain(failing.state());
  failing.fail("UNAVAILABLE");
  assert.equal((await failing.run()).ok, false);
  assert.deepEqual(failing.state(), before);
});
