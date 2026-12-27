import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as icons from "lucide-react";
import { createUi, displayMonth, dateLocale } from "../lib/i18n/core.ts";
import { fmtTHB } from "../lib/fiscal.ts";
import { NAV_ITEMS, canAccess } from "../lib/rbac.ts";
import { loadModules } from "./helpers/modules.mts";

const base = {
  posBillCount: 5,
  netRevenue: 1000,
  cogs: 300,
  labor: 200,
  fixed: 100,
  totalCost: 600,
  netProfit: 400,
  marginPct: 0.4,
};
const calendars = [
  {
    id: 9,
    monthIndex: 9,
    label: "ธ.ค.",
    fullLabel: "ธันวาคม 2569",
    calendarYear: 2026,
    calendarMonth: 12,
    year: { yearBE: 2569 },
  },
  {
    id: 10,
    monthIndex: 10,
    label: "ม.ค.",
    fullLabel: "มกราคม 2569",
    calendarYear: 2027,
    calendarMonth: 1,
    year: { yearBE: 2569 },
  },
  {
    id: 20,
    monthIndex: 1,
    label: "เม.ย.",
    fullLabel: "เมษายน 2570",
    calendarYear: 2027,
    calendarMonth: 4,
    year: { yearBE: 2570 },
  },
];
class FixedDate extends Date {
  constructor(value?: string) {
    super(value ?? "2026-12-31T17:30:00Z");
  }
}
const redirect = (path: string): never => {
  throw Error("redirect:" + path);
};
async function dependencies(locale: "th" | "en" = "th") {
  const ui = createUi(locale);
  const deps = {
    "lucide-react": icons,
    "@/lib/i18n/core": { displayMonth, dateLocale },
    "@/lib/i18n/server": { getUi: async () => ({ ui, uiLocale: locale }) },
    "@/lib/i18n/use-ui": { useUi: () => ({ ui, uiLocale: locale }) },
    "@/lib/fiscal": { fmtTHB },
    "next/link": {
      default: ({ children, ...props }: any) =>
        createElement("a", props, children),
    },
    "next/navigation": { redirect },
  };
  const help = await loadModules("components/inline-help.tsx", deps);
  return { ...deps, "./inline-help": help };
}
async function dashboard({
  month,
  locale = "th",
  role = "OWNER",
  business = true,
  rows = calendars,
  amounts = {},
  now = FixedDate,
}: any = {}) {
  const calls: any[] = [],
    selections: any[] = [];
  const source = {
    year: { yearBE: 2569, label: "ปีงบ 2569" },
    months: rows.map((m: any) => ({
      ...base,
      ...amounts,
      fiscalMonthId: m.id,
      monthIndex: m.monthIndex,
      label: m.label,
      fullLabel: m.fullLabel,
    })),
    total: { ...base, ...amounts },
  };
  const before = JSON.stringify(source);
  const mod = await loadModules(
    "app/(app)/page.tsx",
    {
      ...(await dependencies(locale)),
      "@/components/financial-overview": {
        FinancialOverviewPanels: () => null,
      },
      "@/components/foodstory-coverage-notice": {
        FoodstoryCoverageNotice: () => null,
      },
      "@/auth": {
        auth: async () => (role === "NONE" ? null : { user: { role } }),
      },
      "@/lib/business": {
        getCurrentBusiness: async () =>
          business ? { id: 42, name: "Shop 42" } : null,
      },
      "@/lib/prisma": {
        prisma: { fiscalMonth: { findMany: async () => rows } },
      },
      "@/lib/pl-calc": {
        getYearlyPL: async (yearBE: number, businessId: number) => {
          calls.push({ yearBE, businessId });
          return { ...source, year: { ...source.year, yearBE } };
        },
      },
      "./cost-setup/_components/month-picker": {
        MonthPicker: (props: any) => {
          selections.push(props);
          return createElement(
            "select",
            { "aria-label": "Month" },
            props.months.map((m: any) =>
              createElement("option", { key: m.id }, m.label)
            )
          );
        },
      },
    },
    { Date: now }
  );
  const element = await mod.default({
    searchParams: Promise.resolve({ month }),
  });
  const html = renderToStaticMarkup(element);
  assert.equal(
    JSON.stringify(source),
    before,
    "presentation must not mutate P&L data"
  );
  return { html, calls, selections };
}

test("overview prioritizes selected-month P&L, preserves exact totals and has no Grab dependency", async () => {
  const { html, calls, selections } = await dashboard({ month: "9" });
  assert.deepEqual(calls, [{ yearBE: 2569, businessId: 42 }]);
  assert.equal(selections[0].currentId, 9);
  for (const amount of ["1,000.00", "600.00", "400.00", "300.00"])
    assert.ok(html.includes(amount), amount);
  assert.match(html, /กำไรสุทธิ/);
  assert.match(html, /daily-pl\?month=9/);
  assert.match(html, /cost-setup\?month=9/);
  assert.doesNotMatch(html, /Grab|bank\/grab|pl\.overview/);
  assert.ok(
    html.indexOf('data-testid="month-profit"') < html.indexOf("1,000.00")
  );
});

