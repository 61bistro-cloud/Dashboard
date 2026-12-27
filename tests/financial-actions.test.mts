import assert from "node:assert/strict";
import { test } from "node:test";
import { financeHarness } from "./helpers/finance-db.mts";

test("real financial server actions validate a future plan, preserve sources and refresh the financial views", async () => {
  const h = await financeHarness();
  const saved = await h.financeActions.saveFinancialPlan(
    h.plan({ effectiveFrom: "2027-02-01" })
  );
  assert.equal(saved.ok, true);
  assert.equal(saved.value.version, 1);
  assert.equal(h.state.financialPlanVersion.length, 1);
  assert.equal(h.state.financialAudit.length, 1);
  assert.ok(h.refreshed.includes("/financial-plan"));
  assert.ok(h.refreshed.includes("/cash-review"));
  assert.ok(h.refreshed.includes("/"));
  assert.equal(h.writes(), 0);
});

test("server actions reject signed-out/staff users, revoked membership and a changed current business", async () => {
  const h = await financeHarness(),
    input = h.plan({ effectiveFrom: "2027-02-01" });
  h.context.loggedIn = false;
  assert.equal(
    (await h.financeActions.saveFinancialPlan(input)).message,
    "revenue.errAccess"
  );
  h.context.loggedIn = true;
  h.context.actor = "staff";
  h.context.role = "STAFF";
  assert.equal(
    (await h.financeActions.saveFinancialPlan(input)).message,
    "revenue.errAccess"
  );
  h.context.actor = "alice";
  h.context.role = "OWNER";
  h.selectBusiness(2);
  assert.equal(
    (await h.financeActions.saveFinancialPlan(input)).message,
    "revenue.errBusiness"
  );
  h.selectBusiness(1);
  h.state.links = h.state.links.filter((l: any) => l.userId !== "alice");
  assert.equal(
    (await h.financeActions.saveFinancialPlan(input)).message,
    "revenue.errAccess"
  );
  assert.equal(h.state.financialPlanVersion.length, 0);
  assert.equal(h.state.financialAudit.length, 0);
});

test("a stale owner session cannot retain cash authority after the database role changes", async () => {
  const h = await financeHarness();
  h.state.user.find((u: any) => u.id === "alice").role = "ACCOUNTANT";
  assert.equal(
    (await h.financeActions.saveCashReview(h.cash())).message,
    "revenue.errAccess"
  );
  assert.equal(h.state.cashPositionReview.length, 0);
  assert.equal(h.inputQueries.length, 0);
});

test("cash actions reject a future day, changed ledger receipt, wrong bank IDs and mismatched month without creating rows", async () => {
  const h = await financeHarness();
  assert.equal(
    (await h.financeActions.saveCashReview(h.cash({ asOfDate: "2027-01-03" })))
      .message,
    "finance.errDate"
  );
  assert.equal(
    (
      await h.financeActions.saveCashReview(
        h.cash({ inputFingerprint: "b".repeat(64) })
      )
    ).message,
    "finance.errStale"
  );
  const input = h.cash();
  input.config.accounts[0].accountId = 99;
  assert.equal(
    (await h.financeActions.saveCashReview(input)).message,
    "finance.errAccounts"
  );
  assert.equal(
    (await h.financeActions.saveCashReview(h.cash({ fiscalMonthId: 9 })))
      .message,
    "finance.errMonth"
  );
  assert.equal(h.state.cashPositionReview.length, 0);
  assert.equal(h.state.financialAudit.length, 0);
  assert.equal((await h.financeActions.saveCashReview(h.cash())).ok, true);
});

test("only exact declared financial error codes reach the client; unknown failures and raw provider details stay private", async () => {
  const h = await financeHarness(),
    input = h.plan({ effectiveFrom: "2027-02-01" });
  for (const [failure, expected] of [
    [new Error("finance.errStale"), "finance.errStale"],
    [
      new Error("finance.errSecret ACCESS_TOKEN=fake-private-test"),
      "revenue.errSave",
    ],
    [new Error("provider raw secret=fake-private-test"), "revenue.errSave"],
    [null, "revenue.errSave"],
  ] as const) {
    const action = await h.loadActions({
      publishFinancialPlan: async () => {
        throw failure;
      },
      confirmCashPosition: async () => {
        throw failure;
      },
    });
    const response = await action.saveFinancialPlan(input);
    assert.equal(response.ok, false);
    assert.equal(response.message, expected);
    assert.doesNotMatch(
      JSON.stringify(response),
      /fake-private-test|ACCESS_TOKEN/
    );
  }
});

test("strict action input cannot override actor IDs or expand the error allowlist; absent schema is unavailable", async () => {
  const h = await financeHarness(),
    input = h.plan({ effectiveFrom: "2027-02-01" });
  for (const extra of [
    { createdById: "bob" },
    { reportedErrors: ["finance.errSecret"] },
  ])
    assert.equal(
      (await h.financeActions.saveFinancialPlan({ ...input, ...extra }))
        .message,
      "revenue.errInput"
    );
  h.db.financialPlanVersion.findUnique = async () => {
    throw Object.assign(Error("missing table"), { code: "P2021" });
  };
  assert.equal(
    (await h.financeActions.saveFinancialPlan(input)).message,
    "revenue.errUnavailable"
  );
  assert.equal(h.state.financialPlanVersion.length, 0);
  assert.equal(h.state.financialAudit.length, 0);
});
