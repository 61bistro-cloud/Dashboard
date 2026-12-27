import assert from "node:assert/strict";
import { test } from "node:test";
import * as crypto from "node:crypto";
import * as stream from "node:stream";
import * as zlib from "node:zlib";
import { createRequire } from "node:module";
import ExcelJS from "exceljs";
import * as core from "../lib/financial-health.ts";
import * as domain from "../lib/inbox-domain.ts";
import * as policy from "../lib/system-admin-policy.ts";
import { loadModules } from "./helpers/modules.mts";
const requireApp = createRequire(import.meta.url),
  JSZip = requireApp("jszip");
const headers = [
  "Type",
  "Name",
  "Group",
  "Amount",
  "Percent",
  "Net Price",
  "Unit Cost",
  "Units",
];
const rows = [
  headers,
  ["fixed", "Rent", "occupancy", "30000", "", "", "", ""],
  ["percent", "Ingredients", "raw", "", "40", "", "", ""],
];
let modulePromise: Promise<any> | null = null;
async function parser() {
  if (!modulePromise)
    modulePromise = (async () => {
      const files = await loadModules("lib/inbox-files.ts", {
        "node:zlib": zlib,
        "@/lib/inbox-domain": domain,
      });
      return loadModules("lib/financial-plan-import.ts", {
        "node:crypto": crypto,
        "node:stream": stream,
        exceljs: { default: ExcelJS },
        "@/lib/financial-health": core,
        "@/lib/inbox-files": files,
      });
    })();
  return modulePromise;
}
async function xlsx(data: unknown[][] = rows, shared = true) {
  const w = new ExcelJS.Workbook();
  w.addWorksheet("Plan").addRows(data);
  return Buffer.from(await w.xlsx.writeBuffer({ useSharedStrings: shared }));
}
const csv = (r: unknown[][] = rows) =>
  Buffer.from(
    r
      .map((cols) =>
        cols.map((c) => `"${String(c ?? "").replaceAll('"', '""')}"`).join(",")
      )
      .join("\r\n")
  );
