# FoodStory mobile XLSX import

## Root cause

`lib/foodstory-parser.ts::parseFoodstoryBuffer()` previously called SheetJS
`xlsx@0.18.5` for XLSX. Within `node_modules/xlsx/xlsx.js`,
`parse_ws_xml_data()` extracts inline strings using `isregex`, which requires
the opening element to be spelled `<is>` (with an optional namespace prefix).
Valid XML such as `<is >` therefore yields an empty string. When the header is
stored in those cells, `findHeaderRow()` reports that the header is missing.
This is a reader compatibility bug; extra legal XML whitespace does not make
an XLSX file invalid. The old header finder also scanned only 10 rows and used
un-normalized substring searches; column mapping only used `trim()`.

The cause is reproduced by both synthetic fixtures and the supplied original
desktop/mobile exports. Both originals contain inline strings and omit worksheet
dimensions; the mobile file adds whitespace in its XML tags. The new reader
returns identical parsed fields for both originals. Its desktop output also
matches the legacy parser's desktop output exactly.

## Change

- XLSX now uses ExcelJS's SAX XML reader, including inline/shared strings, rich
  text, XML whitespace and worksheets without dimension metadata. Legacy binary
  `.xls` still uses the existing SheetJS reader.
- The adapter retains physical cell coordinates and cached formula results; it
  does not evaluate formulas. Excel date/time values are passed into the same
  04:00 business-day logic.
- Header detection scans the first 50 physical rows, requiring distinct mapped
  payment-date and receipt-ID columns. NFKC, default-ignorable character removal,
  whitespace collapsing and trimming apply to headers only. Both receipt aliases
  are retained. Exact/longest-prefix matching avoids collisions among VAT and
  sales-total columns.
- `parseFoodstoryBuffer()` is asynchronous, and the import action awaits it.
  Existing receipt IDs, within-file deduplication, business-scoped upserts,
  serializable rollback, discounts and `netAmount = grandTotal` are unchanged.

## Validation and release

```sh
npm run test:pos
npm run typecheck
npm run build
```

`test:pos` is already part of the complete regression CI workflow. It now also
includes the XML/header fixtures and actual parser-to-action integration tests.
Tests run against in-memory database mocks, never customer records. A corrupt
file must fail before the action opens a transaction.

To run the optional real-file import/reimport regression locally, set
`FOODSTORY_DESKTOP_FIXTURE` and `FOODSTORY_MOBILE_FIXTURE` to the two private
file paths before `npm run test:pos`. It uses the real parser and action with an
in-memory database. Without those variables, that single private-fixture test
is skipped; the synthetic desktop/mobile regressions still run in CI.

Before deployment, compare the supplied original files outside the repository:

```sh
node --import tsx scripts/compare-foodstory-files.mts /private/desktop.xlsx /private/mobile.xlsx
```

This checks every parsed field by receipt ID and prints only a summary. It
neither calls import actions nor connects to a database. Require a non-empty,
error-free, equal result. If the files cover different bills, obtain matching
exports rather than relaxing this acceptance check or changing financial logic.

Follow `docs/data-safety.md` for read-only before/after release snapshots. No
seed, migration, schema push, data correction or live POS import is part of this
fix. Do not deploy while the original-file acceptance check is outstanding.
