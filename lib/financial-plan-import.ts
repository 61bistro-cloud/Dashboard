import "server-only";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import ExcelJS from "exceljs";
import { inspectInboxFile } from "@/lib/inbox-files";
import {
  financialPlanSchema,
  planWire,
  PLAN_GROUPS,
  type FinancialPlanInput,
} from "@/lib/financial-health";

export const MAX_PLAN_IMPORT_BYTES = 2 * 1024 * 1024;
export const PLAN_IMPORT_HEADER = [
  "Type",
  "Name",
  "Group",
  "Amount",
  "Percent",
  "Net Price",
  "Unit Cost",
  "Units",
];
const aliases = [
  ["Type", "ประเภท"],
  ["Name", "ชื่อรายการ"],
  ["Group", "หมวด"],
  ["Amount", "ยอดต่อเดือน"],
  ["Percent", "เปอร์เซ็นต์"],
  ["Net Price", "ราคาขายสุทธิต่อหน่วย"],
  ["Unit Cost", "ต้นทุนต่อหน่วย"],
  ["Units", "จำนวนขายตามแผน"],
];
const normalize = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
const blank = (s: unknown) =>
  s === null || s === undefined || String(s).trim() === "";
type ImportedRows = Pick<
  FinancialPlanInput,
  "mode" | "fixed" | "rates" | "menus"
>;
export type PlanImportResult =
  | { ok: true; rows: ImportedRows; count: number }
  | { ok: false; message: string; row?: number };

/** Parses into a draft only. No database, network, formula evaluation or automatic posting. */
export async function parseFinancialPlanFile(
  data: Buffer
): Promise<PlanImportResult> {
  if (!data.length || data.length > MAX_PLAN_IMPORT_BYTES)
    return { ok: false, message: "finance.importSize" };
  try {
    const mime = inspectInboxFile(data);
    const workbook = new ExcelJS.Workbook();
    if (
      mime ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    ) {
      await workbook.xlsx.load(data as unknown as ArrayBuffer);
    } else if (mime === "text/csv") {
      await workbook.csv.read(Readable.from([data]), {
        parserOptions: {
          headers: false,
          ignoreEmpty: false,
          strictColumnHandling: true,
        },
        map: (value: string) => value,
      });
    } else return { ok: false, message: "finance.importFormat" };
    if (workbook.worksheets.length !== 1)
      return { ok: false, message: "finance.importSheets" };
    const sheet = workbook.worksheets[0];
    if (!sheet || sheet.rowCount > 550 || sheet.columnCount > 16)
      return { ok: false, message: "finance.importLimit" };
    let header = 0,
      columns: number[] = [];
    for (let row = 1; row <= Math.min(sheet.rowCount, 50); row++) {
      const cells = sheet.getRow(row);
      const names: string[] = [];
      for (let col = 1; col <= sheet.columnCount; col++)
        names.push(
          typeof cells.getCell(col).value === "string"
            ? normalize(String(cells.getCell(col).value))
            : ""
        );
      const found = aliases.map((list) =>
        names.flatMap((name, index) =>
          list.some((a) => normalize(a) === name) ? [index + 1] : []
        )
      );
      if (found.every((cols) => cols.length === 1)) {
        header = row;
        columns = found.map((cols) => cols[0]);
        break;
      }
    }
    if (!header) return { ok: false, message: "finance.importHeader" };
    const result: ImportedRows = {
        mode: "PERCENT",
        fixed: [],
        rates: [],
        menus: [],
      },
      seen = new Set<string>();
    let count = 0;
    for (let row = header + 1; row <= sheet.rowCount; row++) {
      const cells = sheet.getRow(row),
        values: (string | number)[] = [];
      let any = false;
      for (let col = 1; col <= sheet.columnCount; col++) {
        const value = cells.getCell(col).value;
        if (blank(value)) continue;
        any = true;
        if (
          !columns.includes(col) ||
          !["string", "number"].includes(typeof value)
        )
          return { ok: false, message: "finance.importRow", row };
      }
      if (!any) continue;
      if (++count > 500) return { ok: false, message: "finance.importLimit" };
      for (const col of columns)
        values.push((cells.getCell(col).value as string | number) ?? "");
      const [
        rawType,
        rawName,
        rawGroup,
        amount,
        percent,
        netPrice,
        unitCost,
        units,
      ] = values;
      const type = normalize(String(rawType)),
        name = String(rawName).trim(),
        group = normalize(String(rawGroup)) as (typeof PLAN_GROUPS)[number];
      const kind = ["fixed", "คงที่"].includes(type)
        ? "fixed"
        : ["percent", "เปอร์เซ็นต์"].includes(type)
          ? "percent"
          : ["menu", "เมนู"].includes(type)
            ? "menu"
            : type;
      const key = `${kind}:${normalize(name)}:${group}`;
      if (seen.has(key))
        return { ok: false, message: "finance.importDuplicate", row };
      seen.add(key);
      const id = randomUUID();
      if (
        ["fixed", "คงที่"].includes(type) &&
        [percent, netPrice, unitCost, units].every(blank)
      )
        result.fixed.push({ id, name, group, amount });
      else if (
        ["percent", "เปอร์เซ็นต์"].includes(type) &&
        [amount, netPrice, unitCost, units].every(blank)
      )
        result.rates.push({ id, name, group, percent });
      else if (
        ["menu", "เมนู"].includes(type) &&
        [rawGroup, amount, percent].every(blank)
      ) {
        const n =
          typeof units === "number"
            ? units
            : /^\d+$/.test(String(units))
              ? Number(units)
              : NaN;
        result.mode = "MENU";
        result.menus.push({ id, name, netPrice, unitCost, units: n });
      } else return { ok: false, message: "finance.importRow", row };
      // Validate each row as well as aggregate totals below to identify the offending source row.
      const single = financialPlanSchema.safeParse({
        schemaVersion: 1,
        businessType: "OTHER",
        mode: result.menus.length ? "MENU" : "PERCENT",
        fixed: result.fixed.slice(-1),
        rates: result.rates.slice(-1),
        menus: result.menus.slice(-1),
        openWeekdays: [1],
        closedDates: [],
        extraOpenDates: [],
        profitGoal: "0",
        costsConfirmed: true,
      });
      if (!single.success)
        return { ok: false, message: "finance.importRow", row };
    }
    if (!count) return { ok: false, message: "finance.importEmpty" };
    const parsed = financialPlanSchema.safeParse({
      schemaVersion: 1,
      businessType: "OTHER",
      ...result,
      openWeekdays: [1],
      closedDates: [],
      extraOpenDates: [],
      profitGoal: "0",
      costsConfirmed: true,
    });
    if (!parsed.success) return { ok: false, message: "finance.importTotals" };
    const canonical = planWire(parsed.data);
    return {
      ok: true,
      count,
      rows: {
        mode: canonical.mode,
        fixed: canonical.fixed,
        rates: canonical.rates,
        menus: canonical.menus,
      },
    };
  } catch {
    return { ok: false, message: "finance.importFormat" };
  }
}
