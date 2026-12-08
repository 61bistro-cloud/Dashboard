import * as XLSX from "xlsx";
import ExcelJS from "exceljs";

/** Result of parsing one row from a Foodstory export */
export type ParsedBill = {
  id: string;
  paidAt: Date;
  paymentDate: string; // YYYY-MM-DD — actual calendar payment date
  businessDate: string; // YYYY-MM-DD — business day (cutoff 04:00)
  posId: string | null;
  invoiceNo: string | null;

  grossAmount: number;
  itemDiscount: number;
  billDiscount: number;
  totalAmount: number;
  serviceCharge: number;
  vatAmount: number;
  voucherAmount: number;
  voucherDiscount: number;
  roundingAmount: number;
  shippingFee: number;
  grandTotal: number;
  tip: number;
  refund: number;
  totalDiscount: number;
  netAmount: number;

  orderType: string | null;
  paymentType: string | null;
  paymentMethod: string | null;
  channel: string | null;
  tableNo: string | null;
  customerCount: number | null;
  customerName: string | null;
  note: string | null;
  promotionType: string | null;
  promotionCode: string | null;
  openedBy: string | null;
  closedBy: string | null;
  branch: string | null;
  lineManAdjustDate: string | null;
  lineManAdjustAmt: number;
};

export type ParseError = { row: number; message: string };

export type ParseResult = {
  rows: ParsedBill[];
  errors: ParseError[];
  totalDataRows: number;
};

/** Cell value normalizer — '-' / null / '' → 0 for numbers */
function num(v: unknown): number {
  if (v == null || v === "" || v === "-") return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const s = String(v).replace(/[,\s]/g, "");
  if (s === "" || s === "-") return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function str(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s === "" || s === "-" ? null : s;
}

function int(v: unknown): number | null {
  const n = num(v);
  if (n === 0 && (v == null || v === "" || v === "-")) return null;
  return Math.round(n);
}

/** Parse date+time → Date. Foodstory uses DD/MM/YYYY + HH:mm
 *  Excel serial numbers also supported (when cells are typed as date).
 */
function parsePaidAt(dateCell: unknown, timeCell: unknown): Date | null {
  if (dateCell == null || dateCell === "") return null;

  // Excel serial date number
  if (typeof dateCell === "number") {
    const d = XLSX.SSF.parse_date_code(dateCell);
    if (!d) return null;
    return parseTimeOnto(
      new Date(Date.UTC(d.y, d.m - 1, d.d, d.H || 0, d.M || 0, d.S || 0)),
      timeCell
    );
  }

  const ds = String(dateCell).trim();

  // DD/MM/YYYY
  let m = ds.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    return parseTimeOnto(
      new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]))),
      timeCell
    );
  }
  // YYYY-MM-DD
  m = ds.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) {
    return parseTimeOnto(
      new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))),
      timeCell
    );
  }
  return null;
}

function parseTimeOnto(d: Date, timeCell: unknown): Date {
  if (timeCell == null || timeCell === "") return d;

  // Excel time as fraction of day
  if (typeof timeCell === "number" && timeCell < 1) {
    const totalSec = Math.round(timeCell * 86400);
    d.setUTCHours(
      Math.floor(totalSec / 3600),
      Math.floor((totalSec % 3600) / 60),
      totalSec % 60
    );
    return d;
  }

  const ts = String(timeCell).trim();
  const m = ts.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (m) {
    d.setUTCHours(Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : 0);
  }
  return d;
}

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Business day = calendar day of paidAt, EXCEPT if paid before 04:00 then
 *  it counts as the previous day (matches Foodstory dashboard).
 *  paidAt is stored as UTC encoding Thai local time, so getUTCHours()
 *  returns the actual Thai hour.
 */
function toBusinessDate(d: Date): string {
  if (d.getUTCHours() < 4) {
    const shifted = new Date(d.getTime() - 24 * 60 * 60 * 1000);
    return toIsoDate(shifted);
  }
  return toIsoDate(d);
}

/** Exact header → field key map. NO substring fallback — Foodstory headers like
 *  "ยอดสินค้ามีภาษี" / "ยอดก่อนภาษี" / "ภาษี" all contain "ภาษี" and would collide.
 */
