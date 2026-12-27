import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import * as revenue from "../lib/revenue.ts";
import { financialUiHarness, financeMonths } from "./helpers/financial-ui.mts";
import { loadModules } from "./helpers/modules.mts";
const id = "11111111-1111-4111-8111-111111111111";
async function fixture(locale: "th" | "en" = "en") {
  const h = await financialUiHarness(locale),
    calls: any[] = [];
  const batch = {
    id,
    fileName: "sample.pdf",
    fileHash: "a".repeat(64),
    status: "COMMITTED",
    totalRows: 2,
    insertedCount: 2,
    skippedCount: 0,
    excludedCount: 0,
    deletedCount: 1,
    openingApplied: false,
    createdAt: "2027-01-02T00:00:00Z",
    committedAt: "2027-01-02T00:00:00Z",
  };
  const row = {
    valid: true,
    sourceIndex: 0,
    bankTransactionId: 100,
    adjusted: true,
    original: {
      idx: 0,
      date: "2027-01-01",
      time: "10:00",
      description: "Original bank text",
      deposit: "50.00",
      withdraw: "0.00",
      balance: "1050.00",
      channel: "Mobile",
    },
    imported: { idx: 0, date: "2027-01-02", description: "Reviewed note" },
  };
  const state: any = {
    history: { available: true, rows: [batch], nextCursor: null },
    detail: {
      available: true,
      found: true,
      valid: true,
      batch,
      rows: [row],
      nextIndex: null,
    },
  };
  h.deps["@/lib/revenue"] = revenue;
  h.deps["@/lib/prisma"] = {
    prisma: {
      fiscalMonth: {
        findMany: async () => {
          calls.push("months");
          return financeMonths;
        },
      },
      bankAccount: {
        findMany: async (q: any) => {
          assert.equal(q.where.businessId, 42);
          calls.push("accounts");
          return [{ id: 10, code: "KBANK", name: "Shop bank", active: true }];
        },
      },
    },
  };
  h.deps["@/lib/statement-import-data"] = {
    getStatementImportHistory: async (
      bid: number,
      month: number,
      account: number
    ) => {
      assert.equal(bid, 42);
      assert.equal(month, 10);
      assert.equal(account, 10);
      calls.push("history");
      return state.history;
    },
    getStatementImportDetails: async (
      bid: number,
      month: number,
      account: number,
      batchId: string
    ) => {
      assert.equal(bid, 42);
      assert.equal(month, 10);
      assert.equal(account, 10);
      assert.equal(batchId, id);
      calls.push("detail");
      return state.detail;
    },
  };
  const page = async (params: any = { month: "10", accountId: "10" }) => {
    const mod = await loadModules("app/(app)/bank/imports/page.tsx", h.deps);
    return render(await mod.default({ searchParams: Promise.resolve(params) }));
  };
  return { ...h, state, calls, page };
}
test("history pages reject staff/signed-out users before querying and fail closed for an unknown account", async () => {
  for (const role of ["NONE", "STAFF"]) {
    const h = await fixture();
    h.state.role = role;
    // Authentication state belongs to the shared auth fixture, separate from history state.
    const auth = h.deps["@/auth"];
    h.deps["@/auth"] = {
      auth: async () => (role === "NONE" ? null : { user: { role: "STAFF" } }),
    };
    await assert.rejects(() => h.page(), /redirect:/);
    assert.equal(h.calls.length, 0);
    h.deps["@/auth"] = auth;
  }
  const h = await fixture(),
    html = await h.page({ month: "10", accountId: "999" });
  assert.ok(!h.calls.includes("history"));
  assert.doesNotMatch(html, /sample\.pdf/);
});
test("history distinguishes imported/deleted counts from missing schema and existing legacy ledger records in both languages", async () => {
  for (const locale of ["th", "en"] as const) {
    const h = await fixture(locale),
      html = await h.page();
    assert.match(html, /sample\.pdf/);
    assert.match(html, locale === "th" ? /มกราคม 2570/ : /January 2027/);
    assert.match(html, locale === "th" ? /ถูกลบภายหลัง/ : /deleted later/);
    assert.doesNotMatch(html, /statement\.(?:history|err|source|view|backTo)/);
    assert.doesNotMatch(html, /seed|migration|StatementImportBatch/);
    h.state.history = { available: false };
    assert.doesNotMatch(await h.page(), /sample\.pdf|>0</);
    h.state.history = { available: true, rows: [], nextCursor: null };
    assert.match(
      await h.page(),
      locale === "th"
        ? /รายการเดิม.*ยังอยู่/
        : /Earlier and manual ledger entries remain/
    );
  }
});
test("detail pages retain original/edit distinctions and do not claim an archived PDF download", async () => {
  const h = await fixture(),
    html = await h.page({ month: "10", accountId: "10", batch: id });
  assert.match(html, /Original bank text/);
  assert.match(html, /Reviewed note/);
  assert.match(html, /50\.00/);
  assert.match(html, /Edited before import/);
  assert.match(html, /transaction-100/);
  assert.match(html, /does not archive the original PDF/);
  assert.doesNotMatch(html, /download=|drive\.google\.com/);
  h.state.detail = { available: true, found: false };
  assert.doesNotMatch(
    await h.page({ month: "10", accountId: "10", batch: id }),
    /Original bank text|Reviewed note|sample\.pdf/
  );
});
test("history filters and source-row pagination preserve the selected accounting scope", async () => {
  const h = await fixture();
  h.state.history.nextCursor = id;
  let html = await h.page();
  assert.match(html, /name="month"/);
  assert.match(html, /name="accountId"/);
  assert.match(html, /cursor=11111111/);
  h.state.detail.nextIndex = 99;
  html = await h.page({ month: "10", accountId: "10", batch: id });
  assert.match(html, /accountId=10/);
  assert.match(html, /after=99/);
});
test("the real upload form associates input labels, uses a private POST fallback and keeps help collapsed", async () => {
  for (const locale of ["th", "en"] as const) {
    const h = await fixture(locale);
    h.deps["../actions"] = {
      parseStatementPdf: async () => {
        throw Error("SSR does not submit");
      },
      importStatementRows: async () => {
        throw Error("SSR does not submit");
      },
    };
    const module = await loadModules(
        "app/(app)/bank/_components/statement-upload.tsx",
        h.deps
      ),
      html = render(
        createElement(module.StatementUpload, {
          fiscalMonthId: 10,
          accountId: 10,
          accountName: "Shop bank",
          categories: [],
        })
      );
    assert.match(html, /method="post"/);
    assert.match(html, /type="password"/);
    assert.match(html, /autoComplete="off"/);
    assert.match(html, /4 MB/);
    assert.match(html, /<details/);
    assert.doesNotMatch(html, /statement\.(?:upload|webSize|passwordHelp)/);
  }
});
