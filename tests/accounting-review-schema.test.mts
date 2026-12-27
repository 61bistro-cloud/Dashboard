import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
const sql = readFileSync(
    new URL(
      "../prisma/migrations/20261228080000_receipt_evidence_review/migration.sql",
      import.meta.url
    ),
    "utf8"
  ),
  hash = "a".repeat(64);
const baseline = `CREATE TABLE "Business"(id integer PRIMARY KEY,name text);CREATE TABLE "FiscalMonth"(id integer PRIMARY KEY);
 CREATE TABLE "DriveFile"(id integer PRIMARY KEY,"businessId" integer,name text);
 CREATE TABLE "BankTransaction"(id integer PRIMARY KEY,"businessId" integer,amount double precision,UNIQUE("businessId",id));
 CREATE TABLE "PosBill"(id text PRIMARY KEY,amount double precision);CREATE TABLE "SupplierPurchase"(id integer PRIMARY KEY,amount double precision);
 INSERT INTO "Business" VALUES(1,'Own shop'),(2,'Other shop');INSERT INTO "FiscalMonth" VALUES(10);
 INSERT INTO "DriveFile" VALUES(100,1,'original.jpg'),(200,2,'other.jpg');INSERT INTO "BankTransaction" VALUES(1,1,500),(2,2,9999);
 INSERT INTO "PosBill" VALUES('original',12345.67);INSERT INTO "SupplierPurchase" VALUES(1,900),(2,9999);`;
const beforeSql = `SELECT (SELECT json_agg(t) FROM "Business"t) shops,(SELECT json_agg(t) FROM "DriveFile"t) files,(SELECT json_agg(t) FROM "BankTransaction"t) bank,(SELECT json_agg(t) FROM "PosBill"t) pos,(SELECT json_agg(t) FROM "SupplierPurchase"t) costs`;
const receipt = (id: string, bid = 1, file = 100) =>
  `INSERT INTO "ReceiptDraft"("businessId",id,"fileId",source,"sourceHash",payload,"payloadHash","createdById","updatedById","updatedAt") VALUES(${bid},'${id}',${file},'${JSON.stringify({ schemaVersion: 1, businessId: bid, driveFileId: "original-drive", name: "original.jpg" })}','${hash}','${JSON.stringify({ schemaVersion: 1, currency: "THB", items: [] })}','${hash}','owner','owner',now())`;