test("CSV and standard XLSX produce identical canonical draft amounts and no writes", async () => {
  const p = await parser(),
    a = await p.parseFinancialPlanFile(csv()),
    b = await p.parseFinancialPlanFile(await xlsx());
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  const removeIds = (v: any) => ({
    ...v,
    rows: {
      ...v.rows,
      fixed: v.rows.fixed.map(({ id, ...r }: any) => r),
      rates: v.rows.rates.map(({ id, ...r }: any) => r),
    },
  });
  assert.deepEqual(removeIds(a), removeIds(b));
  assert.equal(a.rows.rates[0].percent, "40.00");
  assert.equal(a.rows.fixed[0].amount, "30000.00");
});
test("inline/shared strings, shifted Unicode headers, XML whitespace and absent dimension parse equally", async () => {
  const p = await parser(),
    expected = await p.parseFinancialPlanFile(csv());
  for (const shared of [true, false]) {
    const data = [
      ["Plan title"],
      [],
      ["\uFEFFＴｙｐｅ\u200b", ...headers.slice(1)],
      ...rows.slice(1),
    ];
    const zip = await JSZip.loadAsync(await xlsx(data, shared));
    for (const name of Object.keys(zip.files).filter(
      (n) => n.startsWith("xl/worksheets/") && n.endsWith(".xml")
    )) {
      const xml = await zip.file(name).async("string");
      zip.file(
        name,
        xml
          .replace(/<dimension[^>]*\/>/, "")
          .replace(/<is>/g, "<is >")
          .replace(/<c /g, "<c  ")
      );
    }
    const result = await p.parseFinancialPlanFile(
      await zip.generateAsync({ type: "nodebuffer" })
    );
    assert.equal(result.ok, true);
    assert.equal(result.rows.fixed[0].amount, expected.rows.fixed[0].amount);
    assert.equal(result.rows.rates[0].percent, expected.rows.rates[0].percent);
  }
});
test("menu weights and additional rates round-trip without percentages being interpreted twice", async () => {
  const p = await parser(),
    r = await p.parseFinancialPlanFile(
      csv([
        headers,
        ["menu", "Curry", "", "", "", "100", "40", "2"],
        ["percent", "Delivery", "selling", "", "6", "", "", ""],
      ])
    );
  assert.equal(r.ok, true);
  assert.equal(r.rows.mode, "MENU");
  assert.equal(r.rows.menus[0].units, 2);
  assert.equal(r.rows.rates[0].percent, "6.00");
});
test("missing values, unknown types/groups, formulas, fractions, duplicate rows and unrelated fields reject whole draft", async () => {
  const p = await parser();
  for (const bad of [
    ["fixed", "Rent", "occupancy", "", "", "", "", ""],
    ["expense", "Rent", "occupancy", "1", "", "", "", ""],
    ["fixed", "Rent", "unknown", "1", "", "", "", ""],
    ["fixed", "Rent", "occupancy", "-1", "", "", "", ""],
    ["percent", "Food", "raw", "", "40.001", "", "", ""],
    ["menu", "Meal", "", "", "", "100", "40", "1.5"],
    ["fixed", "Rent", "occupancy", "1", "5", "", "", ""],
  ]) {
    const r = await p.parseFinancialPlanFile(csv([headers, bad]));
    assert.equal(r.ok, false);
    assert.equal(r.row, 2);
    assert.ok(!("rows" in r));
  }
  const duplicate = await p.parseFinancialPlanFile(
    csv([headers, rows[1], rows[1]])
  );
  assert.equal(duplicate.message, "finance.importDuplicate");
  assert.equal(duplicate.row, 3);
  for (const [original, translated] of [
    [rows[1], "คงที่"],
    [rows[2], "เปอร์เซ็นต์"],
    [["menu", "Meal", "", "", "", "100", "40", "1"], "เมนู"],
  ] as const) {
    const alias = await p.parseFinancialPlanFile(
      csv([headers, [...original], [translated, ...original.slice(1)]])
    );
    assert.equal(alias.message, "finance.importDuplicate");
    assert.equal(alias.row, 3);
  }
  const formula = await p.parseFinancialPlanFile(
    await xlsx([
      headers,
      [
        "fixed",
        "Rent",
        "occupancy",
        { formula: "1+1", result: 2 },
        "",
        "",
        "",
        "",
      ],
    ])
  );
  assert.equal(formula.ok, false);
  assert.equal(formula.row, 2);
});
test("aggregate limits, ambiguous headers, missing headers, multiple sheets and empty data fail explicitly", async () => {
  const p = await parser();
  const over = await p.parseFinancialPlanFile(
    csv([
      headers,
      ["percent", "Food", "raw", "", "60", "", "", ""],
      ["percent", "Other", "selling", "", "50", "", "", ""],
    ])
  );
  assert.equal(over.message, "finance.importTotals");
  const ambiguous = await p.parseFinancialPlanFile(
    csv([[...headers, "Name"], ...rows.slice(1)])
  );
  assert.equal(ambiguous.message, "finance.importHeader");
  assert.equal(
    (
      await p.parseFinancialPlanFile(
        csv([
          ["x", "y"],
          [1, 2],
        ])
      )
    ).message,
    "finance.importHeader"
  );
  const w = new ExcelJS.Workbook();
  w.addWorksheet("A").addRows(rows);
  w.addWorksheet("B");
  assert.equal(
    (await p.parseFinancialPlanFile(Buffer.from(await w.xlsx.writeBuffer())))
      .message,
    "finance.importSheets"
  );
  assert.equal(
    (await p.parseFinancialPlanFile(await xlsx([headers]))).message,
    "finance.importEmpty"
  );
  assert.equal(
    (await p.parseFinancialPlanFile(Buffer.alloc(p.MAX_PLAN_IMPORT_BYTES + 1)))
      .message,
    "finance.importSize"
  );
});
test("preview action rechecks current business, active membership and fresh roles before reading a file", async () => {
  const state: any = {
      role: "OWNER",
      freshRole: "OWNER",
      business: 42,
      membership: true,
    },
    calls: string[] = [];
  const mod = await loadModules("app/(app)/financial-plan/import-actions.ts", {
    "@/auth": {
      auth: async () =>
        state.role === "NONE"
          ? null
          : { user: { id: "actor", role: state.role } },
    },
    "@/lib/business": { requireBusiness: async () => ({ id: state.business }) },
    "@/lib/system-admin-policy": policy,
    "@/lib/prisma": {
      prisma: {
        user: {
          findUnique: async () => ({
            id: "actor",
            role: state.freshRole,
            email: "customer@example.test",
          }),
        },
        business: {
          findFirst: async (q: any) => {
            assert.equal(q.where.id, 42);
            assert.equal(q.where.users.some.userId, "actor");
            return state.membership ? { id: 42 } : null;
          },
        },
      },
    },
    "@/lib/financial-plan-import": {
      MAX_PLAN_IMPORT_BYTES: 2097152,
      parseFinancialPlanFile: async () => {
        calls.push("parse");
        return { ok: true, count: 2, rows: {} };
      },
    },
  });
  const form = new FormData();
  form.set("file", new File([csv()], "plan.csv"));
  for (const field of ["role", "freshRole", "business", "membership"]) {
    const old = state[field];
    state[field] =
      field === "business" ? 99 : field === "membership" ? false : "STAFF";
    assert.equal((await mod.previewFinancialPlanFile(42, form)).ok, false);
    state[field] = old;
  }
  assert.equal(calls.length, 0);
  assert.equal((await mod.previewFinancialPlanFile(42, form)).ok, true);
  assert.equal(calls.length, 1);
});
