import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import {
  financialPlanSchema,
  cashReviewSchema,
  planContribution,
  calculateFinancialTargets,
  salesBusinessDate,
  operatingDates,
  calculateUsableCash,
  planWire,
  toFinancialWire,
  moneyDecimal,
  formatFinancialMoney,
  calculateReviewedCash,
  cashAccountSnapshotSchema,
  saveFinancialPlanSchema,
  saveCashReviewSchema,
  type FinancialPlanInput,
  type CashReviewInput,
  type CashAccount,
} from "../lib/financial-health.ts";

export function planInput(
  extra: Partial<FinancialPlanInput> = {}
): FinancialPlanInput {
  return {
    schemaVersion: 1,
    businessType: "RESTAURANT",
    mode: "PERCENT",
    fixed: [
      {
        id: randomUUID(),
        name: "Rent and labor",
        group: "occupancy",
        amount: "30000",
      },
    ],
    rates: [
      { id: randomUUID(), name: "Variable costs", group: "raw", percent: "40" },
    ],
    menus: [],
    openWeekdays: [0, 1, 2, 3, 4, 5, 6],
    closedDates: [],
    extraOpenDates: [],
    profitGoal: "18000",
    costsConfirmed: true,
    ...extra,
  };
}
export function cashInput(
  extra: Partial<CashReviewInput> = {}
): CashReviewInput {
  return {
    schemaVersion: 1,
    accounts: [],
    physicalCash: "0",
    obligations: [],
    taxReserve: "0",
    workingBuffer: "0",
    assetsComplete: true,
    liabilitiesComplete: true,
    statementCoverageChecked: true,
    ...extra,
  };
}
const account = (
  id: number,
  code: string,
  accountType = "BANK"
): CashAccount => ({ id, code, accountType, name: code, active: true });
const month = { calendarYear: 2027, calendarMonth: 1 };

test("fixed/percent BEP and profit targets round required daily sales up to the next satang", () => {
  const p = financialPlanSchema.parse(planInput());
  const r = calculateFinancialTargets(
    p,
    month,
    [],
    new Date("2027-01-01T00:00:00Z")
  );
  assert.equal(r.status, "ready");
  if (r.status !== "ready") return;
  assert.equal(r.breakEven, 5_000_000n);
  assert.equal(r.target, 8_000_000n);
  assert.equal(r.dailyBreakEven, 161_291n);
  assert.equal(r.dailyTarget, 258_065n);
  assert.equal(r.todayGap, -258_065n);
  assert.equal(r.openDays, 31);
  assert.equal(typeof r.target, "bigint");
  const tiny = financialPlanSchema.parse(
    planInput({
      fixed: [
        { id: randomUUID(), name: "Tiny", group: "admin", amount: "0.01" },
      ],
      rates: [
        { id: randomUUID(), name: "Variable", group: "raw", percent: "33.33" },
      ],
      profitGoal: "0",
    })
  );
  const rounded = calculateFinancialTargets(
    tiny,
    month,
    [],
    new Date("2027-01-01Z")
  );
  assert.equal(rounded.status === "ready" && rounded.breakEven, 2n);
});

test("menu mix weights unit costs by planned sales and adds the explicit variable rates exactly once", () => {
  const p = financialPlanSchema.parse(
    planInput({
      mode: "MENU",
      fixed: [
        { id: randomUUID(), name: "Fixed", group: "labor", amount: "20000" },
      ],
      rates: [
        {
          id: randomUUID(),
          name: "Payment and marketing",
          group: "selling",
          percent: "5",
        },
      ],
      profitGoal: "10000",
      menus: [
        {
          id: randomUUID(),
          name: "A",
          netPrice: "100",
          unitCost: "40",
          units: 2,
        },
        {
          id: randomUUID(),
          name: "B",
          netPrice: "200",
          unitCost: "140",
          units: 1,
        },
      ],
    })
  );
  const c = planContribution(p);
  assert.equal(c.menuRevenue, 40_000n);
  assert.equal(c.menuCost, 22_000n);
  assert.equal(c.numerator * 10n, c.denominator * 4n);
  const r = calculateFinancialTargets(p, month, [], new Date("2027-01-01Z"));
  assert.equal(r.status === "ready" && r.breakEven, 5_000_000n);
  assert.equal(r.status === "ready" && r.target, 7_500_000n);
});

