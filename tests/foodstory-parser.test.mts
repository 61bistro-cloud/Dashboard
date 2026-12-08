import assert from "node:assert/strict";
import { test } from "node:test";
import XLSX from "xlsx";
import { parseFoodstoryBuffer } from "../lib/foodstory-parser.ts";
import {
  arrayBuffer,
  desktopRows,
  fixture,
  sheetPath,
  variant,
  workbook,
} from "./fixtures/foodstory/helpers.mts";

const parse = (buffer: Buffer) => parseFoodstoryBuffer(arrayBuffer(buffer));

test("the synthetic mobile fixture reproduces SheetJS 0.18.5's inline-string root cause", () => {
  const wb = XLSX.read(fixture("mobile-inline-whitespace"), { type: "buffer" });
  const rows = XLSX.utils.sheet_to_json<unknown[]>(
    wb.Sheets[wb.SheetNames[0]],
    { header: 1 }
  );
  assert.deepEqual(rows[3].slice(0, 3), ["", "", ""]);
  assert.deepEqual(desktopRows()[3].slice(0, 3), [
    "วันที่ชำระเงิน",
    "เวลาที่ชำระเงิน",
    "หมายเลขใบเสร็จ / ID",
  ]);
});

test("mobile inline strings with XML whitespace and no dimension equal desktop shared strings in every field", async () => {
  const desktop = await parse(fixture("desktop-shared"));
  const mobile = await parse(fixture("mobile-inline-whitespace"));
  assert.deepEqual(mobile, desktop);
  assert.equal(desktop.totalDataRows, 3);
  assert.deepEqual(desktop.errors, []);
  assert.deepEqual(desktop.rows[0], {
    id: "FS-0001",
    paidAt: new Date("2026-10-01T12:35:10Z"),
    paymentDate: "2026-10-01",
    businessDate: "2026-10-01",
    posId: "POS-1",
    invoiceNo: "INV-1",
    grossAmount: 1000,
    itemDiscount: 10,
    billDiscount: 20,
    totalAmount: 970,
    serviceCharge: 30,
    vatAmount: 70,
    voucherAmount: 100,
    voucherDiscount: 5,
    roundingAmount: -0.25,
    shippingFee: 40,
    grandTotal: 1069.75,
    tip: 20,
    refund: 0,
    totalDiscount: 35,
    netAmount: 1069.75,
    orderType: "ทานที่ร้าน",
    paymentType: "เงินสด",
    paymentMethod: "POS",
    channel: "หน้าร้าน",
    tableNo: "A1",
    customerCount: 2,
    customerName: "ลูกค้าทดสอบ",
    note: "A & B <ทดสอบ>",
    promotionType: "ส่วนลด",
    promotionCode: "TEST",
    openedBy: "เปิดทดสอบ",
    closedBy: "ปิดทดสอบ",
    branch: "ร้านทดสอบ",
    lineManAdjustDate: null,
    lineManAdjustAmt: 0,
  });
  assert.equal(
    desktop.rows.reduce((sum, row) => sum + row.netAmount, 0),
    1604.75
  );
  assert.equal(desktop.rows[1].businessDate, "2026-10-01");
  assert.equal(desktop.rows[1].paymentDate, "2026-10-02");
  assert.equal(desktop.rows[2].businessDate, "2026-10-02");
  assert.equal(desktop.rows[2].lineManAdjustAmt, -2);
});

test("standard whitespace in XML tags, attributes and closing tags is accepted", async () => {
  const buffer = variant(fixture("mobile-inline-whitespace"), {
    [sheetPath]: (xml) =>
      xml
        .replaceAll('<c  t="inlineStr"', '<c\n\t t = "inlineStr"')
        .replaceAll("<is >", "<is\n >")
        .replaceAll("</is>", "</is >")
        .replaceAll('<t xml:space="preserve">', '<t\t xml:space = "preserve" >')
        .replaceAll("</t>", "</t\n>"),
  });
  assert.deepEqual(await parse(buffer), await parse(fixture("desktop-shared")));
});

test("shared strings accept whitespace and rich text, without dimension metadata", async () => {
  const buffer = variant(fixture("desktop-shared"), {
    [sheetPath]: (xml) => xml.replace('<dimension ref="A1:AJ7"/>', ""),
    "xl/sharedStrings.xml": (xml) =>
      xml
        .replaceAll("<si>", "<si >")
        .replaceAll("</si>", "</si >")
        .replace(
          '<t xml:space="preserve">วันที่ชำระเงิน</t>',
          '<r ><t >วันที่</t></r><r><t xml:space="preserve">ชำระเงิน</t></r>'
        ),
  });
  assert.deepEqual(await parse(buffer), await parse(fixture("desktop-shared")));
});

test("mixed inline/shared strings, XML entities and rich-text inline headers are supported", async () => {
  const buffer = variant(fixture("mobile-inline-whitespace"), {
    [sheetPath]: (xml) =>
      xml
        .replace(
          '<is ><t xml:space="preserve">วันที่ชำระเงิน</t></is>',
          "<is ><r ><t >วันที่</t></r><r ><t>ชำระเงิน</t></r></is>"
        )
        .replace(
          '<c  t="inlineStr" r="C5"><is ><t xml:space="preserve">FS-0001</t></is></c>',
          '<c t="s" r="C5"><v>0</v></c>'
        ),
    "xl/sharedStrings.xml": () =>
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="1" uniqueCount="1"><si ><t>FS-0001</t></si></sst>',
  });
  assert.deepEqual(await parse(buffer), await parse(fixture("desktop-shared")));
});

