# Ledger Engine v1.0 | Demo and interview guide

A local INR payment simulator for demonstrating ledger correctness, safe retries, provider reconciliation and human review. All money and provider activity are synthetic. The console uses a live PostgreSQL database, not hard-coded dashboard totals.

## Start on macOS

1. Install Node.js 22 and Docker Desktop. Start Docker Desktop. Extract the ZIP, open Terminal in the folder containing package.json, and run:

```sh
npm ci
docker compose up -d --wait
npm run migrate
npm run build
npm test
npm start
```

2. Keep that terminal running. Copy the entire **pbcopy** command printed on startup and run it in a second terminal on the same Mac. It copies the temporary admin demo token to the clipboard. Never send the token to another person.
3. Open [the local console](http://127.0.0.1:3000), paste the token and select **Open console**. Clear your clipboard when done. Sign out by reloading the page. Restarting the server rotates all role tokens.
4. To stop, press Ctrl+C and run `docker compose down`. The named volume retains the ledger. If port 55432 is already occupied, use a separate local PostgreSQL 17 database via DATABASE_URL instead of Compose. The tests need schema creation rights.

## Five-minute placement demo

Start on a fresh database. Use account names that you have not already used. The amounts in the browser are rupees, while the API accepts integer paise.

1. **Accounts:** Create alice and bob, each with ₹1,00,000. The opening balance is itself a journal posting against the simulator funding account.
2. **Failure lab:** Select alice → bob and ₹100. Run the retry test. One discarded receipt plus 100 retries should show one ID and Alice at ₹99,900. The integration suite also disconnects an HTTP client after commit.
3. **Ledger:** Click the transfer reference to inspect both entries. Refund ₹25. Alice now has ₹99,925. The original remains visible as partially refunded with ₹75 still refundable. A full reversal is only available on untouched transfers.
4. **Risk review:** Send ₹78,000 from alice to bob with New device selected. No posting happens yet. Show the explanatory factors in Risk review. Approve, then verify Alice has ₹21,925. Approval rechecks funds and the review decision is audited. Try Reject on a second flagged transfer from bob.
5. **Payouts:** Send ₹100 from alice to vendor using mismatch. Click Process queue now or wait five seconds and refresh. Under Reconciliation run the comparison. Internal ₹100 versus provider ₹100.01 creates an exception; neither balance is silently corrected. The lost scenario leaves a reservation pending for investigation.
6. **Audit trail:** Point out the actor and linked identifiers. To show a permission boundary, sign out and enter the auditor token from the same folder. The auditor can inspect and reconcile but cannot send money.

## Architecture

```text
React console -> NestJS roles and validation -> PostgreSQL transaction
                                               | journal -> entries -> balances
                                               | assessments -> reviewer decision
                                               | reservations -> durable outbox
Local worker -> provider report -> signed event -> settlement / return
UTC job or auditor -> reconciliation snapshot -> discrepancies
```

- **Ledger:** A posting encodes one positive BIGINT amount, one debit and one different credit. SQL views expose the two entries and current totals. There is no mutable balance cache. The model does not support multi-leg split journals.
- **Retries:** A scoped advisory lock serializes identical requests; the unique key and journal row survive restarts. For a reviewed transfer, the assessment holds the key before a posting exists. A replay returns current state, not a second debit. Retry safety assumes the client keeps the same key and role.
- **Concurrency:** Lock wallets in sorted ID order and read funds in a separate READ COMMITTED statement. Refunds first lock the original, then calculate cumulative returns. Database triggers append audit records in the same transaction.
- **Provider:** A reservation moves funds to @pending. The worker writes an independent report and verifies a signed message. Only a pending payout can settle to @external or return to the sender. Event IDs suppress duplicates. A PostgreSQL outbox avoids a separate message broker; delivery can repeat, while financial effects are guarded by transactions.
- **Risk:** A seeded eight-neighbour distance detector uses log amount, simulated device novelty and recent payment velocity. The reference set has 512 samples and the calibration set 256. Amount ≥₹50,000 adds 65 points, new device 30, velocity ≥5 adds 25, and a model outlier adds 25. A deterministic gate holds scores ≥60. Explanations identify triggered factors. Set LEDGER_DISABLE_ML=1 before starting to demonstrate rule-only operation.
- **Review:** A queued request does not reserve funds. A reviewer locks the case and rechecks available funds at approval. A rejected request cannot be approved later. The demo admin can exercise all roles; this is not a production dual-authorization policy.

## Reproduce verification

Run after build with PostgreSQL available:

```sh
npm test
npx playwright install chromium
npm run e2e
npm run evaluate
npm run benchmark
```

The integration suite covers 14 scenarios including concurrency, rollback, duplicate and late callbacks, refund caps, RBAC and a dropped HTTP connection. The browser test uses a disposable schema, starts the actual application on loopback, drives Chromium through the demo, and checks the layout at 390 px. The benchmark creates eight independent wallet pairs and sends 50 sequential transfers per pair concurrently. All tests isolate and drop their own schemas. CI configuration is included, not an assertion of a hosted CI run.

One local Node 22 / PostgreSQL 17 run: **400 successful transfers, p50 27.11 ms, p95 49.51 ms, p99 76.35 ms, 270 transfers/second**. Loopback, synthetic data, no production network or load balancer. Results vary. These are measurements, not a capacity guarantee.

Standalone anomaly detection on 2,000 seeded synthetic examples: 120 true positives, 41 false positives, 80 misses, 1,759 true negatives. Precision 74.5%, recall 60%, false positive rate 2.28%. This is not evidence of performance on bank data. The synthetic distributions intentionally overlap. No external AI service is required.

## Interview questions

- **Why not just update two balances?** Posting a single paired record preserves the financial history. A balance can be rebuilt from recorded entries and compared with a separate provider report.
- **What happens if the worker crashes after payout?** The provider record persists independently, a retry reuses the event ID, and terminal state prevents a second posting. If confirmation never arrives, reconciliation flags the state mismatch.
- **Why not promise exactly-once delivery?** The request or callback can arrive more than once. The system protects the financial effect, not packet delivery.
- **What would you change for production?** Add individual authenticated identities, tenant isolation, stricter database roles, protected signing keys, provider-specific webhook verification and recovery, queue backoff, monitored backups and independently retained audit logs. Validate the model on representative labelled observations before using real data.

## Resume wording

Built a TypeScript, React and PostgreSQL payment simulator with double-entry postings, retry-safe transfers, signed provider events and explainable anomaly review. Verified a single posting under 100 concurrent duplicate requests and tested competing refunds, lost responses and reconciliation discrepancies.

## Scope and deployment

Keep the server bound to loopback. Docker Compose runs PostgreSQL only; Node serves the UI and API. A local deployment needs Node 22, PostgreSQL 17, the release folder and the commands above. Do not expose the demo role files, shared development database credentials or simulator controls to the internet. The worker runs only while the Node process is running. Provider events run in-process with an ephemeral signing key; this is not a bank integration. Tables show bounded recent records. There is no external hosting, real payment processing or guaranteed production fraud detection.
