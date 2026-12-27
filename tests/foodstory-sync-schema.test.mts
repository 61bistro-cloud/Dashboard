import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
const sql = readFileSync(
  new URL(
    "../prisma/migrations/20261227120000_foodstory_connector/migration.sql",
    import.meta.url
  ),
  "utf8"
);
const c1 = "11111111-1111-4111-8111-111111111111",
  c2 = "22222222-2222-4222-8222-222222222222",
  run = "33333333-3333-4333-8333-333333333333",
  link = "44444444-4444-4444-8444-444444444444",
  hash = "a".repeat(64);
const config =
  '{"schemaVersion":1,"formatVersion":1,"ownershipConfirmed":false}';
async function fixture() {
  const db = new PGlite();
  await db.exec(
    `CREATE TABLE "Business"(id INTEGER PRIMARY KEY,name TEXT); CREATE TABLE "PosBill"("businessId" INTEGER,id TEXT,"netAmount" DOUBLE PRECISION,PRIMARY KEY("businessId",id)); CREATE TABLE "BankTransaction"(id INTEGER PRIMARY KEY,"businessId" INTEGER,deposit DOUBLE PRECISION); INSERT INTO "Business" VALUES(1,'Shop A'),(2,'Shop B'); INSERT INTO "PosBill" VALUES(1,'existing',1234.56),(2,'existing',999); INSERT INTO "BankTransaction" VALUES(1,1,100);`
  );
  return db;
}
const snapshot = `SELECT (SELECT json_agg(t) FROM "Business" t) businesses,(SELECT json_agg(t) FROM "PosBill" t) pos,(SELECT json_agg(t) FROM "BankTransaction" t) bank`;
const connection = (bid = 1, id = c1) =>
  `INSERT INTO "FoodstoryConnection"("businessId",id,"profileId","sourceAccountId","branchRef","effectiveFrom","profileFingerprint",config,"requestKey","payloadHash","createdById","updatedAt") VALUES(${bid},'${id}','${id}','account-${bid}','FS${bid}','2027-01-01','${hash}','${config}','${id}','${hash}','owner','2027-01-01')`;
const sync = (bid = 1, cid = c1, id = run) =>
  `INSERT INTO "FoodstorySyncRun"("businessId",id,"connectionId",kind,"profileFingerprint","postingDate","requestKey","createdById") VALUES(${bid},'${id}','${cid}','PROBE','${hash}','2027-01-02','${id}','owner')`;
const invoice = (bid = 1, cid = c1, last = run) =>
  `INSERT INTO "FoodstoryInvoiceLink"("businessId",id,"connectionId","sourceAccountId","branchRef","invoiceId","externalKey","receiptNumber","posBillId","sourcePayloadHash","sourceData","projectionHash",materialized,"lastRunId","sourcePostedAt","updatedAt") VALUES(${bid},'${link}','${cid}','account-${bid}','FS${bid}','invoice1','${hash}','R1','existing','${hash}','{}','${hash}','{}','${last}','2027-01-02','2027-01-02')`;
