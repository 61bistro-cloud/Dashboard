import assert from "node:assert/strict";
import { test } from "node:test";
import { Readable } from "node:stream";
import * as crypto from "node:crypto";
import * as domain from "../lib/inbox-domain.ts";
import { loadModules } from "./helpers/modules.mts";
import { inboxHarness, png } from "./helpers/inbox-db.mts";
async function storage() {
  const h = await inboxHarness(),
    data = new Map<string, any>();
  const traffic = { generated: 0, created: 0, downloaded: 0, loseReply: false };
  h.state.business[0].googleRefreshToken = "isolated-own-refresh";
  h.state.business[1].googleRefreshToken = "isolated-other-refresh";
  const lease = crypto.randomUUID(),
    doc = await h.db.documentInbox.create({
      data: {
        businessId: 1,
        origin: "WEB",
        id: crypto.randomUUID(),
        eventKey: "WEB:" + crypto.randomUUID(),
        createdById: "owner",
        fileName: "fixture.png",
        contentBytes: png.length,
        mimeType: "image/png",
        contentHash: crypto.createHash("sha256").update(png).digest("hex"),
        leaseToken: lease,
        leaseUntil: new Date(Date.now() + 240000),
      },
    });
  const api = {
    files: {
      generateIds: async () => {
        traffic.generated++;
        return { data: { ids: ["reserved-drive-" + traffic.generated] } };
      },
      create: async (q: any) => {
        traffic.created++;
        assert.equal(q.requestBody.parents, undefined);
        const row = h.state.documentInbox.find((r) => r.id === doc.id);
        assert.equal(row.reservedFileId, q.requestBody.id);
        if (data.has(q.requestBody.id))
          throw Object.assign(Error("already exists"), { code: 409 });
        const chunks: Buffer[] = [];
        for await (const part of q.media.body) chunks.push(Buffer.from(part));
        data.set(q.requestBody.id, {
          ...q.requestBody,
          bytes: Buffer.concat(chunks),
          ownedByMe: true,
          permissions: [{ type: "user", role: "owner" }],
        });
        if (traffic.loseReply)
          throw Error("lost response with private provider details");
        return { data: { id: q.requestBody.id } };
      },
      get: async (q: any) => {
        const file = data.get(q.fileId);
        if (!file) throw Object.assign(Error("not found"), { code: 404 });
        if (q.alt === "media") {
          traffic.downloaded++;
          return { data: Readable.from(file.bytes) };
        }
        return {
          data: { ...file, size: file.size ?? String(file.bytes.length) },
        };
      },
    },
  };
  const mod = await loadModules("lib/google.ts", {
    stream: { Readable },
    "node:crypto": crypto,
    googleapis: {
      google: {
        auth: {
          OAuth2: class {
            setCredentials() {}
          },
        },
        drive: () => api,
      },
    },
    "@/lib/prisma": { prisma: h.db },
    "@/lib/inbox-domain": domain,
  });
  const upload = (bytes = png) =>
    mod.storeInboxOriginal(
      1,
      doc.id,
      { name: doc.fileName, mimeType: "image/png", buffer: bytes },
      lease
    );
  return { h, mod, data, doc, traffic, lease, upload };
}
test("private originals reserve a durable Drive ID before upload and survive a lost create response", async () => {
  const s = await storage();
  s.traffic.loseReply = true;
  await assert.rejects(s.upload, /inbox.errPrivateStorage/);
  assert.equal(s.data.size, 1);
  s.traffic.loseReply = false;
  const id = await s.upload();
  assert.equal(s.traffic.generated, 1);
  assert.equal(s.data.size, 1);
  assert.equal(id, s.h.state.documentInbox[0].reservedFileId);
  assert.deepEqual(await s.mod.readInboxOriginal(1, s.doc.id, id), png);
});
test("a shared or foreign original is rejected before its media is downloaded", async () => {
  const s = await storage(),
    id = await s.upload();
  await assert.rejects(
    () => s.mod.readInboxOriginal(2, s.doc.id, id),
    /inbox.errPrivateStorage/
  );
  for (const permissions of [
    [{ type: "anyone", role: "reader" }],
    [{ type: "domain", role: "reader" }],
    [{ type: "user", role: "writer" }],
    [],
  ]) {
    s.data.get(id).permissions = permissions;
    await assert.rejects(
      () => s.mod.readInboxOriginal(1, s.doc.id, id),
      /inbox.errPrivateStorage/
    );
  }
  assert.equal(s.traffic.downloaded, 0);
});
test("the storage boundary rejects a stale worker lease and bytes changed from the pinned receipt hash", async () => {
  const s = await storage();
  await assert.rejects(
    () => s.upload(Buffer.concat([png, Buffer.from("different")])),
    /inbox.errFileChanged/
  );
  s.h.state.documentInbox[0].leaseToken = crypto.randomUUID();
  await assert.rejects(s.upload, /inbox.errLease/);
  assert.equal(s.traffic.generated, 0);
  assert.equal(s.traffic.created, 0);
});
test("stream download enforces its limit even when Drive metadata understates the size", async () => {
  const s = await storage(),
    id = await s.upload();
  const f = s.data.get(id);
  f.size = "1";
  f.bytes = Buffer.alloc(domain.MAX_LINE_DOCUMENT_BYTES + 1);
  await assert.rejects(
    () => s.mod.readInboxOriginal(1, s.doc.id, id),
    /inbox.errFileSize/
  );
});
