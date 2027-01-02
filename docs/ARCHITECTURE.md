# MoneyMate architecture

`GitHub Pages /MoneyMate/ → HTTPS ngrok endpoint → Spring Boot on 127.0.0.1:8080 → PostgreSQL on the laptop`

The repository was cloned from `https://github.com/Sarvesh1barve/MoneyMate` on 2026-10-01. GitHub reported default branch `main`, zero commits, zero branches, zero source files, and Pages disabled. The user authorized a new implementation in `D:\MoneyMate`. Development is on `feat/self-hosted-multiuser`; no prior history was replaced.

## Ownership and permissions

- Personal accounts, categories, transactions, budgets, and settings belong to one authenticated user. The server derives identity from a hashed opaque session token, never a client user ID.
- Trips have one owner. Owners manage the group, invitations, and account access. Every authorized member may add, rename, remove, or restore unlinked named participants; removal excludes that person from future splits but preserves historical expenses and balances. Members may add/edit/delete shared expenses and record pending settlements. All members see the same server records after sync.
- A named participant grants no access. An owner generates a 256-bit, single-use, 24-hour invitation either for a named participant or for the next person who opens the link. Only its SHA-256 hash is stored. Joining requires authentication, and atomically links one user to that participant; a general invitation creates their named participant as it is redeemed. Opening the link takes the visitor through sign-in/registration and accepts the invitation automatically. The same account may retry a consumed link without duplication; other accounts cannot reuse it. Regenerating an invitation for a named participant invalidates their previous unused links. Existing expense allocations are not retroactively changed by joining.
- Removing a member revokes API access immediately for subsequent requests. The named participant and financial history remain. The next successful snapshot purges their downloaded trip cache; unsent drafts are retained only in conflict review. Previously downloaded data on an offline device cannot be remotely erased.
- Pending settlements do not move balances. Payers or the owner may mark Paid. Recipients or the owner confirm. Owners can cancel, and a payer may cancel their own Pending record. Only Confirmed records affect net balances. MoneyMate does not execute payments.

## Storage and write protocol

PostgreSQL is authoritative. Flyway manages migrations. `app_user`, `auth_session`, `membership`, `invitation`, `sync_operation`, and `activity` are dedicated tables. Typed financial records share the `record` table: UUID, kind, owner, trip scope, monotonically increasing version, soft deletion flag, validated JSONB body, immutable `created_at`, and changing `updated_at` timestamps. Readable SQL views expose accounts, transactions, categories, budgets, trips, participants, expenses, settlements, and expense splits. The shared envelope makes offline tombstones and version checks consistent; payload validation and cross-record invariants are implemented in the service transaction rather than trusting JSON supplied by the browser. Trip expenses default to server-created time, newest first; pending offline expenses use their local creation time until the server confirms them. Existing expenses are backfilled from their original activity entry when present, otherwise the last known update time.

`POST /api/sync` accepts one operation with a stable UUID and expected base version. It locks the user row and, for shared records, the trip row. The current entity is re-read after acquiring the trip lock. A transaction commits the record, audit activity, and deduplication result together. Repeating an identical operation returns the original result; changing its content under the same operation ID yields 409. Access is checked before serving deduplicated results. Cross-member stale writes return 409 with the current permitted record. Tombstones cannot be silently restored.

The frontend atomically saves the optimistic record and outbox operation to IndexedDB. Multiple edits are queued sequentially with increasing expected versions. The outbox reuses operation IDs even after uncertain delivery. A Web Lock serializes synchronization across browser tabs. A conflict blocks later changes to that entity, preserves the newest local draft, and offers copying, discarding in favor of the latest server record, or explicitly reapplying a reviewed draft using the latest server version. Removed/deleted resources cannot be revived by this flow.

Snapshots preserve records with pending edits. Successful refreshes reconcile canonical server data and purge inaccessible trips. Sync runs after login and local saves, on the browser `online` event, every 30 seconds while visible and authenticated, and from Sync Now. This is polling, not realtime delivery.

## Authentication and offline access

