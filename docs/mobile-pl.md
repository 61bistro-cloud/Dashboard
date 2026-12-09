# P&L first interface

The overview shows the selected month's recorded P&L first, with revenue, expenses and direct sales/cost entry links. It uses the existing `getYearlyPL(yearBE, businessId)` totals without changing financial calculations or data sources. Revenue uses the owner-selected POS or manual-sales source, recognized on the sale date; costs are owner-entered Cost Setup amounts. Statement receipts are matched separately and do not duplicate revenue. Missing-cost months show a neutral, explicitly provisional result rather than a green profit claim. Year summaries flag missing costs.

Month selection accepts `?month=ID`, uses Bangkok's current calendar month by default, then the latest available past month. January–March labels display the calendar year without updating stored fiscal labels. Cross-month links preserve the selected month. Annual reports retain their fiscal year.

Mobile has Overview, Sales, Costs and Reports tabs (staff have no Costs tab). The menu groups secondary tools in an expandable section, which opens when its route is active. A native modal drawer supports Escape, backdrop dismissal and focus containment; resizing to desktop dismisses it. Main content reserves space for the bottom tabs and device safe area. Daily and monthly reports present the same amounts as desktop tables in expandable mobile rows. Daily expenses remain evenly allocated across the month, clearly disclosed in the page description. Desktop and print retain the report tables.

The public sign-in page is branded Kamlai P&L Tracker, explains browser access and uses the existing Google login. Authentication, approved-email onboarding, role restrictions and tenant isolation remain enforced. Unauthenticated deep links preserve their query parameters through sign-in. No public financial links, automatic trial tenants, service worker, production seed or schema migration is introduced.

Grab summary navigation and overview queries are removed. Its old route redirects to Bank, preserving a numeric month. Historical originals and metadata remain intact. The retained parser/storage code is not invoked by the new overview.
