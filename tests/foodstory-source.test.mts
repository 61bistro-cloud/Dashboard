import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { test } from "node:test";
import { z } from "zod";
import { loadModules } from "./helpers/modules.mts";
import { foodstoryBatchFixture } from "./helpers/foodstory-batch.mts";
const profile = (n = 1): any => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  businessId: n,
  sourceAccountId: `account-${n}`,
  branchRef: `FS20000${n}`,
  prefix: `restaurant-${n}`,
  transport: {
    kind: "S3",
    bucket: `fixture-bucket-${n}`,
    region: "ap-southeast-1",
    accessKeyIdRef: `FOODSTORY_${n}_ACCESS_KEY`,
    secretAccessKeyRef: `FOODSTORY_${n}_SECRET_KEY`,
  },
});
test("operator approval defaults off per profile and is independent from the immutable account/branch binding", async () => {
  const h = await fixture(),
    p = profile(),
    profiles = h.source.readFoodstoryProfiles({
      FOODSTORY_CONNECTIONS_JSON: JSON.stringify([p]),
      FOODSTORY_SYNC_ENABLED: "1",
    });
  assert.equal(profiles[0].activationApproved, false);
  assert.equal(
    h.source.foodstoryProfileFingerprint(profiles[0]),
    h.source.foodstoryProfileFingerprint({
      ...profiles[0],
      activationApproved: true,
    })
  );
});
async function fixture() {
  const h = await foodstoryBatchFixture();
  const source = await loadModules("lib/foodstory-source.ts", {
    zod: { z },
    "node:crypto": crypto,
    "@/lib/foodstory-batch": h.core,
  });
  const read = (profiles: any[]) =>
    source.readFoodstoryProfiles({
      FOODSTORY_CONNECTIONS_JSON: JSON.stringify(profiles),
    });
  const objects = (reportDate: string, postingDate = "2027-01-05") =>
    h.core.FOODSTORY_REVENUE_FILES.map((name: any) => ({
      key: h.core.foodstoryRevenueKey(
        { ...h.base, postingDate, reportDate },
        name
      ),
      size: 100,
      version: '"fixture-etag"',
    }));
  return { ...h, source, read, objects };
}
test("sync is disabled by default and reading registry metadata never reads a credential value", async () => {
  const h = await fixture(),
    accessed: string[] = [];
  assert.equal(h.source.foodstorySyncEnabled({}), false);
  assert.equal(
    h.source.foodstorySyncEnabled({ FOODSTORY_SYNC_ENABLED: "true" }),
    false
  );
  assert.equal(
    h.source.foodstorySyncEnabled({ FOODSTORY_SYNC_ENABLED: "1" }),
    true
  );
  const env = new Proxy(
    { FOODSTORY_CONNECTIONS_JSON: JSON.stringify([profile()]) },
    {
      get(target, key: string) {
        accessed.push(key);
        return target[key as keyof typeof target];
      },
    }
  );
  assert.equal(h.source.readFoodstoryProfiles(env).length, 1);
  assert.deepEqual(accessed, ["FOODSTORY_CONNECTIONS_JSON"]);
  assert.equal(h.source.readFoodstoryProfiles({}).length, 0);
});
test("duplicate source/branch mappings, conflicting account prefixes and shared credential references are rejected", async () => {
  const h = await fixture(),
    a = profile(),
    b = profile(2);
  assert.equal(h.read([a, b]).length, 2);
  assert.throws(
    () =>
      h.read([
        a,
        { ...b, sourceAccountId: a.sourceAccountId, branchRef: a.branchRef },
      ]),
    /foodstory.errConfiguration/
  );
  const sameDestination = {
    ...b,
    prefix: a.prefix,
    transport: { ...b.transport, bucket: a.transport.bucket },
  };
  assert.throws(
    () => h.read([a, sameDestination]),
    /foodstory.errConfiguration/
  );
  assert.throws(
    () =>
      h.read([
        a,
        {
          ...b,
          transport: {
            ...b.transport,
            accessKeyIdRef: a.transport.accessKeyIdRef,
          },
        },
      ]),
    /foodstory.errConfiguration/
  );
});
test("a profile cannot be selected through another business, even with the correct public profile ID", async () => {
  const h = await fixture(),
    all = h.read([profile(), profile(2)]);
  assert.equal(
    h.source.foodstoryProfileForBusiness(all, 1, profile().id)?.businessId,
    1
  );
  assert.equal(
    h.source.foodstoryProfileForBusiness(all, 2, profile().id),
    null
  );
  assert.throws(
    () => h.source.foodstoryProfileForBusiness(all, 0, profile().id),
    /foodstory.errConfiguration/
  );
});
test("SFTP accepts a chroot root only with a pinned server key and one authentication method", async () => {
  const h = await fixture(),
    p = profile();
  p.transport = {
    kind: "SFTP",
    host: "sftp.vendor.example",
    root: "/",
    hostKeySha256: `SHA256:${"A".repeat(43)}`,
    usernameRef: "FOODSTORY_A_USER",
    passwordRef: "FOODSTORY_A_PASSWORD",
  };
  assert.equal(h.read([p])[0].transport.port, 22);
  const noKey = structuredClone(p);
  delete noKey.transport.hostKeySha256;
  assert.throws(() => h.read([noKey]), /foodstory.errConfiguration/);
  assert.throws(
    () =>
      h.read([
        {
          ...p,
          transport: { ...p.transport, privateKeyRef: "FOODSTORY_A_KEY" },
        },
      ]),
    /foodstory.errConfiguration/
  );
  assert.throws(
    () =>
      h.read([{ ...p, transport: { ...p.transport, root: "/root/../other" } }]),
    /foodstory.errConfiguration/
  );
});
test("secret resolution validates references again and never falls back to ambient AWS or database credentials", async () => {
  const h = await fixture(),
    p = h.read([profile()])[0];
  assert.throws(
    () =>
      h.source.resolveFoodstorySecrets(p, {
        AWS_ACCESS_KEY_ID: "ambient",
        AWS_SECRET_ACCESS_KEY: "ambient",
      }),
    /foodstory.errConfiguration/
  );
  const secrets = h.source.resolveFoodstorySecrets(p, {
    FOODSTORY_1_ACCESS_KEY: "fixture-A",
    FOODSTORY_1_SECRET_KEY: "fixture-private-A",
  });
  assert.equal(secrets.accessKeyId, "fixture-A");
  assert.equal(secrets.secretAccessKey, "fixture-private-A");
  assert.throws(
    () =>
      h.source.resolveFoodstorySecrets(
        {
          ...p,
          transport: { ...p.transport, secretAccessKeyRef: "DATABASE_URL" },
        },
        { DATABASE_URL: "must-not-read" }
      ),
    /foodstory.errConfiguration/
  );
});
test("profile fingerprints survive JSON key order changes but bind destination and branch changes", async () => {
  const h = await fixture(),
    p = profile();
  const fingerprint = h.source.foodstoryProfileFingerprint(p);
  assert.equal(
    h.source.foodstoryProfileFingerprint({
      transport: p.transport,
      prefix: p.prefix,
      branchRef: p.branchRef,
      sourceAccountId: p.sourceAccountId,
      businessId: p.businessId,
      id: p.id,
    }),
    fingerprint
  );
  assert.notEqual(
    h.source.foodstoryProfileFingerprint({ ...p, branchRef: "FS999999" }),
    fingerprint
  );
  assert.notEqual(
    h.source.foodstoryProfileFingerprint({
      ...p,
      prefix: "a-new-verified-folder",
    }),
    fingerprint
  );
});
test("discovery includes backfill dates and reports incomplete files without inventing empty sales days", async () => {
  const h = await fixture(),
    list = [...h.objects("2027-01-01"), ...h.objects("2027-01-04").slice(0, 2)];
  const found = h.source.discoverFoodstoryBundles(
    h.scope,
    "2027-01-05",
    1,
    list
  );
  assert.equal(found.length, 2);
  assert.equal(found[0].reportDate, "2027-01-01");
  assert.equal(found[0].complete, true);
  assert.equal(found[1].complete, false);
  assert.deepEqual(Array.from(found[1].missing), [
    "invoice-item-option",
    "payment-method",
  ]);
  assert.equal(
    h.source.discoverFoodstoryBundles(h.scope, "2027-01-05", 1, []).length,
    0
  );
  assert.equal(h.source.foodstoryCatalogPaths(h.scope).length, 14);
  assert.ok(
    h.source
      .foodstoryCatalogPaths(h.scope)
      .every((s: string) => s.startsWith("restaurant-A/catalogs/"))
  );
});
test("discovery refuses paths outside the selected account/branch/date and duplicate or oversized listings", async () => {
  const h = await fixture(),
    list = h.objects("2027-01-01");
  for (const changed of [
    [{ ...list[0], key: list[0].key.replace("restaurant-A", "restaurant-B") }],
    [{ ...list[0], key: list[0].key.replace("FS200001", "FS200002") }],
    [...list, list[0]],
    [{ ...list[0], size: 10 * 1024 * 1024 + 1 }],
    [{ ...list[0], version: "" }],
  ])
    assert.throws(
      () =>
        h.source.discoverFoodstoryBundles(h.scope, "2027-01-05", 1, changed),
      /foodstory.errConfiguration/
    );
  assert.throws(
    () =>
      h.source.discoverFoodstoryBundles(
        { ...h.scope, businessId: 0 },
        "2027-01-05",
        1,
        []
      ),
    /foodstory.errScope/
  );
});
