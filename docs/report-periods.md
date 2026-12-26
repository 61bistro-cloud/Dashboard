# Calendar and fiscal P&L reports — v0.1.2

Monthly P&L now offers **January–December** and **April–March** views. Existing `/monthly-pl?year=2569` links retain their April 2026–March 2027 meaning. Calendar links explicitly use `/monthly-pl?period=calendar&year=2027`; query years are Gregorian for this mode, with Buddhist labels in Thai. The dashboard links to the calendar report for the selected month's actual year.

The calendar report reads configured month metadata, loads the existing fiscal calculations, selects only January–December of the requested year, and applies the same total/ratio calculation. It does not add bank deposits, late receipts or owner capital to sales. POS/manual source policies, manual costs, deduplication and fiscal totals are unchanged. No financial rows, historical month labels or calendar metadata are written.

If a calendar year has fewer than twelve configured months, the page displays the configured count and lists the missing periods. Missing periods are omitted, rather than invented as zero-valued months. Configured periods with no recorded sales/costs retain the existing empty presentation; neither configuration coverage nor a successful calculation proves that all source documents or costs have been entered. Future periods are not forecast.

Period defaults use Bangkok's current date and fiscal April boundary. An unavailable year falls back to the latest configured past year or the earliest future year. Unknown modes retain the fiscal default. Business advice also uses the shared current/latest-past month selection instead of falling back to April.

Validation includes calendar/fiscal boundary selection, leap February, cross-fiscal sums, partial coverage, duplicate metadata rejection, manual/POS switches, late receipts and owner funding exclusion, tenant scoping, role checks, and actual Thai/English report rendering. The existing accounting and import regressions remain required. Browser checks exercise period/year navigation, coverage, phone layouts, translations and horizontal table scrolling against the actual report renderer with isolated fixture data.

No schema, seed, provider activation, secret or permission change is part of this release. Read-only snapshots before and after deployment verify existing financial records; code rollback never restores customer rows.
