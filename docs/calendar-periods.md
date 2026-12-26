# Calendar dates and fiscal periods — v0.1.1

January 2027 must display as **มกราคม 2570** in Thai and **January 2027** in English. It remains part of fiscal year 2569, whose period is April 2026–March 2027. A fiscal-year identifier must not be used as the calendar year of a month.

## Root cause

`FiscalMonth.calendarYear` and `calendarMonth` correctly identified January 2027, and report queries already used those values. Some stored `fullLabel` values and page selectors instead appended `FiscalYear.yearBE`, displaying January 2569/2026. Dashboard and mobile P&L had separate presentation workarounds; the other pages did not. `getCurrentFiscalMonth` also used the execution host's calendar and, when a fiscal year was missing, returned its first month rather than the latest configured past month.

The same five entrypoint assertions fail on baseline `8f73e1b` and pass with this change: Thai/English Cost Setup and evidence labels, plus the export filename at Bangkok New Year. The baseline was reproduced on a separate worktree with isolated fixtures.

## Calendar rules

- `lib/calendar.ts` formats application month labels from Gregorian calendar metadata, with an explicit Buddhist calendar for Thai and Gregorian calendar for English.
- Current month selection uses `Asia/Bangkok`, including the 17:00 UTC December→January boundary. It selects the latest available past month or the earliest configured future month when no past month exists.
- Gregorian month bounds handle leap years independently of the host timezone. Cost Setup and the POS month query use those bounds.
- P&L, closing, reconciliation and their consumers receive corrected labels when reading. Existing fiscal-month rows, IDs and financial values are not rewritten.
- Annual P&L remains an April–March fiscal report, with its period shown explicitly. A separate calendar-year report mode is part of the following upgrade work; this patch does not silently change annual sums.

## Two timestamp contracts

Audit timestamps such as `createdAt`, sync time and closing time are real instants and display in Bangkok time. Export filenames also use the current Bangkok date.

Existing FoodStory `paidAt` values encode the document's Thai wall-clock time in UTC fields. They must display with `timeZone: "UTC"` to preserve the original clock, without adding seven hours again. This patch preserves that storage contract and the existing 04:00 business-day cutoff. The export/import regression covers a payment at 01:30 on January 1 belonging to the December 31 business day, and a 23:30 January 1 payment remaining in January.

## Validation and rollout

- Fourteen calendar/real-entrypoint tests cover year labels, date queries, export/import round trips, actual P&L totals, tenant boundaries, immutable fixtures, New Year, missing-year fallback, invalid dates and leap years.
- All 344 existing regression cases pass, including bank parsers, both FoodStory encodings, costs, revenue allocation, tenant isolation and document security.
- Thirty-two isolated browser workflows cover Thai/English, light/dark, mobile/desktop selection, preserved account/query parameters and horizontal overflow. Monthly P&L scroll checks verify the first column remains fixed and paints above month cells. The tests use real page renderers, MonthPicker and P&L calculation with fixture data/auth boundaries; they do not certify live Google/LINE provider integration.
- TypeScript and the optimized Next.js build pass. CI includes `npm run test:calendar`.

No migration, seed, business import, provider activation or secret change is part of this patch. Capture fresh readonly data-integrity snapshots before/after release and preserve customer changes made during the rollout. Rollback is a code deployment to the previous version; it does not restore or delete business rows.