const HEADER_MAP: Record<string, keyof ParsedBill | "_skip"> = {
  วันที่ชำระเงิน: "paymentDate",
  เวลาที่ชำระเงิน: "_skip",
  เวลา: "_skip",
  "หมายเลขใบเสร็จ / ID": "id",
  หมายเลขใบเสร็จ: "id",
  "POS ID": "posId",
  "INV. No": "invoiceNo",
  ยอดก่อนลด: "grossAmount",
  ส่วนลดสินค้า: "itemDiscount",
  ส่วนลดบิล: "billDiscount",
  ยอดรวม: "totalAmount",
  ค่าบริการ: "serviceCharge",
  ยอดสินค้าไม่มีภาษี: "_skip",
  ยอดสินค้ามีภาษี: "_skip",
  ยอดก่อนภาษี: "_skip",
  ภาษี: "vatAmount",
  "มูลค่า Voucher": "voucherAmount",
  "ส่วนลด Voucher": "voucherDiscount",
  ยอดปัดเศษ: "roundingAmount",
  ค่าจัดส่ง: "shippingFee",
  รวมสุทธิ: "grandTotal",
  ทิป: "tip",
  คืนเงิน: "refund",
  ประเภทการสั่ง: "orderType",
  รหัสถาดเก็บเงิน: "_skip",
  ประเภทการชำระเงิน: "paymentType",
  วิธีบันทึกรายการชำระ: "paymentMethod",
  รหัสชำระเงินแบบกำหนดเอง: "_skip",
  ช่องทาง: "channel",
  โต๊ะ: "tableNo",
  จำนวนลูกค้า: "customerCount",
  ชื่อลูกค้า: "customerName",
  หมายเหตุ: "note",
  ประเภทโปรโมชั่น: "promotionType",
  โปรโมชั่นโค้ด: "promotionCode",
  เปิดบิลโดย: "openedBy",
  ปิดบิลโดย: "closedBy",
  สาขา: "branch",
  "LINE MAN วันที่ปรับยอด": "lineManAdjustDate",
  "LINE MAN ยอดปรับยอด": "lineManAdjustAmt",
};

/** Only normalize column labels, never receipt IDs or customer-entered data. */
function normalizeHeader(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
    .replace(/\s+/gu, " ")
    .replace(/\s*\/\s*/g, " / ")
    .trim();
}

const NORMALIZED_HEADERS = new Map(
  Object.entries(HEADER_MAP).map(([name, field]) => [
    normalizeHeader(name),
    field,
  ])
);
const SORTED_KEYS = [...NORMALIZED_HEADERS.keys()].sort(
  (a, b) => b.length - a.length
);

function headerField(header: string): keyof ParsedBill | "_skip" | undefined {
  const exact = NORMALIZED_HEADERS.get(header);
  if (exact) return exact;
  // Keep the existing longest-prefix rule for FoodStory's formula descriptions.
  // Substring matching would confuse the different VAT/total columns.
  for (const key of SORTED_KEYS) {
    if (header.startsWith(key + " ") || header.startsWith(key + "(")) {
      return NORMALIZED_HEADERS.get(key);
    }
  }
}

/** Find the data start row.
 *  Foodstory exports often have title rows at top — header row is usually row 1 or 3.
 *  We scan for the row that contains "วันที่ชำระเงิน" + "หมายเลขใบเสร็จ".
 */
function findHeaderRow(rows: unknown[][]): number {
  for (let i = 0; i < Math.min(rows.length, 50); i++) {
    const r = rows[i] ?? [];
    const fields = r.map((c) => headerField(normalizeHeader(c)));
    if (fields.includes("paymentDate") && fields.includes("id")) {
      return i;
    }
  }
  return -1;
}

/** XLSX uses a SAX XML parser, not tag-specific regular expressions.
 *  Retain the existing SheetJS reader only for legacy non-ZIP .xls exports.
 */
async function readFoodstoryRows(
  buf: ArrayBuffer
): Promise<unknown[][] | null> {
  const bytes = new Uint8Array(buf);
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buf);
    const sheet = workbook.worksheets[0];
    if (!sheet) return null;
    const rawValue = (value: ExcelJS.CellValue | undefined): unknown => {
      // Match the previous reader's cellDates:false behavior for EVERY column,
      // including LINE MAN adjustment dates and numeric cells with date styling.
      if (value instanceof Date) {
        return (
          25569 +
          value.getTime() / 86400000 -
          (workbook.properties.date1904 ? 1462 : 0)
        );
      }
      if (value && typeof value === "object") {
        if ("richText" in value)
          return value.richText.map((run) => run.text).join("");
        if ("result" in value) return rawValue(value.result);
        if ("text" in value) return value.text;
        return null;
      }
      return value;
    };
    const rows: unknown[][] = [];
    sheet.eachRow((row, rowNumber) => {
      const cells: unknown[] = [];
      row.eachCell((cell, columnNumber) => {
        // Flatten presentation wrappers without evaluating formulas or changing values.
        cells[columnNumber - 1] = rawValue(cell.value);
      });
      rows[rowNumber - 1] = cells;
    });
    return rows;
  }
  const wb = XLSX.read(buf, { type: "array", cellDates: false });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return null;
  return XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName], {
    header: 1,
    raw: true,
    defval: null,
  });
}