BCrypt work factor 12 hashes passwords (8–64 characters, at most 72 UTF-8 bytes). Sessions use cryptographically random opaque bearer tokens with 30-minute expiry; only token hashes are stored on the server. Tokens live solely in JavaScript memory. There are no authentication cookies, localStorage secrets, or service-worker token caches. Re-login works where third-party cookies are blocked. Automatic device sign-in creates a non-extractable P-256 private key in the browser's IndexedDB and stores only the public key on the server, bound to the frontend origin and user with a rolling 90-day inactivity limit. Each renewal signs a fresh server challenge, uses it once, and issues a new 30-minute bearer session. The private key is not biometric-gated and same-origin script on a compromised browser could ask it to sign. Logout revokes the current remembered device online and deletes the local key offline. Each successful proof extends access by 90 days. Other devices’ sessions are not revoked by a local logout; Settings lists each for explicit revocation.

Optional passkeys use WebAuthn with server-side origin/RP ID/challenge/signature/user-verification/counter checks through Yubico's Java library. A recent password or passkey sign-in is needed to enroll a new passkey. Passkeys are bound to the GitHub Pages origin (or localhost during development), so a changing API tunnel origin does not move or expose them. They are offered as a fresh sign-in method, and may invoke Face ID, Touch ID, fingerprint, or a device PIN depending on platform support. The server stores public-key material only. Challenge rows expire after two minutes and are consumed once. Devices and passkeys can be revoked in Settings. Password reset uses a random 256-bit token sent by the laptop's configured SMTP service. Only the token hash is stored; it expires in 15 minutes and is consumed once. Reset revokes sessions, remembered devices, passkeys, and outstanding sign-in challenges. Email delivery depends on privately configured SMTP credentials.

Login/registration are limited by normalized email and direct peer IP using persistent, expiring PostgreSQL counters. Behind ngrok, the peer IP may be shared; the implementation intentionally does not trust arbitrary forwarded IP headers. This can impose a shared ceiling on sign-in attempts. Bad credentials get generic messages. JSON bodies are limited to 64 KiB before parsing, and domain strings, arrays, dates, and amounts are validated. API responses are `no-store`; no request bodies, tokens, password hashes, or financial data are logged by the application.

The cached user profile lets the same device reopen an offline workspace after refresh without storing credentials. This is a convenience on a trusted device, **not local authentication or encryption**. The UI explains this. A new device requires online registration/login. Logout clears that user’s cache and outbox, with explicit UI warning if drafts would be lost. Account switching clears visible state before loading that account’s isolated IndexedDB keys. Browser tabs receive logout notifications. Changing API origins requires resolving pending changes and clearing the current workspace to avoid cross-server confusion.

## Money and dates

Amounts are safe integer minor units, with a per-record cap of 9 trillion. `Intl.NumberFormat` selects currency precision and display. Currency codes are explicit, default INR; no exchange conversion occurs. Calendar dates remain `YYYY-MM-DD` strings. Income, expenses, and transfers are distinct; transfers alter account balances but never spending. Future-dated entries appear as upcoming and affect period budgets, but not today’s balance/cash flow. Budgets are fixed windows from their start date (one day, seven days, one month), category/subcategory scope, or entire trip cost; they do not renew automatically.

Equal/selected, exact, percentage in basis points, and integer-share splits are implemented independently in TypeScript and Java. Weighted allocation uses integer/BigInt arithmetic and largest remainders, tied by participant UUID. The backend replaces browser-supplied allocations and payer arrays with recalculated values. Payers are represented as an array for future extension; the UI/API currently enforce one payer. Trip currency is immutable. Settlement suggestions greedily pair the largest debtor and creditor with stable UUID tie breaks. They reduce transfers to at most nonzero participants minus one; they are not a proof of the globally minimal possible transfer count.

## Deployment boundary

Only `frontend/dist/frontend/browser` is uploaded to Pages. Hash routes, a `/MoneyMate/` base href, relative manifest URLs, and Angular’s service worker keep navigation and cached assets under the repository path. No API data is in service-worker data groups; IndexedDB is the separate per-user cache. Runtime `config.json` is public and contains only application name and API origin. The app does not display or edit the endpoint; a changing tunnel requires updating the repository Actions variable and redeploying. The URL remains observable in browser network requests.

CORS accepts `https://sarvesh1barve.github.io` and `http://localhost:4200` by default. An origin has no `/MoneyMate/` path. Credentials are disabled for CORS because bearer headers are explicit. Spring binds to loopback; expose only the HTTP service through an HTTPS tunnel. PostgreSQL must remain bound to localhost. Do not forward its port.

