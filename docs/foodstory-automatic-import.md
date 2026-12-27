# FoodStory automatic sales import

Prepared for review, not activated on a live FoodStory account. The reader, scoped S3/SFTP adapters, persistent source journal, owner review screen, source-aware Excel/deletion guards and bounded scheduler are implemented. The proposed four-table schema has not been applied to production. Configuration alone never authorizes an import. Live activation still requires the vendor package, independently verified account/branch mappings and actual report samples.

The integration uses the official Wongnai POS Batch File service. It needs the vendor's integration package and one verified mapping for each account and branch. The inventory webhook and inventory write API are not revenue readers.

## What the reader preserves

- Four revenue files: `invoice.csv`, `invoice-item.csv`, `invoice-item-option.csv` and `payment-method.csv`. Version 2 adds `payment_code`; version 1 remains supported.
- Sales use `invoice.net_price`. Tender amounts can include change. Options already contribute to the invoice/item price and are not added to revenue again.
- Invoice identity contains the Kamlai business, stable source-account identity, verified `branch_ref` and `invoice_id`. Receipt numbers can repeat. Google identity and restaurant names do not establish the FoodStory account.
- Printed Bangkok times keep the existing POS storage convention and 04:00 sales business day. The actual timestamp and export/report dates remain separate. Backfill dates can precede the posting date.
- Void and non-revenue invoices remain explicit records with no sales contribution. Uncertain refund semantics require review; the reader does not invent a complete revenue total.
- The selected catalog branch supplies its currency and branch identity. Catalog counts/hashes are retained without returning unrelated branch names. Catalog stock or supplier prices do not become actual expenses.

The reader validates UTF-8 CSV, normalized/shifted headers, exact satang, relations, identifiers, quantities, file scope and declared totals. It bounds file and bundle sizes. Source data is input, never executable instructions.

## Connection boundary

Server-only profiles hold business/account/branch routing and credential **references**. Values stay in server environment variables. There is no ambient AWS credential fallback. Profiles cannot share a branch binding across businesses or accidentally reuse another profile's credential references. Different accounts need separate destinations/prefixes and separately provisioned read credentials.

S3 uses the established AWS SDK with the selected bucket/region, exact branch/day prefixes and conditional object reads. SFTP uses the established SSH2 client, a pinned server key, canonical paths, regular files and bounded streaming reads. Remote listing and downloading are the only exposed operations. Connections close on success and failure. Provider error details are reduced to safe codes.

`FOODSTORY_SYNC_ENABLED` defaults to off. An owner-only connection probe may read a configured source while sync is off, after fresh native business/member/role checks. Probe mode does not post sales. Customer screens receive curated status, branch and report information, never the profile registry, lease tokens or resolved credentials.

Profiles must be provisioned only after their account-to-business mapping is verified. Each also has a server-only `activationApproved` permission, defaulting to false until the operator verifies actual vendor samples. Global enablement for one profile never approves another. The per-profile permission is rechecked before I/O and after I/O before posting; revocation stops new financial writes while preserving historical sales. It is separate from the immutable routing fingerprint, so changing permission does not rewrite source history. Owners must still inspect a fresh sample and explicitly confirm ownership before activating their own connection.

## Recording and review

`/pos-sales/foodstory` keeps setup within Sales. Guidance is collapsed; Thai/English, light/dark and mobile controls use the existing application shell. Owners prepare a server-provisioned profile, inspect a sample, resolve overlaps and explicitly confirm ownership before activation. Accountants can inspect history. Review decisions can be saved without changing actual sales.

Each run binds the profile fingerprint, business, connection, dates, source bytes, immutable parsed payload and final outcome. Stored JSONB is independently decoded and recomputed. Serializable transactions lock the business and recheck current membership, roles, leases, versions, revenue-source rules and open periods after network I/O. Invoice sales, source links, import counts and audit records commit together. Large inserts use bounded batches and map returned rows by identity, not database return order.

Actual revenue remains in the existing `PosBill` table, so existing P&L calculations and older readers retain recorded income. Source identity includes account, branch and invoice ID. Original receipt numbers are displayed instead of internal materialization IDs. Tender including change and option prices do not add revenue. Catalogs never create purchases or expenses. Unsupported or uncertain refunds need an owner decision tied to that exact source version.

A repeated invoice leaves sales unchanged. Changes to manually edited bills, older exports, changed invoices with equal export timestamps, closed periods and ambiguous legacy bills require review. Owner-confirmed claims attach a source to the existing bill without adding revenue or rewriting it. A revised report omitting a previously posted invoice is held for review; absence does not delete a bill or confirm zero sales.

Excel imports retain their existing parser, formulas, atomic upserts and valid-row/error behavior for unconnected periods. Tracked invoices with matching dates/time/amounts are skipped without reparenting. Conflicting tracked invoices and unknown overlaps in an active source period are rejected. Pausing permits Excel fallback on a new untracked day; resuming still reviews any overlap. Password-confirmed batch deletion checks the rendered business and actual bill count, fresh roles, open periods and foreign references. It pauses affected connectors and retains deletion tombstones, preventing automatic resurrection.

