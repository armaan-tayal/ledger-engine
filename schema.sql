CREATE TABLE IF NOT EXISTS accounts (id text PRIMARY KEY);
INSERT INTO accounts VALUES ('@funding') ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS journal (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_key text UNIQUE NOT NULL,
  debit text NOT NULL REFERENCES accounts,
  credit text NOT NULL REFERENCES accounts,
  paise bigint NOT NULL CHECK (paise > 0),
  posted_at timestamptz NOT NULL DEFAULT now(),
  CHECK (debit <> credit)
);
CREATE INDEX IF NOT EXISTS by_debit ON journal(debit);
CREATE INDEX IF NOT EXISTS by_credit ON journal(credit);
ALTER TABLE journal ADD COLUMN IF NOT EXISTS original_id uuid REFERENCES journal(id) CHECK(original_id<>id);
ALTER TABLE journal ADD COLUMN IF NOT EXISTS reversal boolean NOT NULL DEFAULT false CHECK(NOT reversal OR original_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS returns_by_parent ON journal(original_id) WHERE original_id IS NOT NULL;

CREATE OR REPLACE VIEW transfer_status AS
SELECT j.id, j.debit AS "senderId", j.credit AS "receiverId", j.paise AS "amountPaise",
  j.posted_at AS "postedAt", coalesce(sum(r.paise),0) AS "returnedPaise",
  j.paise-coalesce(sum(r.paise),0) AS "refundablePaise",
  CASE WHEN bool_or(r.reversal) THEN 'REVERSED'
       WHEN sum(r.paise)=j.paise THEN 'REFUNDED'
       WHEN count(r.id)>0 THEN 'PARTIALLY_REFUNDED'
       ELSE 'POSTED' END AS status,
  coalesce(jsonb_agg(jsonb_build_object('id',r.id,'reversal',r.reversal,'paise',r.paise::text,
    'postedAt',r.posted_at) ORDER BY r.posted_at,r.id) FILTER(WHERE r.id IS NOT NULL),'[]') AS adjustments
FROM journal j LEFT JOIN journal r ON r.original_id=j.id
WHERE j.original_id IS NULL AND j.debit NOT LIKE '@%' AND j.credit NOT LIKE '@%' GROUP BY j.id;

CREATE OR REPLACE FUNCTION immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Journal is append-only';
END $$;
CREATE OR REPLACE TRIGGER protect_history BEFORE UPDATE OR DELETE OR TRUNCATE
ON journal FOR EACH STATEMENT EXECUTE FUNCTION immutable();

CREATE TABLE IF NOT EXISTS posting_audit (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  journal_id uuid NOT NULL UNIQUE REFERENCES journal(id),
  actor text NOT NULL,
  event text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE OR REPLACE TRIGGER protect_audit BEFORE UPDATE OR DELETE OR TRUNCATE
ON posting_audit FOR EACH STATEMENT EXECUTE FUNCTION immutable();
CREATE OR REPLACE FUNCTION record_posting() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO posting_audit(journal_id, actor, event)
  VALUES (NEW.id, coalesce(nullif(current_setting('ledger.actor', true),''),'demo'),
    CASE WHEN NEW.debit='@funding' THEN 'FUNDED'
         WHEN NEW.credit='@pending' THEN 'PAYOUT_RESERVED'
         WHEN NEW.credit='@external' THEN 'PAYOUT_SETTLED'
         WHEN NEW.debit='@pending' THEN 'PAYOUT_RETURNED'
         WHEN NEW.reversal THEN 'REVERSED'
         WHEN NEW.original_id IS NOT NULL THEN 'REFUND_POSTED'
         ELSE 'TRANSFER_POSTED' END);
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER audit_posting AFTER INSERT ON journal
FOR EACH ROW EXECUTE FUNCTION record_posting();
INSERT INTO posting_audit(journal_id,actor,event)
SELECT j.id,'unknown','LEGACY_IMPORT' FROM journal j
WHERE NOT EXISTS (SELECT 1 FROM posting_audit a WHERE a.journal_id=j.id)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS operator_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor text NOT NULL, action text NOT NULL, subject text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE OR REPLACE TRIGGER protect_operator_events BEFORE UPDATE OR DELETE OR TRUNCATE
ON operator_events FOR EACH STATEMENT EXECUTE FUNCTION immutable();
CREATE OR REPLACE FUNCTION record_open() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> '@funding' THEN
    INSERT INTO operator_events(actor,action,subject)
    VALUES(coalesce(nullif(current_setting('ledger.actor',true),''),'system'),'OPENED',NEW.id);
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER account_opened AFTER INSERT ON accounts
FOR EACH ROW EXECUTE FUNCTION record_open();

INSERT INTO accounts VALUES ('@pending'),('@external') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS payouts(
 id uuid PRIMARY KEY REFERENCES journal(id),
 destination text NOT NULL,
 scenario text NOT NULL CHECK(scenario IN ('success','failure','missing','mismatch','lost')),
 state text NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','SETTLED','FAILED')),
 final_entry uuid UNIQUE REFERENCES journal(id),
 CHECK ((state='PENDING')=(final_entry IS NULL))
);
CREATE TABLE IF NOT EXISTS payout_outbox(
 id uuid PRIMARY KEY REFERENCES payouts, sent_at timestamptz
);
CREATE TABLE IF NOT EXISTS provider_report(
 id uuid PRIMARY KEY, paise bigint NOT NULL, state text NOT NULL
);
CREATE TABLE IF NOT EXISTS provider_events(
 event_id uuid PRIMARY KEY, payout_id uuid NOT NULL REFERENCES payouts,
 state text NOT NULL, received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS reconciliations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ran_at timestamptz DEFAULT now(),
 daily_date date UNIQUE, checked integer NOT NULL, discrepancies jsonb NOT NULL
);
CREATE OR REPLACE VIEW payout_summary AS
SELECT p.*, j.debit AS wallet, j.paise, j.posted_at
FROM payouts p JOIN journal j ON p.id=j.id;

CREATE TABLE IF NOT EXISTS assessments(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_key text NOT NULL UNIQUE,
 sender text NOT NULL REFERENCES accounts, receiver text NOT NULL REFERENCES accounts,
 paise bigint NOT NULL CHECK(paise>0), assessment jsonb NOT NULL,
 state text NOT NULL CHECK(state IN ('REVIEW','POSTED','REJECTED')),
 posting uuid UNIQUE REFERENCES journal, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reviewer text, decision_at timestamptz, CHECK((state='POSTED')=(posting IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS assessment_queue ON assessments(state,created_at);
CREATE INDEX IF NOT EXISTS recent_sends ON journal(debit,posted_at);

CREATE OR REPLACE VIEW entries AS
  SELECT id, debit AS account, 'debit' AS side, paise, -paise AS delta FROM journal
  UNION ALL
  SELECT id, credit, 'credit', paise, paise FROM journal;
CREATE OR REPLACE VIEW balances AS
  SELECT a.id, coalesce(sum(e.delta), 0)::text AS "balancePaise"
  FROM accounts a LEFT JOIN entries e ON e.account=a.id GROUP BY a.id;