test("operating calendar honors weekdays, holidays, extra openings and leap February without mutating the plan", () => {
  const p = financialPlanSchema.parse(
    planInput({
      openWeekdays: [1, 2, 3, 4, 5],
      closedDates: ["2027-01-01"],
      extraOpenDates: ["2027-01-02"],
    })
  );
  const before = JSON.stringify(planWire(p));
  const dates = operatingDates(p, month);
  assert.equal(dates.length, 21);
  assert.ok(!dates.includes("2027-01-01"));
  assert.ok(dates.includes("2027-01-02"));
  const all = financialPlanSchema.parse(planInput());
  assert.equal(
    operatingDates(all, { calendarYear: 2028, calendarMonth: 2 }).at(-1),
    "2028-02-29"
  );
  assert.equal(
    operatingDates(all, { calendarYear: 2027, calendarMonth: 2 }).length,
    28
  );
  assert.equal(JSON.stringify(planWire(p)), before);
});

test("Bangkok midnight changes future/current targets and excludes future sales from actual progress", () => {
  const p = financialPlanSchema.parse(planInput());
  const sales = [
    { date: "2026-12-31", netSatang: 99999n },
    { date: "2027-01-01", netSatang: 10000n },
    { date: "2027-01-02", netSatang: 88888n },
  ];
  const before = calculateFinancialTargets(
    p,
    month,
    sales,
    new Date("2026-12-31T16:59:59Z")
  );
  const after = calculateFinancialTargets(
    p,
    month,
    sales,
    new Date("2026-12-31T17:00:00Z")
  );
  assert.equal(before.phase, "future");
  assert.equal(before.actual, 0n);
  assert.equal(before.actualToday, null);
  assert.equal(after.phase, "current");
  assert.equal(after.actual, 10000n);
  assert.equal(after.actualToday, 10000n);
  assert.equal(after.status === "ready" && after.todayGap, -248065n);
});

test("a closed day can retain real sales without pretending it was a planned opening", () => {
  const p = financialPlanSchema.parse(
    planInput({ openWeekdays: [1, 2, 3, 4, 5] })
  );
  const r = calculateFinancialTargets(
    p,
    month,
    [{ date: "2027-01-03", netSatang: 50000n }],
    new Date("2027-01-03T00:00:00Z")
  );
  assert.equal(r.status, "ready");
  assert.equal(r.actual, 50000n);
  assert.equal(r.status === "ready" && r.todayTarget, null);
  assert.deepEqual(r.unplannedSalesDates, ["2027-01-03"]);
});

test("past periods and refunds do not produce infinite catch-up targets or add future sales", () => {
  const p = financialPlanSchema.parse(planInput());
  const r = calculateFinancialTargets(
    p,
    month,
    [
      { date: "2027-01-01", netSatang: -10000n },
      { date: "2027-02-01", netSatang: 99999n },
    ],
    new Date("2027-02-01Z")
  );
  assert.equal(r.phase, "past");
  assert.equal(r.actual, -10000n);
  assert.equal(r.remainingOpenDays, 0);
  assert.equal(r.status === "ready" && r.remainingDailyTarget, null);
  assert.equal(r.status === "ready" && r.todayGap, null);
});

test("no opening dates or a nonpositive contribution returns an unavailable BEP rather than a false zero", () => {
  const p = financialPlanSchema.parse(
    planInput({
      closedDates: Array.from(
        { length: 31 },
        (_, i) => `2027-01-${String(i + 1).padStart(2, "0")}`
      ),
    })
  );
  const noDays = calculateFinancialTargets(p, month, []);
  assert.equal(noDays.status, "unavailable");
  assert.equal(
    noDays.status === "unavailable" && noDays.reason,
    "finance.noOpenDays"
  );
  const noMargin = financialPlanSchema.parse(
    planInput({
      rates: [
        { id: randomUUID(), name: "Variable", group: "raw", percent: "100" },
      ],
    })
  );
  const r = calculateFinancialTargets(noMargin, month, []);
  assert.equal(r.status, "unavailable");
  assert.equal(
    r.status === "unavailable" && r.reason,
    "finance.nonPositiveContribution"
  );
});

test("strict plan validation rejects missing confirmation, duplicate rows/dates, invalid dates and ambiguous money", () => {
  const p = planInput();
  const variants: any[] = [
    { ...p, costsConfirmed: false },
    { ...p, profitGoal: "1e3" },
    { ...p, profitGoal: "1.001" },
    { ...p, profitGoal: NaN },
    { ...p, openWeekdays: [1, 1] },
    { ...p, openWeekdays: [] },
    { ...p, closedDates: ["2027-02-29"] },
    { ...p, closedDates: ["2027-01-01"], extraOpenDates: ["2027-01-01"] },
    { ...p, fixed: [p.fixed[0], p.fixed[0]] },
    { ...p, mode: "MENU" },
    { ...p, rates: [{ ...p.rates[0], percent: "100.01" }] },
    {
      ...p,
      rates: [
        { ...p.rates[0], percent: "60" },
        { ...p.rates[0], id: randomUUID(), percent: "50" },
      ],
    },
    { ...p, fixed: [{ ...p.fixed[0], name: "\u0000Hidden", amount: "-1" }] },
    {
      ...p,
      fixed: [
        { ...p.fixed[0], amount: "99999999.99" },
        { ...p.fixed[0], id: randomUUID(), amount: "0.01" },
      ],
    },
    { ...p, netProfit: "1000" },
  ];
  for (const v of variants)
    assert.equal(financialPlanSchema.safeParse(v).success, false);
});

