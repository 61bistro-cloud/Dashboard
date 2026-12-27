import "server-only";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import ExcelJS from "exceljs";
import { accountingDigest } from "@/lib/accounting-wire";

// Official Wongnai POS Batch File v2.1. This module reads supplied bytes only.
// It does not select credentials, fetch files, authorize a branch or write sales.
export const FOODSTORY_REVENUE_FILES = [
  "invoice",
  "invoice-item",
  "invoice-item-option",
  "payment-method",
] as const;
export const FOODSTORY_CATALOG_FILES = [
  "branch",
  "menu",
  "category",
  "option-group",
  "option",
  "menu-bind-option-group",
  "option-bind-option-group",
  "inventory",
  "inventory-conversion",
  "menu-bind-inventory",
  "option-bind-inventory",
  "inventory-bind-inventory",
  "supplier",
  "inventory-bind-supplier",
] as const;
export type FoodstoryScope = {
  businessId: number;
  sourceAccountId: string;
  branchRef: string;
  prefix: string;
};
export type FoodstoryFile = { key: string; bytes: Uint8Array };
export type FoodstoryBundle = {
  scope: FoodstoryScope;
  postingDate: string;
  reportDate: string;
  version: 1 | 2;
  files: FoodstoryFile[];
};
type Row = Record<string, string>;
export class FoodstoryBatchError extends Error {
  constructor(
    public readonly code: string,
    public readonly table?: string,
    public readonly row?: number
  ) {
    super(code);
  }
}
const fail = (code: string, table?: string, row?: number): never => {
  throw new FoodstoryBatchError(`foodstory.${code}`, table, row);
};
const sha = (value: string | Uint8Array) =>
  createHash("sha256").update(value).digest("hex");
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const header = (value: string) =>
  value
    .normalize("NFKC")
    .replace(/[\p{Default_Ignorable_Code_Point}\u0000-\u001f\u007f]/gu, "")
    .trim()
    .toLowerCase();
