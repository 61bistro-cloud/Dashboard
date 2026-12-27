import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
const sql = readFileSync(
  new URL(
    "../prisma/migrations/20261227090000_statement_provenance/migration.sql",
    import.meta.url
  ),
  "utf8"
);
const id = "11111111-1111-4111-8111-111111111111",
  other = "22222222-2222-4222-8222-222222222222",
  hash = "a".repeat(64);
const original = {
  idx: 0,
  date: "2027-01-01",
  time: "10:00",
  description: "Customer",
  deposit: "50.00",
  withdraw: "0.00",
  balance: "1050.00",
  channel: "Mobile",
};
async function db() {
  const d = new PGlite();
  await d.exec(`
 CREATE TABLE "Business" (id integer PRIMARY KEY,name text);
 CREATE TABLE "FiscalMonth" (id integer PRIMARY KEY,"calendarYear" integer,"calendarMonth" integer);
 CREATE TABLE "BankAccount" (id integer PRIMARY KEY,"businessId" integer,code text,name text);
 CREATE TABLE "BankTransaction" (id integer PRIMARY KEY,"businessId" integer,"accountId" integer REFERENCES "BankAccount"(id) ON DELETE CASCADE,deposit double precision,CONSTRAINT "BankTransaction_owner_id_key" UNIQUE("businessId",id));
 CREATE TABLE "PosBill" (id text PRIMARY KEY,"netAmount" double precision);
 INSERT INTO "Business" VALUES(1,'Shop 1'),(2,'Shop 2');INSERT INTO "FiscalMonth" VALUES(10,2027,1);
 INSERT INTO "BankAccount" VALUES(10,1,'KBANK','Own bank'),(20,2,'SCB','Other bank');
 INSERT INTO "BankTransaction" VALUES(100,1,10,50),(200,2,20,100);INSERT INTO "PosBill" VALUES('original',12345.67);
 `);
  return d;
}
const beforeQuery = `SELECT (SELECT json_agg(t) FROM "Business" t) businesses,(SELECT json_agg(t) FROM "BankAccount" t) accounts,(SELECT json_agg(t) FROM "BankTransaction" t) bank,(SELECT json_agg(t) FROM "PosBill" t) sales`;
const batch = (bid = 1, account = 10, batchId = id) => {
  const manifest = JSON.stringify({
    schemaVersion: 1,
    calendarMonth: "2027-01",
    rows: [original],
    openingBalance: "1000.00",
  });
  const accountSnapshot = JSON.stringify({
    id: account,
    code: "KBANK",
    name: "Own bank",
    accountType: "BANK",
    active: true,
  });
  return `INSERT INTO "StatementImportBatch"("businessId",id,"accountId","fiscalMonthId",bank,"fileName","fileHash","fileBytes","parserVersion",manifest,"manifestHash","accountFingerprint","openingFingerprint","accountSnapshot","totalRows","createdById") VALUES(${bid},'${batchId}',${account},10,'KBANK','statement.pdf','${hash}',1000,1,'${manifest}','${hash}','${hash}','${hash}','${accountSnapshot}',1,'owner')`;
};
const link = (bid = 1, bankId = 100, batchId = id) =>
  `INSERT INTO "StatementImportRow"("businessId",id,"batchId","bankTransactionId","sourceIndex","sourceKey","originalRow","importedRow",adjusted) VALUES(${bid},'${other}','${batchId}',${bankId},0,'${hash}','${JSON.stringify(original)}','${JSON.stringify(original)}',false)`;
test("statement provenance adds only new tables and an existing-account ownership index without changing financial rows", async () => {
  assert.doesNotMatch(
    sql,
    /(?:^|\n)\s*(?:UPDATE|DELETE|INSERT|DROP|TRUNCATE)\b/im
  );
  const changed = [...sql.matchAll(/ALTER TABLE "([^"]+)"/g)].map((m) => m[1]);
  assert.ok(
    changed.every((s) =>
      ["StatementImportBatch", "StatementImportRow"].includes(s)
    )
  );
  const d = await db();
  try {
    const before = await d.query(beforeQuery);
    await d.exec("BEGIN;" + sql + "COMMIT;");
    assert.deepEqual((await d.query(beforeQuery)).rows, before.rows);
    assert.equal(
      (await d.query(`SELECT count(*)::int n FROM "StatementImportBatch"`))
        .rows[0].n,
      0
    );
  } finally {
    await d.close();
  }
});
test("tenant composite FKs prevent foreign accounts and bank rows; account deletion removes only its own import metadata", async () => {
  const d = await db();
  try {
    await d.exec(sql);
    await assert.rejects(() => d.exec(batch(2, 10)), /foreign key/i);
    await d.exec(batch());
    await assert.rejects(() => d.exec(link(1, 200)), /foreign key/i);
    await d.exec(link());
    await d.exec(batch(2, 20, other));
    await d.exec(`DELETE FROM "BankAccount" WHERE id=10`);
    assert.deepEqual(
      (await d.query(`SELECT "businessId" FROM "StatementImportBatch"`)).rows,
      [{ businessId: 2 }]
    );
    assert.equal(
      (await d.query(`SELECT count(*)::int n FROM "StatementImportRow"`))
        .rows[0].n,
      0
    );
    assert.equal(
      (
        await d.query(
          `SELECT count(*)::int n FROM "BankTransaction" WHERE "businessId"=2`
        )
      ).rows[0].n,
      1
    );
  } finally {
    await d.close();
  }
});
test("invalid counters, altered source indices, malformed manifests and repeated row identities are rejected", async () => {
  const d = await db();
  try {
    await d.exec(sql);
    await d.exec(batch());
    for (const statement of [
      `UPDATE "StatementImportBatch" SET status='COMMITTED'`,
      `UPDATE "StatementImportBatch" SET "fileHash"='invalid'`,
      `UPDATE "StatementImportBatch" SET "totalRows"=2`,
      `UPDATE "StatementImportBatch" SET manifest='{}'`,
      `UPDATE "StatementImportBatch" SET "fileBytes"=20971521`,
    ])
      await assert.rejects(() => d.exec(statement), /check constraint/i);
    await d.exec(link());
    await assert.rejects(() => d.exec(link()), /duplicate key/i);
    await assert.rejects(
      () => d.exec(`UPDATE "StatementImportRow" SET "sourceIndex"=1`),
      /check constraint/i
    );
  } finally {
    await d.close();
  }
});
test("an interrupted atomic application rolls back both new tables and the ownership index", async () => {
  const d = await db();
  try {
    const before = await d.query(beforeQuery);
    await assert.rejects(
      () => d.exec("BEGIN;" + sql + "SELECT 1/0;COMMIT;"),
      /division by zero/i
    );
    await d.exec("ROLLBACK;");
    assert.deepEqual((await d.query(beforeQuery)).rows, before.rows);
    assert.equal(
      (
        await d.query(
          `SELECT count(*)::int n FROM pg_class WHERE relname IN ('StatementImportBatch','StatementImportRow','BankAccount_businessId_id_key')`
        )
      ).rows[0].n,
      0
    );
  } finally {
    await d.close();
  }
});
