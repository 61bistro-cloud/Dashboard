import assert from "node:assert/strict";
import { test } from "node:test";
import { foodstoryBatchFixture } from "./helpers/foodstory-batch.mts";
const rejects = async (h: any, code: string, input = h.bundle()) =>
  assert.rejects(
    () => h.core.parseFoodstoryBatch(input),
    (e: any) => e.code === `foodstory.${code}`
  );

test("official revenue uses invoice net price, never tender including change or option prices a second time", async () => {
  const h = await foodstoryBatchFixture(),
    result = await h.parse(),
    bill = result.bills[0];
  assert.equal(result.totalRevenueSatang, "10025");
  assert.equal(bill.payments[0].priceSatang, "20000");
  assert.equal(bill.lines[0].options[0].extendedSatang, "2000");
  assert.equal(bill.lines[0].name, 'ไก่, กรอบ\n"พิเศษ"');
  assert.equal(bill.issued.printedAt, "2027-01-01T12:30:00.000Z");
  assert.equal(bill.issued.instant, "2027-01-01T05:30:00.000Z");
  assert.equal(result.branch.ref, "FS200001");
  assert.equal(result.catalogComplete, false);
  assert.equal(result.files.length, 5);
});
test("CSV parsing supports UTF-8 Thai, BOM, shifted normalized headers and quoted multiline fields", async () => {
  const h = await foodstoryBatchFixture(),
    a = await h.parse(),
    b = await h.parse({ normalize: true });
  assert.deepEqual(a.bills, b.bills);
  assert.notEqual(a.files[0].hash, b.files[0].hash);
  const file = h.bundle().files[0];
  file.bytes = Buffer.from(
    file.bytes.toString().replace("branch_ref", "ｂｒａｎｃｈ＿ｒｅｆ")
  );
  const input = h.bundle();
  input.files[0] = file;
  assert.deepEqual((await h.core.parseFoodstoryBatch(input)).bills, a.bills);
});
test("100 percent discounted CK-to-U11-like movement contributes no external sales, without guessing a transfer marker", async () => {
  const h = await foodstoryBatchFixture();
  h.invoice.item_discount_price = "100.25";
  h.invoice.total_price = h.invoice.net_price = h.invoice.tax_price = "0.00";
  h.item.discount_price = "100.25";
  h.item.net_price = "0.00";
  h.payment.price = "0.00";
  const zero = await h.parse();
  assert.equal(zero.totalRevenueSatang, "0");
  assert.equal(zero.bills[0].decision, "REVENUE");
  assert.equal(zero.bills[0].revenueSatang, "0");
  assert.equal("table_name" in h.invoice, false);
  h.invoice.revenue_type = "REVENUE_TYPE_NONE";
  const marked = await h.parse();
  assert.equal(marked.totalRevenueSatang, "0");
  assert.equal(marked.bills[0].decision, "NON_REVENUE");
});
test("New Year sales use the actual closing timestamp and 04:00 cutoff, independently of folder and invoice creation dates", async () => {
  const h = await foodstoryBatchFixture();
  for (const row of [h.invoice, h.item, h.option, h.payment]) {
    row.issue_date = "2027-01-01T02:30:00+07:00";
    row.posting_date = "2027-01-02T03:00:00+07:00";
    row.opening_date = "2026-12-31T21:00:00+07:00";
  }
  h.headers.invoice.push("opening_date");
  const bill = (await h.parse()).bills[0];
  assert.equal(bill.issued.businessDate, "2026-12-31");
  assert.equal(bill.issued.paymentDate, "2027-01-01");
  assert.equal(bill.issued.instant, "2026-12-31T19:30:00.000Z");
});
test("tenant, source account and verified branch each participate in invoice identity", async () => {
  const h = await foodstoryBatchFixture(),
    id = h.invoice.invoice_id,
    original = h.core.foodstoryInvoiceKey(h.scope, id);
  const keys = [
    original,
    h.core.foodstoryInvoiceKey({ ...h.scope, businessId: 2 }, id),
    h.core.foodstoryInvoiceKey(
      { ...h.scope, sourceAccountId: "provider-account-B" },
      id
    ),
    h.core.foodstoryInvoiceKey({ ...h.scope, branchRef: "FS200002" }, id),
  ];
  assert.equal(new Set(keys).size, 4);
  assert.equal(
    h.core.foodstoryInvoiceKey(
      { ...h.scope, prefix: "rotated-private-prefix" },
      id
    ),
    original
  );
  assert.equal(
    h.core.foodstoryRevenueKey(h.base, "invoice"),
    "restaurant-A/FS200001/20270102/invoice.v1/20270101_FS200001_invoice.csv"
  );
});
test("another branch's rows, file prefix or catalog mapping cannot be accepted", async () => {
  const h = await foodstoryBatchFixture();
  h.item.branch_ref = "FS200002";
  await rejects(h, "errScope");
  h.item.branch_ref = h.scope.branchRef;
  const wrongPath = h.bundle();
  wrongPath.files[0].key = wrongPath.files[0].key.replace(
    "restaurant-A",
    "restaurant-B"
  );
  await rejects(h, "errMissingFile", wrongPath);
  h.tables.branch[0].branch_ref = "FS200002";
  await rejects(h, "errScope");
});
test("missing or repeated files and orphan item/option/payment links fail the entire bundle", async () => {
  const h = await foodstoryBatchFixture(),
    missing = h.bundle();
  missing.files.pop();
  await rejects(h, "errMissingFile", missing);
  const repeated = h.bundle();
  repeated.files.push(repeated.files[0]);
  await rejects(h, "errDuplicateFile", repeated);
  h.item.invoice_id = "absent";
  await rejects(h, "errReference");
  h.item.invoice_id = h.invoice.invoice_id;
  h.option.invoice_item_id = "absent";
  await rejects(h, "errReference");
  h.option.invoice_item_id = h.item.invoice_item_id;
  h.payment.invoice_id = "absent";
  await rejects(h, "errReference");
});
test("contradictory duplicate identifiers and malformed headers cannot silently replace a source record", async () => {
  const h = await foodstoryBatchFixture();
  h.tables.invoice.push({ ...h.invoice, net_price: "999.99" });
  await rejects(h, "errDuplicate");
  h.tables.invoice.pop();
  h.headers.invoice = h.headers.invoice.map((c: string) =>
    c === "net_price" ? "missing_net_price" : c
  );
  await rejects(h, "errHeader");
});
test("money stays exact satang and missing, nonfinite, fractional-cent or inconsistent totals are rejected", async () => {
  for (const value of [
    "",
    "NaN",
    "Infinity",
    "1.001",
    "1e2",
    "-",
    "1,000.00",
  ]) {
    const h = await foodstoryBatchFixture();
    h.invoice.net_price = value;
    await rejects(h, "errMoney");
  }
  const h = await foodstoryBatchFixture();
  h.invoice.net_price = "100.26";
  await rejects(h, "errTotals");
});
test("non-revenue and void bills remain explicit facts without being treated as sales", async () => {
  const h = await foodstoryBatchFixture();
  h.invoice.revenue_type = "REVENUE_TYPE_NONE";
  assert.equal((await h.parse()).bills[0].decision, "NON_REVENUE");
  assert.equal((await h.parse()).totalRevenueSatang, "0");
  h.invoice.payment_status = "PAYMENT_STATUS_VOIDED";
  h.tables["invoice-item"] = [];
  h.tables["invoice-item-option"] = [];
  h.tables["payment-method"] = [];
  const voided = await h.parse();
  assert.equal(voided.bills[0].decision, "VOID");
  assert.equal(voided.totalRevenueSatang, "0");
});
test("uncertain refund payments require review without fabricating a complete revenue total", async () => {
  const h = await foodstoryBatchFixture();
  h.payment.payment_type = "REFUND";
  h.payment.price = "-40.00";
  h.payment.payment_status = "PAYMENT_STATUS_REFUNDED";
  const result = await h.parse();
  assert.equal(result.reviewRequired, true);
  assert.equal(result.totalRevenueSatang, null);
  assert.equal(result.bills[0].revenueSatang, null);
});
test("invoice.v2 preserves custom payment codes, while v1 remains supported", async () => {
  const h = await foodstoryBatchFixture();
  h.base.version = 2;
  await rejects(h, "errHeader");
  h.payment.payment_code = "DELIVERY";
  h.headers["payment-method"].push("payment_code");
  const result = await h.parse();
  assert.equal(result.bills[0].payments[0].code, "DELIVERY");
});
test("backfill keeps stable invoice identity and financial payload when only the delivery date changes", async () => {
  const h = await foodstoryBatchFixture(),
    original = (await h.parse()).bills[0];
  h.base.postingDate = "2027-01-10";
  for (const name of [
    "invoice",
    "invoice-item",
    "invoice-item-option",
    "payment-method",
  ])
    for (const row of h.tables[name])
      row.posting_date = "2027-01-10T03:00:00+07:00";
  const later = (await h.parse()).bills[0];
  assert.equal(later.externalKey, original.externalKey);
  assert.equal(later.payloadHash, original.payloadHash);
  assert.notEqual(later.postedAt, original.postedAt);
});
test("Bangkok midnight/year boundaries retain the existing 04:00 sales business day", async () => {
  const h = await foodstoryBatchFixture();
  for (const name of [
    "invoice",
    "invoice-item",
    "invoice-item-option",
    "payment-method",
  ])
    for (const row of h.tables[name])
      row.issue_date = "2027-01-01T02:30:00+07:00";
  const bill = (await h.parse()).bills[0];
  assert.equal(bill.issued.paymentDate, "2027-01-01");
  assert.equal(bill.issued.businessDate, "2026-12-31");
  h.base.reportDate = "2026-12-31";
  assert.equal((await h.parse()).bills[0].issued.businessDate, "2026-12-31");
});
test("bad dates, unsupported currency, zero scope and fractional quantities fail closed", async () => {
  const h = await foodstoryBatchFixture();
  h.invoice.issue_date = "2027-02-30T10:00:00+07:00";
  await rejects(h, "errDate");
  h.invoice.issue_date = h.item.issue_date;
  h.tables.branch[0].currency = "USD";
  await rejects(h, "errCurrency");
  h.tables.branch[0].currency = "THB";
  h.item.quantity = "0.5";
  await rejects(h, "errQuantity");
  const scope = { ...h.scope, businessId: 0 };
  assert.throws(
    () => h.core.foodstoryInvoiceKey(scope, "id"),
    /foodstory.errScope/
  );
});
test("oversized/invalid UTF-8 and out-of-scope extra files are rejected before posting any result", async () => {
  const h = await foodstoryBatchFixture(),
    large = h.bundle();
  large.files[0].bytes = Buffer.alloc(10 * 1024 * 1024 + 1);
  await rejects(h, "errSize", large);
  const invalid = h.bundle();
  invalid.files[0].bytes = Buffer.from([0xff, 0xfe]);
  await rejects(h, "errEncoding", invalid);
  const extra = h.bundle();
  extra.files.push({
    key: "another-shop/private.csv",
    bytes: Buffer.from("a\nb"),
  });
  await rejects(h, "errScope", extra);
});

