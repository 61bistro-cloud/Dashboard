# Synthetic FoodStory XLSX fixtures

These files contain invented data, not customer exports. Both represent the same
three bills with a header at row 4. Regenerate them deterministically with:

```sh
python3 tests/fixtures/foodstory/generate.py
```

- `desktop-shared.xlsx`: shared-string cells and worksheet dimension metadata.
- `mobile-inline-whitespace.xlsx`: inline strings, `<is >`, `<c  t="inlineStr">`,
  and no worksheet dimension metadata. SheetJS 0.18.5 reads these string cells as
  empty, reproducing the missing-header error without altering the data.

Parser tests additionally vary XML whitespace/attribute spacing, rich text,
mixed shared/inline strings, Unicode headers, header row location, dates,
duplicates and legacy binary `.xls`. POS action tests use the real parser and
in-memory transaction mocks; they do not connect to a database.

Customer desktop/mobile originals have not been provided for this bug report.
Do not describe these synthetic fixtures as original exports or claim that the
original-file acceptance check has passed. Once both originals are available,
keep them outside Git and run the read-only comparison documented in
`docs/foodstory-import.md` before production deployment.