test("header normalization handles Unicode, invisible characters, NBSP, newlines and both receipt aliases", async () => {
  for (const receipt of ["หมายเลขใบเสร็จ", "หมายเลขใบเสร็จ/ＩＤ"]) {
    const rows = desktopRows();
    rows[3] = rows[3].map(
      (h) => `\ufeff ${String(h).normalize("NFD")}\u200e\u2060 `
    );
    rows[3][0] = "\ufeff วันที่ชำ\u200bระเงิน\u200f ";
    rows[3][1] = "\u00a0เวลาที่ชำระเงิน\u00a0";
    rows[3][2] = receipt;
    rows[3][3] = "POS\n\u00a0ID";
    rows[4][28] = "A\u200bB";
    const result = await parse(workbook(rows));
    const expected = await parse(fixture("desktop-shared"));
    expected.rows[0].note = "A\u200bB"; // Data is NOT header-normalized.
    assert.deepEqual(result, expected);
  }
});

test("headers are found at rows 1, 12 and 50, requiring distinct date/receipt columns", async () => {
  const source = desktopRows().slice(3);
  for (const rowNumber of [1, 12, 50]) {
    const titles = Array.from({ length: rowNumber - 1 }, (_, i) =>
      i === 0 ? ["รายงาน วันที่ชำระเงิน และ หมายเลขใบเสร็จ"] : []
    );
    assert.deepEqual(
      await parse(workbook([...titles, ...source])),
      await parse(fixture("desktop-shared"))
    );
  }
});

test("numeric serial dates and times preserve the 04:00 business-day cutoff", async () => {
  const rows = desktopRows();
  rows[4][0] = 46296; // 2026-10-01 in Excel's 1900 date system.
  rows[4][1] = (12 * 3600 + 35 * 60 + 10) / 86400;
  rows[5][0] = 46297;
  rows[5][1] = (3 * 3600 + 59 * 60) / 86400;
  rows[6][0] = 46297;
  rows[6][1] = 4 / 24;
  assert.deepEqual(
    await parse(workbook(rows)),
    await parse(fixture("desktop-shared"))
  );
});

test("formatted Excel Date/time cells produce the same dates and amounts", async () => {
  const rows = desktopRows();
  for (let i = 4; i < rows.length; i++) {
    const date = i === 4 ? "2026-10-01" : "2026-10-02";
    rows[i][0] = new Date(`${date}T00:00:00Z`);
    rows[i][1] = new Date(`1899-12-30T${rows[i][1]}Z`);
  }
  assert.deepEqual(
    await parse(workbook(rows)),
    await parse(fixture("desktop-shared"))
  );
});

test("cached formulas and date-styled numeric cells retain the previous raw-number behavior", async () => {
  const wb = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(desktopRows());
  sheet.F5.z = "dd/mm/yyyy"; // Formatting cannot turn a numeric amount into zero.
  sheet.S5.f = "1000+69.75"; // Use the cached result, never evaluate the formula.
  sheet.AI7.v = 46298;
  sheet.AI7.t = "n";
  sheet.AI7.z = "dd/mm/yyyy";
  XLSX.utils.book_append_sheet(wb, sheet, "Sales");
  const result = await parse(
    XLSX.write(wb, { type: "buffer", bookType: "xlsx" })
  );
  const expected = await parse(fixture("desktop-shared"));
  expected.rows[2].lineManAdjustDate = "46298";
  assert.deepEqual(result, expected);
});

test("duplicate receipts keep the first bill, totals and physical error-row numbers", async () => {
  const rows = desktopRows();
  rows.push([], [...rows[4]]);
  rows[8][18] = 999999;
  const result = await parse(workbook(rows));
  assert.deepEqual(result.rows, (await parse(fixture("desktop-shared"))).rows);
  assert.equal(result.totalDataRows, 4);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].row, 9);
  assert.match(result.errors[0].message, /เลขบิลซ้ำ.*FS-0001/);
});

test("missing headers and invalid dates report errors instead of importing wrong columns", async () => {
  const rows = desktopRows();
  rows[3][0] = "วันที่อื่น";
  let result = await parse(workbook(rows));
  assert.equal(result.rows.length, 0);
  assert.match(result.errors[0].message, /header row/);
  const dated = desktopRows();
  dated[4][0] = "invalid";
  result = await parse(workbook(dated));
  assert.equal(result.rows.length, 2);
  assert.equal(result.errors[0].row, 5);
});

test("legacy binary .xls remains supported with identical receipt IDs and amounts", async () => {
  assert.deepEqual(
    await parse(workbook(desktopRows(), "biff8")),
    await parse(fixture("desktop-shared"))
  );
});

test("corrupt XLSX rejects before any bill data is returned", async () => {
  await assert.rejects(parse(Buffer.from("PK invalid xlsx")));
});