test("repeated receipt numbers remain separate invoices and reordered files do not change canonical bill facts", async () => {
  const h = await foodstoryBatchFixture();
  h.tables.invoice.push({ ...h.invoice, invoice_id: "invoice-002" });
  h.tables["invoice-item"].push({
    ...h.item,
    invoice_id: "invoice-002",
    invoice_item_id: "line-002",
  });
  h.tables["payment-method"].push({ ...h.payment, invoice_id: "invoice-002" });
  const first = await h.parse();
  assert.equal(first.bills.length, 2);
  assert.equal(first.totalRevenueSatang, "20050");
  assert.equal(first.bills[0].receiptNumber, first.bills[1].receiptNumber);
  for (const name of ["invoice", "invoice-item", "payment-method"])
    h.tables[name].reverse();
  const input = h.bundle();
  input.files.reverse();
  assert.deepEqual(
    (await h.core.parseFoodstoryBatch(input)).bills,
    first.bills
  );
});
test("catalog completeness counts all official files without returning unrelated branch identities or treating stock as expenses", async () => {
  const h = await foodstoryBatchFixture();
  h.tables.branch.push({
    branch_ref: "FS999999",
    branch_code: "PRIVATE",
    branch_name: "PRIVATE unrelated branch",
    currency: "THB",
  });
  const keys: Record<string, string> = {
    menu: "menu_id",
    category: "menu_category_id",
    "option-group": "option_group_id",
    option: "option_id",
    "menu-bind-option-group": "menu_id",
    "option-bind-option-group": "option_id",
    inventory: "inventory_id",
    "inventory-conversion": "inventory_id",
    "menu-bind-inventory": "menu_id",
    "option-bind-inventory": "option_id",
    "inventory-bind-inventory": "inventory_id",
    supplier: "supplier_id",
    "inventory-bind-supplier": "inventory_id",
  };
  const input = h.bundle();
  for (const [name, key] of Object.entries(keys))
    input.files.push({
      key: `${h.scope.prefix}/catalogs/${name}.csv`,
      bytes: Buffer.from(`${key},base_price\r\nexample,999999.99`),
    });
  const result = await h.core.parseFoodstoryBatch(input);
  assert.equal(result.catalogComplete, true);
  assert.equal(result.catalog.length, 14);
  assert.equal(result.totalRevenueSatang, "10025");
  assert.ok(!JSON.stringify(result).includes("PRIVATE unrelated branch"));
});
test("a child row with another closing timestamp cannot be joined merely because its invoice ID matches", async () => {
  const h = await foodstoryBatchFixture();
  h.item.issue_date = "2027-01-01T13:30:00+07:00";
  await rejects(h, "errReference");
});