test("proposed review schema preserves all old financial rows and enforces scoped provenance and active duplicate identities", async (t) => {
  const d = new PGlite();
  try {
    await d.exec(baseline);
    const before = await d.query(beforeSql);
    assert.doesNotMatch(
      sql,
      /(?:^|\n)\s*(?:UPDATE|DELETE|INSERT|DROP|TRUNCATE)\b/im
    );
    assert.equal([...sql.matchAll(/CREATE TABLE/g)].length, 8);
    assert.ok(
      [...sql.matchAll(/ALTER TABLE "([^"]+)"/g)].every(
        (m) =>
          ![
            "Business",
            "FiscalMonth",
            "DriveFile",
            "BankTransaction",
            "PosBill",
            "SupplierPurchase",
          ].includes(m[1])
      )
    );
    await d.exec("BEGIN;" + sql + "COMMIT;");
    assert.deepEqual((await d.query(beforeSql)).rows, before.rows);
    await t.test(
      "foreign originals cannot enter another business's receipt journal",
      async () => {
        await assert.rejects(
          () => d.exec(receipt(randomUUID(), 2, 100)),
          /foreign key/i
        );
      }
    );
    const rid = randomUUID(),
      groupId = randomUUID();
    await d.exec(receipt(rid));
    await t.test(
      "bank and document allocations require the same tenant as their group",
      async () => {
        const snapshot = {
          id: groupId,
          businessId: 1,
          direction: "OUT",
          banks: [{ bankTransactionId: 1 }],
          documents: [{ receiptId: rid }],
          adjustments: [],
        };
        await d.exec(
          `INSERT INTO "EvidenceMatchGroup"("businessId",id,direction,snapshot,"payloadHash","createdById") VALUES(1,'${groupId}','OUT','${JSON.stringify(snapshot)}','${hash}','owner')`
        );
        await assert.rejects(
          () =>
            d.exec(
              `INSERT INTO "EvidenceBankAllocation" VALUES(1,'${groupId}',2,'${hash}',50000)`
            ),
          /foreign key/i
        );
        await d.exec(
          `INSERT INTO "EvidenceBankAllocation" VALUES(1,'${groupId}',1,'${hash}',50000)`
        );
        await assert.rejects(
          () =>
            d.exec(
              `INSERT INTO "EvidenceDocumentAllocation" VALUES(2,'${groupId}','${rid}','INVOICE','${hash}',50000)`
            ),
          /foreign key/i
        );
        await d.exec(
          `INSERT INTO "EvidenceDocumentAllocation" VALUES(1,'${groupId}','${rid}','INVOICE','${hash}',50000)`
        );
      }
    );
    await t.test(
      "original detachment keeps its tenant, immutable source and recognized history instead of cascading an expense away",
      async () => {
        await assert.rejects(
          () => d.exec(`DELETE FROM "DriveFile" WHERE id=100`),
          /foreign key/i
        );
        await d.exec(
          `UPDATE "ReceiptDraft" SET "fileId"=NULL WHERE "businessId"=1 AND id='${rid}';DELETE FROM "DriveFile" WHERE id=100`
        );
        const r = (
          await d.query(
            `SELECT "businessId","fileId","sourceHash" FROM "ReceiptDraft" WHERE id='${rid}'`
          )
        ).rows[0];
        assert.deepEqual(r, { businessId: 1, fileId: null, sourceHash: hash });
        assert.equal(
          (await d.query(`SELECT count(*)::int n FROM "SupplierPurchase"`))
            .rows[0].n,
          2
        );
      }
    );
    await t.test(
      "invalid review kinds, target budgets, malformed snapshots and negative allocations are rejected",
      async () => {
        await assert.rejects(
          () => d.exec(`UPDATE "EvidenceBankAllocation" SET "amountSatang"=-1`),
          /check constraint/i
        );
        await assert.rejects(
          () => d.exec(`UPDATE "ReceiptDraft" SET payload='{}'`),
          /check constraint/i
        );
        await assert.rejects(
          () =>
            d.exec(
              `INSERT INTO "CostTargetState"("businessId",key,source,"sourceId","fiscalMonthId","projectionHash","totalSatang","allocatedSatang","updatedAt") VALUES(1,'category:1:10','category',1,10,'${hash}',0,-1,now())`
            ),
          /check constraint/i
        );
        await d.exec(`DELETE FROM "BankTransaction" WHERE id=1`);
        assert.equal(
          (
            await d.query(
              `SELECT count(*)::int n FROM "EvidenceBankAllocation"`
            )
          ).rows[0].n,
          0
        );
        assert.equal(
          (await d.query(`SELECT count(*)::int n FROM "EvidenceMatchGroup"`))
            .rows[0].n,
          1
        );
        assert.equal(
          (
            await d.query(
              `SELECT count(*)::int n FROM "BankTransaction" WHERE "businessId"=2`
            )
          ).rows[0].n,
          1
        );
      }
    );
    await t.test(
      "active receipt and original identities prevent posting the same expense twice, with historical voids retained",
      async () => {
        const allocations = [
            { source: "supplier", sourceId: 1, amountSatang: "50000" },
          ],
          outcome = {
            schemaVersion: 1,
            mode: "ADD_NEW",
            receiptId: rid,
            receiptHash: hash,
            fiscalMonthId: 10,
            amountSatang: "50000",
            allocations,
          };
        const add = (id: string) =>
          `INSERT INTO "ExpenseRecognition"("businessId",id,"receiptId","activeReceiptId","fiscalMonthId",mode,"sourceKey","requestHash","receiptHash","amountSatang",allocations,outcome,"outcomeHash","createdById") VALUES(1,'${id}','${rid}','${rid}',10,'ADD_NEW','${hash}','${hash}','${hash}',50000,'${JSON.stringify(allocations)}','${JSON.stringify(outcome)}','${hash}','owner')`;
        const id = randomUUID();
        await d.exec(add(id));
        await assert.rejects(() => d.exec(add(randomUUID())), /duplicate key/i);
        await d.exec(
          `UPDATE "ExpenseRecognition" SET status='VOID',"activeReceiptId"=NULL,"sourceKey"=NULL,"documentKey"=NULL,"voidedAt"=now(),"voidedById"='owner' WHERE id='${id}'`
        );
        await d.exec(add(randomUUID()));
        assert.equal(
          (await d.query(`SELECT count(*)::int n FROM "ExpenseRecognition"`))
            .rows[0].n,
          2
        );
      }
    );
  } finally {
    await d.close();
  }
});
test("an interrupted additive review installation rolls back all new tables and the sole old-table ownership index", async () => {
  const d = new PGlite();
  try {
    await d.exec(baseline);
    const before = await d.query(beforeSql);
    await assert.rejects(
      () => d.exec("BEGIN;" + sql + "SELECT 1/0;COMMIT;"),
      /division by zero/i
    );
    await d.exec("ROLLBACK;");
    assert.deepEqual((await d.query(beforeSql)).rows, before.rows);
    assert.equal(
      (
        await d.query(
          `SELECT count(*)::int n FROM pg_class WHERE relname IN ('ReceiptDraft','ExpenseRecognition','DriveFile_businessId_id_key')`
        )
      ).rows[0].n,
      0
    );
  } finally {
    await d.close();
  }
});
