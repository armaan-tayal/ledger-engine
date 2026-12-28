# Ledger Engine | 1.1.0

[Try the interactive sandbox](https://ledger-engine-demo.pplx.app) · [Read-only snapshot](https://armaan-tayal.github.io/ledger-engine/) · [Verification runs](https://github.com/armaan-tayal/ledger-engine/actions/workflows/verify.yml) · [Local walkthrough](Demo-and-Interview-Guide.md)

An INR payments simulator that records double-entry transfers, handles duplicate requests, routes unusual payments for review and reconciles simulated payouts. The same React interface supports an authenticated local lab, an isolated interactive sandbox and a read-only portfolio build.

**Try it in one minute:** Choose New transfer, send the default ₹100, then open the newest posting to inspect the debit and credit. Open Risk review to decide a seeded case. Reload to start over with fresh simulated funds.

## Architecture

```mermaid
flowchart LR
  UI[React workspace] --> API[NestJS API]
  API --> Risk[Rules + kNN]
  Risk -->|Flagged| Review[Human review]
  Review -->|Approved| Journal
  Risk -->|Accepted| Journal[PostgreSQL journal]
  API --> Outbox[Payout outbox]
  Outbox --> Worker[Provider simulator]
  Worker --> Journal
  Worker --> Reports[Reconciliation]
  Journal --> Reports
```

## Recruiter demo

There are two separate builds. GitHub Pages is read-only. The interactive deployment runs the NestJS API and PostgreSQL via PGlite in server memory. Every page load starts a new 30-minute session with six fictional wallets in its own schema. The session identifier lives only in the tab. No real payments, login, or external payment provider are involved. Use fictional account names only.

Run `npm run recruiter:build`, then `npm run recruiter:test` to exercise two isolated sessions, including concurrent retries, a refund, approvals and payout reconciliation. The hosted build serves `dist/recruiter/` with the host's API proxy replacing the port marker; run the compiled API with `npm run recruiter:start` on port 5055. Do not publish the local admin server. The interactive build is temporary demo infrastructure, not durable storage. A single server serializes database transactions; active sessions, new sessions and requests are capped.

### Read-only build

The portfolio build creates an isolated PostgreSQL schema, seeds fictional wallets through the local API, exercises 100 retries, exports only synthetic results and removes the schema. The published files need no database, identity provider or running server. The failure lab shows the recorded retry result rather than accepting payments.

With the local dependencies and test database below running, use:

```sh
npm run portfolio
npm run portfolio:test
```

Serve **only** the generated `portfolio/` folder on a static host. Do not deploy the repository root, development API, database or write-enabled private preview. Rebuild to refresh the snapshot. The regular `npm run build` remains the authenticated local application.

Start with **Demo-and-Interview-Guide.md** for macOS instructions, a browser walkthrough, benchmark interpretation and interview questions. After npm start, visit http://127.0.0.1:3000 and use the temporary local role token. The printed pbcopy command copies the admin role on macOS. Use npm run e2e after installing Chromium with npx playwright install chromium. Use npm run benchmark and npm run evaluate for separate performance and synthetic anomaly reports.

The public GitHub Pages site serves only the static snapshot from the separate `gh-pages` branch. The write-enabled NestJS simulator and PostgreSQL 17 database are local only. Do not expose them to the internet. No real money or external provider is involved.

## Provider and risk lab

POST /api/v1/payouts as operator with an Idempotency-Key and {"wallet":"alice","destination":"shop","amountPaise":10000,"scenario":"success"}. Choose success, failure, lost, missing or mismatch. A reservation and outbox row commit together. The five-second local worker writes a separate simulated provider report, then signs and processes a callback with an ephemeral HMAC key. Duplicate jobs are safe to replay. Lost confirmations leave funds pending; missing reports and one-paisa discrepancies are deliberate. Inspect GET /payouts and run POST /reconciliation as auditor. Daily runs use UTC while the server is active. Reports never post corrections.

GET /risk lists transfer assessments. At 60 points, no journal entry is created until a reviewer submits POST /risk/:id/decision with {"decision":"approve"} or {"decision":"reject"}. Approval checks funds again. New-device status is simulated. Set LEDGER_DISABLE_ML=1 for rules only.

Run npm exec -- tsx src/risk.ts to reproduce the standalone anomaly evaluation. An 8-nearest-neighbour distance model uses 512 synthetic reference observations, 256 for calibration and 2,000 independent seeded test observations. Result: 120 true positives, 41 false positives, 80 misses and 1,759 true negatives. Precision 74.5%, recall 60%, false positive rate 2.28%. This measures synthetic anomalies, not real fraud or combined policy accuracy.

## Run locally

Install Node.js 22 with npm and Docker Compose v2. From the extracted directory:

```sh
npm ci
docker compose up -d --wait
npm run migrate
npm run build
npm test
npm start
```

The API listens on 127.0.0.1:3000. The Compose database uses loopback port 55432. Alternatively set DATABASE_URL to a dedicated local PostgreSQL database with permission to create schemas. The tests start a separate HTTP server on a random port, create an isolated schema and drop it after the run. Stop the API with Ctrl+C and run `docker compose down` to stop the database without deleting the volume.

## Local roles

On startup the server creates a private temporary directory and prints its path. Set ROLE_DIR in your second terminal to that path. Each file contains a short-lived local bearer token, regenerated on restart. Never share or check in those files. This models one identity per role, not production user management. Anyone with access to the server OS account can assume all roles.

- operator: open demo wallets, post transfers and refunds.
- reviewer: reverse payments, decide review cases and read reconciliation reports.
- auditor: read the latest 200 events at GET /api/v1/audit and run reconciliation.
- admin: all annotated actions. Every role can inspect balances, transfers and GET /api/v1/me.

## Two-minute interview demo

Run this in another Bash terminal with the API running. Amounts are integer paise. The first transfer response is deliberately ignored, as if the client lost it after commit.

```sh
ROLE_DIR='/replace/with/printed/directory'
api() { curl -H "Authorization: Bearer $(cat "$ROLE_DIR/operator")" "$@"; }
base=http://127.0.0.1:3000/api/v1
api -fsS -X PUT "$base/accounts/alice" --json '{"openingPaise":1000000}'
api -fsS -X PUT "$base/accounts/bob" --json '{"openingPaise":0}'
pay() {
  api -fsS "$base/transfers" -H 'Idempotency-Key: demo01' \
    --json '{"senderId":"alice","receiverId":"bob","amountPaise":200000,"currency":"INR"}'
}
pay >/dev/null
pay
pay
api -fsS "$base/accounts/alice"
api -fsS "$base/accounts/bob"
```

On a fresh database, both visible receipts have the same ID. Alice has 800000 paise and Bob has 200000. Inspect the two entries with `GET /api/v1/transfers/:id` using that UUID. Change the amount without changing the key to see HTTP 409. A new key requests a new transfer.

## Why this works

- **One record, two sides.** A journal row has two distinct account references and one positive BIGINT amount. The entries view projects both sides. Wallet liabilities increase on credit. Demo funding uses a dedicated offset account. Balances are derived, not separately updated. This minimal representation deliberately excludes split postings.
- **Retries.** A transaction-scoped advisory lock serializes matching keys. A unique journal key is the durable receipt. Identical requests return the same ID even after funds have been spent; payload changes conflict. Failed attempts do not reserve keys. Keys are scoped by role. The operator retains the original demo namespace for upgrade-safe retries.
- **Concurrency.** Lock both accounts in sorted order, then read the balance in a fresh READ COMMITTED statement. Reject insufficient funds with 422. Every spending path must follow that protocol. Only database operations run inside the transaction.
- **Audit limits.** Triggers reject update, delete and truncate, not privileged schema changes. Direct SQL inserts bypass API spending rules. Production would require restricted database roles, authorized posting routines and independent audit controls.

## Evidence from the local integration run

| Scenario | Observed result |
|---|---|
| Repeat account creation | No second funding; conflicting amount rejected |
| 100 concurrent requests with one key | One ID, one debit/credit pair |
| 20 distinct ₹100 requests against ₹1,000 | 10 posted, 10 rejected, ₹0 remaining |
| Invalid amount, missing key, self-transfer, unknown receiver | Rejected |
| Exception between insert and commit | No posted change |
| Mutation attempts and balance check | All three mutations blocked; all 12 journals balanced |

Run `npm test` to reproduce. These are correctness tests, not throughput or production reliability claims.

## Refunds and reversals

Use the original transfer UUID in place of :id. Each POST needs a new Idempotency-Key per intended operation. Reuse it with the same payload for retries.

- GET /api/v1/transfers/:id/status returns POSTED, PARTIALLY_REFUNDED, REFUNDED or REVERSED, plus adjustment history and remaining refundable paise.
- POST /api/v1/transfers/:id/refunds accepts {"amountPaise":50000} for a ₹500 return.
- POST /api/v1/transfers/:id/reversal accepts {} and returns the entire payment only if no prior adjustment exists.

Refunds lock the original before checking totals and then lock wallets in the same order as sends. A cap violation returns 409 and insufficient recipient funds returns 422. State is derived from immutable linked postings, not stored on the original. The API enforces caps, not direct SQL. A PostgreSQL trigger writes one posting_audit row within the posting transaction. Existing records are marked LEGACY_IMPORT; new HTTP postings carry the authenticated role via transaction-local database context. Audit sequence numbers may have gaps on rollback.
