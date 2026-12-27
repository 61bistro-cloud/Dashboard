import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { loadModules } from "./helpers/modules.mts";
import {
  financialUiHarness,
  fixturePlan,
  fixtureCash,
  financeMonths,
} from "./helpers/financial-ui.mts";
import * as core from "../lib/financial-health.ts";
import { canAccess } from "../lib/rbac.ts";

test("financial pages reject signed-out and staff requests before reading any financial rows", async () => {
  for (const role of ["NONE", "STAFF"])
    for (const kind of ["financial-plan", "cash-review"] as const) {
      const h = await financialUiHarness();
      h.state.role = role;
      await assert.rejects(
        () => h.page(kind),
        new RegExp(role === "NONE" ? "redirect:/sign-in" : "redirect:/$")
      );
      assert.equal(h.calls.length, 0);
      assert.equal(canAccess(`/${kind}`, "STAFF"), false);
      assert.equal(canAccess(`/${kind}/history`, "ACCOUNTANT"), true);
    }
});
test("missing business or schema never renders editable forms or made-up zeros", async () => {
  for (const kind of ["financial-plan", "cash-review"] as const) {
    const h = await financialUiHarness();
    h.state.business = null;
    assert.match(render(await h.page(kind)), /Select a business/);
    assert.equal(h.calls.length, 0);
    h.state.business = { id: 42, name: "Fixture shop" };
    h.state.versions = { available: false };
    const html = render(await h.page(kind));
    assert.match(html, /not available|not ready|being prepared/i);
    assert.equal(h.captured.length, 0);
    assert.doesNotMatch(html, /0\.00|DATABASE|SQL|migration/);
  }
});
test("plan page round-trips percent and baht, keeps actual costs separate, and localizes January history", async () => {
  const h = await financialUiHarness("th"),
    html = render(await h.page("financial-plan"));
  const form = h.captured.find((r) => r.kind === "plan");
  assert.equal(form.businessId, 42);
  assert.equal(form.initial.rates[0].percent, "40.00");
  assert.equal(form.initial.fixed[0].amount, "30000.00");
  assert.equal(form.expectedVersion, 1);
  assert.equal(form.effectiveFrom, "2027-01-01");
  assert.equal(form.historical, true);
  assert.match(html, /มกราคม 2570/);
  assert.doesNotMatch(html, /มกราคม 2569|2027-01-01/);
  assert.match(html, /href="\/cost-setup\?month=10" target="_blank"/);
});
test("accountants can view cash history without source reads or owner-only mutation controls", async () => {
  const h = await financialUiHarness();
  h.state.role = "ACCOUNTANT";
  const html = render(await h.page("cash-review"));
  assert.ok(h.captured.every((r) => r.kind !== "cash"));
  assert.ok(h.calls.every((r) => r.kind !== "inputs"));
  assert.match(html, /800\.00/);
  assert.match(html, /owner/i);
});
test("cash draft is scoped and uses confirmed decimal inputs; invalid historical rows do not leak amounts", async () => {
  const h = await financialUiHarness(),
    html = render(await h.page("cash-review"));
  const form = h.captured.find((r) => r.kind === "cash");
  assert.equal(form.businessId, 42);
  assert.equal(form.monthId, 10);
  assert.equal(form.initial.physicalCash, "1000.00");
  assert.equal(form.asOfDate, "2027-01-02");
  assert.match(html, /800\.00/);
  assert.match(html, /href="\/bank\?month=10" target="_blank"/);
  h.state.versions.cash.asOfDate = "broken";
  h.captured.length = 0;
  const invalid = render(await h.page("cash-review"));
  assert.doesNotMatch(invalid, /800\.00|broken/);
  assert.equal(h.captured.find((r) => r.kind === "cash").initial, null);
});
test("source input failures and future cash show actionable unavailable states, but outages remain errors", async () => {
  const h = await financialUiHarness();
  h.state.inputFailure = Error("finance.errLimit");
  assert.match(
    render(await h.page("cash-review")),
    /check|review|unable|could not/i
  );
  assert.ok(h.captured.every((r) => r.kind !== "cash"));
  h.state.inputFailure = Error("database offline");
  await assert.rejects(() => h.page("cash-review"), /database offline/);
  h.state.inputFailure = null;
  h.state.versions.asOfDate = null;
  h.calls.length = 0;
  assert.match(render(await h.page("cash-review", "11")), /through today/);
  assert.ok(h.calls.every((r) => r.kind !== "inputs"));
});
test("real forms start unconfirmed and disabled, with localized previews and collapsed guidance", async () => {
  for (const locale of ["th", "en"] as const) {
    const h = await financialUiHarness(locale);
    const plan = await loadModules(
      "app/(app)/financial-plan/_components/plan-form.tsx",
      h.deps
    );
    const html = render(
      createElement(plan.FinancialPlanForm, {
        businessId: 42,
        monthId: 10,
        month: financeMonths[1],
        months: [],
        effectiveFrom: "2027-01-01",
        expectedVersion: 1,
        initial: fixturePlan(),
        nowISO: "2027-01-02T08:00:00Z",
        historical: false,
        owner: true,
      })
    );
    assert.match(html, /1,612\.91/);
    assert.match(html, /2,580\.65/);
    assert.match(html, /<details/);
    // Seven operating weekdays are selected; the cost confirmation remains unchecked.
    assert.equal((html.match(/type="checkbox"[^>]*checked/g) ?? []).length, 7);
    assert.match(html, /<button[^>]*disabled=""[^>]*>/);
    assert.doesNotMatch(html, /finance\.[a-zA-Z]/);
    const cash = await loadModules(
      "app/(app)/cash-review/_components/cash-form.tsx",
      h.deps
    );
    const cashHtml = render(
      createElement(cash.CashReviewForm, {
        businessId: 42,
        monthId: 10,
        months: [],
        asOfDate: "2027-01-02",
        expectedVersion: 1,
        fingerprint: "a".repeat(64),
        accounts: [],
        unknownAccounts: false,
        suggestions: [],
        initial: fixtureCash(),
      })
    );
    assert.match(cashHtml, /800\.00/);
    assert.doesNotMatch(cashHtml, /type="checkbox"[^>]*checked/);
    assert.doesNotMatch(cashHtml, /finance\.[a-zA-Z]/);
  }
});
async function widget(
  locale: "th" | "en" = "en",
  edit: (h: any) => void = () => {}
) {
  const h = await financialUiHarness(locale),
    targets = core.calculateFinancialTargets(
      h.plan,
      financeMonths[1],
      [{ date: "2027-01-02", netSatang: 10000n }],
      new Date("2027-01-02T08:00:00Z")
    );
  h.state.overview = {
    available: true,
    planStatus: "ready",
    targets,
    cash: { status: "unavailable", reason: "missing" },
    requiredCashAsOfDate: "2027-01-02",
  };
  h.deps["@/lib/financial-overview"] = {
    getFinancialOverview: async (bid: number) => {
      assert.equal(bid, 42);
      h.calls.push("overview");
      return h.state.overview;
    },
  };
  edit(h);
  const mod = await loadModules("components/financial-overview.tsx", h.deps);
  return {
    h,
    html: render(
      await mod.FinancialOverviewPanels({
        businessId: 42,
        month: financeMonths[1],
      })
    ),
  };
}
test("overview panels show BEP/target and missing cash as unavailable, with no untranslated keys", async () => {
  for (const locale of ["th", "en"] as const) {
    const { html } = await widget(locale);
    assert.match(html, /1,612\.91/);
    assert.match(html, /2,580\.65/);
    assert.match(html, /100\.00/);
    assert.match(html, />—</);
    assert.match(html, /href="\/financial-plan\?month=10"/);
    assert.doesNotMatch(html, /finance\.[a-zA-Z]/);
    const invalid = await widget(locale, (h) => {
      h.state.overview.planStatus = "sales";
      h.state.overview.targets = null;
    });
    assert.match(
      invalid.html,
      locale === "en"
        ? /Targets cannot be calculated/
        : /ยังคำนวณเป้าจากยอดขายไม่ได้/
    );
    assert.doesNotMatch(invalid.html, /1,612\.91/);
  }
});
test("pending automatic reports keep recorded sales and planned daily targets but hide misleading actual gaps", async () => {
  const { html, h } = await widget("en", (h) => {
    h.state.overview.salesCoverage = {
      available: true,
      connected: true,
      complete: false,
    };
  });
  const { ui } = await h.deps["@/lib/i18n/server"].getUi();
  assert.ok(html.includes(ui("foodstory.coveragePartial")));
  assert.ok(html.includes(ui("finance.dailyBep")));
  assert.ok(html.includes("100.00"));
  assert.ok(!html.includes(ui("finance.gapBelow")));
  assert.ok(!html.includes(ui("finance.gapAbove")));
});
test("overview panels enforce tenant and role boundaries before reading sensitive data", async () => {
  for (const edit of [
    (h: any) => (h.state.role = "NONE"),
    (h: any) => (h.state.role = "STAFF"),
    (h: any) => (h.state.business = { id: 99 }),
  ]) {
    const { h, html } = await widget("en", edit);
    assert.equal(html, "");
    assert.equal(h.calls.length, 0);
  }
  const { html } = await widget(
    "en",
    (h) => (h.state.overview = { available: false })
  );
  assert.equal(html, "");
});
test("overview cash equals confirmed assets minus reserves, with shortfall and no profit substitution", async () => {
  const { html } = await widget(
    "en",
    (h) =>
      (h.state.overview.cash = {
        status: "ready",
        asOfDate: "2027-01-02",
        amount: {
          assets: 100000n,
          liabilities: 90000n,
          taxReserve: 20000n,
          workingBuffer: 10000n,
          withdrawable: 0n,
          shortfall: 20000n,
        },
      })
  );
  assert.match(html, /1,000\.00/);
  assert.match(html, /900\.00/);
  assert.match(html, /200\.00/);
  assert.match(html, />0\.00</);
  assert.match(html, /exceed balances by THB 200.00/i);
});