test("the proposed four-table connector schema changes no existing table or customer row", async () => {
  assert.doesNotMatch(
    sql,
    /(?:^|\n)\s*(?:DROP|TRUNCATE|DELETE|UPDATE|INSERT)\b/im
  );
  for (const [, name] of sql.matchAll(/ALTER TABLE "([^"]+)"/g))
    assert.ok(
      [
        "FoodstoryConnection",
        "FoodstorySyncRun",
        "FoodstoryInvoiceLink",
        "FoodstoryAudit",
      ].includes(name)
    );
  const db = await fixture();
  try {
    const before = (await db.query(snapshot)).rows;
    await db.exec("BEGIN;" + sql + "COMMIT;");
    assert.deepEqual((await db.query(snapshot)).rows, before);
    for (const name of [
      "FoodstoryConnection",
      "FoodstorySyncRun",
      "FoodstoryInvoiceLink",
      "FoodstoryAudit",
    ])
      assert.equal(
        (await db.query(`SELECT COUNT(*)::int AS n FROM "${name}"`)).rows[0].n,
        0
      );
  } finally {
    await db.close();
  }
});
test("source mappings, run provenance and actual POS links enforce business and connection boundaries", async () => {
  const db = await fixture();
  try {
    await db.exec(sql);
    await db.exec(connection());
    await db.exec(connection(2, c2));
    await db.exec(sync());
    await assert.rejects(() => db.exec(sync(2, c1)), /foreign key/i);
    await assert.rejects(() => db.exec(invoice(2, c2)), /foreign key/i);
    await db.exec(invoice());
    await assert.rejects(
      () => db.exec(`UPDATE "FoodstoryInvoiceLink" SET "branchRef"='FS2'`),
      /foreign key/i
    );
    await assert.rejects(
      () =>
        db.exec(
          `UPDATE "FoodstoryConnection" SET "sourceAccountId"='account-1',"branchRef"='FS1' WHERE "businessId"=2`
        ),
      /duplicate key/i
    );
    await assert.rejects(
      () => db.exec(`DELETE FROM "PosBill" WHERE "businessId"=1`),
      /foreign key/i
    );
    await db.exec(sync(2, c2));
    const third = "55555555-5555-4555-8555-555555555555";
    await db.exec(connection(1, third).replace("'FS1'", "'FS11'"));
    await db.exec(sync(1, third, link));
    await assert.rejects(
      () =>
        db.exec(
          `UPDATE "FoodstoryConnection" SET "verifiedRunId"='${link}',"verifiedAt"=now() WHERE "businessId"=1 AND id='${c1}'`
        ),
      /foreign key/i
    );
  } finally {
    await db.close();
  }
});
test("configuration, true calendar dates, complete leases and active-owner verification fail closed", async () => {
  const db = await fixture();
  try {
    await db.exec(sql);
    await db.exec(connection());
    for (const mutation of [
      `config='{}'`,
      `config='{"schemaVersion":1,"formatVersion":1}'`,
      `"effectiveFrom"='2027-02-29'`,
      `"version"=0`,
      `"status"='ACTIVE'`,
      `"leaseStartedAt"=now()`,
      `"leaseToken"='${c1}',"leaseStartedAt"=now(),"leaseUntil"=now()+interval '16 minutes'`,
      `"lastReportDate"='2026-12-31'`,
      `"lastErrorCode"='secret provider error'`,
    ])
      await assert.rejects(
        () => db.exec(`UPDATE "FoodstoryConnection" SET ${mutation}`),
        /check constraint|date|range/i
      );
  } finally {
    await db.close();
  }
});
test("runs cannot claim a completed or zero-sales report without a bounded source payload", async () => {
  const db = await fixture();
  try {
    await db.exec(sql);
    await db.exec(connection());
    await db.exec(sync());
    for (const mutation of [
      `"status"='COMMITTED'`,
      `"status"='COMMITTED',"finishedAt"=now()`,
      `"rowsTotal"=50001`,
      `"rowsTotal"=1,"rowsInserted"=2`,
      `"postingDate"='2027-02-31'`,
      `"reportDate"='2027-01-03'`,
      `decisions='{}'`,
    ])
      await assert.rejects(
        () => db.exec(`UPDATE "FoodstorySyncRun" SET ${mutation}`),
        /check constraint|date|range/i
      );
    await db.exec(
      `UPDATE "FoodstorySyncRun" SET "status"='MISSING',"finishedAt"=now(),"errorCode"='foodstory.errMissing'`
    );
    assert.equal(
      (await db.query(`SELECT "status" FROM "FoodstorySyncRun"`)).rows[0]
        .status,
      "MISSING"
    );
  } finally {
    await db.close();
  }
});
test("a failed audit transaction rolls back new records and owner deletion must retain suppression provenance", async () => {
  const db = await fixture();
  try {
    await db.exec(sql);
    const before = (await db.query(snapshot)).rows;
    await assert.rejects(
      () => db.exec("BEGIN;" + connection() + ";" + sync(2, c1) + ";COMMIT;"),
      /foreign key/i
    );
    await db.exec("ROLLBACK;");
    assert.equal(
      (await db.query(`SELECT COUNT(*)::int AS n FROM "FoodstoryConnection"`))
        .rows[0].n,
      0
    );
    await db.exec(connection());
    await db.exec(sync());
    await db.exec(invoice());
    await assert.rejects(
      () => db.exec(`UPDATE "FoodstoryInvoiceLink" SET "posBillId"=NULL`),
      /check constraint/i
    );
    await db.exec(
      `UPDATE "FoodstoryInvoiceLink" SET "posBillId"=NULL,"state"='OWNER_DELETED',"manualOverride"=true`
    );
    assert.deepEqual((await db.query(snapshot)).rows, before);
  } finally {
    await db.close();
  }
});
