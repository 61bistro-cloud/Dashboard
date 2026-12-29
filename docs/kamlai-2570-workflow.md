# Kamlai 2570: finish the daily workflow

This change starts from deployed main `762f754`. It is separate from draft
Statement #11, FoodStory automation #12 and receipt accounting #13. It adds no
database schema, activates no provider and does not import test data into
production. Existing business data, URLs and server permissions remain intact.

## Findings from the current source

- `lib/rbac.ts` lists thirteen destinations. Desktop and mobile assemble them
  differently; the mobile monthly-report link currently drops the month.
- The home page reuses `getYearlyPL` and displays a monthly result. The existing
  `getDailyPL` divides monthly COGS, labor and fixed costs by calendar days.
  Daily profit is allocated, not independently recorded daily expense. Its
  label must say so, without changing its arithmetic.
- `getRevenueDays` reads the selected POS/manual sales source by sale date.
  Bank deposits and later customer payments do not create additional revenue.
- `PosImportBatch` records filenames, counts and upload timestamps. It has no
  certified daily coverage manifest. Missing days cannot be declared zero sales
  or complete merely because one workbook was uploaded.
- `getFinancialOverview`, `calculateFinancialTargets` and cash review
  availability are already tested. The home page must reuse these results;
  unconfirmed/stale/unreadable cash stays unavailable rather than zero.
- `CostPlanner` saves owner-entered monthly totals with a revision check.
  These original supplier/fixed-cost/payroll tables remain the actual P&L
  source. Draft receipt recognition is not part of this release.
- Existing attachment upload supports supplier purchases but not fixed-cost
  rows. Exposing the same scoped attachment flow for existing fixed-cost rows
  closes a real manual-expense workflow gap without another accounting ledger.
- The document inbox is gated by `LINE_DOCUMENT_INBOX_ENABLED`. The separate
  FoodStory connector and receipt review routes are drafts, not ready choices.

## One workflow, three steps

1. **Sales and expenses:** import the already supported FoodStory workbook or
   use the existing manual-sales source; enter actual monthly cost totals from
   receipts and optionally attach the original evidence. Save before attaching
   evidence to a newly created cost row. Uploading evidence never adds expense.
2. **Check payments:** open existing bank reconciliation, match evidence or
   record a later payment against its existing sale. Show unresolved items only
   when actual scoped records establish them. Keep funding/transfers separate
   from sales and do not count receipts a second time.
3. **Summary:** show recorded sales, recorded monthly profit/loss, clearly
   labelled allocated daily profit, existing break-even targets, and separately
   confirmed usable cash. State the selected business/date/month, latest sales
   date and missing/unverified data. Unknown values are not zero.

The four navigation groups are **Overview**, **Money in/out**, **Costs**, and
**Reports** on desktop and mobile. Existing pages become contextual tasks/tabs;
their URLs and deep links continue to work. Language, integrations, system-user
and business administration move into the profile menu with their current role
restrictions. Staff retain only their existing destinations and never gain cost,
cash or administrative access. The business switcher remains easy to find.

Advanced breakdowns and advice belong in drilldowns. Help stays short and
collapsed. No procurement/stock features, subscription changes or live vendor
setup are included. Existing saved cost/plan values must never be replaced by
starter examples or new defaults.

## Acceptance and beta gate

- Exercise real existing page/form/action entry points with isolated, explicitly
  labelled fixtures for two separate businesses and seven dated days. Import
  the supported workbook, save manual costs/evidence, reconcile later receipts,
  and verify reports, plans and owner cash reviews.
- Compare the existing P&L/BEP/cash calculators before and after every fixture.
  Keep duplicate-import behavior, native permissions, tenant scope and existing
  records unchanged except for each explicit fixture action.
- Cover widths 360/390/768/1440, both themes/languages where applicable, roles
  including system administration, business switching, 2570 dates/year edges,
  empty/partial/negative values, cash unknown, drawer focus and back navigation.
- Inspect desktop/mobile screenshots, run appropriate regression/build checks
  and provide a reviewable UX PR/preview before the authorized release. Document
  any real-provider/source acceptance that remains unverified.
- The owner's subsequent seven consecutive real closing days remain a human
  beta acceptance gate. Do not claim those days passed from automated fixtures,
  and do not open sales until the workflow and tenant-security gates pass.

## Verification checkpoint

The isolated regression run contains 457 cases: 453 passed and four optional
private-source cases were unavailable (three bank PDFs and one Grab CSV). The
23 suites include 22 workflow cases. The seven-day fixture imports a synthetic
FoodStory workbook twice, saves manual monthly costs with revision checks, links
existing original evidence, records another business's manual sales, settles a
sale in a later month, and verifies that reports, plans and cash reviews remain
separate. No test connects to the production database or Google.

Four legacy test adapters were updated for the new component dependencies and
saved-cost relations; their focused reruns passed all 53 cases. Existing P&L,
BEP and cash calculation modules and the Prisma schema are unchanged. Forty-seven headless component flows passed at 360/390/768/1440 pixels in both
languages and themes, including profile controls and original-evidence reuse.
Screenshots were inspected; the final release build is checked separately.
The real owner closing trial and live provider acceptance remain pending.

Original-evidence pending counts ignore metadata copies already attached to a
valid same-business record. A deleted target or a foreign-business reference
stays unresolved. Cost entry has shortcuts for raw materials, rent/utilities,
payroll and the existing profit-goal plan; longer instructions stay collapsed.
