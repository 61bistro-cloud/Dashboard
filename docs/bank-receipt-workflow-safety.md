# Bank imports and receipt reconciliation: safety regression

This change starts from main `907d958` after the released Kamlai workflow UI
(#14). It reuses the existing tables and actions. It does not include the draft
Statement provenance (#11), official FoodStory connector (#12), or receipt
recognition ledger (#13). No schema change, migration, seed, new provider,
subscription, or production accounting test write is required.

The deployment ignore file keeps local agent configuration, environment files
and private snapshots out of uploaded source archives. A CLI dry run verifies
the deployment manifest before uploading to the existing project.

## Reproduced root causes

- `app/(app)/bank/actions.ts::importStatementRows` inserted bank rows before
  saving the optional opening balance, without a shared transaction. Injecting
  an opening-save failure returned an unsuccessful import with zero reported
  inserts while **237 rows remained**. The same action read duplicates outside
  a lock: two concurrent identical synthetic imports saved **474 rows**.
- `app/(app)/bank/evidence/actions.ts::readEvidence` saved the note captured
  before awaiting OCR. A later owner correction could be overwritten when the
  provider returned. Rechecking the selected business alone does not protect a
  changed note.
- `lib/pos-channel.ts::classifyBill` recognized `Cash` but not `เงินสด`. A real
  FoodStory XLSX parser plus the native importer produced the correct sales
  total for a synthetic Thai-labelled workbook, but the cash reconciliation
  total was zero. Payment classification was the cause; the workbook parser
  and revenue arithmetic were not changed.

## Resulting behavior

The import uses the existing fresh-role/membership guard, a business row lock,
and one serializable transaction. Account ownership, supported bank, active
account, selected month, closed-period status, and category ownership are checked
inside that transaction before saving. Deduplication, inserted rows, and an
optional opening balance commit or roll back together. Existing bank-row
fingerprints remain unchanged, including legitimate same-minute payments whose
running balances differ. A database serialization conflict returns the existing
safe retry response; it does not bypass the guard or expose database details.

The preview carries a revision of the current scoped opening balance, including
the difference between absent and explicitly zero. Existing opening balances
are kept by default. An owner can explicitly select the statement opening; a
later conflicting owner change then requires a fresh preview. Replaying a
successful import does not rewrite the same opening or duplicate rows. The
legacy manual-opening form retains its existing zero-clearing behavior.

Imported money must be finite, nonnegative for deposits/withdrawals, and precise
to satang. Invalid numbers cannot silently become zero. Each row has exactly one
positive money direction; dates must belong to the selected calendar month and
times must be valid. Original PDF parsers and account/bank routing stay intact.
The upload form fits narrow screens, has labelled fields and per-row controls,
44-pixel primary controls, and announced error/success feedback.

After OCR returns, the action checks the current business/file again and writes
only if the original note and physical Drive file ID still match. A newer owner
note/cache wins, including an edit between the final read and write. This does
not add AI, automatically approve evidence, change categories, or post costs.
Thai cash, supported transfer/card labels and Thai delivery labels now use the
same existing reconciliation buckets as their English equivalents. Platform
labels still take priority over a payment method inside a delivery app.

## Two isolated business workflows

Fixtures use invented transactions and amounts; they are not customer records.
Their 237-row KTB shape (149 credits, 88 debits) and 93-row BAY shape (39 credits,
54 debits) are test coverage, not a new certification of original PDF parsing.
The parser boundary is adapted in the workflow harness. Real-bank parser
regressions remain a separate suite; no original statement or password is
committed. Drive OCR and Prisma are isolated adapters; no live Google request or
production database connection is made by these tests.

- Business A imports a synthetic 148-bill FoodStory workbook through the real
  XLSX parser/native import action, reconciles its Thai cash receipts, and
  preserves owner funding as a transfer. Reimport adds no bills or bank rows.
- Business B has no POS. Manual sales in November and December are settled by
  December bank receipts. Collection does not create more sales or move the
  original sale date into the collection month.
- Both read original evidence, explicitly confirm a bank match/category/remark,
  then separately save owner-entered monthly costs. Matching alone creates no
  expense. Reusing the original evidence for a saved cost creates only a scoped
  metadata link; the original bank link survives and P&L changes only once.
- Cross-business evidence/category IDs, stale openings, revoked access, staff
  writes, invalid amounts/times, and closed periods fail without partial writes.

## Validation and release boundaries

`npm run test:bank-workflow` passes all 14 cases through the native import,
guard, reconciliation, evidence, cost, collection, and report entry points. It
is included in CI beside the existing 23 suites. The full regression baseline
passed 464 cases with four optional private-source skips. The final targeted
rerun adds three passing database-conflict/OCR-save-race/zero-opening cases:
**471 distinct cases, 467 passed and four optional private-source skips**.
Client-boundary (33 cases), i18n (four cases), native formatting and TypeScript
checks also pass.

**57 unique headless flows pass:** 40 password/import/reimport combinations for
two banks, both languages/themes and 320/360/390/768/1440 widths; seven atomic
failure, stale-opening, wrong-bank and staff-access paths; eight two-business
receipt/OCR/match/category/cost/original-evidence/tenant-switch paths on mobile
and desktop; and two later-payment matching paths in Thai/English. Screenshots
are inspected. The optimized production build uses both database URLs set to an
inert local test address; the release PR records the final build and CI status.

The browser fixture renders the actual components and dispatches the actual
server actions against the same isolated harness. Routing, PDF decoding, Drive
OCR, and persistence are adapted. It tests the owner UI; it does not certify
live OAuth/provider access or PostgreSQL concurrency scheduling. The transaction
harness serializes concurrent attempts; the explicit conflict regression proves
rollback and the safe retry contract separately.

December POS coverage for real shops is incomplete. No real December profit is
certified by these tests. Draft receipt line-item/grouped-accounting features
still require review and specific approval for their eight new tables; they
are not enabled by this schema-free safety fix. The owner's real closing trial
and live provider acceptance remain separate gates.