function date(value: string) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value < "1900-01-01" ||
    value > "9999-12-31"
  )
    return fail("errDate");
  const d = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== value)
    return fail("errDate");
  return value;
}
function identity(value: string) {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 180 ||
    value !== value.trim() ||
    /[\p{Default_Ignorable_Code_Point}\u0000-\u0020\u007f/\\]/u.test(value)
  )
    return fail("errIdentity");
  return value;
}
function checkedScope(scope: FoodstoryScope) {
  if (
    !Number.isSafeInteger(scope.businessId) ||
    scope.businessId <= 0 ||
    !/^FS[A-Za-z0-9]{1,80}$/.test(scope.branchRef)
  )
    return fail("errScope");
  identity(scope.sourceAccountId);
  if (
    typeof scope.prefix !== "string" ||
    !scope.prefix ||
    scope.prefix.length > 500 ||
    scope.prefix
      .split("/")
      .some((part) => !part || part === "." || part === "..") ||
    /[\\\u0000-\u001f\u007f]/.test(scope.prefix)
  )
    return fail("errScope");
  return scope;
}
export function foodstoryInvoiceKey(scope: FoodstoryScope, invoiceId: string) {
  checkedScope(scope);
  return accountingDigest([
    scope.businessId,
    scope.sourceAccountId,
    scope.branchRef,
    identity(invoiceId),
  ]);
}
export function foodstoryRevenueKey(
  bundle: Omit<FoodstoryBundle, "files">,
  name: (typeof FOODSTORY_REVENUE_FILES)[number]
) {
  if (!FOODSTORY_REVENUE_FILES.includes(name)) return fail("errScope");
  const s = checkedScope(bundle.scope),
    posting = date(bundle.postingDate),
    report = date(bundle.reportDate);
  if (![1, 2].includes(bundle.version) || report > posting)
    return fail("errDate");
  return `${s.prefix}/${s.branchRef}/${posting.replaceAll("-", "")}/invoice.v${bundle.version}/${report.replaceAll("-", "")}_${s.branchRef}_${name}.csv`;
}
export function foodstoryCatalogKey(
  scope: FoodstoryScope,
  name: (typeof FOODSTORY_CATALOG_FILES)[number]
) {
  if (!FOODSTORY_CATALOG_FILES.includes(name)) return fail("errScope");
  return `${checkedScope(scope).prefix}/catalogs/${name}.csv`;
}
function money(value: string, table: string, row: number) {
  if (!/^-?(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(value))
    return fail("errMoney", table, row);
  const negative = value.startsWith("-"),
    [whole, decimal = ""] = value.replace(/^-/, "").split(".");
  const amount = BigInt(whole) * 100n + BigInt(decimal.padEnd(2, "0"));
  return (negative ? -amount : amount).toString();
}
function quantity(value: string, table: string, row: number) {
  if (!/^(?:0|[1-9]\d{0,7})$/.test(value))
    return fail("errQuantity", table, row);
  return Number(value);
}
function timestamp(value: string, table: string, row: number) {
  const m =
    /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.(\d{1,3}))?\+07:00$/.exec(
      value
    );
  if (!m) return fail("errDate", table, row);
  const paymentDate = date(m[1]),
    instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) return fail("errDate", table, row);
  const wall = new Date(
    `${paymentDate}T${m[2]}:${m[3]}:${m[4]}.${(m[5] ?? "").padEnd(3, "0")}Z`
  );
  const businessDay = new Date(wall);
  if (Number(m[2]) < 4) businessDay.setUTCDate(businessDay.getUTCDate() - 1);
  return {
    instant: instant.toISOString(),
    printedAt: wall.toISOString(),
    paymentDate,
    businessDate: businessDay.toISOString().slice(0, 10),
  };
}
const columns = {
  invoice: [
    "branch_ref",
    "invoice_id",
    "receipt_number",
    "payment_status",
    "revenue_type",
    "subtotal_price",
    "item_discount_price",
    "bill_discount_price",
    "tax_price",
    "service_charge_price",
    "total_price",
    "delivery_price",
    "rounding_price",
    "net_price",
    "issue_date",
    "posting_date",
  ],
  "invoice-item": [
    "branch_ref",
    "invoice_id",
    "invoice_item_id",
    "quantity",
    "item_name",
    "item_code",
    "item_status",
    "item_price",
    "discount_price",
    "net_price",
    "issue_date",
    "posting_date",
  ],
  "invoice-item-option": [
    "branch_ref",
    "invoice_item_id",
    "invoice_item_option_id",
    "item_quantity",
    "option_quantity",
    "option_name",
    "option_code",
    "option_price",
    "issue_date",
    "posting_date",
  ],
  "payment-method": [
    "branch_ref",
    "invoice_id",
    "payment_type",
    "payment_name",
    "price",
    "payment_status",
    "issue_date",
    "posting_date",
  ],
  branch: ["branch_ref", "branch_code", "branch_name", "currency"],
} as const;
async function csv(
  bytes: Uint8Array,
  table: string,
  required: readonly string[]
) {
  if (!bytes.byteLength || bytes.byteLength > 10 * 1024 * 1024)
    return fail("errSize", table);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return fail("errEncoding", table);
  }
  if (text.includes("\u0000")) return fail("errEncoding", table);
  const workbook = new ExcelJS.Workbook();
  let sheet: ExcelJS.Worksheet;
  try {
    sheet = await workbook.csv.read(Readable.from([text]), {
      map: (value) => value,
      parserOptions: { ignoreEmpty: true, maxRows: 50012 },
    });
  } catch {
    return fail("errCsv", table);
  }
  if (sheet.rowCount > 50001 || sheet.columnCount > 128)
    return fail("errLimit", table);
  let names: string[] = [],
    start = 0;
  for (let i = 1; i <= Math.min(10, sheet.rowCount); i++) {
    const values = (sheet.getRow(i).values as ExcelJS.CellValue[]).slice(1);
    const possible = Array.from(values, (v) => header(String(v ?? "")));
    if (required.every((key) => possible.includes(key))) {
      names = possible;
      start = i;
      break;
    }
  }
  if (
    !start ||
    names.some((key) => !key) ||
    new Set(names).size !== names.length
  )
    return fail("errHeader", table);
  const rows: Row[] = [];
  for (let i = start + 1; i <= sheet.rowCount; i++) {
    const cells = (sheet.getRow(i).values as ExcelJS.CellValue[]).slice(1);
    if (cells.every((v) => v == null || v === "")) continue;
    if (
      cells.length > names.length ||
      cells.some((v) => v != null && typeof v !== "string")
    )
      return fail("errCsv", table, i);
    const row = Object.fromEntries(
      names.map((key, idx) => [key, String(cells[idx] ?? "")])
    );
    if (Object.values(row).some((v) => v.length > 4000))
      return fail("errLimit", table, i);
    rows.push(row);
  }
  return rows;
}
function unique(rows: Row[], key: string, table: string) {
  const map = new Map<string, Row>();
  rows.forEach((row, index) => {
    const id = identity(row[key]);
    if (map.has(id)) fail("errDuplicate", table, index + 2);
    map.set(id, row);
  });
  return map;
}
function oneOf(
  value: string,
  values: readonly string[],
  table: string,
  row: number
) {
  if (!values.includes(value)) return fail("errStatus", table, row);
  return value;
}
function rowScope(
  row: Row,
  input: FoodstoryBundle,
  table: string,
  index: number
) {
  if (row.branch_ref !== input.scope.branchRef)
    return fail("errScope", table, index);
  const issued = timestamp(row.issue_date, table, index),
    posted = timestamp(row.posting_date, table, index);
  if (
    posted.paymentDate !== input.postingDate ||
    issued.paymentDate > posted.paymentDate ||
    (issued.paymentDate !== input.reportDate &&
      issued.businessDate !== input.reportDate)
  )
    return fail("errDate", table, index);
  return { issued, posted };
}
export async function parseFoodstoryBatch(input: FoodstoryBundle) {
  checkedScope(input.scope);
  if (
    !Array.isArray(input.files) ||
    input.files.length > 18 ||
    input.files.reduce((n, f) => n + f.bytes.byteLength, 0) > 20 * 1024 * 1024
  )
    return fail("errSize");
  const files = new Map<string, FoodstoryFile>();
  for (const file of input.files) {
    if (files.has(file.key)) fail("errDuplicateFile");
    files.set(file.key, file);
  }
  const read = async (
    key: string,
    name: string,
    required: readonly string[]
  ) => {
    const file = files.get(key);
    if (!file) return fail("errMissingFile", name);
    return csv(file.bytes, name, required);
  };
  const tables = {} as Record<(typeof FOODSTORY_REVENUE_FILES)[number], Row[]>;
  for (const name of FOODSTORY_REVENUE_FILES)
    tables[name] = await read(
      foodstoryRevenueKey(input, name),
      name,
      input.version === 2 && name === "payment-method"
        ? [...columns[name], "payment_code"]
        : columns[name]
    );
  const branches = unique(
    await read(
      foodstoryCatalogKey(input.scope, "branch"),
      "branch",
      columns.branch
    ),
    "branch_ref",
    "branch"
  );
  const branch = branches.get(input.scope.branchRef);
  if (!branch) return fail("errScope", "branch");
  if (branch.currency !== "THB") return fail("errCurrency", "branch");
  const allowed = new Set<string>([
    ...FOODSTORY_REVENUE_FILES.map((n) => foodstoryRevenueKey(input, n)),
    ...FOODSTORY_CATALOG_FILES.map((n) => foodstoryCatalogKey(input.scope, n)),
  ]);
  if ([...files.keys()].some((key) => !allowed.has(key)))
    return fail("errScope");
  const catalog = [] as {
    name: string;
    key: string;
    hash: string;
    rows: number;
  }[];
  const catalogKey: Record<(typeof FOODSTORY_CATALOG_FILES)[number], string> = {
    branch: "branch_ref",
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
  for (const name of FOODSTORY_CATALOG_FILES) {
    const key = foodstoryCatalogKey(input.scope, name),
      file = files.get(key);
    if (!file) continue;
    const records =
      name === "branch"
        ? [...branches.values()]
        : await csv(file.bytes, name, [catalogKey[name]]);
    catalog.push({ name, key, hash: sha(file.bytes), rows: records.length });
  }
  const invoices = unique(tables.invoice, "invoice_id", "invoice"),
    items = unique(tables["invoice-item"], "invoice_item_id", "invoice-item");
  unique(
    tables["invoice-item-option"],
    "invoice_item_option_id",
    "invoice-item-option"
  );
  for (const name of FOODSTORY_REVENUE_FILES)
    tables[name].forEach((row, index) => rowScope(row, input, name, index + 2));
  for (const row of tables["invoice-item"])
    if (!invoices.has(row.invoice_id)) fail("errReference", "invoice-item");
  for (const row of tables["invoice-item-option"])
    if (!items.has(row.invoice_item_id))
      fail("errReference", "invoice-item-option");
  for (const row of tables["payment-method"])
    if (!invoices.has(row.invoice_id)) fail("errReference", "payment-method");
  function group(rows: Row[], key: string) {
    const result = new Map<string, Row[]>();
    for (const row of rows) {
      const found = result.get(row[key]) ?? [];
      found.push(row);
      result.set(row[key], found);
    }
    return result;
  }
  const itemsByInvoice = group(tables["invoice-item"], "invoice_id"),
    optionsByItem = group(tables["invoice-item-option"], "invoice_item_id"),
    paymentsByInvoice = group(tables["payment-method"], "invoice_id");
  for (const name of [
    "invoice-item",
    "payment-method",
    "invoice-item-option",
  ] as const) {
    for (const row of tables[name]) {
      const parent =
        name === "invoice-item-option"
          ? items.get(row.invoice_item_id)!
          : invoices.get(row.invoice_id)!;
      if (
        timestamp(parent.issue_date, name, 0).instant !==
        timestamp(row.issue_date, name, 0).instant
      )
        fail("errReference", name);
    }
  }
  const bills = [...invoices.values()]
    .map((row, index) => {
      const issued = rowScope(row, input, "invoice", index + 2),
        status = oneOf(
          row.payment_status,
          ["PAYMENT_STATUS_COMPLETED", "PAYMENT_STATUS_VOIDED"],
          "invoice",
          index + 2
        );
      const revenueType = oneOf(
        row.revenue_type,
        ["REVENUE_TYPE_REVENUE", "REVENUE_TYPE_NONE"],
        "invoice",
        index + 2
      );
      const monetary = Object.fromEntries(
        [
          "subtotal_price",
          "item_discount_price",
          "bill_discount_price",
          "tax_price",
          "service_charge_price",
          "total_price",
          "delivery_price",
          "rounding_price",
          "net_price",
        ].map((key) => [key, money(row[key], "invoice", index + 2)])
      );
      if (
        BigInt(monetary.total_price) +
          BigInt(monetary.delivery_price) +
          BigInt(monetary.rounding_price) !==
        BigInt(monetary.net_price)
      )
        return fail("errTotals", "invoice", index + 2);
      const lines = (itemsByInvoice.get(row.invoice_id) ?? [])
        .map((item, i) => {
          const count = quantity(item.quantity, "invoice-item", i + 2);
          const options = (optionsByItem.get(item.invoice_item_id) ?? [])
            .map((option, n) => {
              const itemQuantity = quantity(
                  option.item_quantity,
                  "invoice-item-option",
                  n + 2
                ),
                optionQuantity = quantity(
                  option.option_quantity,
                  "invoice-item-option",
                  n + 2
                );
              if (itemQuantity !== count)
                return fail("errQuantity", "invoice-item-option", n + 2);
              const priceSatang = money(
                option.option_price,
                "invoice-item-option",
                n + 2
              );
              return {
                id: option.invoice_item_option_id,
                name: option.option_name,
                code: option.option_code,
                itemQuantity,
                optionQuantity,
                priceSatang,
                extendedSatang: (
                  BigInt(priceSatang) *
                  BigInt(itemQuantity) *
                  BigInt(optionQuantity)
                ).toString(),
              };
            })
            .sort((a, b) => compare(a.id, b.id));
          return {
            id: item.invoice_item_id,
            name: item.item_name,
            code: item.item_code,
            quantity: count,
            status: oneOf(
              item.item_status,
              ["ITEM_STATUS_COMPLETED", "ITEM_STATUS_VOIDED"],
              "invoice-item",
              i + 2
            ),
            priceSatang: money(item.item_price, "invoice-item", i + 2),
            discountSatang: money(item.discount_price, "invoice-item", i + 2),
            netSatang: money(item.net_price, "invoice-item", i + 2),
            options,
          };
        })
        .sort((a, b) => compare(a.id, b.id));
      const payments = (paymentsByInvoice.get(row.invoice_id) ?? [])
        .map((payment, i) => ({
          type: payment.payment_type,
          code: payment.payment_code ?? "",
          name: payment.payment_name,
          priceSatang: money(payment.price, "payment-method", i + 2),
          status: oneOf(
            payment.payment_status,
            [
              "PAYMENT_STATUS_COMPLETED",
              "PAYMENT_STATUS_VOIDED",
              "PAYMENT_STATUS_REFUNDED",
            ],
            "payment-method",
            i + 2
          ),
        }))
        .sort((a, b) => compare(JSON.stringify(a), JSON.stringify(b)));
      if (
        status === "PAYMENT_STATUS_COMPLETED" &&
        (!lines.length || !payments.length)
      )
        return fail("errReference", "invoice", index + 2);
      const hasRefund =
        BigInt(monetary.net_price) < 0n ||
        payments.some(
          (p) =>
            p.type === "REFUND" ||
            p.status === "PAYMENT_STATUS_REFUNDED" ||
            BigInt(p.priceSatang) < 0n
        );
      const decision =
        status === "PAYMENT_STATUS_VOIDED"
          ? ("VOID" as const)
          : revenueType === "REVENUE_TYPE_NONE"
            ? ("NON_REVENUE" as const)
            : hasRefund
              ? ("REVIEW_REFUND" as const)
              : ("REVENUE" as const);
      const revenueSatang =
        decision === "REVIEW_REFUND"
          ? null
          : decision === "REVENUE"
            ? monetary.net_price
            : "0";
      const canonical = {
        invoiceId: row.invoice_id,
        receiptNumber: row.receipt_number,
        invoiceNumber: row.invoice_number ?? "",
        channel: row.channel_name ?? "",
        posId: row.pos_id ?? "",
        issued: issued.issued,
        status,
        revenueType,
        monetary,
        decision,
        revenueSatang,
        lines,
        payments,
      };
      return {
        ...canonical,
        externalKey: foodstoryInvoiceKey(input.scope, row.invoice_id),
        postedAt: issued.posted.instant,
        payloadHash: accountingDigest(canonical),
      };
    })
    .sort((a, b) => compare(a.externalKey, b.externalKey));
  return {
    schemaVersion: 1 as const,
    scope: { ...input.scope },
    reportDate: input.reportDate,
    postingDate: input.postingDate,
    branch: {
      ref: branch.branch_ref,
      code: branch.branch_code,
      name: branch.branch_name,
      currency: branch.currency,
    },
    files: input.files
      .map((f) => ({
        key: f.key,
        bytes: f.bytes.byteLength,
        hash: sha(f.bytes),
      }))
      .sort((a, b) => compare(a.key, b.key)),
    catalog,
    catalogComplete: catalog.length === FOODSTORY_CATALOG_FILES.length,
    bills,
    totalRevenueSatang: bills.some((b) => b.revenueSatang === null)
      ? null
      : bills.reduce((sum, b) => sum + BigInt(b.revenueSatang!), 0n).toString(),
    reviewRequired: bills.some((b) => b.decision === "REVIEW_REFUND"),
  };
}