test("plan and cash JSON round trips preserve satang and percentage units exactly", () => {
  const p = financialPlanSchema.parse(
    planInput({
      profitGoal: "0.01",
      rates: [
        { id: randomUUID(), name: "Rate", group: "raw", percent: "1.23" },
      ],
    })
  );
  assert.equal(p.rates[0].percent, 123);
  assert.deepEqual(
    financialPlanSchema.parse(JSON.parse(JSON.stringify(planWire(p)))),
    p
  );
  const c = cashReviewSchema.parse(
    cashInput({
      physicalCash: "1234.56",
      obligations: [
        { id: randomUUID(), name: "Unpaid", kind: "SUPPLIER", amount: "0.01" },
      ],
    })
  );
  assert.deepEqual(
    cashReviewSchema.parse(JSON.parse(JSON.stringify(toFinancialWire(c)))),
    c
  );
  assert.equal(moneyDecimal(-1n), "-0.01");
  assert.equal(formatFinancialMoney(-123456n, "en"), "-1,234.56");
});

test("usable owner cash subtracts debts, obligations, tax and working buffer; no profit is an input", () => {
  const banks = [
    account(1, "KBANK"),
    account(2, "SCB_CREDIT", "CREDIT_CARD"),
    account(3, "CASH"),
    account(4, "GRAB"),
  ];
  const c = cashReviewSchema.parse(
    cashInput({
      accounts: [
        { accountId: 1, balance: "300000", checked: true },
        { accountId: 2, balance: "50000", checked: true },
      ],
      physicalCash: "5000",
      obligations: [
        {
          id: randomUUID(),
          name: "Unpaid wages",
          kind: "WAGES",
          amount: "30000",
        },
      ],
      taxReserve: "10000",
      workingBuffer: "100000",
    })
  );
  const r = calculateUsableCash(c, banks);
  assert.equal(r.assets, 30_500_000n);
  assert.equal(r.liabilities, 8_000_000n);
  assert.equal(r.withdrawable, 11_500_000n);
  assert.equal(r.shortfall, 0n);
  assert.equal(
    cashReviewSchema.safeParse({ ...cashInput(), netProfit: "999999" }).success,
    false
  );
});

test("delivery receivables and the cash-ledger account cannot be added again as bank cash", () => {
  const banks = [account(1, "CASH"), account(2, "GRAB")];
  assert.equal(
    calculateUsableCash(
      cashReviewSchema.parse(cashInput({ physicalCash: "1000" })),
      banks
    ).assets,
    100000n
  );
  for (const accountId of [1, 2])
    assert.throws(
      () =>
        calculateUsableCash(
          cashReviewSchema.parse(
            cashInput({
              accounts: [{ accountId, balance: "1000", checked: true }],
            })
          ),
          banks
        ),
      /finance.errAccounts/
    );
});

test("missing/foreign/inactive bank balances and unrecognized account types cannot yield withdrawable cash", () => {
  const bank = account(1, "KBANK");
  assert.throws(
    () => calculateUsableCash(cashReviewSchema.parse(cashInput()), [bank]),
    /finance.errAccounts/
  );
  assert.throws(
    () =>
      calculateUsableCash(
        cashReviewSchema.parse(
          cashInput({
            accounts: [{ accountId: 99, balance: "5000", checked: true }],
          })
        ),
        [bank]
      ),
    /finance.errAccounts/
  );
  assert.throws(
    () =>
      calculateUsableCash(
        cashReviewSchema.parse(
          cashInput({
            accounts: [{ accountId: 1, balance: "5000", checked: true }],
          })
        ),
        [{ ...bank, active: false }]
      ),
    /finance.errAccounts/
  );
  assert.throws(
    () =>
      calculateUsableCash(cashReviewSchema.parse(cashInput()), [
        account(1, "UNSUPPORTED"),
      ]),
    /finance.errUnknownAccount/
  );
});

test("cash-only zero is available only after explicit asset/liability/coverage confirmation", () => {
  assert.equal(cashReviewSchema.safeParse({}).success, false);
  for (const field of [
    "assetsComplete",
    "liabilitiesComplete",
    "statementCoverageChecked",
  ])
    assert.equal(
      cashReviewSchema.safeParse({ ...cashInput(), [field]: false }).success,
      false
    );
  const r = calculateUsableCash(cashReviewSchema.parse(cashInput()), []);
  assert.equal(r.assets, 0n);
  assert.equal(r.withdrawable, 0n);
});

