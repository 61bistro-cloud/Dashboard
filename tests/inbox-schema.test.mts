import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
const sql = readFileSync(
  new URL(
    "../prisma/migrations/20261214140000_line_document_inbox/migration.sql",
    import.meta.url
  ),
  "utf8"
);
const baseline = `CREATE TABLE "Business" (id INTEGER PRIMARY KEY,name TEXT); CREATE TABLE "User" (id TEXT PRIMARY KEY); CREATE TABLE "PosBill" (id TEXT PRIMARY KEY,"netAmount" NUMERIC); CREATE TABLE "BankTransaction" (id INTEGER PRIMARY KEY,deposit NUMERIC); CREATE TABLE "FixedCost" (id INTEGER PRIMARY KEY,amount NUMERIC); INSERT INTO "Business" VALUES(1,'Original'),(2,'Other'); INSERT INTO "User" VALUES('owner'),('staff'); INSERT INTO "PosBill" VALUES('original',12345.67); INSERT INTO "BankTransaction" VALUES(10,12000); INSERT INTO "FixedCost" VALUES(1,900);`;
const connection = (bid = 1) =>
  `INSERT INTO "LineInboxConnection" ("businessId","updatedAt") VALUES(${bid},NOW())`;
const group = (bid = 1, id = "group-1") =>
  `INSERT INTO "LineInboxGrant" ("businessId",id,type,"sourceId","updatedAt") VALUES(${bid},'${id}','GROUP','C${"a".repeat(32)}',NOW())`;
const document = (bid = 1, id = "document-1", event = "event-1") =>
  `INSERT INTO "DocumentInbox" ("businessId",id,origin,"eventKey","createdById","fileName","resultRetryKey","updatedAt") VALUES(${bid},'${id}','WEB','WEB:${event}','owner','receipt.png','retry-1',NOW())`;
