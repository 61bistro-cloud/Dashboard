# Document inbox — phase 1A

Prepared on 14 December 2026. Implemented and tested on the feature branch. The owner authorized the exact five-table SQL and it was applied atomically on 14 December. Feature activation is separate from this schema operation; release status and live-provider readiness are tracked in [PR #7](https://github.com/61bistro-cloud/Dashboard/pull/7). The broader LINE assistant and Tax Center remain on the [phased roadmap](line-first-tax-upgrade.md). This phase accepts and reviews documents; it does not import financial records.

## Behavior and scope

- `/documents`: upload several files, see per-file outcomes, retry recoverable jobs and classify clean documents. Owners/accountants can download clean originals. Staff can upload and view only their own submissions; they cannot download originals.
- `/documents/settings`: owners configure an encrypted LINE connection, test its bot identity, approve groups, revoke senders and choose whether a source can receive later status messages. A successful token test and a signed webhook are separate diagnostics.
- `/documents/link`: an existing business member creates a short-lived, one-use code and sends it privately to the bot. A LINE account never gains a business membership from joining a group. Only a linked owner can discover a new pending group; the owner must explicitly approve it.
- Both a live linked sender and an approved source are required for group documents. Revocation, business deactivation and membership changes are checked again in the worker and before downloads/notifications.
- Web: JPG, PNG, PDF, XLS, XLSX and UTF-8 CSV; at most **4 MB per file**, **50 files / 100 MB per browser batch**. The client sends one bounded request per file, retaining stable IDs for partial retries. Server limit: 100 web submissions per user/business/hour.
- LINE: images and files up to **20 MB**; a signed webhook batch is at most 256 KB. Limits also apply to admitted events, user uploads, daily business uploads and group discovery. Unknown sender events cannot consume the authorized intake allowance.
- Originals are stored in the connected Google account's private My Drive root, outside legacy folders that may have been shared. Application properties bind each file to its business and inbox document. Every media read verifies ownership properties, private permissions, size and SHA-256 hash.
- Quarantine is not a downloadable state. An unavailable scanner leaves documents quarantined; an infected file is never parsed or offered for download. XLSX inspection limits ZIP expansion and rejects macros, traversal and external links.
- After a clean scan, classification reuses the existing bank-PDF and FoodStory XLSX parsers. Both FoodStory desktop/mobile encodings are covered. A password-protected PDF remains for review, without storing a password. Images and other reports can be classified manually; OCR and financial extraction are later work.

The resulting state is `PENDING_REVIEW`, not `IMPORTED`. This phase writes no POS bills, sales, costs, bank transactions, revenue receipts or tax entries. Existing web imports and financial calculations continue using their current paths.

## Persistence and failure recovery

`lib/inbox-webhook.ts` verifies HMAC over the raw bytes and validates the bot destination before selecting a connection. Accepted events and job/audit records commit together before HTTP 200. Persistence failure returns an error so LINE redelivery can retry. Unique business/event keys prevent redelivery from creating another job.

`lib/inbox-worker.ts` uses compare-and-swap leases. A stale worker cannot finish or release a newer lease. Content hashes and one canonical hash reservation per business prevent a later duplicate from becoming the original. The generated Drive file ID is persisted before upload; a crash or lost Drive response can recover the same object instead of creating another copy. Retries use bounded backoff and terminal failures remain visible.

Acknowledgement follows durable intake. It says the document is queued and that accounting totals are unchanged. Result pushes require both sender/source notification grants, check quota and reuse separate stable retry keys. An uncertain reply is recorded as `UNKNOWN`, without sending a second acknowledgement via push. Push retries stop before the LINE retry-key window expires. Delivery failures remain visible; a successful HTTP response is not claimed for a failed send.

Pausing a LINE connection holds queued files rather than denying them. Resuming releases the delay. Web intake is separately permitted, including for shops without LINE. An owner may run two pending jobs from the inbox; `/api/documents/process-queue` can process three with authenticated scheduling. A deployed scheduler is still required for unattended recovery.

## Files changed

- `lib/inbox-{domain,crypto,access,files,scanner,line-client,webhook,worker}.ts`: boundaries, encrypted credentials, identity, bounded input and durable processing.
- `lib/google.ts`: additional private-original storage helpers; legacy evidence/OCR behavior is retained.
- `app/(app)/documents/`, `components/inbox/`, `app/api/documents/`: inbox, linking, settings, safe download and worker entry points.
- `app/api/line/inbox/[businessId]/route.ts`: scoped webhook. The existing `/api/line/webhook` also routes upgraded bot destinations while retaining legacy behavior for other shops.
- App layout/sidebar, i18n catalogs and old integration settings: feature visibility, bilingual controls and prevention of conflicting LINE configuration after explicit activation.
- Prisma schema and the single SQL below; data-integrity script discovers optional table families independently.
- Inbox tests, fixture helpers, existing compatibility mocks and CI checks. No dependency was added.

## Schema and production boundary

Exact SQL: [`20261214140000_line_document_inbox/migration.sql`](../prisma/migrations/20261214140000_line_document_inbox/migration.sql).

Reviewed SQL SHA-256: `4668723e71ade9d827bfc75aa265afab2935ac4ad7f2e80b895f444a327526e2`.

Five new tables only:

| Table                 | Purpose                                                                  |
| --------------------- | ------------------------------------------------------------------------ |
| `LineInboxConnection` | Encrypted credentials, bot identity and connection diagnostics           |
| `LineInboxGrant`      | Business-scoped linked users, groups and source permissions              |
| `LineInboxChallenge`  | Expiring single-use linking digests                                      |
| `DocumentInbox`       | Durable intake, file metadata, leases, duplicates and notification state |
| `LineInboxAudit`      | Metadata-only audit trail                                                |

The SQL creates these tables and their indexes, foreign keys and check constraints. It has no seed, backfill, drop, reset or modification of an existing business/financial table. Composite foreign keys prevent cross-business source and duplicate references. Database checks reject active plaintext/incomplete credentials, unscanned review states, invalid hashes and incomplete leases.

This SQL was rehearsed against isolated PostgreSQL semantics in PGlite, including rollback and preservation of existing sample financial rows. Following the owner's explicit authorization on 14 December, only this exact SQL was applied to production in one transaction with bounded lock/statement timeouts. All five tables were empty after creation. Readonly before/after snapshots matched all 25 pre-existing data-table fingerprints, with no integrity findings. No seed or historical migration was run. The authorization covers this SQL, not other schema changes or a historical migration batch.

## Configuration

All values are server-side. Never use `NEXT_PUBLIC_` for these settings or put credentials in Git, logs or LINE messages.

| Variable/service              | Requirement                                                                                                                                                                              |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LINE_DOCUMENT_INBOX_ENABLED` | Default off. Set exactly `1` only after the new schema and required services exist. When off, the sidebar is hidden and legacy LINE handling remains in use.                             |
| `LINE_INBOX_ENCRYPTION_KEY`   | Base64-encoded 32 random bytes; keep separately from the database. Required for LINE credentials/linking.                                                                                |
| `LINE_INBOX_KEY_ID`           | Current key identifier; default `1`.                                                                                                                                                     |
| `LINE_INBOX_PREVIOUS_KEYS`    | Optional JSON object mapping previous key IDs to base64 keys, for reading existing ciphertext during rotation.                                                                           |
| `LINE_INBOX_CLAMAV_HOST`      | ClamAV INSTREAM endpoint, reachable from the server. Keep signatures maintained in that service.                                                                                         |
| `LINE_INBOX_CLAMAV_PORT`      | Default `3310`.                                                                                                                                                                          |
| `LINE_INBOX_CLAMAV_TLS`       | Must be `1` for remote hosts, with a valid trusted TLS certificate. Plaintext transport is allowed only to loopback. Do not expose an unauthenticated scanner publicly.                  |
| `CRON_SECRET`                 | Existing server secret used as the bearer credential for `/api/documents/process-queue`.                                                                                                 |
| Google OAuth                  | Existing per-business Google connection with Drive access; documents remain in that account.                                                                                             |
| LINE channel                  | Owner supplies the intended channel secret and access token in settings. Bot identity is verified before activation.                                                                     |
| Scheduler                     | Invoke the queue endpoint with `Authorization: Bearer <CRON_SECRET>`. Cadence and execution limits must match the selected Vercel plan or external worker. No production cron was added. |

Encryption is AES-256-GCM with business/purpose-bound associated data. To rotate, deploy a new ID/key while retaining old keys in `LINE_INBOX_PREVIOUS_KEYS`, re-save each connection through its owner settings, verify the bot and webhook, and retain previous keys until no stored reply/connection ciphertext needs them. This phase does not claim to encrypt previously stored Google OAuth or legacy credentials globally.

Explicit activation replaces the current business's legacy LINE credential fields with the new encrypted configuration. No activation is performed on deployment and no other shop's settings are changed. The global webhook remains compatible with the upgraded bot destination; switching to the scoped URL is recommended for diagnostics. The integration page prevents saving conflicting legacy settings while the upgraded connection is active.

## Validation

Automated inbox coverage (`npm run test:inbox`):

Latest local run: **58 inbox tests passed**. All **286 existing regression cases** passed in a final run of the 18 existing suites (compatibility mocks were updated where the new module boundary changed). The browser fixture passed **10 workflows**. TypeScript and the optimized production build passed. The readonly before/after production snapshots had identical fingerprints for all 25 existing data tables, with no integrity findings.

- Signed/invalid/oversized webhook, malicious destination value, durable-before-200 behavior, batch rollback, redelivery and legacy/global compatibility.
- Private one-use linking, replay/expiry, live membership, staff restrictions, group approval/revocation/leave, bounded denied-event retention and intake quotas.
- Recovery after private Drive creation but before database completion, stable file-ID retry, SHA-256 consistency, private permissions, bounded streaming and stale lease rejection.
- Canonical file ownership, same-business duplicate suppression, other-business independence and failed canonical reservation release.
- Scanner clean/infected/unavailable protocol responses, quarantine recovery, signature/ZIP protections, encrypted PDF, existing bank PDF classification and both FoodStory encodings.
- Acknowledgement uncertainty, failed/quota-exhausted pushes, separate retry windows, paused connection recovery, actor revocation before storage/result, download boundaries and flag-off behavior.
- Exact SQL checks, tenant foreign keys and preservation of pre-existing sample financial rows.

Existing suites also cover bank parsers/deletion, FoodStory import safety, manual revenue and delayed receipts, costs, evidence/OCR/AI, LINE, matching, tenancy, interface, translations and data safety. TypeScript and a production build run with dummy local database URLs; they do not run seed or migrations.

Browser validation used the real inbox components and actions with isolated fixture database/LINE/Drive/scanner providers: ten workflows across Thai/English, light/dark, 320/390/430/1280-pixel widths, linking, group approval, connection diagnostics, bulk upload, duplicate handling, manual classification, download and scanner outage/recovery. Screenshots and logs were stored as local task artifacts. This is not live provider E2E.

Still required before opening the feature: staging database and private Drive account, a dedicated LINE test bot, maintained scanner, deployed scheduler, verified signed webhook, redelivery/crash exercise and real acknowledgement/result delivery. No real customer document was uploaded or sent as part of the tests.

## Rollout and rollback

1. Review this branch and exact SQL. Obtain the required production schema authorization; do not infer it from prior, unrelated migrations.
2. First provision a separate staging database/Google account/LINE bot, apply only this SQL there and configure keys, scanner and scheduler. Run the live provider checks above.
3. Keep the production flag off. Capture a readonly production integrity snapshot. After authorization, apply only the reviewed additive SQL atomically, verify the five tables and compare the existing financial rows with the snapshot. Do not restore over concurrent customer changes.
4. Deploy the reviewed commit, configure server settings, then turn on the global flag. Existing shops stay on their legacy LINE pipeline until their owner explicitly activates an inbox connection. Web uploads become available to authenticated business members under current roles.
5. Enable one agreed pilot shop first; link its owner, approve its intended source, verify private storage/scan/notifications and check the readonly integrity report again. No rollout script should change all customer connections at once.
6. On failure, pause the pilot connection and disable the flag/worker schedule. Retain tables, originals and audit records. Never drop the inbox tables or restore old business totals to roll back code. An upgraded shop will need its owner to deliberately reconfigure the legacy connection if reverting to legacy LINE intake; the old plaintext secret/token is not silently restored.

## Remaining product phases

1B extracts the existing Statement/POS import services, adds verified account mapping, closed-period and concurrent-import protection, secure PDF unlock and reviewed provenance. 1C adds receipt/invoice OCR and expense drafts without duplicating costs. Reconciliation, conversational reports, scheduled reporting, taxpayer profiles and tax calculation/filing follow their separate roadmap gates. None is presented as completed by this inbox change.