test("historical cash arithmetic keeps its reviewed account roles when current account metadata changes", () => {
  const review = cashReviewSchema.parse(
    cashInput({ accounts: [{ accountId: 1, balance: "1000", checked: true }] })
  );
  const snapshot = cashAccountSnapshotSchema.parse([
    { accountId: 1, role: "asset" },
  ]);
  assert.equal(calculateReviewedCash(review, snapshot).withdrawable, 100000n);
  assert.equal(
    calculateUsableCash(review, [account(1, "CARD", "CREDIT_CARD")])
      .withdrawable,
    0n
  );
  assert.equal(calculateReviewedCash(review, snapshot).withdrawable, 100000n);
  assert.equal(
    cashAccountSnapshotSchema.safeParse([
      { accountId: 1, role: "asset" },
      { accountId: 1, role: "debt" },
    ]).success,
    false
  );
});

test("wire serialization retains real timestamps rather than converting Dates into empty objects", () => {
  assert.deepEqual(
    toFinancialWire({ at: new Date("2027-01-01T00:00:00Z"), amount: 1n }),
    { at: "2027-01-01T00:00:00.000Z", amount: "0.01" }
  );
});

test("overdraft and credit debt produce a shortfall without negative withdrawable funds", () => {
  const banks = [account(1, "KBANK"), account(2, "CARD", "CREDIT_CARD")];
  const r = calculateUsableCash(
    cashReviewSchema.parse(
      cashInput({
        accounts: [
          { accountId: 1, balance: "-1000", checked: true },
          { accountId: 2, balance: "100", checked: true },
        ],
        workingBuffer: "100",
      })
    ),
    banks
  );
  assert.equal(r.withdrawable, 0n);
  assert.equal(r.shortfall, 120000n);
  assert.throws(
    () =>
      calculateUsableCash(
        cashReviewSchema.parse(
          cashInput({
            accounts: [
              { accountId: 1, balance: "0", checked: true },
              { accountId: 2, balance: "-100", checked: true },
            ],
          })
        ),
        banks
      ),
    /finance.errDebt/
  );
});

test("cash validation and save envelopes reject duplicate IDs, hidden fields, invalid revisions and non-month effective dates", () => {
  const duplicate = { accountId: 1, balance: "1", checked: true };
  assert.equal(
    cashReviewSchema.safeParse(cashInput({ accounts: [duplicate, duplicate] }))
      .success,
    false
  );
  const envelope = {
    businessId: 1,
    requestKey: randomUUID(),
    expectedVersion: 0,
    effectiveFrom: "2027-01-01",
    allowHistorical: false,
    config: planInput(),
  };
  assert.equal(saveFinancialPlanSchema.safeParse(envelope).success, true);
  assert.equal(
    saveFinancialPlanSchema.safeParse({
      ...envelope,
      effectiveFrom: "2027-01-02",
    }).success,
    false
  );
  assert.equal(
    saveFinancialPlanSchema.safeParse({ ...envelope, expectedVersion: -1 })
      .success,
    false
  );
  const cashEnvelope = {
    businessId: 1,
    fiscalMonthId: 10,
    requestKey: randomUUID(),
    expectedVersion: 0,
    asOfDate: "2027-01-01",
    inputFingerprint: "a".repeat(64),
    config: cashInput(),
  };
  assert.equal(saveCashReviewSchema.safeParse(cashEnvelope).success, true);
  assert.equal(
    saveCashReviewSchema.safeParse({
      ...cashEnvelope,
      inputFingerprint: "not-a-fingerprint",
    }).success,
    false
  );
  assert.equal(
    saveCashReviewSchema.safeParse({
      ...cashEnvelope,
      fiscalMonthId: undefined,
    }).success,
    false
  );
});

test("POS planning keeps the 04:00 business-date boundary while manual dates roll over at Bangkok midnight", () => {
  const before = new Date("2026-12-31T20:59:59Z"),
    after = new Date("2026-12-31T21:00:00Z");
  assert.equal(salesBusinessDate("POS", before), "2026-12-31");
  assert.equal(salesBusinessDate("POS", after), "2027-01-01");
  assert.equal(salesBusinessDate("MANUAL", before), "2027-01-01");
  const plan = financialPlanSchema.parse(planInput());
  const sales = [{ date: "2027-01-01", netSatang: 10000n }];
  const first = calculateFinancialTargets(
    plan,
    month,
    sales,
    before,
    salesBusinessDate("POS", before)
  );
  assert.equal(first.phase, "future");
  assert.equal(first.actual, 0n);
  const next = calculateFinancialTargets(
    plan,
    month,
    sales,
    after,
    salesBusinessDate("POS", after)
  );
  assert.equal(next.phase, "current");
  assert.equal(next.actual, 10000n);
});
