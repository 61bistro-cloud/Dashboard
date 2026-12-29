# Receipt and grouped evidence accounting

This draft is parked while the separate 2570 usability/workflow release uses
the already available financial and manual-import paths. The unfinished
`evidence-group-suggestions.ts` helper is retained as a checkpoint only; it is
not imported by the application and has not passed its own acceptance tests.
Do not include this branch's proposed schema or connector activation in the
schema-free workflow release.

This phase is prepared on an isolated feature branch. Its SQL is a proposal;
it has not been approved or applied to a production database. FoodStory source
activation and new AI/provider permissions remain independent release gates.

## Financial behavior

Bank movements, payment proof and expense recognition have separate purposes.
Classifying capital, withdrawals, transfers, settlements, refunds or payments
does not create sales or expenses. A reviewed non-sales bank credit cannot be
attached to a manual sales receipt. Existing dated sales and later receipts
remain the revenue ledger; POS settlements do not create a second sale.

A match group can contain multiple bank movements, invoices and payment slips.
Invoice allocations and payment-proof allocations are compared separately.
For example, one 500-baht bank payment, one 500-baht slip and two invoices of
200 and 300 baht represent a 500-baht payment. Matching creates no P&L entry.
Partial allocations cannot exceed any bank or document remaining budget.
Fees, withholding and other differences require explicit amounts and reasons;
they are metadata and do not automatically add expenses.

The owner has two explicit expense choices:

- `LINK_EXISTING` allocates the receipt against an existing manual cost total.
  It does not increase that total and cannot claim more unallocated cost than
  remains in the selected target.
- `ADD_NEW` increases the selected existing supplier/category monthly totals
  once. These original financial tables remain the actual P&L source. The
  recognition journal is provenance and is never added to the same total again.

Actual expenses are never inferred from a bank withdrawal, a match, a merchant
logo, a wallet top-up, unknown VAT, incomplete OCR or ambiguous invoice totals.
The owner explicitly confirms business relevance, purpose and classification.
Credit notes, sales documents and unsupported cases remain reviewable without
being silently posted as purchases. Users can adjust their actual manual totals
through the established cost workflow.

## Typed drafts and originals

Drafts retain the scoped Drive original metadata and the OCR text present when
the draft was created. New draft preparation uses cached OCR or the existing
Google Drive OCR integration. It does not enable another AI/provider. Failed
OCR still permits manual editing. Reopening a draft never overwrites owner
edits with another model or OCR result.

Structured items have descriptions, nullable quantities/units/unit prices,
discounts, line totals, cost groups, confidence and literal source quotes.
Makro, Freshket, Shopee, TrueWallet, cash and general documents use the same
editable contract. Missing quantities, prices, dates, discounts and VAT remain
null. Only explicit item columns are extracted automatically. Provider labels
do not prove authenticity or relevance. Complete claimed arithmetic is checked.
Gross cost is the default; owner-selected recoverable VAT requires explicit
tax-invoice confirmation, supplier tax ID, reference and a known VAT amount.
This feature does not certify tax eligibility or submit tax returns.

The active recognition identity prevents repeating the same receipt, Drive
original, available exact-file byte hash or confirmed supplier invoice identity.
An identical merchant/date/amount alone is not a reliable duplicate key.
A static merchant QR is not treated as an invoice or payment identity.
Legacy originals without byte hashes retain their originals and require review;
no missing hash is fabricated. New web/attachment uploads record their locally
computed content hash without sending bytes to another provider.

An invoice and its associated slip cannot both independently recognize the
same expense. Multiple actual invoices may share one payment. A previously
recognized slip must be explicitly corrected before its invoices can replace
its expense recognition. Existing purchase attachments cannot add another
expense through `ADD_NEW`.

## Edits, reversals and isolation

All new write paths require a fresh active business membership and database
role, a business lock and a serializable transaction. Approval/expense reversal
is owner-only; reversals use the existing approval password policy. Draft edits
and evidence matching are available to accountants. The selected business is
rechecked after OCR I/O. Foreign file, receipt and bank references are denied.

Target hashes bind current original manual cost rows and allocation versions.
If an owner changes or removes an aggregate manually, that current value stays
authoritative. Another recognition or reversal requires explicit rebase of the
current target; no old snapshot is restored over the owner's changes.
Reversal subtracts only its own approved delta and preserves later expenses.
If the owner already changed or removed the manual cost, an explicit
password-confirmed release can cancel only the recognition metadata while
preserving every current financial value, even when its old target was deleted.
Evidence cancellation has no effect on actual cost amounts.

The original financial rows, receipt status, allocations, recognition outcome
and audit commit or roll back together. Exact confirmation retries replay their
recorded outcome without another financial write. New expense revisions join
the cash review input fingerprint, including link-only recognition and reversal.
An absent/empty optional journal preserves existing cash fingerprints; partial
schema is unavailable and cannot masquerade as zero actual cost.

Attachment removal detaches the current pointer atomically while retaining the
source snapshot, audit and approved cost. Bank deletion removes its active
allocation pointers; original group history remains and is marked stale.
Neither removal automatically reverses an independently valid expense.

## Proposed database and release gates

`prisma/migrations/20261228080000_receipt_evidence_review/migration.sql` adds eight
tables: `BankMovementReview`, `ReceiptDraft`, `EvidenceMatchGroup`,
`EvidenceBankAllocation`, `EvidenceDocumentAllocation`, `CostTargetState`,
`ExpenseRecognition`, and `AccountingReviewAudit`. It also creates the
`DriveFile(businessId,id)` ownership unique index. Original IDs are already
globally unique, so this index does not merge or rewrite any file records.
All other FKs, indexes and checks are on the new tables. There are no original
table column changes, historical inserts, updates, deletes, seeds or restores.

The logical cost target deliberately outlives deletion of an original aggregate.
Tenant composite foreign keys protect receipt/file and allocation ownership.
Source snapshots, bounded integer money and active posting uniqueness have
additional database checks. The proposal is tested against isolated PGlite
PostgreSQL, including interruption rollback and unchanged original data.

Before release, complete the native UI/browser workflows, legacy matching and
attachment regressions, actual-source sample checks where access is available,
full build/typecheck, independent security review and exact migration manifest.
Obtain one explicit approval for the final additional schema and commit; the
earlier three-table financial-planning approval does not authorize this SQL.
Take a fresh read-only consistent production snapshot and compare fingerprints
inside the eventual atomic additive installation and independently afterward.
Never run pending historical migrations or seed data as a shortcut.

Code rollback leaves actual approved cost amounts readable in their original
tables. Do not drop the new journal or restore an older financial snapshot.
An older code version without source detachment will safely refuse deletion of
a referenced attachment due to its FK; retain the compatible removal handler
if rolling back the rest of the UI.
