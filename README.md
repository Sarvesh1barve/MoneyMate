# MoneyMate

An Angular PWA for private personal finances and shared trips, backed by Spring Boot and PostgreSQL on your own laptop.

**© 2026 Sarvesh Barve. All rights reserved.** The application renders the current year dynamically. This ownership notice does not assert a registered trademark.

**Live site:** [MoneyMate on GitHub Pages](https://sarvesh1barve.github.io/MoneyMate/). The feature branch has been pushed and the frontend deployed. This laptop now runs a persistent PostgreSQL 17.11 database, the production Spring Boot jar, and an HTTPS ngrok tunnel. See [local operation and restart instructions](docs/OPERATIONS.md); the services must remain running for remote synchronization.

## What is implemented

- Email/password registration and login, email password reset when SMTP is configured, BCrypt password hashing, 30-minute bearer sessions, automatic device sign-in with a rolling 90-day inactivity limit with a browser-held non-extractable key, optional passkeys for device verification, rate limits, logout, `/api/me`, strict CORS, and server-side ownership checks.
- Private income, expenses, transfers, optional accounts, calculated balances, default/custom categories and subcategories, fixed daily/weekly/monthly and category/trip budgets, dashboard charts, search/filter/sort/edit/duplicate/soft delete, future-dated upcoming entries, and light/dark/system themes.
- Multiple shared trips/groups/events/households, named people without accounts managed by any trip member, owner-managed single-use invitations that can create a linked participant when accepted, membership revocation, expense editing, an Expenses tab with added-time order and search/payer/date filters, five split methods, deterministic rounding, plain-language “who pays whom” balances and split details, reduced settlement suggestions, Pending/Paid/Confirmed/Cancelled records, and activity history.
- Shared trip Planning tab with notes, dated itineraries, train/service and booking details, hotel/driver contacts, Google Maps search/directions, and protected PDF/PNG/JPEG ticket uploads with optional offline copies and an in-app viewer. See [trip planning and tickets](docs/TRIP-PLANNING.md).
- Per-user IndexedDB caches, atomic local writes/outbox, operation-ID deduplication, optimistic versions, tombstones, retained conflict drafts with explicit resolution, automatic polling/reconnect sync and Sync Now.
- GitHub Pages `/MoneyMate/` build, installable PWA shell, mobile bottom navigation, runtime API configuration, tests and a frontend-only deployment workflow.

The repository was empty when inspected. There was no previous UI, storage code, integration, framework, test suite, or deployment to preserve. This implementation was created on `feat/self-hosted-multiuser`. See [architecture and ownership rules](docs/ARCHITECTURE.md), [API reference](docs/API.md), and [verification results](docs/VERIFICATION.md).

## 1. Frontend development

The Pages workflow reads the public backend origin from the repository Actions variable `MONEYMATE_API_URL` and writes it to the published `config.json`. The app uses this configured URL automatically, including when an older URL was saved in the browser. After changing the variable, rerun the Pages workflow. Keep the laptop backend and the matching ngrok tunnel running. The app does not display the URL or offer a manual connection form. The browser still needs the public URL internally to call the API.

Password reset emails require an SMTP account on the laptop backend. Add `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`, and `FRONTEND_URL` to the ignored `backend/.env`, using `backend/.env.example` as a template. Use an SMTP app password or provider credential, never your normal account password. Port 587 requires STARTTLS. Restart Spring Boot after changing these settings. The reset link expires in 15 minutes, works once, and revokes all sessions, remembered devices, and passkeys. If SMTP is not configured, the UI reports that email reset is unavailable. Neither SMTP credentials nor reset tokens belong in GitHub Pages variables. Passwords must be 8–64 characters and no more than 72 UTF-8 bytes for BCrypt; unique passphrases of 12 or more characters are recommended.

Prerequisites: Node **22.14 or a newer supported Node 22 release**, npm, Java **21**, and PostgreSQL **17** for your durable database. Maven is downloaded by the committed wrapper; Docker is not required. Tests launch a disposable native PostgreSQL instance automatically and do not use your real database.

In PowerShell:

```powershell
cd D:\MoneyMate\frontend
npm.cmd ci
npm.cmd test
node scripts/set-api.mjs http://localhost:8080
npm.cmd start
```

Open `http://localhost:4200`. For local development, the command above writes the local API origin to `frontend/public/config.json`; do not commit this local change. Production endpoints must use HTTPS. The sign-in form stays disabled until an API origin is configured by the build.

## 2. Native PostgreSQL setup

Install PostgreSQL 17 using the [official Windows installer link](https://www.postgresql.org/download/windows/). Keep the database listening on localhost, port 5432. Remember the administrator password you set. Add its `bin` directory to this shell’s PATH:

```powershell
$env:Path = 'C:\Program Files\PostgreSQL\17\bin;' + $env:Path
psql -h localhost -U postgres -d postgres
```

At the `psql` prompt, create a non-superuser role and its database. `\password` securely prompts for your chosen database password:

```sql
CREATE ROLE moneymate LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
\password moneymate
CREATE DATABASE moneymate OWNER moneymate;
\q
```

Keep `pg_hba.conf` host authentication set to `scram-sha-256`. Do not publish PostgreSQL through ngrok or open port 5432 to other computers. Use an up-to-date supported PostgreSQL minor release. The automated suite runs against native PostgreSQL 14.15 supplied by the test-only embedded runtime. This laptop's persistent database uses PostgreSQL 17.11 from the official Windows binary distribution, with its own data directory and restricted application role; see [operations](docs/OPERATIONS.md). The installation steps above are for a new machine.

## 3. Backend configuration and startup

```powershell
cd D:\MoneyMate
Copy-Item backend\.env.example backend\.env
notepad backend\.env
```

Replace `DB_PASSWORD` with the password chosen above. `.env` values are literal unquoted values, one per line. The start script reads this ignored file without executing it. It refuses the example password. Alternatively, set `DB_URL`, `DB_USER`, and `DB_PASSWORD` directly as process environment variables. Do not put them in frontend configuration or GitHub Pages variables.

```powershell
cd D:\MoneyMate\backend
.\mvnw.cmd -B verify
cd ..
.\scripts\start-backend.ps1
```

Flyway applies migrations on startup, before serving the API. Check:

```powershell
Invoke-RestMethod http://localhost:8080/api/health
```

To package and run the production jar with environment variables already set:

```powershell
cd D:\MoneyMate\backend
.\mvnw.cmd -B package
java -jar target\moneymate-1.0.0.jar
```

The backend binds to `127.0.0.1` by default. The PostgreSQL password is required; SMTP credentials are required only for email recovery. Bearer sessions are random and stored hashed, so there is no signing key to invent or hard-code. Passwords, tokens, database files, backups, and local environment files must remain outside Git.

## 4. HTTPS ngrok tunnel

Install ngrok using its [official setup guide](https://ngrok.com/docs/getting-started/), authenticate it to your own ngrok account, and keep its authtoken out of this repository. Start the backend, then in another terminal:

```powershell
ngrok http 8080 --inspect=false
```

`--inspect=false` disables ngrok’s local request inspection so financial payloads and authorization headers are not retained there. Set the **HTTPS** forwarding origin in the repository Actions variable `MONEYMATE_API_URL`, then rerun the Pages workflow. Do not add `/api` or `/MoneyMate/` to it. For example, the input shape is `https://your-endpoint.ngrok.app`; the application adds `/api` itself.

If your account has an available stable endpoint, use the endpoint shown in your dashboard:

```powershell
ngrok http 8080 --url https://YOUR-ASSIGNED-ENDPOINT --inspect=false
```

Stable endpoint availability and terms depend on your ngrok account and plan; this project does not assume a particular free-plan entitlement. The tunnel provider terminates public HTTPS. The final hop to Spring is HTTP on laptop loopback.

Keep both the backend and tunnel running while invited users need remote sync. Laptop sleep, tunnel termination, or connectivity loss makes the API unavailable. Cached users can continue locally. New users/devices cannot register or download data while the server is offline.

## 5. CORS and public frontend API configuration

The supplied backend default is:

```text
CORS_ORIGINS=http://localhost:4200,https://sarvesh1barve.github.io
```

An origin contains **no repository path**. Restart Spring after changing this variable. Do not set wildcard origins. Requests use an Authorization header and `credentials: omit`, so blocked third-party cookies do not prevent authentication.

The published GitHub Pages app uses the `MONEYMATE_API_URL` Actions variable automatically; change that variable and rerun the Pages workflow when the tunnel URL changes. There is no endpoint control in the app. For a local build:

```powershell
cd D:\MoneyMate\frontend
node scripts/set-api.mjs https://YOUR-ASSIGNED-ENDPOINT
npm.cmd run build:pages
```

This changes only public `frontend/public/config.json`. Keep temporary tunnel origins out of commits unless deliberately sharing them. The endpoint is public information, not a credential. The configurable application name is the `appName` property in the same file; update manifest names too if deliberately renaming the installed app.

## 6. GitHub Pages

The workflow uploads **only** `frontend/dist/frontend/browser`; no backend, database, test credentials, or local data is published. Angular hash routing works without a server-side fallback; URLs look like:

`https://sarvesh1barve.github.io/MoneyMate/#/trips`

In the repository’s **Settings → Pages**, choose **GitHub Actions** as the build source. Set repository **Actions variable** `MONEYMATE_API_URL` to the HTTPS ngrok origin. This is not a secret. Without this variable, the published app cannot connect or register users.

For a different sharing address, a domain or subdomain you control can point to GitHub Pages. Set that address as the Pages custom domain, enable HTTPS, set `MONEYMATE_BASE_HREF` to `/` if the site is served from the domain root, and redeploy. Update the laptop's `FRONTEND_URL` for password reset links and add the new **origin** to `CORS_ORIGINS`, then restart Spring. Existing passkeys are bound to the old site origin and must be registered again on the new address. A simple redirect or URL shortener can be used for sharing without changing the app's origin, but the browser will show the destination after opening it. A custom frontend address does not conceal the API URL: browsers must know where to send requests. Keep that endpoint public, and keep private data protected by authentication and server authorization.

Authentication attempts are limited in PostgreSQL across backend restarts; login errors avoid confirming whether an email exists. The API does not store readable passwords or bearer tokens, and sends private responses with `Cache-Control: no-store`. Backups still contain private financial data and password hashes, so protect them and the laptop with disk encryption and restricted access. No internet-facing app can guarantee that its URL or JavaScript is secret.

After reviewing and committing the implementation, push the feature branch:

```powershell
cd D:\MoneyMate
git push -u origin feat/self-hosted-multiuser
```

The first push made `feat/self-hosted-multiuser` the remote default branch; there is currently no `main` branch. The trip and sign-in improvements live on `feat/trip-invites-device-login`. Publish the site using **Frontend to GitHub Pages → Run workflow** on that feature branch. Continue using that manual workflow until a reviewed `main` branch is established. Once `main` exists, frontend changes pushed to it trigger deployment automatically. No history was rewritten. See [operations](docs/OPERATIONS.md) for CLI deployment commands and updating the tunnel origin.

Local production preview, including `/MoneyMate/`, manifest and service worker:

```powershell
cd D:\MoneyMate\frontend
npm.cmd run build:pages
node scripts/preview.mjs
```

Open `http://localhost:4200/MoneyMate/`. Installation is offered by supporting browsers after the shell is cached; service workers require localhost or HTTPS. On a shared device, sign out to clear financial caches. No local encryption is claimed.

## 7. Two-user walkthrough

1. With Spring, PostgreSQL, and (for remote users) ngrok running, open the frontend in two separate browser profiles.
2. Confirm the deployed API origin is configured through `MONEYMATE_API_URL`. Register Alice and Bob using different emails and passwords of at least 8 characters. Use unique passphrases of 12 or more characters when possible. No registration email is sent.
3. Alice adds a personal expense. Sync Bob: Alice’s personal entry must not appear.
4. Alice creates a group and adds Bob as a named participant. This alone grants no access.
5. Alice chooses **Invite someone**, shares the single-use link, and Bob opens it. After signing in or registering, Bob is added to that trip automatically. The owner can also create a link for a previously named participant when they want that person's earlier share linked to an account.
6. Alice adds ₹100 paid by Alice, split equally. Bob adds ₹40 paid by Bob, split equally. Sync both: Bob owes Alice ₹30.
   Bob can also add Grandmother by name without creating an account for her. She appears in equal splits by default. Removing her excludes her from new expenses while preserving earlier shares and balances; Bob or Alice can restore her.
7. Stop Spring, add a ₹20 expense as Alice locally, and observe **Server unavailable** with the draft visible. Restart Spring and Sync Now: it appears exactly once for both; Bob now owes ₹40.
8. Record a settlement as Pending, explicitly mark Paid, then confirm receipt as Alice. Only confirmation clears the balance.
9. Refresh: cached entries persist. Sign in again to synchronize because credentials are memory-only. Remove Bob’s membership as owner and sync Bob; that trip disappears and writes are denied.

## 8. Automated browser verification

The test-only launcher starts a disposable PostgreSQL cluster and Spring on a separate port, `localhost:8081`. It has no real financial data. It watches `.local/pause-api-8081` to let the browser test close/restart its Spring context while preserving its PostgreSQL database. Never use this launcher as your production backend.

Terminal A:

```powershell
cd D:\MoneyMate\backend
$env:MM_TEST_PORT='8081'
.\mvnw.cmd test-compile org.codehaus.mojo:exec-maven-plugin:3.5.0:java '-Dexec.mainClass=com.moneymate.BrowserTestServer' '-Dexec.classpathScope=test'
```

Terminal B, after `/api/health` responds:

```powershell
cd D:\MoneyMate\frontend
$env:MM_TEST_PORT='8081'
npm.cmd ci
npx.cmd playwright install chromium
npm.cmd run build:pages
npm.cmd run test:e2e
```

The test serves the real production build under `/MoneyMate/`, opens isolated browser contexts, and checks private data, invitations, shared expenses, settlement totals, real test-backend interruption/restart, refresh persistence, mobile layout and the offline service-worker shell. See [verification results](docs/VERIFICATION.md) for the precise result and remaining deployment checks.

## 9. Backup and restore

Use PostgreSQL’s matching-version `pg_dump`/`pg_restore` tools. Keep backups outside the source checkout, on an encrypted drive with restricted access. They contain all users’ private data and password hashes. A backup is not proven until restored into an isolated database and checked.

```powershell
New-Item -ItemType Directory -Force D:\MoneyMateBackups
pg_dump -h localhost -U moneymate -d moneymate -Fc -f D:\MoneyMateBackups\moneymate.dump -W
```

This takes a transactionally consistent custom-format backup while normal operations continue. Choose a fresh dated filename each time; the example filename would be overwritten on subsequent runs. Use `-W` to prompt; do not put passwords on command lines. Automate retention only after choosing a backup location and policy.

Restore into a **new** database, never over the live one as a first step:

```powershell
createdb -h localhost -U postgres -O moneymate moneymate_restore -W
pg_restore -h localhost -U moneymate -d moneymate_restore --no-owner --no-privileges --exit-on-error D:\MoneyMateBackups\moneymate.dump -W
psql -h localhost -U moneymate -d moneymate_restore -W
```

In `psql`, invalidate restored sessions and check counts before testing with a separate Spring instance:

```sql
DELETE FROM auth_session;
SELECT kind, count(*) FROM record GROUP BY kind;
SELECT count(*) FROM app_user;
SELECT count(*) FROM membership;
\q
```

Stop the live backend before switching its `DB_URL` to the recovered database. Keep the original database until recovery is validated. A database restore can move server versions backward; keep browser pending drafts, review conflicts, and do not indiscriminately clear outboxes. The personal JSON export is a convenience, not a full multi-user backup. Import is intentionally not exposed.

## Limitations and operational expectations

This is a small laptop-hosted application, with 30-second refresh rather than instant realtime. Email verification, recurring budgets, cross-currency conversions, and bank/payment integration are not implemented. Ticket uploads require an online connection. Save offline while connected to read PDF/image tickets inside the app during travel; saved copies are cleared on logout. Itinerary and note edits also work offline. Money supports one payer per expense; its stored payer-array model allows a later extension. Settlement suggestions reduce transfers but do not claim a globally minimal transfer count. Full snapshots and indefinitely retained tombstones/operation IDs favor safety for a small group over large-scale efficiency.

Sign-in automatically registers this browser when device storage is available. Each successful device proof renews access for 90 days. Sign out on shared devices. The browser stores a non-extractable private key in IndexedDB. Settings lets you revoke devices. A tunnel change can reuse the key with the same server. Older URL-specific keys migrate when opened on their original endpoint. Passkeys use the device's Face ID, Touch ID, fingerprint, PIN, or screen lock as available. The backend receives a signed assertion, never biometric data. Add a passkey in Settings soon after a password or passkey sign-in. iPhone passkey behavior has not been physically tested here.

GitHub Pages deployment, the persistent PostgreSQL 17.11 database, and the ngrok HTTPS health check were verified on this laptop. Remote two-device use and backup recovery remain separate operational checks; see the [verification report](docs/VERIFICATION.md). Background services do not restart automatically after Windows restarts.

## Shared trip funds and groups

In Participants, edit a person to add guests. Equal splits count the person plus their guests. Manual percentages, amounts and shares apply to the whole group. Existing splits keep their original weights.

Open **Trips → Expenses → Who owes what for this expense?** to check each coordinator’s total.
For equal splits, open **Individual shares** to see the coordinator and each numbered guest.
The recorded group total is divided into minor units, with spare units going to the coordinator
then guests in order. Only the coordinator settles the combined amount. Custom amounts,
percentages and shares describe the whole group. Earlier custom entries may lack a saved headcount.
In Expenses, open Trip fund. The owner can fill a per-person amount and adjust each group total before recording actual receipts. Each receipt syncs separately as a confirmed transfer to the fund. Choose Trip fund under Paid by for fund purchases. Review refunds and top-ups in Settlements. The owner can cancel a mistaken receipt. A negative cash balance represents a shortfall.


## Change a trip after collecting money

Open Expenses → Trip fund. The owner can save a rate per person and optional fixed group targets.
A coordinator plus four guests counts as five. At ₹100 each, that group has a ₹500 target.
If ₹300 was already collected, Fill for everyone suggests the remaining ₹200. Enter only new cash
actually received and choose the person holding it. A fixed target stays fixed until cleared.
Past receipts cannot tell us the original rate, so set a rate for trips created before this update.

Record a handover to move cash between holders. On an expense choose Trip fund and the holder
who paid. Handovers change custody only. A negative holder balance means a top-up or correction is needed.
The trip owner is the default holder for old fund payments without holder details.

Use Add person or Edit person in Participants to include someone in earlier expenses. Future only
is the default. Choose all or tick individual expenses and review the before/after totals.
Adjust exact amounts, percentages or shares explicitly. Confirmed payments still count.
Changes are queued together on the device and synchronized as individually versioned operations.
Check sync status for conflicts before settling.

Preview a PDF, PNG or JPEG directly from Ticket files. Save offline before travel to reopen it
without a connection. File details show the full uploaded name including its extension.


## Settle as a family

Go to **Trips → Settlements → Add family** as the trip owner. Choose two or more
active participants, name the family and select a coordinator. Guests (+1, +2 and
so on) already count in their participant’s share. Give each participant at most
one family per trip. Named participants can coordinate, with the owner recording
payment status on their behalf.

Review current and proposed payments before confirming. Family totals include
earlier unpaid expenses. If Asha is owed ₹800 and Ravi owes ₹500, their family
receives ₹300 through its coordinator. Expand a family to see its members.
Use **Edit families** to change the coordinator, move members or dissolve a family.
To move someone, deselect them from their old family first.

Check **Settlement history** for flagged Pending or Paid transfers. Reconcile money
already sent before cancelling or replacing a transfer. Confirmed payments remain
on the people who made and received them, including after a family is dissolved.
Only confirmed payments change balances. The trip fund is a separate account.