async function database() {
  const db = new PGlite();
  await db.exec(baseline);
  return db;
}
test("the exact five-table migration preserves existing sales, bank records, costs and businesses", async () => {
  assert.doesNotMatch(
    sql,
    /(?:^|\n)\s*(?:DROP|INSERT|UPDATE|DELETE|TRUNCATE)\b/im
  );
  assert.equal([...sql.matchAll(/CREATE TABLE /g)].length, 5);
  const db = await database();
  try {
    const query =
      'SELECT (SELECT json_agg(t) FROM "Business" t) b,(SELECT json_agg(t) FROM "PosBill" t) p,(SELECT json_agg(t) FROM "BankTransaction" t) t,(SELECT json_agg(t) FROM "FixedCost" t) c';
    const before = await db.query(query);
    await db.exec("BEGIN;" + sql + "COMMIT;");
    assert.deepEqual((await db.query(query)).rows, before.rows);
    assert.equal(
      (await db.query('SELECT count(*)::int AS n FROM "DocumentInbox"')).rows[0]
        .n,
      0
    );
  } finally {
    await db.close();
  }
});
test("database rejects cross-business source and duplicate references", async () => {
  const db = await database();
  try {
    await db.exec(
      sql +
        connection() +
        ";" +
        connection(2) +
        ";" +
        group() +
        ";" +
        group(2, "foreign-group") +
        ";" +
        document() +
        ";" +
        document(2, "foreign-document") +
        ";"
    );
    await assert.rejects(
      () =>
        db.exec(
          `UPDATE "DocumentInbox" SET "sourceGrantId"='foreign-group' WHERE "businessId"=1`
        ),
      /foreign key/i
    );
    await assert.rejects(
      () =>
        db.exec(
          `UPDATE "DocumentInbox" SET "duplicateOfId"='foreign-document' WHERE "businessId"=1`
        ),
      /foreign key/i
    );
    await db.exec(
      `UPDATE "DocumentInbox" SET "sourceGrantId"='group-1' WHERE "businessId"=1`
    );
  } finally {
    await db.close();
  }
});
test("encrypted channel activation fails closed for missing identities and plaintext credentials", async () => {
  const db = await database();
  try {
    await db.exec(sql + connection() + ";");
    await assert.rejects(
      () => db.exec('UPDATE "LineInboxConnection" SET enabled=true'),
      /check constraint/i
    );
    await assert.rejects(
      () =>
        db.exec(`UPDATE "LineInboxConnection" SET "secretCipher"='plaintext'`),
      /check constraint/i
    );
    await assert.rejects(
      () =>
        db.exec(
          `UPDATE "LineInboxConnection" SET enabled=true,"secretCipher"='v1.1.test',"tokenCipher"='v1.1.test',"botBasicId"='@bot',"tokenCheckedAt"=NOW()`
        ),
      /check constraint/i
    );
    await db.exec(
      `UPDATE "LineInboxConnection" SET enabled=true,"secretCipher"='v1.1.test',"tokenCipher"='v1.1.test',"secretDigest"='${"a".repeat(64)}',"botUserId"='U${"b".repeat(32)}',"botBasicId"='@bot',"tokenCheckedAt"=NOW()`
    );
  } finally {
    await db.close();
  }
});
test("document state constraints enforce scanner approval, bounded metadata and paired leases", async () => {
  const db = await database();
  try {
    await db.exec(sql + connection() + ";" + document() + ";");
    for (const update of [
      `status='PENDING_REVIEW'`,
      `"scanState"='CLEAN'`,
      `"leaseToken"='worker'`,
      `"contentBytes"=20971521`,
      `"ackState"='FAKE_SUCCESS'`,
      `status='IMPORTED'`,
      `status='DUPLICATE',"contentHash"='${"a".repeat(64)}',"duplicateOfId"=id`,
    ])
      await assert.rejects(
        () => db.exec(`UPDATE "DocumentInbox" SET ${update}`),
        /check constraint/i
      );
    await db.exec(
      `UPDATE "DocumentInbox" SET "scanState"='CLEAN',"scanVersion"='test-scanner',"scannedAt"=NOW(),"quarantineFileId"='private-file',"contentHash"='${"a".repeat(64)}',status='PENDING_REVIEW'`
    );
  } finally {
    await db.close();
  }
});
test("a failed batch rolls back every durable inbox record and its audit entry", async () => {
  const db = await database();
  try {
    await db.exec(sql + connection() + ";");
    await assert.rejects(
      () =>
        db.exec(
          "BEGIN;" +
            document() +
            `;INSERT INTO "LineInboxAudit" ("businessId",id,action) VALUES(1,'audit','RECEIVED');` +
            document(1, "second", "event-1") +
            ";COMMIT;"
        ),
      /duplicate key/i
    );
    await db.exec("ROLLBACK;");
    assert.equal(
      (await db.query('SELECT count(*)::int AS n FROM "DocumentInbox"')).rows[0]
        .n,
      0
    );
    assert.equal(
      (await db.query('SELECT count(*)::int AS n FROM "LineInboxAudit"'))
        .rows[0].n,
      0
    );
  } finally {
    await db.close();
  }
});
test("only one canonical document can own a content hash in each business", async () => {
  const db = await database();
  const hash = "b".repeat(64);
  try {
    await db.exec(
      sql +
        connection() +
        ";" +
        connection(2) +
        ";" +
        document() +
        ";" +
        document(1, "second", "event-2") +
        ";" +
        document(2, "other-business") +
        ";"
    );
    await db.exec(
      `UPDATE "DocumentInbox" SET "contentHash"='${hash}',"canonicalHash"='${hash}' WHERE id='document-1'`
    );
    await assert.rejects(
      () =>
        db.exec(
          `UPDATE "DocumentInbox" SET "contentHash"='${hash}',"canonicalHash"='${hash}' WHERE id='second'`
        ),
      /duplicate key/i
    );
    await db.exec(
      `UPDATE "DocumentInbox" SET "contentHash"='${hash}',"canonicalHash"='${hash}' WHERE id='other-business'`
    );
    await assert.rejects(
      () =>
        db.exec(
          `UPDATE "DocumentInbox" SET "canonicalHash"='${"c".repeat(64)}' WHERE id='document-1'`
        ),
      /check constraint/i
    );
    await db.exec(
      `UPDATE "DocumentInbox" SET status='FAILED',"canonicalHash"=NULL WHERE id='document-1'`
    );
    await db.exec(
      `UPDATE "DocumentInbox" SET "contentHash"='${hash}',"canonicalHash"='${hash}' WHERE id='second'`
    );
  } finally {
    await db.close();
  }
});