export async function parseFoodstoryBuffer(
  buf: ArrayBuffer
): Promise<ParseResult> {
  const raw = await readFoodstoryRows(buf);
  if (!raw) {
    return {
      rows: [],
      errors: [{ row: 0, message: "ไม่พบ sheet ในไฟล์" }],
      totalDataRows: 0,
    };
  }
  const headerRow = findHeaderRow(raw);
  if (headerRow < 0) {
    return {
      rows: [],
      errors: [
        {
          row: 0,
          message:
            "ไม่พบ header row — ต้องมีคอลัมน์ 'วันที่ชำระเงิน' และ 'หมายเลขใบเสร็จ'",
        },
      ],
      totalDataRows: 0,
    };
  }

  const headers = (raw[headerRow] ?? []).map(normalizeHeader);

  // Build column index → field key
  const colToField = new Map<number, keyof ParsedBill | "_skip">();
  const paidTimeColIndex = headers.findIndex((h) =>
    h.includes(normalizeHeader("เวลาที่ชำระเงิน"))
  );

  for (let i = 0; i < headers.length; i++) {
    const field = headerField(headers[i]);
    if (field) colToField.set(i, field);
  }

  const rows: ParsedBill[] = [];
  const errors: ParseError[] = [];
  const seenIds = new Set<string>();

  for (let i = headerRow + 1; i < raw.length; i++) {
    const r = raw[i];
    if (!r || r.every((c) => c == null || c === "")) continue;

    const get = (field: keyof ParsedBill): unknown => {
      for (const [col, f] of colToField) if (f === field) return r[col];
      return null;
    };

    const idRaw = get("id");
    const id = str(idRaw);
    const paymentDateRaw = get("paymentDate");

    if (!id) {
      // Skip rows without an ID (likely subtotals/blanks)
      continue;
    }

    const paidAt = parsePaidAt(
      paymentDateRaw,
      paidTimeColIndex >= 0 ? r[paidTimeColIndex] : null
    );
    if (!paidAt) {
      errors.push({
        row: i + 1,
        message: `แถวที่ ${i + 1}: รูปแบบวันที่ไม่ถูกต้อง (${paymentDateRaw})`,
      });
      continue;
    }

    if (seenIds.has(id)) {
      // duplicate within same file — keep first, skip later
      errors.push({
        row: i + 1,
        message: `แถวที่ ${i + 1}: เลขบิลซ้ำในไฟล์เดียวกัน (${id})`,
      });
      continue;
    }
    seenIds.add(id);

    const itemDiscount = num(get("itemDiscount"));
    const billDiscount = num(get("billDiscount"));
    const voucherDiscount = num(get("voucherDiscount"));
    const grandTotal = num(get("grandTotal"));
    const totalAmount = num(get("totalAmount"));

    rows.push({
      id,
      paidAt,
      paymentDate: toIsoDate(paidAt),
      businessDate: toBusinessDate(paidAt),
      posId: str(get("posId")),
      invoiceNo: str(get("invoiceNo")),
      grossAmount: num(get("grossAmount")),
      itemDiscount,
      billDiscount,
      totalAmount,
      serviceCharge: num(get("serviceCharge")),
      vatAmount: num(get("vatAmount")),
      voucherAmount: num(get("voucherAmount")),
      voucherDiscount,
      roundingAmount: num(get("roundingAmount")),
      shippingFee: num(get("shippingFee")),
      grandTotal,
      tip: num(get("tip")),
      refund: num(get("refund")),
      totalDiscount: itemDiscount + billDiscount + voucherDiscount,
      // Net revenue = the "รวมสุทธิ (ยอดก่อนภาษี + ภาษี + ยอดปัดเศษ) − ยอดขายไม่มีภาษี"
      // column (what the customer actually paid) — NOT "ยอดรวม" (pre-VAT/service).
      netAmount: grandTotal,
      orderType: str(get("orderType")),
      paymentType: str(get("paymentType")),
      paymentMethod: str(get("paymentMethod")),
      channel: str(get("channel")),
      tableNo: str(get("tableNo")),
      customerCount: int(get("customerCount")),
      customerName: str(get("customerName")),
      note: str(get("note")),
      promotionType: str(get("promotionType")),
      promotionCode: str(get("promotionCode")),
      openedBy: str(get("openedBy")),
      closedBy: str(get("closedBy")),
      branch: str(get("branch")),
      lineManAdjustDate: str(get("lineManAdjustDate")),
      lineManAdjustAmt: num(get("lineManAdjustAmt")),
    });
  }

  return { rows, errors, totalDataRows: rows.length + errors.length };
}