Reports that are absent are distinct from complete, verified empty reports. The latest recorded report is not a claim that all earlier dates are covered. Until the vendor contract proves a business-day export window, completeness conservatively needs both adjacent closing-calendar reports around the 04:00 cutoff. P&L pages show incomplete-source notices. Planning keeps recorded sales and plan-based daily targets but withholds actual gaps/catch-up targets while source coverage is incomplete. Owner-confirmed usable cash remains independent.

## Scheduler and deployment boundary

The prepared `/api/foodstory/sync` entry point requires the exact server `CRON_SECRET`, has no default token and returns before database/provider access when sync is off. It verifies the current activated owner and server profile again before each job. A pilot invocation checks at most five eligible connections and ten jobs, retries a recent gap within fourteen days, discovers vendor backfills and enforces an I/O deadline. Older gaps need explicit backfill/retry. It never treats a missing day as zero. No schedule is installed in `vercel.json`; schedule activation is a separate release step after live verification.

The proposed migration is `prisma/migrations/20261227120000_foodstory_connector/migration.sql`: `FoodstoryConnection`, `FoodstorySyncRun`, `FoodstoryInvoiceLink` and `FoodstoryAudit`, with scoped foreign keys to the existing business/POS records, source uniqueness and validation checks. It creates no historical records, source claims or accounting entries. Apply only the exact reviewed additive SQL after approval and preservation checks. Do not run old migrations, seeds or `db push`.

SSH2 remains an external Node package because its optional native assets cannot be placed in Turbopack ESM chunks. The build gives Next's TypeScript worker a 4 GiB heap; it still performs the full build/type checks and does not change runtime memory settings or database data.

## Questions to resolve with the vendor

- Is Batch File available for each account/package, and what are its setup/recurring fees? Which account owner can authorize each branch?
- What are the exact `branch_ref` values, delivery destinations, credential scopes, currency and invoice format version for each account? Request separate destinations/read credentials rather than routing by restaurant names.
- Provide Revenue's four files and Catalog samples for each account, plus an XLSX comparison for the same dates. Confirm that `issue_date` is bill close time, the timezone/cutoff and whether exports represent closing-calendar days or complete 04:00 business days.
- Confirm `invoice_id` uniqueness, recurring receipt numbers, refunds, voids, empty days and whether backfills are full snapshots or deltas. How should late voids and an invoice missing from a revision be re-exported?
- What explicit marker identifies internal/central-kitchen transfers? A 100% discount has zero net sales, but zero-valued bills are not automatically classified as transfers. The public v1 schema does not contain a table-name field; request an actual transfer sample before implementing a marker rule.
- For SFTP, supply the verified server fingerprint and read credentials through secure configuration. For S3, confirm bucket, region, prefix and read-only grants. Never send credential values through a repository, screenshot or chat.

## Activation requirements

1. Verify the actual FoodStory account owner, package and selected branches. Provision a separate source profile for each business/branch. Do not infer ownership from a Google session, matching store names or an uploaded filename.
2. Supply S3 bucket/region/prefix with read-only credentials, or SFTP host/port/root with the vendor's server fingerprint and read credentials. Enter secret values through the secure server configuration, not a chat or repository file.
3. Verify `catalogs/branch.csv`, THB currency and all four revenue files against the selected branch. Review an original report and compare actual sale dates/totals with the existing POS import. Resolve historical/manual bill overlap before activation.
4. Recheck current membership/roles, revenue-source rules, open periods, scope, expected versions and source revisions before any write. Save source linkage, sales changes, import results and audit records atomically. Missing files or missing required schema remain unavailable, never zero sales.
5. Rehearse the exact additive schema and review the complete code/workflows before applying it. Do not run seeds, older migrations, restore old snapshots or rewrite historical sales as setup.
6. Verify a live read-only connection and its privacy boundary before enabling scheduled imports. The owner must be able to pause, review failures, retry and see which report dates are missing.

Late voids need special care: the documented daily service does **not** resend a bill automatically when it is voided after that day's export. Updated historical data requires a vendor backfill. A successful daily import must not be advertised as proof that every later correction is present. Closed periods require review rather than silent replacement.

## Validation

Parser/registry/adapter/service/native-action/schema tests use synthetic financial data, isolated PostgreSQL/PGlite and mocked SDK responses. A separate loopback SFTP fixture exercises the actual SSH2 client and host-key check over the real protocol, including remote read-only behavior. Headless browser workflows exercise the real client and guarded native actions against a synthetic in-memory database. These are not live-provider or production-login certifications. Mobile/desktop XLSX regression coverage and the existing bank/cost/tenancy suites remain required. Private source documents and inspection receipts do not belong in a public pull request.

Official references:

- <https://help.wongnai.com/system-integration/batch-file/overview/>
- <https://help.wongnai.com/system-integration/batch-file/revenue/>
- <https://help.wongnai.com/system-integration/batch-file/catalog/>
