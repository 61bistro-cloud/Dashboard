import assert from "node:assert/strict";
import { test } from "node:test";
import { foodstoryTransportFixture } from "./helpers/foodstory-transport.mts";
test("disabled sync does not open a network client or resolve credentials; an explicit read-only probe remains separate", async () => {
  const h = await foodstoryTransportFixture();
  await assert.rejects(
    () => h.run(async () => 1, { env: { FOODSTORY_SYNC_ENABLED: undefined } }),
    /foodstory.errTransportDisabled/
  );
  assert.equal(h.state.configs.length, 0);
  assert.equal(
    await h.run(async () => 42, {
      env: { FOODSTORY_SYNC_ENABLED: undefined },
      mode: "PROBE",
    }),
    42
  );
  assert.equal(h.state.destroyed, 1);
});
test("global sync cannot open an unverified profile; its owner-authorized read-only probe stays available", async () => {
  const h = await foodstoryTransportFixture();
  h.profile.activationApproved = false;
  await assert.rejects(
    () => h.run(async () => 1),
    /foodstory.errTransportDisabled/
  );
  assert.equal(h.state.configs.length, 0);
  assert.equal(await h.run(async () => 42, { mode: "PROBE" }), 42);
  assert.equal(h.state.destroyed, 1);
});
test("S3 uses the selected account credentials, fixed regional endpoint and only scoped list/get commands", async () => {
  const h = await foodstoryTransportFixture();
  await h.run(async (client: any) => {
    assert.equal(client.concurrency, 3);
    const objects = await client.listRevenue("2027-01-02", 1);
    assert.equal(objects.length, 4);
    const result = await client.readObject(objects[0]);
    assert.equal(
      Buffer.from(result.bytes).toString(),
      h.state.bytes.toString()
    );
  });
  assert.equal(
    h.state.configs[0].endpoint,
    "https://s3.ap-southeast-1.amazonaws.com"
  );
  assert.equal(
    h.state.configs[0].credentials.accessKeyId,
    "fixture-access-key"
  );
  assert.equal(
    h.state.calls[0].input.Prefix,
    "restaurant-A/FS200001/20270102/invoice.v1/"
  );
  assert.equal(h.state.calls[1].input.IfMatch, '"fixture-etag"');
  assert.ok(
    h.state.calls.every(
      (c: any) =>
        c.hasAbortSignal &&
        ["ListObjectsV2Command", "GetObjectCommand"].includes(c.name)
    )
  );
  assert.equal(h.state.destroyed, 1);
});
test("an S3 object outside this branch is refused before any read request", async () => {
  const h = await foodstoryTransportFixture();
  await assert.rejects(
    () =>
      h.run((client: any) =>
        client.readObject({
          ...h.objects()[0],
          key: "restaurant-A/FS999999/20270102/invoice.v1/20270101_FS999999_invoice.csv",
        })
      ),
    /foodstory.errTransportScope/
  );
  assert.equal(h.state.calls.length, 0);
  assert.equal(h.state.destroyed, 1);
});
test("changed S3 revisions and an oversized streaming body never produce an accepted source file", async () => {
  for (const flag of ["changed", "oversized"]) {
    const h = await foodstoryTransportFixture();
    h.state[flag] = true;
    await assert.rejects(
      () => h.run((client: any) => client.readObject(h.objects()[0])),
      new RegExp(
        flag === "changed"
          ? "foodstory.errTransportChanged"
          : "foodstory.errTransportSize"
      )
    );
    assert.equal(h.state.destroyed, 1);
  }
});
test("missing catalogs remain missing, while permission and unexpected provider errors expose only safe codes", async () => {
  const h = await foodstoryTransportFixture();
  h.state.rawError = { name: "NoSuchKey", message: "private upstream context" };
  assert.equal(
    await h.run((client: any) => client.readCatalog("branch")),
    null
  );
  for (const error of [
    { name: "AccessDenied", message: "private upstream secret" },
    Error("private upstream secret"),
  ]) {
    h.state.rawError = error;
    await assert.rejects(
      () => h.run((client: any) => client.readCatalog("branch")),
      (e: any) =>
        e.message.startsWith("foodstory.errTransport") &&
        !e.message.includes("private") &&
        e.cause === undefined
    );
  }
});
test("SFTP checks the pinned server identity and reads only canonical regular files", async () => {
  const h = await foodstoryTransportFixture("SFTP");
  await h.run(async (client: any) => {
    assert.equal(client.concurrency, 1);
    const objects = await client.listRevenue("2027-01-02", 1);
    assert.equal(objects.length, 4);
    const file = await client.readObject(objects[0]);
    assert.equal(Buffer.from(file.bytes).toString(), h.state.bytes.toString());
  });
  assert.equal(h.state.connects[0].host, "sftp.vendor.example");
  assert.equal(h.state.connects[0].username, "fixture-user");
  assert.equal(
    h.state.reads[0],
    "/drop/restaurant-A/FS200001/20270102/invoice.v1/20270101_FS200001_invoice.csv"
  );
  assert.equal(h.state.ended, 1);
});
test("a mismatched SFTP host key stops before file access and still closes the connection", async () => {
  const h = await foodstoryTransportFixture("SFTP");
  h.state.badHostKey = true;
  await assert.rejects(
    () => h.run(async () => 1),
    /foodstory.errTransportHostKey/
  );
  assert.equal(h.state.reads.length, 0);
  assert.equal(h.state.ended, 1);
});
test("SFTP symbolic links, redirected canonical paths and changed revisions are refused", async () => {
  for (const flag of ["symlink", "redirected", "changed"]) {
    const h = await foodstoryTransportFixture("SFTP");
    h.state[flag] = true;
    await assert.rejects(
      () => h.run((client: any) => client.readObject(h.objects()[0])),
      new RegExp(
        flag === "changed"
          ? "foodstory.errTransportChanged"
          : "foodstory.errTransportScope"
      )
    );
    if (flag !== "changed") assert.equal(h.state.reads.length, 0);
    assert.equal(h.state.ended, 1);
  }
});
test("SFTP bounds streaming downloads and closes even when a downstream validation fails", async () => {
  const h = await foodstoryTransportFixture("SFTP");
  h.state.oversized = true;
  await assert.rejects(
    () => h.run((client: any) => client.readObject(h.objects()[0])),
    /foodstory.errTransportSize/
  );
  assert.equal(h.state.ended, 1);
  const next = await foodstoryTransportFixture("SFTP");
  await assert.rejects(
    () =>
      next.run(async () => {
        throw Error("synthetic validation failed");
      }),
    /synthetic validation failed/
  );
  assert.equal(next.state.ended, 1);
});
