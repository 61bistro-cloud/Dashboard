import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
const sql = readFileSync(
  new URL(
    "../prisma/migrations/20261209140000_manual_revenue/migration.sql",
    import.meta.url
  ),
  "utf8"
);
const baseline = `CREATE TABLE "Business" (id INTEGER PRIMARY KEY,name TEXT); CREATE TABLE "FiscalMonth" (id INTEGER PRIMARY KEY); CREATE TABLE "BankTransaction" (id INTEGER PRIMARY KEY,"businessId" INTEGER NOT NULL,deposit DOUBLE PRECISION); CREATE TABLE "PosBill" (id TEXT PRIMARY KEY,"netAmount" DOUBLE PRECISION); CREATE TABLE "MonthlyClosing" (id INTEGER PRIMARY KEY,"netRevenue" DOUBLE PRECISION); INSERT INTO "Business" VALUES(1,'Original shop'),(2,'Other shop'); INSERT INTO "FiscalMonth" VALUES(7),(8); INSERT INTO "BankTransaction" VALUES(10,1,10000),(20,2,20000); INSERT INTO "PosBill" VALUES('original',12345.67); INSERT INTO "MonthlyClosing" VALUES(1,12345.67);`;
async function database() {
  const db = new PGlite();
  await db.exec(baseline);
  return db;
}
const sale = (businessId = 1, id = "sale-1", extra = "") =>
  `INSERT INTO "ManualSale" ("businessId",id,"fiscalMonthId","saleDate","customerName",reference,channel,note,"netSatang","vatSatang","totalSatang","creationKey","updatedAt","createdById","updatedById") VALUES (${businessId},'${id}',7,'2026-10-28','Customer','INV-1','TRANSFER','',1000000,0,1000000,'key',NOW(),'actor','actor') ${extra}`;
const receipt = (
  businessId = 1,
  saleId = "sale-1",
  bankId = "10",
  amount = "1000000"
) =>
  `INSERT INTO "RevenueReceipt" ("businessId",id,"saleId","bankTransactionId","receivedDate","amountSatang",method,note,"creationKey","updatedAt","createdById","updatedById") VALUES (${businessId},'receipt-1','${saleId}',${bankId},'2026-11-04',${amount},'TRANSFER','','key',NOW(),'actor','actor')`;

test("revenue migration is additive and leaves existing sales, closings and bank rows byte-equivalent", async () => {
  assert.doesNotMatch(
    sql,
    /(?:^|\n)\s*(?:UPDATE|DELETE|INSERT|DROP|TRUNCATE)\b/im
  );
  const db = await database();
  try {
    const before = await db.query(
      `SELECT (SELECT json_agg(t) FROM "Business" t) businesses,(SELECT json_agg(t) FROM "BankTransaction" t) bank,(SELECT json_agg(t) FROM "PosBill" t) sales,(SELECT json_agg(t) FROM "MonthlyClosing" t) closings`
    );
    await db.exec("BEGIN;" + sql + "COMMIT;");
    const after = await db.query(
      `SELECT (SELECT json_agg(t) FROM "Business" t) businesses,(SELECT json_agg(t) FROM "BankTransaction" t) bank,(SELECT json_agg(t) FROM "PosBill" t) sales,(SELECT json_agg(t) FROM "MonthlyClosing" t) closings`
    );
    assert.deepEqual(after.rows, before.rows);
    assert.equal(
      (await db.query('SELECT count(*)::int AS n FROM "RevenueSourceRule"'))
        .rows[0].n,
      0
    );
  } finally {
    await db.close();
  }
});

test("database composite keys reject cross-business sale and bank receipt links", async () => {
  const db = await database();
  try {
    await db.exec(sql);
    await db.exec(sale());
    await db.exec(sale(2, "other-sale"));
    await assert.rejects(
      () => db.exec(receipt(1, "sale-1", "20")),
      /foreign key/i
    );
    await assert.rejects(
      () => db.exec(receipt(1, "other-sale", "10")),
      /foreign key/i
    );
    await db.exec(receipt());
    await assert.rejects(
      () => db.exec('DELETE FROM "BankTransaction" WHERE id=10'),
      /foreign key/i
    );
  } finally {
    await db.close();
  }
});

test("database validates integer amounts, revenue source, calendar dates and idempotency keys", async () => {
  const db = await database();
  try {
    await db.exec(sql);
    await db.exec(sale());
    await assert.rejects(() => db.exec(sale()), /duplicate key/i);
    await assert.rejects(
      () =>
        db.exec(
          `INSERT INTO "RevenueSourceRule" VALUES(1,7,'ALL_DEPOSITS',NOW(),'actor')`
        ),
      /check constraint/i
    );
    await assert.rejects(
      () => db.exec(`UPDATE "ManualSale" SET "saleDate"='2026-02-30'`),
      /date|range/i
    );
    await assert.rejects(
      () => db.exec(`UPDATE "ManualSale" SET "netSatang"=900000`),
      /check constraint/i
    );
    await assert.rejects(
      () => db.exec(receipt(1, "sale-1", "10", "-1")),
      /check constraint/i
    );
    await assert.rejects(
      () => db.exec(receipt(1, "sale-1", "10", "0")),
      /check constraint/i
    );
    await db.exec(sale(2, "sale-1"));
  } finally {
    await db.close();
  }
});

test("failed receipt insertion rolls back its newly created sale in a real PostgreSQL transaction", async () => {
  const db = await database();
  try {
    await db.exec(sql);
    await assert.rejects(
      () =>
        db.exec(
          "BEGIN;" + sale() + ";" + receipt(1, "sale-1", "20") + ";COMMIT;"
        ),
      /foreign key/i
    );
    await db.exec("ROLLBACK;");
    assert.equal(
      (await db.query('SELECT count(*)::int AS n FROM "ManualSale"')).rows[0].n,
      0
    );
    assert.equal(
      (await db.query('SELECT count(*)::int AS n FROM "RevenueReceipt"'))
        .rows[0].n,
      0
    );
  } finally {
    await db.close();
  }
});
