# FoodStory automatic sales import

Work in progress. The offline reader, scoped source registry and read-only S3/SFTP adapters are implemented. Scheduled jobs, persistent source links, manual-import coexistence and the owner setup/review screens are not yet released. Configuration alone must never authorize an import. No live FoodStory connection is claimed by the synthetic tests.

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

`FOODSTORY_SYNC_ENABLED` defaults to off. A future owner-only connection probe may read a configured source while sync is off; it must first verify the current business and owner permissions. Probe mode does not authorize accounting writes. Customer screens must receive curated status/branch information, never the profile registry or resolved credentials.

## Activation requirements

1. Verify the actual FoodStory account owner, package and selected branches. Provision a separate source profile for each business/branch. Do not infer ownership from a Google session, matching store names or an uploaded filename.
2. Supply S3 bucket/region/prefix with read-only credentials, or SFTP host/port/root with the vendor's server fingerprint and read credentials. Enter secret values through the secure server configuration, not a chat or repository file.
3. Verify `catalogs/branch.csv`, THB currency and all four revenue files against the selected branch. Review an original report and compare actual sale dates/totals with the existing POS import. Resolve historical/manual bill overlap before activation.
4. Recheck current membership/roles, revenue-source rules, open periods, scope, expected versions and source revisions before any write. Save source linkage, sales changes, import results and audit records atomically. Missing files or missing required schema remain unavailable, never zero sales.
5. Rehearse the exact additive schema and review the complete code/workflows before applying it. Do not run seeds, older migrations, restore old snapshots or rewrite historical sales as setup.
6. Verify a live read-only connection and its privacy boundary before enabling scheduled imports. The owner must be able to pause, review failures, retry and see which report dates are missing.

Late voids need special care: the documented daily service does **not** resend a bill automatically when it is voided after that day's export. Updated historical data requires a vendor backfill. A successful daily import must not be advertised as proof that every later correction is present. Closed periods require review rather than silent replacement.

## Validation

Parser/registry/adapter tests use synthetic financial data and mocked SDK responses. A separate loopback SFTP fixture exercises the actual SSH2 client and host-key check over the real protocol, including remote read-only behavior. This is not a live-provider or production-login certification. The existing mobile/desktop XLSX importer remains separate and must keep its regression coverage.

Official references:

- <https://help.wongnai.com/system-integration/batch-file/overview/>
- <https://help.wongnai.com/system-integration/batch-file/revenue/>
- <https://help.wongnai.com/system-integration/batch-file/catalog/>
