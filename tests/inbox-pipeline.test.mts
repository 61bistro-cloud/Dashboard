import assert from "node:assert/strict";
import { test } from "node:test";
import { createHmac, randomUUID } from "node:crypto";
import {
  inboxHarness,
  botUser,
  channelSecret,
  groupId,
  lineUser,
  png,
} from "./helpers/inbox-db.mts";
const ok = (r: any) => assert.equal(r.ok, true, r.message);
const rejected = (r: any, message: string) => {
  assert.equal(r.ok, false);
  assert.equal(r.message, message);
};
const files = (h: any) =>
  h.state.documentInbox.filter((j: any) => j.kind !== "CONTROL");
const books = (h: any) =>
  JSON.stringify([h.state.bankTransaction, h.state.posBill, h.state.fixedCost]);
async function ready() {
  const h = await inboxHarness();
  await h.connect();
  await h.link();
  h.jobs.length = 0;
  h.network.length = 0;
  return h;
}
test("owner opt-in encrypts this channel and removes its plaintext copy without changing another shop or any financial row", async () => {
  const h = await inboxHarness(),
    financial = books(h),
    other = structuredClone(h.state.business[1]);
  await h.connect();
  const saved = h.state.lineInboxConnection[0];
  assert.ok(saved.secretCipher.startsWith("v1."));
  assert.ok(!saved.secretCipher.includes(channelSecret));
  assert.equal(h.state.business[0].lineChannelSecret, null);
  assert.deepEqual(h.state.business[1], other);
  assert.equal(books(h), financial);
});
test("credentials are authenticated to business and purpose, reject tampering and never disclose their plaintext in errors", async () => {
  const h = await inboxHarness();
  const value = h.crypto.sealInbox(1, "token", "private-token");
  assert.equal(h.crypto.openInbox(1, "token", value), "private-token");
  for (const [business, purpose, encoded] of [
    [2, "token", value],
    [1, "secret", value],
    [1, "token", value.slice(0, -3) + "BAD"],
  ])
    assert.throws(
      () => h.crypto.openInbox(business, purpose, encoded),
      /inbox.errEncryption/
    );
});
test("signed Verify records verification but schedules no Drive, scanner or LINE work", async () => {
  const h = await inboxHarness();
  await h.connect();
  const response = await h.send([]);
  assert.equal(response.status, 200);
  assert.ok(h.state.lineInboxConnection[0].verifiedWebhookAt);
  assert.equal(h.jobs.length, 0);
  assert.equal(h.network.length, 0);
});
test("wrong signatures, destination and scoped shop cannot enqueue documents", async () => {
  const h = await ready();
  const count = h.state.documentInbox.length;
  const body = JSON.stringify({ destination: botUser, events: [h.message()] });
  assert.equal(
    (
      await h.api.POST(
        new Request("https://test.invalid", {
          method: "POST",
          headers: { "x-line-signature": "forged" },
          body,
        }),
        { params: Promise.resolve({ businessId: "1" }) }
      )
    ).status,
    401
  );
  assert.equal((await h.send([h.message()], 2)).status, 404);
  const wrong = JSON.stringify({
    destination: "U" + "f".repeat(32),
    events: [],
  });
  assert.equal(
    (
      await h.api.POST(
        new Request("https://test.invalid", {
          method: "POST",
          headers: {
            "x-line-signature": createHmac("sha256", channelSecret)
              .update(wrong)
              .digest("base64"),
          },
          body: wrong,
        }),
        { params: Promise.resolve({ businessId: "1" }) }
      )
    ).status,
    401
  );
  assert.equal(h.state.documentInbox.length, count);
  assert.equal(h.network.length, 0);
});
test("durable intake commits before HTTP 200 and before any acknowledgement or download", async () => {
  const h = await ready();
  const response = await h.send([h.message()]);
  assert.equal(response.status, 200);
  assert.equal(files(h).length, 1);
  assert.equal(files(h)[0].status, "QUEUED");
  assert.equal(h.jobs.length, 1);
  assert.equal(h.network.length, 0);
  assert.ok(files(h)[0].replyTokenCipher.startsWith("v1."));
});
test("a failed database commit returns retryable 503 and persists neither jobs nor an acknowledgement", async () => {
  const h = await ready(),
    before = h.state.documentInbox.length;
  h.config.failCommit = true;
  assert.equal((await h.send([h.message()])).status, 503);
  assert.equal(h.state.documentInbox.length, before);
  assert.equal(h.jobs.length, 0);
  assert.equal(h.network.length, 0);
});
test("unlinked senders and unapproved groups cannot download or store customer files", async () => {
  const h = await inboxHarness();
  await h.connect();
  await h.send([h.message()]);
  assert.equal(h.state.documentInbox.at(-1).status, "DENIED");
  assert.equal(h.state.documentInbox.at(-1).fileName, "LINE event");
  await h.link();
  const group = h.message({
    source: { type: "group", groupId, userId: lineUser },
  });
  await h.send([group]);
  assert.equal(
    h.state.lineInboxGrant.find((g) => g.type === "GROUP").approved,
    false
  );
  assert.equal(h.state.documentInbox.at(-1).status, "DENIED");
  assert.equal(h.network.length, 0);
});
test("a group requires both an authenticated sender and explicit owner approval", async () => {
  const h = await ready();
  await h.send([
    h.message({ source: { type: "group", groupId, userId: lineUser } }),
  ]);
  const grant = h.state.lineInboxGrant.find((g) => g.type === "GROUP");
  ok(
    await h.actions.setInboxGrant({
      businessId: 1,
      id: grant.id,
      revision: grant.revision,
      approved: true,
      notifications: true,
    })
  );
  await h.send([
    h.message({ source: { type: "group", groupId, userId: lineUser } }),
  ]);
  assert.equal(files(h).at(-1).status, "QUEUED");
  await h.send([
    h.message({
      source: { type: "group", groupId, userId: "U" + "f".repeat(32) },
    }),
  ]);
  assert.equal(h.state.documentInbox.at(-1).status, "DENIED");
});
test("one-use linking codes expire, cannot be used in groups or reassigned to another LINE user", async () => {
  const h = await inboxHarness();
  await h.connect();
  const r = await h.actions.createInboxLink({ businessId: 1 });
  ok(r);
  await h.send([
    h.message({
      source: { type: "group", groupId, userId: lineUser },
      message: { type: "text", id: randomUUID(), text: "link " + r.value.code },
    }),
  ]);
  assert.equal(
    h.state.lineInboxGrant.filter((g) => g.type === "USER").length,
    0
  );
  h.state.lineInboxChallenge[0].expiresAt = new Date(Date.now() - 1);
  await h.send([
    h.message({
      message: { type: "text", id: randomUUID(), text: "link " + r.value.code },
    }),
  ]);
  assert.equal(
    h.state.lineInboxGrant.filter((g) => g.type === "USER").length,
    0
  );
  await h.link();
  const last = h.state.lineInboxChallenge.at(-1);
  assert.ok(last.consumedAt);
  await h.send([
    h.message({
      source: { type: "user", userId: "U" + "e".repeat(32) },
      message: { type: "text", id: randomUUID(), text: "link " + r.value.code },
    }),
  ]);
  assert.equal(
    h.state.lineInboxGrant.filter((g) => g.type === "USER").length,
    1
  );
});
test("redelivery with the same event ID does not enqueue, acknowledge or schedule a second copy", async () => {
  const h = await ready(),
    event = h.message();
  await h.send([event]);
  const count = h.state.documentInbox.length,
    jobs = h.jobs.length;
  await h.send([event]);
  assert.equal(h.state.documentInbox.length, count);
  assert.equal(h.jobs.length, jobs);
});
test("the full isolated pipeline stores privately, scans, classifies and awaits review without writing accounting", async () => {
  const h = await ready(),
    before = books(h);
  await h.send([h.message()]);
  await h.worker.processInboxQueue(1, 5);
  const file = files(h)[0];
  assert.equal(file.status, "PENDING_REVIEW");
  assert.equal(file.scanState, "CLEAN");
  assert.equal(file.kind, "RECEIPT");
  assert.ok(file.quarantineFileId);
  const order = h.network.map((n) => n.kind);
  assert.ok(order.indexOf("scan") < order.indexOf("classify"));
  assert.equal(books(h), before);
  assert.ok(h.state.lineInboxAudit.some((a) => a.action === "DOCUMENT_STATUS"));
});
test("scanner downtime retains the private original in quarantine and never runs parsers", async () => {
  const h = await ready();
  h.config.scanner = false;
  await h.send([h.message()]);
  await h.worker.processInboxQueue(1, 5);
  const file = files(h)[0];
  assert.equal(file.status, "QUARANTINED");
  assert.ok(file.quarantineFileId);
  assert.equal(h.network.filter((n) => n.kind === "classify").length, 0);
  h.config.scanner = true;
  file.nextAttemptAt = new Date(0);
  await h.worker.processInboxDocument(1, file.id);
  assert.equal(file.status, "PENDING_REVIEW");
});
test("an infected original cannot be parsed, downloaded or reset with the retry action", async () => {
  const h = await ready();
  h.config.scanResult = "INFECTED";
  await h.send([h.message()]);
  await h.worker.processInboxQueue(1, 5);
  const file = files(h)[0];
  assert.equal(file.scanState, "INFECTED");
  assert.equal(file.status, "FAILED");
  assert.equal(h.network.filter((n) => n.kind === "classify").length, 0);
  rejected(
    await h.actions.retryInboxDocument({
      businessId: 1,
      id: file.id,
      revision: file.revision,
    }),
    "inbox.errRetry"
  );
  const route = await h.load("app/api/documents/[id]/download/route.ts");
  assert.equal(
    (
      await route.GET(new Request(`https://test.invalid?business=1`), {
        params: Promise.resolve({ id: file.id }),
      })
    ).status,
    404
  );
});
test("a revoked group or web membership is rechecked before queued work can read files or send messages", async () => {
  const h = await ready();
  await h.send([h.message()]);
  const file = files(h)[0];
  h.state.userBusiness = h.state.userBusiness.filter(
    (m) => m.userId !== "owner"
  );
  await h.worker.processInboxDocument(1, file.id);
  assert.equal(file.status, "DENIED");
  assert.equal(h.network.length, 0);
});
test("parallel workers acquire only one lease and download the message once", async () => {
  const h = await ready();
  await h.send([h.message()]);
  const id = files(h)[0].id;
  const results = await Promise.all([
    h.worker.processInboxDocument(1, id),
    h.worker.processInboxDocument(1, id),
  ]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(h.network.filter((n) => n.kind === "download").length, 1);
});
test("a worker that loses its lease cannot finish or clear its replacement's lease", async () => {
  const h = await ready();
  await h.send([h.message()]);
  const file = files(h)[0],
    replacement = randomUUID();
  h.config.beforeDownload = () => {
    file.leaseToken = replacement;
    file.leaseUntil = new Date(Date.now() + 240000);
    file.revision++;
  };
  assert.equal(await h.worker.processInboxDocument(1, file.id), false);
  assert.equal(file.leaseToken, replacement);
  assert.equal(h.files.size, 0);
});
test("a crash after Drive storage recovers the reserved original without downloading or storing another copy", async () => {
  const h = await ready();
  await h.send([h.message()]);
  const file = files(h)[0];
  h.config.crashAfterStorage = true;
  await h.worker.processInboxDocument(1, file.id);
  assert.equal(h.files.size, 1);
  assert.ok(file.reservedFileId);
  assert.equal(file.quarantineFileId, null);
  h.config.crashAfterStorage = false;
  h.config.failDownload = true;
  file.nextAttemptAt = new Date(0);
  await h.worker.processInboxDocument(1, file.id);
  assert.equal(file.status, "PENDING_REVIEW");
  assert.equal(h.files.size, 1);
  assert.equal(h.network.filter((n) => n.kind === "download").length, 1);
});
test("same content in another event becomes a duplicate only within its own business", async () => {
  const h = await ready();
  await h.send([h.message()]);
  await h.worker.processInboxQueue(1, 5);
  await h.send([h.message()]);
  await h.worker.processInboxQueue(1, 5);
  assert.equal(files(h)[1].status, "DUPLICATE");
  assert.equal(files(h)[1].duplicateOfId, files(h)[0].id);
  assert.equal(h.files.size, 1);
  h.actor("foreign");
  h.select(2);
  ok(await h.webUpload());
  await h.worker.processInboxQueue(2, 5);
  const other = files(h).find((j) => j.businessId === 2);
  assert.equal(other.status, "PENDING_REVIEW");
  assert.equal(other.duplicateOfId, null);
});
test("web file retries are idempotent and a reused upload ID cannot change its owner or contents", async () => {
  const h = await inboxHarness(),
    id = randomUUID();
  const first = await h.webUpload(png, id);
  ok(first);
  ok(await h.webUpload(png, id));
  assert.equal(files(h).length, 1);
  assert.equal(h.files.size, 1);
  rejected(
    await h.webUpload(Buffer.concat([png, Buffer.from("different")]), id),
    "inbox.errStale"
  );
  h.actor("staff");
  rejected(await h.webUpload(png, id), "inbox.errStale");
});
test("staff cannot change permissions, test a bot or use another shop's selected ID", async () => {
  const h = await ready();
  h.actor("staff");
  rejected(
    await h.actions.testInboxConnection({ businessId: 1 }),
    "inbox.errAccess"
  );
  rejected(
    await h.actions.saveInboxConnection({
      businessId: 1,
      revision: 1,
      enabled: false,
    }),
    "inbox.errAccess"
  );
  h.actor("foreign");
  rejected(
    await h.actions.createInboxLink({ businessId: 1 }),
    "inbox.errAccess"
  );
  h.actor("owner");
  h.select(2);
  rejected(
    await h.actions.createInboxLink({ businessId: 1 }),
    "inbox.errBusiness"
  );
});
test("quota failures retain reviewed documents and retry the same notification idempotency key", async () => {
  const h = await ready();
  h.config.quota = false;
  await h.send([h.message()]);
  const file = files(h)[0];
  await h.worker.processInboxDocument(1, file.id);
  assert.equal(file.status, "PENDING_REVIEW");
  assert.equal(file.resultState, "RETRY");
  assert.equal(file.notificationError, "inbox.errLineQuota");
  file.nextAttemptAt = new Date(0);
  h.config.quota = true;
  await h.worker.processInboxDocument(1, file.id);
  assert.equal(file.resultState, "SENT");
  assert.equal(
    new Set(h.network.filter((n) => n.kind === "push").map((n) => n.retryKey))
      .size,
    1
  );
});
test("uncertain reply delivery is not retried through a second acknowledgement channel", async () => {
  const h = await ready();
  h.config.reply = "uncertain";
  await h.send([h.message()]);
  const file = files(h)[0];
  await h.worker.processInboxDocument(1, file.id);
  assert.equal(file.ackState, "UNKNOWN");
  assert.equal(h.network.filter((n) => n.kind === "reply").length, 1);
  assert.equal(h.network.filter((n) => n.kind === "push").length, 1);
});
test("download requires a clean unchanged original and a live owner/accountant role", async () => {
  const h = await inboxHarness();
  ok(await h.webUpload());
  await h.worker.processInboxQueue(1, 5);
  const file = files(h)[0],
    route = await h.load("app/api/documents/[id]/download/route.ts");
  const request = () =>
    route.GET(new Request("https://test.invalid?business=1"), {
      params: Promise.resolve({ id: file.id }),
    });
  const response = await request();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.ok(
    response.headers.get("content-disposition").startsWith("attachment")
  );
  h.files.get(file.quarantineFileId)!.bytes = Buffer.from("changed");
  assert.equal((await request()).status, 409);
  h.actor("staff");
  assert.equal((await request()).status, 403);
});
test("stale source changes and classification cannot overwrite a newer owner decision", async () => {
  const h = await ready();
  const grant = h.state.lineInboxGrant[0],
    revision = grant.revision;
  ok(
    await h.actions.setInboxGrant({
      businessId: 1,
      id: grant.id,
      revision,
      approved: false,
      notifications: false,
    })
  );
  rejected(
    await h.actions.setInboxGrant({
      businessId: 1,
      id: grant.id,
      revision,
      approved: true,
      notifications: true,
    }),
    "inbox.errStale"
  );
});
test("feature-off intake performs no queries or side effects", async () => {
  const h = await inboxHarness();
  h.config.enabled = false;
  const before = JSON.stringify(h.state);
  assert.equal((await h.send([h.message()])).status, 404);
  rejected(await h.webUpload(), "inbox.errDisabled");
  assert.equal(JSON.stringify(h.state), before);
  assert.equal(h.network.length, 0);
});
test("web uploads reserve a canonical original before background processing, so a later duplicate cannot replace it", async () => {
  const h = await inboxHarness();
  ok(await h.webUpload(png, randomUUID(), "first.png"));
  ok(await h.webUpload(png, randomUUID(), "second.png"));
  const first = files(h)[0],
    second = files(h)[1];
  assert.equal(second.status, "DUPLICATE");
  assert.equal(second.duplicateOfId, first.id);
  assert.equal(h.files.size, 1);
  await h.worker.processInboxQueue(1, 5);
  assert.equal(first.status, "PENDING_REVIEW");
  assert.equal(first.duplicateOfId, null);
});
test("an interrupted web upload can retry its reserved original without uploading its bytes a second time", async () => {
  const h = await inboxHarness();
  h.config.crashAfterStorage = true;
  const r = await h.webUpload();
  assert.equal(r.ok, false);
  const row = files(h)[0];
  assert.ok(row.reservedFileId);
  h.config.crashAfterStorage = false;
  ok(
    await h.actions.retryInboxDocument({
      businessId: 1,
      id: row.id,
      revision: row.revision,
    })
  );
  await h.worker.processInboxQueue(1, 5);
  assert.equal(row.status, "PENDING_REVIEW");
  assert.equal(h.files.size, 1);
  assert.equal(h.network.filter((n) => n.kind === "store").length, 1);
});
test("leaving a group revokes approval and notifications atomically", async () => {
  const h = await ready();
  await h.send([
    h.message({ source: { type: "group", groupId, userId: lineUser } }),
  ]);
  const g = h.state.lineInboxGrant.find((r) => r.type === "GROUP");
  ok(
    await h.actions.setInboxGrant({
      businessId: 1,
      id: g.id,
      revision: g.revision,
      approved: true,
      notifications: true,
    })
  );
  assert.equal(
    (
      await h.send([
        {
          type: "leave",
          webhookEventId: randomUUID(),
          source: { type: "group", groupId },
        },
      ])
    ).status,
    200
  );
  assert.equal(g.approved, false);
  assert.equal(g.notifications, false);
  assert.ok(g.revokedAt);
});
test("paused intake retains queued work for resumption rather than denying an authorized original", async () => {
  const h = await ready();
  await h.send([h.message()]);
  const row = files(h)[0];
  h.state.lineInboxConnection[0].enabled = false;
  await h.worker.processInboxDocument(1, row.id);
  assert.equal(row.status, "QUEUED");
  assert.equal(row.errorCode, "inbox.errPaused");
  assert.equal(h.network.length, 0);
  h.state.lineInboxConnection[0].enabled = true;
  row.nextAttemptAt = new Date(0);
  await h.worker.processInboxDocument(1, row.id);
  assert.equal(row.status, "PENDING_REVIEW");
});
test("notification retries stop when their original idempotency window has expired", async () => {
  const h = await ready();
  h.config.quota = false;
  await h.send([h.message()]);
  const row = files(h)[0];
  await h.worker.processInboxDocument(1, row.id);
  const count = h.network.filter((n) => n.kind === "push").length;
  row.resultFirstAttemptAt = new Date(Date.now() - 25 * 3600000);
  row.nextAttemptAt = new Date(0);
  h.config.quota = true;
  await h.worker.processInboxDocument(1, row.id);
  assert.equal(row.resultState, "UNKNOWN");
  assert.equal(h.network.filter((n) => n.kind === "push").length, count);
});
test("the existing public webhook URL routes an upgraded channel to durable intake and keeps another legacy shop's Verify working", async () => {
  const h = await ready(),
    route = await h.load("app/api/line/webhook/route.ts");
  const request = (destination: string, events: any[], secret: string) => {
    const body = JSON.stringify({ destination, events });
    return new Request("https://test.invalid/api/line/webhook", {
      method: "POST",
      headers: {
        "x-line-signature": createHmac("sha256", secret)
          .update(body)
          .digest("base64"),
      },
      body,
    });
  };
  assert.equal(
    (await route.POST(request(botUser, [h.message()], channelSecret))).status,
    200
  );
  assert.equal(files(h)[0].status, "QUEUED");
  assert.equal(
    (await route.POST(request("U" + "f".repeat(32), [], "b".repeat(32))))
      .status,
    200
  );
  assert.equal(h.state.business[1].lineChannelToken, "other-token");
});
test("a pending web quarantine is checked once even when its scanner has not been configured", async () => {
  const h = await inboxHarness();
  h.config.scanner = false;
  ok(await h.webUpload());
  await h.worker.processInboxQueue(1, 3);
  const row = files(h)[0];
  assert.equal(row.scanState, "UNAVAILABLE");
  assert.equal(row.errorCode, "inbox.errScanner");
  assert.equal(row.status, "QUARANTINED");
  assert.equal(await h.worker.processInboxQueue(1, 3), 0);
});
