// Read-only, consistent Neon snapshot. Never executes restore or mutation SQL.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
const tables = [
  "FiscalYear",
  "FiscalMonth",
  "Employee",
  "EmployeePayroll",
  "PayrollExtra",
  "Supplier",
  "SupplierPurchase",
  "FixedCostCategory",
  "FixedCost",
  "MonthlyRevenueOverride",
  "PosBill",
  "PosImportBatch",
  "BankAccount",
  "AccountOpening",
  "TransactionCategory",
  "BankTransaction",
  "MonthlyClosing",
  "ClosingAdjustment",
  "ClosingLog",
  "ReconItem",
  "ReconEntry",
  "DriveFile",
];
const out = process.argv[2];
if (!out || !process.env.DATABASE_URL)
  throw Error(
    "Usage: node --env-file=.env --use-env-proxy scripts/data-integrity.mjs /private/path/snapshot.json [baseline.json]"
  );
try {
  const connection = process.env.DATABASE_URL;
  const endpoint = new URL(connection);
  if (!endpoint.hostname.endsWith(".neon.tech"))
    throw Error("Neon connection required");
  const headers = {
    "Content-Type": "application/json",
    "Neon-Connection-String": connection,
    "Neon-Raw-Text-Output": "true",
    "Neon-Array-Mode": "false",
    "Neon-Batch-Read-Only": "true",
    "Neon-Batch-Isolation-Level": "RepeatableRead",
  };
  // Discover optional additive tables before taking the consistent data snapshot.
  // This keeps old databases readable without omitting the new ledger from backups.
  const optionalFamilies = [
    [
      "BankMovementReview",
      "ReceiptDraft",
      "EvidenceMatchGroup",
      "EvidenceBankAllocation",
      "EvidenceDocumentAllocation",
      "CostTargetState",
      "ExpenseRecognition",
      "AccountingReviewAudit",
    ],
    [
      "FoodstoryConnection",
      "FoodstorySyncRun",
      "FoodstoryInvoiceLink",
      "FoodstoryAudit",
    ],
    ["StatementImportBatch", "StatementImportRow"],
    ["FinancialPlanVersion", "CashPositionReview", "FinancialAudit"],
    ["RevenueSourceRule", "ManualSale", "RevenueReceipt"],
    [
      "LineInboxConnection",
      "LineInboxGrant",
      "LineInboxChallenge",
      "DocumentInbox",
      "LineInboxAudit",
    ],
  ];
  const optionalTables = optionalFamilies.flat();
  const discovery = await fetch(`https://${endpoint.hostname}/sql`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      queries: [
        {
          query: "SELECT current_setting('transaction_read_only') AS readonly",
          params: [],
        },
        {
          query:
            "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name = ANY($1::text[]) ORDER BY table_name",
          params: [`{${optionalTables.join(",")}}`],
        },
      ],
    }),
    signal: AbortSignal.timeout(60000),
  });
  if (!discovery.ok) throw Error("Schema discovery failed");
  const discovered = await discovery.json();
  if (discovered.results?.[0]?.rows?.[0]?.readonly !== "on")
    throw Error("Read-only discovery not verified");
  const present = discovered.results[1].rows.map((r) => r.table_name);
  for (const family of optionalFamilies) {
    const count = family.filter((name) => present.includes(name)).length;
    if (count && count !== family.length)
      throw Error("Partial additive schema");
  }
  tables.push(...present);
  const queries = [
    "SELECT current_setting('transaction_read_only') AS readonly",
    ...tables.map(
      (t) =>
        `SELECT to_jsonb(t) AS record FROM "${t}" t ORDER BY to_jsonb(t)::text`
    ),
    'SELECT id,name,slug,active FROM "Business" ORDER BY id',
  ];
  const response = await fetch(`https://${endpoint.hostname}/sql`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      queries: queries.map((query) => ({ query, params: [] })),
    }),
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw Error("Snapshot query failed");
  const data = await response.json();
  if (data.results?.[0]?.rows?.[0]?.readonly !== "on")
    throw Error("Read-only transaction not verified");
  const records = Object.fromEntries(
    tables.map((t, i) => [
      t,
      data.results[i + 1].rows.map((r) =>
        typeof r.record === "string" ? JSON.parse(r.record) : r.record
      ),
    ])
  );
  const fingerprints = Object.fromEntries(
    tables.map((t) => [
      t,
      {
        count: records[t].length,
        sha256: createHash("sha256")
          .update(JSON.stringify(records[t]))
          .digest("hex"),
      },
    ])
  );
  const findings = [];
  for (const [child, parent, key] of [
    ["BankTransaction", "BankAccount", "accountId"],
    ["BankTransaction", "TransactionCategory", "categoryId"],
    ["AccountOpening", "BankAccount", "accountId"],
    ["SupplierPurchase", "Supplier", "supplierId"],
    ["EmployeePayroll", "Employee", "employeeId"],
    ["FixedCost", "FixedCostCategory", "categoryId"],
    ["ReconEntry", "ReconItem", "reconItemId"],
  ]) {
    const parents = new Map(records[parent].map((r) => [r.id, r]));
    const invalid = records[child].filter(
      (r) =>
        r[key] != null &&
        (!parents.has(r[key]) ||
          parents.get(r[key]).businessId !== r.businessId)
    );
    if (invalid.length)
      findings.push({
        issue: "ownership",
        table: child,
        count: invalid.length,
      });
  }
  const months = new Map(records.FiscalMonth.map((m) => [m.id, m]));
  const badDates = records.BankTransaction.filter((r) => {
    const m = months.get(r.fiscalMonthId);
    return (
      !m ||
      String(r.date).slice(0, 7) !==
        `${m.calendarYear}-${String(m.calendarMonth).padStart(2, "0")}`
    );
  });
  if (badDates.length)
    findings.push({
      issue: "statement-date-month-mismatch",
      count: badDates.length,
    });
  const hidden = new Set(
    records.BankAccount.filter((a) => !a.active).map((a) => a.id)
  );
  const hiddenCount = records.BankTransaction.filter((t) =>
    hidden.has(t.accountId)
  ).length;
  if (hiddenCount)
    findings.push({
      issue: "transactions-on-hidden-accounts",
      count: hiddenCount,
    });
  if (records.ManualSale) {
    const sales = new Map(
      records.ManualSale.map((r) => [`${r.businessId}:${r.id}`, r])
    );
    const bank = new Map(records.BankTransaction.map((r) => [r.id, r]));
    const paid = new Map(),
      credits = new Map();
    let invalidLinks = 0,
      invalidBalances = 0,
      invalidSaleMonths = 0;
    for (const sale of records.ManualSale) {
      const month = months.get(sale.fiscalMonthId);
      if (
        !month ||
        sale.saleDate.slice(0, 7) !==
          `${month.calendarYear}-${String(month.calendarMonth).padStart(2, "0")}`
      )
        invalidSaleMonths++;
    }
    for (const receipt of records.RevenueReceipt) {
      const key = `${receipt.businessId}:${receipt.saleId}`;
      if (
        !sales.has(key) ||
        (receipt.bankTransactionId != null &&
          bank.get(receipt.bankTransactionId)?.businessId !==
            receipt.businessId)
      )
        invalidLinks++;
      if (receipt.voidedAt) continue;
      paid.set(
        key,
        (paid.get(key) ?? 0n) +
          BigInt(receipt.amountSatang) +
          BigInt(receipt.deductionSatang)
      );
      if (receipt.bankTransactionId != null)
        credits.set(
          receipt.bankTransactionId,
          (credits.get(receipt.bankTransactionId) ?? 0n) +
            BigInt(receipt.amountSatang)
        );
    }
    for (const [key, amount] of paid)
      if (amount > BigInt(sales.get(key)?.totalSatang ?? 0)) invalidBalances++;
    for (const [id, amount] of credits)
      if (amount > BigInt(Math.round((bank.get(id)?.deposit ?? 0) * 100)))
        invalidBalances++;
    if (invalidLinks)
      findings.push({ issue: "revenue-ownership", count: invalidLinks });
    if (invalidBalances)
      findings.push({
        issue: "receipt-over-allocation",
        count: invalidBalances,
      });
    if (invalidSaleMonths)
      findings.push({
        issue: "sale-date-month-mismatch",
        count: invalidSaleMonths,
      });
  }
  if (records.DocumentInbox) {
    const grants = new Set(
      records.LineInboxGrant.map((g) => `${g.businessId}:${g.id}`)
    );
    const documents = new Set(
      records.DocumentInbox.map((d) => `${d.businessId}:${d.id}`)
    );
    const invalidLinks = records.DocumentInbox.filter(
      (d) =>
        (d.sourceGrantId &&
          !grants.has(`${d.businessId}:${d.sourceGrantId}`)) ||
        (d.userGrantId && !grants.has(`${d.businessId}:${d.userGrantId}`)) ||
        (d.duplicateOfId &&
          !documents.has(`${d.businessId}:${d.duplicateOfId}`))
    ).length;
    if (invalidLinks)
      findings.push({ issue: "inbox-ownership", count: invalidLinks });
    const unscanned = records.DocumentInbox.filter(
      (d) =>
        d.status === "PENDING_REVIEW" &&
        (d.scanState !== "CLEAN" ||
          !d.scannedAt ||
          !d.quarantineFileId ||
          !d.contentHash)
    ).length;
    if (unscanned)
      findings.push({ issue: "inbox-unscanned-review", count: unscanned });
  }
  const groups = {};
  for (const t of [
    "EmployeePayroll",
    "PayrollExtra",
    "SupplierPurchase",
    "FixedCost",
    "MonthlyRevenueOverride",
    "BankTransaction",
  ])
    for (const r of records[t]) {
      const key = `${r.businessId}:${r.fiscalMonthId}:${t}`;
      const g = (groups[key] ??= {
        count: 0,
        amount: 0,
        deposit: 0,
        withdraw: 0,
      });
      g.count++;
      g.amount += r.amount ?? 0;
      g.deposit += r.deposit ?? 0;
      g.withdraw += r.withdraw ?? 0;
    }
  const snapshot = {
    version: 1,
    capturedAt: new Date().toISOString(),
    databaseFingerprint: createHash("sha256")
      .update(endpoint.hostname + endpoint.pathname)
      .digest("hex"),
    readonly: true,
    businesses: data.results.at(-1).rows,
    fingerprints,
    findings,
    groups,
    records,
  };
  const path = resolve(out);
  if (path.startsWith(resolve(".") + "/"))
    throw Error("Store private snapshots outside repository");
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(snapshot), { flag: "wx", mode: 0o600 });
  let changed = [];
  if (process.argv[3]) {
    const before = JSON.parse(readFileSync(process.argv[3], "utf8"));
    if (before.databaseFingerprint !== snapshot.databaseFingerprint)
      throw Error("Database identity changed");
    changed = tables.filter((t) =>
      before.fingerprints[t]
        ? before.fingerprints[t].sha256 !== fingerprints[t].sha256
        : fingerprints[t].count > 0
    );
  }
  console.log(
    JSON.stringify({
      snapshot: path,
      readonly: true,
      counts: Object.fromEntries(tables.map((t) => [t, fingerprints[t].count])),
      findings,
      changedTables: changed,
    })
  );
  if (changed.length) process.exitCode = 2;
} catch {
  console.error(
    "Integrity check failed. Credentials and record contents withheld."
  );
  process.exitCode = 1;
}
