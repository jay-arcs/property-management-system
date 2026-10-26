-- Run as postgres:  psql -U postgres -d property_mgmt -f database/migrations/002_financial_controls.sql
-- Financial change controls: recorded money cannot be edited or deleted, only reversed/voided.
-- Also adds a second demo accountant (assigned to property 1) so the first stays "unassigned" for access tests.

CREATE OR REPLACE FUNCTION protect_payments() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
     RAISE EXCEPTION 'Payments cannot be deleted; reverse them instead';
  END IF;
  IF OLD.reversed_at IS NOT NULL THEN
     RAISE EXCEPTION 'This payment is already reversed and can no longer change';
  END IF;
  IF (NEW.lease_id, NEW.amount, NEW.method, NEW.reference_no, NEW.paid_on, NEW.recorded_by, NEW.recorded_at)
     IS DISTINCT FROM
     (OLD.lease_id, OLD.amount, OLD.method, OLD.reference_no, OLD.paid_on, OLD.recorded_by, OLD.recorded_at) THEN
     RAISE EXCEPTION 'Recorded payments cannot be edited; reverse the payment and enter a new one';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_protect_payments ON payments;
CREATE TRIGGER trg_protect_payments BEFORE UPDATE OR DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION protect_payments();

CREATE OR REPLACE FUNCTION block_allocation_changes() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'Payment allocations are permanent; reverse the payment instead'; END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_alloc_immutable ON payment_allocations;
CREATE TRIGGER trg_alloc_immutable BEFORE UPDATE OR DELETE ON payment_allocations
  FOR EACH ROW EXECUTE FUNCTION block_allocation_changes();

CREATE OR REPLACE FUNCTION protect_rent_bills() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Bills cannot be deleted; void them instead'; END IF;
  IF OLD.voided_at IS NOT NULL THEN RAISE EXCEPTION 'Voided bills are closed'; END IF;
  IF EXISTS (SELECT 1 FROM payment_allocations WHERE rent_bill_id = OLD.rent_bill_id)
     AND ((NEW.amount, NEW.lease_id, NEW.period_start, NEW.period_end, NEW.due_date)
          IS DISTINCT FROM (OLD.amount, OLD.lease_id, OLD.period_start, OLD.period_end, OLD.due_date)
          OR NEW.voided_at IS NOT NULL) THEN
     RAISE EXCEPTION 'This bill has payments recorded against it and cannot be changed or voided';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_protect_rent_bills ON rent_bills;
CREATE TRIGGER trg_protect_rent_bills BEFORE UPDATE OR DELETE ON rent_bills
  FOR EACH ROW EXECUTE FUNCTION protect_rent_bills();

CREATE OR REPLACE FUNCTION protect_utility_bills() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Bills cannot be deleted; void them instead'; END IF;
  IF OLD.voided_at IS NOT NULL THEN RAISE EXCEPTION 'Voided bills are closed'; END IF;
  IF EXISTS (SELECT 1 FROM payment_allocations WHERE utility_bill_id = OLD.utility_bill_id)
     AND ((NEW.amount, NEW.lease_id, NEW.utility_type, NEW.period_start, NEW.period_end, NEW.due_date)
          IS DISTINCT FROM (OLD.amount, OLD.lease_id, OLD.utility_type, OLD.period_start, OLD.period_end, OLD.due_date)
          OR NEW.voided_at IS NOT NULL) THEN
     RAISE EXCEPTION 'This bill has payments recorded against it and cannot be changed or voided';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_protect_utility_bills ON utility_bills;
CREATE TRIGGER trg_protect_utility_bills BEFORE UPDATE OR DELETE ON utility_bills
  FOR EACH ROW EXECUTE FUNCTION protect_utility_bills();

-- Second demo accountant, assigned to property 1. Copies the first accountant's password hash,
-- so it uses the same demo password.
INSERT INTO users (email, password_hash, full_name, role_id, must_change_password)
SELECT 'accountant2@demo.test', password_hash, 'Aria Accountant', 7, TRUE
FROM users WHERE email = 'accountant@demo.test'
ON CONFLICT DO NOTHING;
INSERT INTO property_staff (user_id, property_id)
SELECT user_id, 1 FROM users WHERE email = 'accountant2@demo.test'
ON CONFLICT DO NOTHING;
