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

Customer desktop/mobile originals are kept outside Git and have passed the
read-only comparison documented in `docs/foodstory-import.md`. They can also
be supplied through `FOODSTORY_DESKTOP_FIXTURE` and `FOODSTORY_MOBILE_FIXTURE`
to run an optional real-file parser/action regression with in-memory database
mocks. Do not describe these synthetic fixtures as original customer exports.
