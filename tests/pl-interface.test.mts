import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as icons from "lucide-react";
import { createUi, displayMonth, dateLocale } from "../lib/i18n/core.ts";
import { fmtTHB } from "../lib/fiscal.ts";
import { NAV_ITEMS, canAccess } from "../lib/rbac.ts";
import * as calendar from "../lib/calendar.ts";
import * as health from "../lib/financial-health.ts";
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
  available = true,
  amounts = {},
}: any = {}) {
  const calls: any[] = [],
    totals = { ...base, ...amounts };
  const selected =
    calendars.find((m) => String(m.id) === month) ?? calendars[1];
  const scopeMonth = { ...selected, daysInMonth: 31 };
  const recorded = totals.posBillCount > 0,
    missingCosts = totals.netRevenue > 0 && totals.totalCost === 0;
  const data = {
    period: {
      month: scopeMonth,
      scope: "month",
      selectedDate: `${selected.calendarYear}-${String(selected.calendarMonth).padStart(2, "0")}-02`,
      today: "2027-01-02",
      calendarToday: "2027-01-02",
      future: false,
      todayMonthId: 10,
    },
    canManage: role !== "STAFF",
    source: "POS",
    daily: { totals, days: [] },
    sales: recorded ? totals.netRevenue : null,
    profit: recorded && !missingCosts ? totals.netProfit : null,
    monthProfit: recorded && !missingCosts ? totals.netProfit : null,
    financial: { available: false },
    cashFinancial: { available: false },
    cashMonthId: selected.id,
    breakEven: null,
    progress: null,
    shortfall: null,
    missingCosts,
    missingDates: [],
    hasFutureRows: false,
    monthRecorded: recorded,
    latestDate: recorded ? "2027-01-02" : null,
    bankPending: 0,
    evidencePending: 0,
  };
  const deps: any = {
    ...(await dependencies(locale)),
    "@/lib/calendar": calendar,
    "@/lib/financial-health": health,
    "@/app/(app)/cost-setup/_components/month-picker": {
      MonthPicker: () => createElement("span", null, "Month"),
    },
  };
  const view = await loadModules("components/workflow-overview.tsx", deps);
  const mod = await loadModules("app/(app)/page.tsx", {
    ...deps,
    "@/components/workflow-overview": view,
    "@/auth": {
      auth: async () => (role === "NONE" ? null : { user: { role } }),
    },
    "@/lib/business": {
      getCurrentBusiness: async () =>
        business ? { id: 42, name: "Shop 42" } : null,
    },
    "@/lib/prisma": {
      prisma: { fiscalMonth: { findMany: async () => calendars } },
    },
    "@/lib/workflow-overview": {
      getWorkflowOverview: async (
        businessId: number,
        actualRole: string,
        months: any,
        query: any
      ) => {
        calls.push({ businessId, role: actualRole, query });
        return available ? data : null;
      },
    },
  });
  let element = await mod.default({
    searchParams: Promise.resolve({ month, view: "month" }),
  });
  if (typeof element.type === "function")
    element = await element.type(element.props);
  return { html: renderToStaticMarkup(element), calls };
}

test("overview passes the selected business, role and period to the read-only workflow and preserves supplied P&L values", async () => {
  const { html, calls } = await dashboard({ month: "9" });
  assert.deepEqual(calls, [
    { businessId: 42, role: "OWNER", query: { month: "9", view: "month" } },
  ]);
  for (const amount of ["1,000.00", "600.00", "400.00"])
    assert.ok(html.includes(amount), amount);
  assert.match(html, /daily-pl\?month=9/);
  assert.match(html, /cost-setup\?month=9/);
  assert.doesNotMatch(html, /Grab|bank\/grab|workflow\./);
  assert.ok(
    html.indexOf('data-testid="workflow-profit"') <
      html.indexOf('data-testid="workflow-sales"')
  );
});
test("calendar labels use the selected month's actual year without rewriting fiscal data", async () => {
  const { html } = await dashboard({ month: "10" });
  assert.match(html, /มกราคม 2570/);
  assert.doesNotMatch(html, /มกราคม 2569/);
  assert.match((await dashboard({ month: "20" })).html, /เมษายน 2570/);
});
test("an unavailable requested period stays unavailable rather than silently replacing it with another month", async () => {
  const { html, calls } = await dashboard({ month: "99999", available: false });
  assert.equal(calls[0].query.month, "99999");
  assert.match(html, /role="status"/);
  assert.match(html, /href="\/"/);
  assert.doesNotMatch(html, /data-testid="workflow-sales"/);
});
test("empty, missing-cost and loss months have distinct honest result states", async () => {
  const empty = await dashboard({
    amounts: { posBillCount: 0, netRevenue: 0, totalCost: 0, netProfit: 0 },
  });
  assert.match(empty.html, /ยังคำนวณไม่ได้/);
  assert.match(empty.html, /data-testid="workflow-profit"[^>]*>ยังคำนวณไม่ได้/);
  const missing = await dashboard({
    amounts: { totalCost: 0, netProfit: 1000 },
  });
  assert.match(
    missing.html,
    /data-testid="workflow-profit"[^>]*>ยังคำนวณไม่ได้/
  );
  assert.doesNotMatch(missing.html, /bg-mint/);
  const loss = await dashboard({
    amounts: { totalCost: 1200, netProfit: -200 },
  });
  assert.match(loss.html, /\(200.00\)/);
  assert.match(loss.html, /bg-coral/);
});
test("English interface and native page boundaries retain staff and tenant access restrictions", async () => {
  const { html, calls } = await dashboard({ locale: "en", role: "STAFF" });
  assert.equal(calls[0].role, "STAFF");
  assert.match(html, /January 2027/);
  assert.doesNotMatch(
    html,
    /[ก-๙]|href="\/cost-setup|href="\/monthly-pl|href="\/cash-review|href="\/financial-plan/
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
