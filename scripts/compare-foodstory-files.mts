// Read-only acceptance check: never imports actions, Prisma, credentials or Drive.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  parseFoodstoryBuffer,
  type ParseResult,
} from "../lib/foodstory-parser.ts";

const paths = process.argv.slice(2);
if (paths.length !== 2) {
  throw Error(
    "Usage: node --import tsx scripts/compare-foodstory-files.mts desktop.xlsx mobile.xlsx"
  );
}

const results: ParseResult[] = [];
for (const path of paths) {
  const bytes = readFileSync(path);
  const result = await parseFoodstoryBuffer(
    bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer
  );
  assert.equal(result.errors.length, 0, "File contains parsing errors");
  assert.ok(result.rows.length > 0, "File has no bills");
  results.push(result);
}

// Ordering can differ between exports. Compare ALL parsed fields by receipt ID.
// Use a boolean assertion so a mismatch never dumps customer details to logs.
const canonical = (result: ParseResult) =>
  JSON.stringify([...result.rows].sort((a, b) => a.id.localeCompare(b.id)));
assert.ok(
  canonical(results[0]) === canonical(results[1]),
  "Exports differ in one or more bill fields"
);
console.log(
  JSON.stringify({
    equal: true,
    bills: results[0].rows.length,
    netAmount: results[0].rows.reduce((sum, row) => sum + row.netAmount, 0),
    databaseAccessed: false,
  })
);