test("Bangkok New Year defaults to January and corrects calendar labels without rewriting fiscal data", async () => {
  const { html, calls, selections } = await dashboard();
  assert.equal(selections[0].currentId, 10);
  assert.deepEqual(calls, [{ yearBE: 2569, businessId: 42 }]);
  assert.match(html, /มกราคม 2570/);
  assert.doesNotMatch(html, /มกราคม 2569/);
});

test("past and next-year links load the requested fiscal year; invalid IDs have a stable default", async () => {
  assert.deepEqual((await dashboard({ month: "20" })).calls, [
    { yearBE: 2570, businessId: 42 },
  ]);
  assert.equal(
    (await dashboard({ month: "unknown" })).selections[0].currentId,
    10
  );
  assert.equal(
    (await dashboard({ rows: [calendars[0]], month: "-1" })).selections[0]
      .currentId,
    9
  );
});

test("empty, missing-cost and loss months have distinct honest result states", async () => {
  const empty = await dashboard({
    amounts: {
      posBillCount: 0,
      netRevenue: 0,
      cogs: 0,
      labor: 0,
      fixed: 0,
      totalCost: 0,
      netProfit: 0,
      marginPct: null,
    },
  });
  assert.match(empty.html, /เริ่มจากบันทึกยอดขาย/);
  assert.match(empty.html, /data-testid="month-profit">—/);
  const missing = await dashboard({
    amounts: {
      cogs: 0,
      labor: 0,
      fixed: 0,
      totalCost: 0,
      netProfit: 1000,
      marginPct: 1,
    },
  });
  assert.match(missing.html, /ยอดก่อนกรอกต้นทุน/);
  assert.match(missing.html, /ยังไม่ได้บันทึกต้นทุน/);
  assert.doesNotMatch(missing.html, /bg-mint|อัตรากำไร 100/);
  const loss = await dashboard({
    amounts: { totalCost: 1200, netProfit: -200, marginPct: -0.2 },
  });
  assert.match(loss.html, /ขาดทุนสุทธิ/);
  assert.match(loss.html, /\(200.00\)/);
  assert.match(loss.html, /bg-coral/);
});

test("English interface and staff actions respect existing access boundaries", async () => {
  const { html } = await dashboard({ locale: "en", role: "STAFF" });
  assert.match(html, /Your shop’s P&amp;L|Your shop’s P&L/);
  assert.match(html, /Net profit/);
  assert.match(html, /January 2027/);
  assert.doesNotMatch(
    html,
    /[ก-๙]|href="\/cost-setup|href="\/monthly-pl|href="\/business-advice/
  );
  await assert.rejects(() => dashboard({ role: "NONE" }), /redirect:\/sign-in/);
  assert.equal((await dashboard({ business: false })).calls.length, 0);
});

test("mobile report rows use exactly the existing monthly and daily amounts", async () => {
  const mod = await loadModules(
    "components/pl-mobile-reports.tsx",
    await dependencies("en")
  );
  const row = { ...base, fiscalMonthId: 9, fullLabel: "ธันวาคม 2569" };
  let html = renderToStaticMarkup(
    createElement(mod.MobilePLReports, { rows: [row] })
  );
  assert.match(html, /400.00/);
  assert.match(html, /600.00/);
  assert.match(html, /December 2026/);
  assert.match(html, /href="\/\?month=9"/);
  html = renderToStaticMarkup(
    createElement(mod.MobilePLReports, {
      daily: true,
      rows: [
        {
          date: "2026-12-01",
          netSales: 100,
          totalCost: 40,
          profit: 60,
          billCount: 1,
        },
      ],
    })
  );
  assert.match(html, /60.00/);
  assert.match(html, /40.00/);
  assert.match(html, /Allocated daily expenses/);
});

test("Grab summary is absent from navigation and old links preserve only safe month IDs", async () => {
  assert.equal(
    NAV_ITEMS.some((n) => n.href === "/bank/grab"),
    false
  );
  assert.equal(canAccess("/bank/grab", "STAFF"), false);
  assert.equal(canAccess("/admin/users", "OWNER"), false);
  const mod = await loadModules("app/(app)/bank/grab/page.tsx", {
    "next/navigation": { redirect },
  });
  for (const [month, path] of [
    ["9", "/bank?month=9"],
    ["//evil", "/bank"],
    [undefined, "/bank"],
  ]) {
    await assert.rejects(
      () => mod.default({ searchParams: Promise.resolve({ month }) }),
      (e: any) => e.message === "redirect:" + path
    );
  }
});

test("sign-in redirects preserve deep-link query parameters and retain tenant RBAC", async () => {
  let handler: any;
  await loadModules("proxy.ts", {
    "@/auth": {
      auth: (callback: any) => {
        handler = callback;
        return callback;
      },
    },
    "@/lib/rbac": { canAccess },
    "next/server": {
      NextResponse: { redirect: (url: URL) => url, next: () => "next" },
    },
  });
  const target = new URL("https://example.com/cost-setup?month=9");
  const result = handler({ nextUrl: target, url: target.href, auth: null });
  assert.equal(result.pathname, "/sign-in");
  assert.equal(result.searchParams.get("from"), "/cost-setup?month=9");
  const denied = handler({
    nextUrl: target,
    url: target.href,
    auth: { user: { role: "STAFF", isSystemAdmin: false } },
  });
  assert.equal(denied.pathname, "/");
});
