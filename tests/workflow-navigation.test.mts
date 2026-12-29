import assert from "node:assert/strict";
import { test } from "node:test";
import {
  workflowGroups,
  workflowTasks,
  workflowGroup,
  workflowHref,
  profileDestinations,
} from "../lib/workflow-navigation.ts";
import { canAccess } from "../lib/rbac.ts";
const period = {
  today: "2027-01-01",
  defaultMonthId: 10,
  months: [
    { id: 9, calendarYear: 2026, calendarMonth: 12, yearBE: 2569 },
    { id: 10, calendarYear: 2027, calendarMonth: 1, yearBE: 2569 },
    { id: 11, calendarYear: 2027, calendarMonth: 2, yearBE: 2569 },
    { id: 20, calendarYear: 2027, calendarMonth: 4, yearBE: 2570 },
  ],
};
test("desktop/mobile consume the same four groups while staff retain only their previously authorized destinations", () => {
  for (const role of ["OWNER", "ACCOUNTANT", "STAFF"] as const)
    for (const admin of [false, true])
      for (const inbox of [false, true]) {
        const groups = workflowGroups(role, admin, inbox);
        assert.deepEqual(
          groups.map((g) => g.id),
          role === "STAFF"
            ? ["overview", "money", "reports"]
            : ["overview", "money", "costs", "reports"]
        );
        for (const group of groups)
          for (const task of workflowTasks(group.id, role, admin, inbox))
            assert.equal(canAccess(task.href, role, admin), true);
        if (role === "STAFF")
          assert.deepEqual(
            workflowTasks("money", role, admin, inbox).map((t) => t.href),
            inbox ? ["/pos-sales", "/documents"] : ["/pos-sales"]
          );
      }
  assert.equal(canAccess("/cost-setup", "STAFF"), false);
  assert.equal(canAccess("/cash-review", "STAFF"), false);
  assert.equal(canAccess("/financial-plan", "STAFF"), false);
});
test("settings and administration leave the primary menu without changing system-owner restrictions or inbox flags", () => {
  assert.deepEqual(
    profileDestinations("OWNER", false).map((t) => t.href),
    ["/admin/google"]
  );
  assert.deepEqual(profileDestinations("ACCOUNTANT", true), []);
  assert.deepEqual(profileDestinations("STAFF", true), []);
  assert.deepEqual(
    profileDestinations("OWNER", true).map((t) => t.href),
    ["/admin/businesses", "/admin/users", "/admin/google"]
  );
  assert.ok(
    !workflowTasks("money", "OWNER", false, false).some(
      (t) => t.href === "/documents"
    )
  );
  for (const route of ["/admin/google", "/admin/users", "/admin/businesses"])
    assert.equal(workflowGroup(route), null);
});
test("nested bank/document, cash, planning and report deep links select the correct primary group", () => {
  for (const route of [
    "/bank",
    "/bank/evidence",
    "/bank/grab",
    "/pos-sales",
    "/daily-recon",
    "/documents/settings",
    "/cash-review",
  ])
    assert.equal(workflowGroup(route), "money");
  assert.equal(workflowGroup("/financial-plan"), "costs");
  assert.equal(workflowGroup("/monthly-pl"), "reports");
  assert.equal(workflowGroup("/"), "overview");
});
test("navigation preserves January 2570 context across legacy fiscal-year IDs and strips unrelated/private query values", () => {
  const params = new URLSearchParams(
    "month=10&date=2027-01-01&view=today&token=private&account=SECRET"
  );
  const monthUrl = new URL(
    workflowHref("/monthly-pl", params, period),
    "https://fixture.invalid"
  );
  assert.equal(monthUrl.searchParams.get("year"), "2027");
  assert.equal(monthUrl.searchParams.get("period"), "calendar");
  assert.equal(monthUrl.searchParams.get("month"), "10");
  const cost = workflowHref("/cost-setup", params, period);
  assert.equal(cost, "/cost-setup?month=10");
  assert.ok(workflowHref("/", params, period).includes("date=2027-01-01"));
  assert.ok(!cost.includes("private"));
  assert.ok(!cost.includes("SECRET"));
  const fiscal = new URL(
    workflowHref(
      "/monthly-pl",
      new URLSearchParams("month=10&period=fiscal&year=2569"),
      period
    ),
    "https://fixture.invalid"
  );
  assert.equal(fiscal.searchParams.get("year"), "2569");
});
test("annual report navigation retains the requested year, while the existing cash/plan defaults remain separate", () => {
  assert.equal(
    workflowHref(
      "/pos-sales",
      new URLSearchParams("year=2026&period=calendar"),
      period,
      "/monthly-pl"
    ),
    "/pos-sales?month=9"
  );
  assert.equal(
    workflowHref(
      "/cost-setup",
      new URLSearchParams(),
      period,
      "/financial-plan"
    ),
    "/cost-setup?month=11"
  );
  const edge = { ...period, defaultMonthId: 9 };
  assert.equal(
    workflowHref("/bank", new URLSearchParams(), edge, "/cash-review"),
    "/bank?month=10"
  );
});
