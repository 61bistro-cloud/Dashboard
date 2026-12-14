import assert from "node:assert/strict";
import { test } from "node:test";
import * as crypto from "node:crypto";
import * as zlib from "node:zlib";
import net from "node:net";
import tls from "node:tls";
import ExcelJS from "exceljs";
import { readFileSync } from "node:fs";
import { parseFoodstoryBuffer } from "../lib/foodstory-parser.ts";
import { parseBankStatement } from "../lib/kbank-parser.ts";
import { pdf } from "./helpers/bank-pdf.mts";
import { inboxHarness, png } from "./helpers/inbox-db.mts";
import { loadModules } from "./helpers/modules.mts";
import * as domain from "../lib/inbox-domain.ts";
async function client(fetch: typeof globalThis.fetch) {
  return loadModules(
    "lib/inbox-line-client.ts",
    { "@/lib/inbox-domain": domain },
    { fetch, AbortSignal }
  );
}
test("AES envelope supports key rotation and rejects malformed active keys", async () => {
  const c = await loadModules("lib/inbox-crypto.ts", { "node:crypto": crypto });
  const old = Buffer.alloc(32, 1).toString("base64"),
    active = Buffer.alloc(32, 2).toString("base64");
  const stored = c.sealInbox(7, "secret", "private-secret", {
    LINE_INBOX_KEY_ID: "old",
    LINE_INBOX_ENCRYPTION_KEY: old,
  });
  assert.equal(
    c.openInbox(7, "secret", stored, {
      LINE_INBOX_KEY_ID: "current",
      LINE_INBOX_ENCRYPTION_KEY: active,
      LINE_INBOX_PREVIOUS_KEYS: JSON.stringify({ old }),
    }),
    "private-secret"
  );
  assert.throws(
    () =>
      c.openInbox(7, "secret", stored, { LINE_INBOX_ENCRYPTION_KEY: active }),
    /inbox.errEncryption/
  );
  assert.equal(
    c.inboxEncryptionReady({ LINE_INBOX_ENCRYPTION_KEY: "short" }),
    false
  );
  assert.equal(
    c.inboxEncryptionReady({
      LINE_INBOX_KEY_ID: "invalid.key",
      LINE_INBOX_ENCRYPTION_KEY: active,
    }),
    false
  );
});
test("file validation reads content rather than trusting the file extension", async () => {
  const f = await loadModules("lib/inbox-files.ts", {
    "node:zlib": zlib,
    "@/lib/inbox-domain": domain,
  });
  assert.equal(f.inspectInboxFile(png), "image/png");
  assert.equal(
    f.inspectInboxFile(Buffer.from("date,total\n2026-10-01,123.45")),
    "text/csv"
  );
  assert.throws(
    () => f.inspectInboxFile(Buffer.from("<html>pretend receipt.pdf</html>")),
    /inbox.errUnsupported/
  );
  assert.throws(
    () => f.inspectInboxFile(Buffer.alloc(domain.MAX_LINE_DOCUMENT_BYTES + 1)),
    /inbox.errFileSize/
  );
});
test("real XLSX containers pass while corrupt, macro-like and oversized ZIP entries fail before a parser runs", async () => {
  const f = await loadModules("lib/inbox-files.ts", {
    "node:zlib": zlib,
    "@/lib/inbox-domain": domain,
  });
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Report").addRows([
    ["หมายเลขใบเสร็จ", "วันที่ชำระเงิน"],
    ["INV-1", "2026-10-01"],
  ]);
  const raw = Buffer.from(await book.xlsx.writeBuffer());
  assert.equal(
    f.inspectInboxFile(raw),
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
  const bomb = Buffer.from(raw),
    central = bomb.indexOf(Buffer.from("504b0102", "hex"));
  bomb.writeUInt32LE(100 * 1024 * 1024, central + 24);
  assert.throws(() => f.inspectInboxFile(bomb), /inbox.errFile/);
  const macro = Buffer.from(raw),
    original = Buffer.from("xl/styles.xml"),
    replacement = Buffer.from("xl/malwar.bin");
  assert.equal(original.length, replacement.length);
  for (
    let p = macro.indexOf(original);
    p >= 0;
    p = macro.indexOf(original, p + original.length)
  )
    replacement.copy(macro, p);
  assert.throws(() => f.inspectInboxFile(macro), /inbox.errFile/);
  assert.throws(
    () => f.inspectInboxFile(raw.subarray(0, raw.length - 3)),
    /inbox.errFile/
  );
});
test("LINE token failures are sanitized and never surface response bodies", async () => {
  const c = await client(
    async () => new Response("sensitive provider body", { status: 401 })
  );
  await assert.rejects(
    () => c.getInboxBot("private-token"),
    /^Error: inbox.errLineToken$/
  );
  const malformed = await client(async () =>
    Response.json({ userId: "wrong", basicId: "https://attacker.invalid" })
  );
  await assert.rejects(
    () => malformed.getInboxBot("token"),
    /inbox.errLineUnavailable/
  );
});
test("classification reuses the real bank extractor and both FoodStory workbook encodings without importing any rows", async () => {
  const f = await loadModules("lib/inbox-files.ts", {
    "node:zlib": zlib,
    "@/lib/inbox-domain": domain,
    "@/lib/foodstory-parser": { parseFoodstoryBuffer },
    "@/lib/kbank-parser": { parseBankStatement },
  });
  const bank = Buffer.from(
    pdf([
      [[20, "KASIKORNBANK"]],
      [
        [20, "01/10/69"],
        [95, "09:15"],
        [140, "refund"],
        [260, "1,000.00"],
        [350, "2,500.00"],
        [450, "K PLUS"],
      ],
    ])
  );
  assert.equal(
    (await f.classifyInboxFile(bank, "application/pdf")).kind,
    "BANK_STATEMENT"
  );
  for (const name of ["mobile-inline-whitespace.xlsx", "desktop-shared.xlsx"]) {
    const bytes = readFileSync(
      new URL("./fixtures/foodstory/" + name, import.meta.url)
    );
    assert.equal(
      (await f.classifyInboxFile(bytes, f.inspectInboxFile(bytes))).kind,
      "POS_REPORT"
    );
  }
});
test("chunked LINE content cannot exceed the byte limit even with a misleading Content-Length", async () => {
  const c = await client(
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(12 * 1024 * 1024));
            controller.enqueue(new Uint8Array(12 * 1024 * 1024));
            controller.close();
          },
        }),
        { headers: { "content-length": "1" } }
      )
  );
  await assert.rejects(
    () => c.getInboxLineFile("123", "token"),
    /inbox.errFileSize/
  );
});
test("push delivery checks quota and accepts only a verified idempotent 409 response", async () => {
  let posts = 0;
  const exhausted = await client(async (url, init) => {
    if (init?.method === "POST") posts++;
    return String(url).endsWith("/consumption")
      ? Response.json({ totalUsage: 10 })
      : Response.json({ type: "limited", value: 10 });
  });
  await assert.rejects(
    () =>
      exhausted.inboxPush("token", "recipient", "text", crypto.randomUUID()),
    /inbox.errLineQuota/
  );
  assert.equal(posts, 0);
  const retried = await client(async (_url, init) =>
    init?.method === "POST"
      ? new Response(null, {
          status: 409,
          headers: { "x-line-accepted-request-id": "original-request" },
        })
      : Response.json({ type: "none" })
  );
  await retried.inboxPush("token", "recipient", "text", crypto.randomUUID());
  const unknown = await client(async (_url, init) =>
    init?.method === "POST"
      ? new Response(null, { status: 409 })
      : Response.json({ type: "none" })
  );
  await assert.rejects(
    () => unknown.inboxPush("token", "recipient", "text", crypto.randomUUID()),
    /inbox.errLineUnavailable/
  );
});
test("reply timeout has uncertain status and is not falsely reported as delivered", async () => {
  const c = await client(async () => {
    throw Error("private transport details");
  });
  assert.equal(await c.inboxReply("token", "reply", "text"), "uncertain");
});
test("oversized webhook streams are rejected without persisting events or calling providers", async () => {
  const h = await inboxHarness();
  await h.connect();
  const before = h.state.documentInbox.length;
  const req = new Request("https://test.invalid", {
    method: "POST",
    body: new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array(domain.MAX_LINE_WEBHOOK_BYTES + 1));
        c.close();
      },
    }),
    duplex: "half",
    headers: { "x-line-signature": "forged" },
  } as any);
  assert.equal(
    (await h.api.POST(req, { params: Promise.resolve({ businessId: "1" }) }))
      .status,
    400
  );
  assert.equal(h.state.documentInbox.length, before);
  assert.equal(h.network.length, 0);
});
test("unlinked users cannot fill group grant slots or exhaust the authorized-document quota", async () => {
  const h = await inboxHarness();
  await h.connect();
  for (let n = 0; n < 55; n++)
    await h.send([
      h.message({
        source: {
          type: "group",
          groupId: "C" + n.toString(16).padStart(32, "0"),
          userId: "U" + "f".repeat(32),
        },
      }),
    ]);
  assert.equal(h.state.lineInboxGrant.length, 0);
  assert.equal(h.state.documentInbox.length, 50);
  await h.link();
  assert.equal((await h.send([h.message()])).status, 200);
  assert.equal(h.state.documentInbox.at(-1).status, "QUEUED");
});
test("ClamAV protocol integration fails closed for absent, remote plaintext and unknown scanner responses", async () => {
  const c = await loadModules("lib/inbox-scanner.ts", {
    "node:net": { default: net },
    "node:tls": { default: tls },
    "@/lib/inbox-domain": domain,
  });
  assert.equal(c.inboxScannerReady({}), false);
  assert.equal(
    c.inboxScannerReady({ LINE_INBOX_CLAMAV_HOST: "scanner.example.com" }),
    false
  );
  assert.equal((await c.scanInboxFile(png, {})).state, "UNAVAILABLE");
  for (const [reply, expected] of [
    ["stream: OK\0", "CLEAN"],
    ["stream: Test-Signature FOUND\0", "INFECTED"],
    ["unknown\0", "UNAVAILABLE"],
  ]) {
    const server = net.createServer((socket) => {
      let buffer = Buffer.alloc(0),
        header = false;
      socket.on("error", () => {});
      socket.on("data", (part) => {
        buffer = Buffer.concat([buffer, part]);
        if (!header) {
          if (buffer.length < 10) return;
          assert.equal(buffer.subarray(0, 10).toString(), "zINSTREAM\0");
          buffer = buffer.subarray(10);
          header = true;
        }
        while (buffer.length >= 4) {
          const length = buffer.readUInt32BE(0);
          if (buffer.length < length + 4) return;
          buffer = buffer.subarray(length + 4);
          if (!length) {
            socket.end(reply);
            return;
          }
        }
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve)
    );
    const address = server.address() as net.AddressInfo;
    try {
      assert.equal(
        (
          await c.scanInboxFile(png, {
            LINE_INBOX_CLAMAV_HOST: "127.0.0.1",
            LINE_INBOX_CLAMAV_PORT: String(address.port),
          })
        ).state,
        expected
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
});
