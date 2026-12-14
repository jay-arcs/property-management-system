-- 016: security deposits as recorded money (BR-43). Run as postgres with -v ON_ERROR_STOP=1 --single-transaction,
-- on property_mgmt and on property_mgmt_test. Adds one table, its rules and one view; no existing table is changed.
--
-- Until now a lease only stated the deposit amount (leases.deposit); nothing recorded that the money was received
-- or returned. Each row here is one movement of a lease's deposit:
--   Received      money received from the tenant (cash in)
--   Refunded      money given back to the tenant (cash out)
--   Kept          part or all of the deposit kept, for example for damage or unpaid bills (reason required)
--   Carried over  the deposit moved to the approved renewal of the lease (no cash moves)
-- Rows are never edited or deleted: a mistake is reversed (with a reason) and entered again, like payments.

CREATE TABLE IF NOT EXISTS deposit_transactions (
    txn_id          BIGSERIAL PRIMARY KEY,
    lease_id        BIGINT NOT NULL REFERENCES leases(lease_id),
    kind            VARCHAR(15) NOT NULL CHECK (kind IN ('Received','Refunded','Kept','Carried over')),
    amount          NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    method          VARCHAR(20) CHECK (method IN ('Cash','Bank Transfer','Check','Other')),
    reference_no    VARCHAR(60),
    txn_date        DATE NOT NULL CHECK (txn_date <= CURRENT_DATE),
    reason          TEXT,
    to_lease_id     BIGINT REFERENCES leases(lease_id),
    recorded_by     BIGINT NOT NULL REFERENCES users(user_id),
    recorded_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    reversed_at     TIMESTAMPTZ,
    reversal_reason TEXT,
    CHECK ((reversed_at IS NULL) = (reversal_reason IS NULL)),
    -- money that changes hands has a method; Kept and Carried over move no cash
    CHECK ((kind IN ('Received','Refunded')) = (method IS NOT NULL)),
    CHECK (kind <> 'Kept' OR length(btrim(coalesce(reason, ''))) > 0),
    CHECK ((kind = 'Carried over') = (to_lease_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ix_deposit_txn_lease ON deposit_transactions (lease_id);
CREATE INDEX IF NOT EXISTS ix_deposit_txn_to    ON deposit_transactions (to_lease_id) WHERE to_lease_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_deposit_txn_date  ON deposit_transactions (txn_date);

-- Totals for one lease, counting only rows that are not reversed. "in" includes deposits carried over from
-- the lease this one renews; "out" is everything refunded, kept or carried over to a renewal.
CREATE OR REPLACE FUNCTION deposit_totals(p_lease BIGINT, OUT money_in NUMERIC, OUT money_out NUMERIC) AS $$
  SELECT
    COALESCE((SELECT SUM(amount) FROM deposit_transactions
              WHERE reversed_at IS NULL AND ((lease_id = p_lease AND kind = 'Received') OR to_lease_id = p_lease)), 0),
    COALESCE((SELECT SUM(amount) FROM deposit_transactions
              WHERE reversed_at IS NULL AND lease_id = p_lease AND kind IN ('Refunded','Kept','Carried over')), 0);
$$ LANGUAGE sql STABLE;

-- New rows: never more received than the lease's deposit, never more returned than is held.
CREATE OR REPLACE FUNCTION check_deposit_txn() RETURNS trigger AS $$
DECLARE l leases%ROWTYPE; tgt leases%ROWTYPE; t RECORD; tt RECORD;
BEGIN
  SELECT * INTO l FROM leases WHERE lease_id = NEW.lease_id FOR UPDATE;
  IF l.approved_at IS NULL THEN RAISE EXCEPTION 'Deposits can only be recorded for approved leases'; END IF;
  SELECT * INTO t FROM deposit_totals(NEW.lease_id);
  IF NEW.kind = 'Received' THEN
     IF t.money_in + NEW.amount > l.deposit THEN
        RAISE EXCEPTION 'This would receive more than the lease deposit of %', l.deposit;
     END IF;
  ELSE
     IF t.money_out + NEW.amount > t.money_in THEN
        RAISE EXCEPTION 'This is more than the deposit held (%)', t.money_in - t.money_out;
     END IF;
  END IF;
  IF NEW.kind = 'Carried over' THEN
     SELECT * INTO tgt FROM leases WHERE lease_id = NEW.to_lease_id FOR UPDATE;
     IF tgt.renewal_of IS DISTINCT FROM NEW.lease_id OR tgt.approved_at IS NULL THEN
        RAISE EXCEPTION 'A deposit can only be carried over to the approved renewal of the same lease';
     END IF;
     SELECT * INTO tt FROM deposit_totals(NEW.to_lease_id);
     IF tt.money_in + NEW.amount > tgt.deposit THEN
        RAISE EXCEPTION 'This would give the renewal more than its deposit of %', tgt.deposit;
     END IF;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_check_deposit_txn ON deposit_transactions;
CREATE TRIGGER trg_check_deposit_txn BEFORE INSERT ON deposit_transactions
  FOR EACH ROW EXECUTE FUNCTION check_deposit_txn();

-- Rows are permanent. The only change allowed is a reversal, and a reversal may not leave more
-- returned than received (reverse the refund first, then the receipt).
CREATE OR REPLACE FUNCTION protect_deposit_txn() RETURNS trigger AS $$
DECLARE t RECORD; tgt_lease BIGINT;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Deposit records cannot be deleted; reverse them instead'; END IF;
  IF OLD.reversed_at IS NOT NULL THEN RAISE EXCEPTION 'This deposit record is already reversed and can no longer change'; END IF;
  IF (NEW.lease_id, NEW.kind, NEW.amount, NEW.method, NEW.reference_no, NEW.txn_date, NEW.reason, NEW.to_lease_id, NEW.recorded_by, NEW.recorded_at)
     IS DISTINCT FROM
     (OLD.lease_id, OLD.kind, OLD.amount, OLD.method, OLD.reference_no, OLD.txn_date, OLD.reason, OLD.to_lease_id, OLD.recorded_by, OLD.recorded_at) THEN
     RAISE EXCEPTION 'Deposit records cannot be edited; reverse the record and enter a new one';
  END IF;
  IF NEW.reversed_at IS NOT NULL THEN
     -- money coming in to a lease goes away: that lease must not then have returned more than it holds
     tgt_lease := CASE WHEN OLD.kind = 'Received' THEN OLD.lease_id WHEN OLD.kind = 'Carried over' THEN OLD.to_lease_id END;
     IF tgt_lease IS NOT NULL THEN
        PERFORM 1 FROM leases WHERE lease_id = tgt_lease FOR UPDATE;
        SELECT * INTO t FROM deposit_totals(tgt_lease);
        IF t.money_out > t.money_in - OLD.amount THEN
           RAISE EXCEPTION 'Part of this deposit was already refunded, kept or carried over; reverse that record first';
        END IF;
     END IF;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_protect_deposit_txn ON deposit_transactions;
CREATE TRIGGER trg_protect_deposit_txn BEFORE UPDATE OR DELETE ON deposit_transactions
  FOR EACH ROW EXECUTE FUNCTION protect_deposit_txn();

-- One line per approved lease: what the deposit should be, and what happened to it.
CREATE OR REPLACE VIEW v_deposit_balances AS
SELECT x.lease_id, x.required, x.received, x.carried_in, x.refunded, x.kept, x.carried_out,
       x.received + x.carried_in - x.refunded - x.kept - x.carried_out AS held,
       GREATEST(x.required - x.received - x.carried_in, 0)              AS due,
       CASE
         WHEN x.received + x.carried_in = 0 AND x.required = 0 THEN 'No deposit'
         WHEN x.received + x.carried_in = 0 THEN 'Not received'
         WHEN x.received + x.carried_in - x.refunded - x.kept - x.carried_out = 0 THEN 'Settled'
         WHEN x.received + x.carried_in < x.required THEN 'Partially received'
         WHEN x.refunded + x.kept + x.carried_out > 0 THEN 'Partly returned'
         ELSE 'Held'
       END AS status
FROM (
  SELECT l.lease_id, l.deposit AS required,
         COALESCE(SUM(d.amount) FILTER (WHERE d.lease_id = l.lease_id AND d.kind = 'Received'), 0)     AS received,
         COALESCE(SUM(d.amount) FILTER (WHERE d.to_lease_id = l.lease_id), 0)                          AS carried_in,
         COALESCE(SUM(d.amount) FILTER (WHERE d.lease_id = l.lease_id AND d.kind = 'Refunded'), 0)     AS refunded,
         COALESCE(SUM(d.amount) FILTER (WHERE d.lease_id = l.lease_id AND d.kind = 'Kept'), 0)         AS kept,
         COALESCE(SUM(d.amount) FILTER (WHERE d.lease_id = l.lease_id AND d.kind = 'Carried over'), 0) AS carried_out
  FROM leases l
  LEFT JOIN deposit_transactions d ON d.reversed_at IS NULL AND (d.lease_id = l.lease_id OR d.to_lease_id = l.lease_id)
  WHERE l.approved_at IS NOT NULL
  GROUP BY l.lease_id
) x;

-- The app may read, add and reverse (UPDATE is limited by the trigger above); it can never delete.
GRANT SELECT, INSERT, UPDATE ON deposit_transactions TO pms_app;
GRANT SELECT ON v_deposit_balances TO pms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pms_app;