## Scope limits

No email verification, bank integration, currency conversion, recurring transactions/budgets, push notifications, realtime sockets, or actual payment execution. No JSON import is exposed; exports cannot overwrite data. Email password reset requires configured SMTP; do not share an account. Full snapshots suit a small group; add pagination/change cursors and managed retention before substantially larger use. Idempotency rows and tombstones currently remain indefinitely to support stale devices. Public registration is rate limited, not invitation-only. Protect the laptop OS, database credentials, backups, and tunnel account.


## Shared planning and files

`plan` is a trip-scoped versioned record. All authorized members can create, edit and soft-delete plans. Notes, itinerary dates/times, travel details, booking references, HTTPS booking links, contacts and locations use the existing IndexedDB/outbox/conflict protocol. Dates and times stay as local strings; no timezone conversion or live travel timetable is inferred. Google Maps opens only after a user follows a search/directions link; there is no embedded map or Google sign-in.

V7 adds `trip_attachment` with immutable UUIDs, file content in PostgreSQL BYTEA, a digest, uploader and parent trip/plan references. All file endpoints recheck membership and active parent records under the trip lock. Retrying the same upload UUID/name/content is idempotent; changed content or a deleted UUID conflicts. Deletes retain an identifier tombstone and clear the bytes. Deleting a plan or trip clears its attachments transactionally. File bytes are excluded from snapshots and service-worker caches. Snapshots include an authorized attachment metadata manifest. Failed online uploads retain a selection for retry while the panel stays open; a reload requires selecting it again.

The server limits files to 5 MiB, 10 per plan and 50 MiB per trip, validates signatures and matching PDF/PNG/JPEG extensions, and limits uploads per account. Authenticated file POSTs have a separate 5 MiB body cap; JSON remains limited to 64 KiB. Downloads use attachment disposition, octet-stream, no-store, nosniff and sandbox headers. Signature checks are not antivirus scanning. PostgreSQL backups contain the ticket bytes along with the existing private data. Files downloaded by a member cannot be remotely erased after revocation.


## Offline tickets

IndexedDB schema version 2 retains all existing records/outbox data and adds separate per-user ticket metadata and Blob stores. Save offline downloads authenticated bytes, checks the expected size, and atomically stores metadata and bytes only if the account and active plan/trip still match the latest cached file manifest. An auth-epoch guard and transactional checks prevent an in-flight download from repopulating storage after logout, account switching or a known revocation/deletion. The per-account device cap is 100 MiB. Browser quota failures do not mark a file saved. Reading an offline copy checks the current account and active cached parent records.

Normal snapshot reconciliation removes cached ticket bytes absent from the authorized file manifest. Local plan/trip deletion, server file deletion and logout also purge the relevant bytes. Offline revocation cannot be learned before successful sync. Metadata and byte stores are separate so ordinary refreshes do not load all PDF/image bytes into memory. No local encryption/authentication is claimed. Browser storage eviction and user-cleared data remain possible despite a best-effort persistent-storage request.

A self-hosted PDF.js renderer reads Blob bytes into a worker and renders pages to a bounded canvas; images use Blob URLs. The viewer does not enable PDF scripting or external annotation links. PDF code, workers, fonts and decoding assets are precached with the PWA shell under `/MoneyMate/`; private files stay in per-user IndexedDB, never service-worker caches. The public runtime config is retained in IndexedDB for offline startup/remembered sign-in recovery; it contains no credentials. Auth tokens remain memory-only.


### Family settlements

The owner edits the roster as one versioned trip update under the shared trip lock.
The server enforces active trip membership for each named participant, disjoint
families and one coordinator per family. A coordinator gets no account privileges.
Suggestions and payment limits sum personal nets by coordinator after confirmed
transfers. The fund retains its trip UUID. Confirmed money stays on the original
payer and recipient IDs. Guests have no separate ledger row. Pending and Paid
records use the sorted participant UUIDs of both endpoint families as a roster
snapshot. The server checks the current coordinators, snapshot and outstanding
amount before grouped status advances. Cancellation follows the original status
permissions. Older transfers without a snapshot are treated as individual.
