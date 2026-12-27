import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
const sql = readFileSync(
  new URL(
    "../prisma/migrations/20261227070000_financial_planning/migration.sql",
    import.meta.url
  ),
  "utf8"
);
const id = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const hash = "a".repeat(64);
const config = JSON.stringify({
  schemaVersion: 1,
  businessType: "RESTAURANT",
  mode: "PERCENT",
  fixed: [],
  rates: [],
  menus: [],
  openWeekdays: [1],
  closedDates: [],
  extraOpenDates: [],
  profitGoal: "0.00",
  costsConfirmed: true,
});
const cashConfig = JSON.stringify({
  schemaVersion: 1,
  accounts: [],
  physicalCash: "100.00",
  obligations: [],
  taxReserve: "0.00",
  workingBuffer: "0.00",
  assetsComplete: true,
  liabilitiesComplete: true,
  statementCoverageChecked: true,
});
async function db() {
  const d = new PGlite();
  await d.exec(
    `CREATE TABLE "Business"(id INTEGER PRIMARY KEY,name TEXT); CREATE TABLE "PosBill"(id TEXT PRIMARY KEY,"netAmount" DOUBLE PRECISION); CREATE TABLE "BankTransaction"(id INTEGER PRIMARY KEY,"businessId" INTEGER,deposit DOUBLE PRECISION); INSERT INTO "Business" VALUES(1,'Existing shop'),(2,'Other tenant'); INSERT INTO "PosBill" VALUES('original',12345.67); INSERT INTO "BankTransaction" VALUES(10,1,1000);`
  );
  return d;
}
const snapshot = `SELECT (SELECT json_agg(t) FROM "Business" t) businesses,(SELECT json_agg(t) FROM "PosBill" t) sales,(SELECT json_agg(t) FROM "BankTransaction" t) bank`;
const plan = (bid = 1, values = "") =>
  `INSERT INTO "FinancialPlanVersion"("businessId",id,version,"effectiveFrom","businessType",mode,"fixedSatang","contributionNumerator","contributionDenominator","profitGoalSatang",config,"requestKey","payloadHash","createdById") VALUES(${bid},'${id}',1,'2027-01-01','RESTAURANT','PERCENT',0,10000,10000,0,'${config}','${id}','${hash}','owner')${values}`;
const review = (bid = 1) =>
  `INSERT INTO "CashPositionReview"("businessId",id,version,"asOfDate","inputFingerprint","assetsSatang","liabilitiesSatang","taxReserveSatang","workingBufferSatang","withdrawableSatang","shortfallSatang",config,"accountSnapshot","requestKey","payloadHash","createdById","createdAt") VALUES(${bid},'${id}',1,'2027-01-01','${hash}',10000,0,0,0,10000,0,'${cashConfig}','[]','${id}','${hash}','owner','2027-01-02T00:00:00')`;
const audit = (bid = 1) =>
  `INSERT INTO "FinancialAudit"("businessId",id,action,"targetId","planVersionId",version,"payloadHash","actorId") VALUES(${bid},'${other}','PLAN_CREATE','${id}','${id}',1,'${hash}','owner')`;

test("the three-table planning migration preserves every existing business/sales/bank row", async () => {
  assert.doesNotMatch(
    sql,
    /(?:^|\n)\s*(?:UPDATE|DELETE|INSERT|DROP|TRUNCATE)\b/im
  );
  const altered = [...sql.matchAll(/ALTER TABLE "([^"]+)"/g)].map((m) => m[1]);
  assert.ok(
    altered.every((n) =>
      ["FinancialPlanVersion", "CashPositionReview", "FinancialAudit"].includes(
        n
      )
    )
  );
  const d = await db();
  try {
    const before = await d.query(snapshot);
    await d.exec("BEGIN;" + sql + "COMMIT;");
    assert.deepEqual((await d.query(snapshot)).rows, before.rows);
    for (const table of [
      "FinancialPlanVersion",
      "CashPositionReview",
      "FinancialAudit",
    ])
      assert.equal(
        (await d.query(`SELECT COUNT(*)::int AS n FROM "${table}"`)).rows[0].n,
        0
      );
  } finally {
    await d.close();
  }
});

test("planning schema validates real dates, money bounds, contribution, confirmations and cash identity", async () => {
  const d = await db();
  try {
    await d.exec(sql);
    await d.exec(plan());
    await d.exec(review());
    for (const mutation of [
      `UPDATE "FinancialPlanVersion" SET "fixedSatang"=-1`,
      `UPDATE "FinancialPlanVersion" SET "effectiveFrom"='2027-02-31'`,
      `UPDATE "FinancialPlanVersion" SET "effectiveFrom"='2027-01-02'`,
      `UPDATE "FinancialPlanVersion" SET "contributionDenominator"=0`,
      `UPDATE "FinancialPlanVersion" SET "config"='{}'`,
      `UPDATE "CashPositionReview" SET "withdrawableSatang"=999999`,
      `UPDATE "CashPositionReview" SET "asOfDate"='2027-02-29'`,
      `UPDATE "CashPositionReview" SET "createdAt"='2026-12-31T00:00:00'`,
      `UPDATE "CashPositionReview" SET "taxReserveSatang"=-1`,
      `UPDATE "CashPositionReview" SET "config"=jsonb_set(config,'{assetsComplete}','false')`,
    ])
      await assert.rejects(
        () => d.exec(mutation),
        /check constraint|date|range/i
      );
  } finally {
    await d.close();
  }
});

test("tenant composite keys reject a foreign audit target while allowing independent customer versions", async () => {
  const d = await db();
  try {
    await d.exec(sql);
    await d.exec(plan(2));
    await assert.rejects(() => d.exec(audit(1)), /foreign key/i);
    await d.exec(audit(2));
    await d.exec(plan(1));
    await d.exec(audit(1));
    await assert.rejects(() => d.exec(plan(99)), /foreign key/i);
    await assert.rejects(
      () => d.exec(`DELETE FROM "FinancialPlanVersion" WHERE "businessId"=1`),
      /foreign key/i
    );
  } finally {
    await d.close();
  }
});

test("idempotency/version uniqueness and failed audit writes roll back the complete new version", async () => {
  const d = await db();
  try {
    await d.exec(sql);
    await assert.rejects(
      () => d.exec("BEGIN;" + plan() + ";" + audit(2) + ";COMMIT;"),
      /foreign key/i
    );
    await d.exec("ROLLBACK;");
    assert.equal(
      (await d.query('SELECT COUNT(*)::int AS n FROM "FinancialPlanVersion"'))
        .rows[0].n,
      0
    );
    await d.exec(plan());
    await assert.rejects(() => d.exec(plan()), /duplicate key/i);
    await assert.rejects(
      () =>
        d.exec(
          plan()
            .replace(`'${id}',1,`, `'${other}',1,`)
            .replace(`'${id}','${hash}'`, `'${other}','${hash}'`)
        ),
      /duplicate key/i
    );
    const original = await d.query(snapshot);
    await d.exec(review());
    await assert.rejects(() => d.exec(review()), /duplicate key/i);
    assert.deepEqual((await d.query(snapshot)).rows, original.rows);
  } finally {
    await d.close();
  }
});
