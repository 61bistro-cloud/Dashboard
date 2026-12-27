import * as crypto from "node:crypto";
import * as stream from "node:stream";
import ExcelJS from "exceljs";
import { loadModules } from "./modules.mts";
export async function foodstoryBatchFixture() {
  const core = await loadModules("lib/foodstory-batch.ts", {
    "node:crypto": crypto,
    "node:stream": stream,
    exceljs: { default: ExcelJS },
  });
  const scope = {
    businessId: 1,
    sourceAccountId: "provider-account-A",
    branchRef: "FS200001",
    prefix: "restaurant-A",
  };
  const invoice: any = {
    branch_ref: scope.branchRef,
    invoice_id: "invoice-001",
    receipt_number: "R-1",
    invoice_number: "INV-1",
    payment_status: "PAYMENT_STATUS_COMPLETED",
    revenue_type: "REVENUE_TYPE_REVENUE",
    subtotal_price: "100.25",
    item_discount_price: "0.00",
    bill_discount_price: "0.00",
    tax_price: "7.00",
    service_charge_price: "0.00",
    total_price: "100.25",
    delivery_price: "0.00",
    rounding_price: "0.00",
    net_price: "100.25",
    issue_date: "2027-01-01T12:30:00+07:00",
    posting_date: "2027-01-02T03:00:00+07:00",
    channel_name: "Dine in",
    pos_id: "POS-1",
  };
  const item: any = {
    branch_ref: scope.branchRef,
    invoice_id: invoice.invoice_id,
    invoice_item_id: "line-001",
    quantity: "2",
    item_name: 'ไก่, กรอบ\n"พิเศษ"',
    item_code: "CURRY-01",
    item_status: "ITEM_STATUS_COMPLETED",
    item_price: "100.25",
    discount_price: "0.00",
    net_price: "100.25",
    issue_date: invoice.issue_date,
    posting_date: invoice.posting_date,
  };
  const option: any = {
    branch_ref: scope.branchRef,
    invoice_item_id: item.invoice_item_id,
    invoice_item_option_id: "option-001",
    item_quantity: "2",
    option_quantity: "2",
    option_name: "Extra rice",
    option_code: "RICE",
    option_price: "5.00",
    issue_date: invoice.issue_date,
    posting_date: invoice.posting_date,
  };
  const payment: any = {
    branch_ref: scope.branchRef,
    invoice_id: invoice.invoice_id,
    payment_type: "Cash",
    payment_name: "",
    price: "200.00",
    payment_status: "PAYMENT_STATUS_COMPLETED",
    issue_date: invoice.issue_date,
    posting_date: invoice.posting_date,
  };
  const tables: Record<string, any[]> = {
    invoice: [invoice],
    "invoice-item": [item],
    "invoice-item-option": [option],
    "payment-method": [payment],
    branch: [
      {
        branch_ref: scope.branchRef,
        branch_code: "0001",
        branch_name: "Fixture branch",
        currency: "THB",
      },
    ],
  };
  const base: any = {
    scope,
    postingDate: "2027-01-02",
    reportDate: "2027-01-01",
    version: 1,
  };
  const quote = (s: string) =>
    /[,"\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  function csv(rows: any[], columns: string[], normalize = false) {
    return Buffer.from(
      (normalize ? "\ufeffExport report\r\n\r\n" : "") +
        [
          columns.map((c) => (normalize ? `  ${c}\u200b  ` : c)),
          ...rows.map((row) => columns.map((c) => String(row[c] ?? ""))),
        ]
          .map((values) => values.map(quote).join(","))
          .join("\r\n")
    );
  }
  const headers = Object.fromEntries(
    Object.entries(tables).map(([name, rows]) => [name, Object.keys(rows[0])])
  );
  function bundle(options: { normalize?: boolean } = {}) {
    return {
      ...base,
      scope: { ...scope },
      files: Object.entries(tables).map(([name, rows]) => ({
        key:
          name === "branch"
            ? `${scope.prefix}/catalogs/branch.csv`
            : `${scope.prefix}/${scope.branchRef}/${base.postingDate.replaceAll("-", "")}/invoice.v${base.version}/${base.reportDate.replaceAll("-", "")}_${scope.branchRef}_${name}.csv`,
        bytes: csv(
          rows,
          headers[name] ?? Object.keys(rows[0]),
          options.normalize
        ),
      })),
    };
  }
  return {
    core,
    scope,
    base,
    tables,
    headers,
    invoice,
    item,
    option,
    payment,
    csv,
    bundle,
    posting: (date: string) => {
      base.postingDate = date;
      for (const name of [
        "invoice",
        "invoice-item",
        "invoice-item-option",
        "payment-method",
      ])
        for (const row of tables[name])
          row.posting_date = date + "T03:00:00+07:00";
    },
    parse: (options = {}) => core.parseFoodstoryBatch(bundle(options)),
  };
}
