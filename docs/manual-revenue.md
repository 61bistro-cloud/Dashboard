# Manual sales and receivables

## Customer workflow

On **Sales**, expand **Revenue source**, choose **Enter sales without POS**, select the starting month and save. Earlier months remain unchanged. Rules continue until the next explicitly saved rule. Only an owner changes the source. Owner/accountant users record and manage sales; staff retain existing read access. Existing businesses default to POS with no configuration or data rewrite.

Record the actual sale date, total amount, customer/reference and payment status. Unpaid or partially paid sales need a customer or reference. An optional VAT checkbox separates included 7% VAT from P&L net revenue. Sales retain their original dates when money arrives later. Active invoice references are checked for duplicates inside the serialized business transaction; blank references remain allowed.

In **Bank & Reconciliation**, select the account and use **Match sales payment** on a credit. The credit list is usable without scrolling the full bank table. It shows unmatched credits by default; enable the filter to include matched credits and other transfers. The dialog supports several outstanding sales in one transfer, partial receipts across transfers, or linking an existing cash/transfer receipt. Funding, loans and internal transfers are not automatically sales. New sales from a credit require explicit confirmation and are saved atomically with their receipt.

A sale on 28 October paid on 4 November remains October revenue. November contains its cash receipt, not a second sale. Receivable status is current, including later payments; it is not a historical month-end balance sheet. The all-month receivables view shows open sales across periods. P&L, daily/monthly reports, Cost Setup revenue, closing breakdown/data quality and business-advice sales targets use the same selected source. Manual record counts are not treated as POS bill counts when estimating average-ticket sales targets. Owner-entered costs and legacy overrides retain their existing policy.

Optional withheld fees clear the corresponding receivable but do **not** create an expense. Record the expense once in Cost Setup. Statement credits after fees are not automatically inferred as gross sales. Credit notes/partial refunds are outside this release; existing POS refund handling is unchanged. Manual cancellations retain their rows with void markers.

## Integrity and access

Three new tables hold source rules, sales and receipts. Money is integer satang; P&L uses net sales, while receivables settle the gross amount. Composite business/sale and business/bank foreign keys prevent cross-business links. Creation UUIDs and immutable payload digests make retries idempotent. Version checks prevent stale edits. A business row lock plus serializable transactions protect sale and bank allocation limits; any failed allocation rolls back the whole request.

Actions verify the rendered business, current selected business, live DB role and membership, ignoring client/session administrator flags. Dates are validated against the fiscal calendar. Closed sales cannot be changed, but open later months can receive their payments. Financial receipts in closed months cannot be cancelled. Attaching an independently recorded receipt only changes reconciliation metadata. Its original cash/payment date is preserved.

Existing bank parsers store printed local dates/times using a Z suffix. Statement matches preserve the stored ISO calendar date; adding UTC+7 again would move late credits to another day or month. Current-date checks separately use Bangkok time.

Cancellation/unmatching uses the existing owner approval password. Unmatching a bank-origin receipt voids it and restores the outstanding sale; unmatching an independently recorded receipt only detaches its bank link. Account/bulk bank deletion performs the same distinction atomically. Independent cash receipts and sales remain intact. Direct single-row deletion of a linked credit directs the user to the approval-code path. Account deletion preview revisions include receipt links, so a newer match invalidates an older deletion preview.

## Schema rollout

`prisma/migrations/20261209140000_manual_revenue/migration.sql` is additive: three empty tables, indexes (including a composite bank index), foreign keys and amount/date checks. It contains no inserts, updates, deletes, drops or historical data backfill. Installing the schema does not opt any shop into manual revenue. Builds only generate the Prisma client.

The user previously prohibited production migrations. **Do not apply this schema to production or merge/deploy code requiring it until explicit approval of this concrete migration is obtained.** No pending historical migrations should be run as part of this rollout; some earlier migrations contain destructive operations. Prepare/validate this one file, rehearse it in isolated PostgreSQL and record its hash. Apply only this reviewed schema in one transaction after approval, then deploy the tested code tree. The old application remains compatible with the added empty tables. Do not roll back schema by dropping financial data.

Take read-only snapshots before schema application and after deployment. The snapshot script discovers the three new tables without losing compatibility with old schemas and verifies receipt ownership and allocation bounds. Inspect user activity if records differ; never automatically restore over customer edits.

## Validation

`npm run test:revenue` executes the actual server actions/guards/services with isolated dependencies and rehearses the exact SQL migration in PGlite's PostgreSQL engine. Cases include cross-month installments, many invoices per bank credit, replay/stale/concurrent requests, VAT/fee separation, cash-deposit matching, closed periods, roles/tenants, statement confirmation, late printed dates, cancellations and bank-deletion semantics. SQL tests check additive preservation, rollback, composite foreign keys and row constraints. Existing POS import deduplication, costs, closing snapshots, bank parsers and client boundaries remain in the full suite.

Browser checks use real React components and the actual server-action code against an isolated in-memory fixture over localhost. They exercise source setup, unpaid sales, partial bank matching, existing cash receipts, approval errors/unmatching and confirmed statement sales in Thai/English, light/dark and 320–1280px. No production authentication is forged and no real customer transactions are imported or modified by these tests.

Once a shop has manual sales, application rollback must preserve source-aware revenue reads. Returning to an older POS-only reader would hide the manual figures even though rows remain stored. Use a forward fix, or a reviewed patch that stops the affected writes while retaining the new reads; never drop or zero the ledger as a rollback.
