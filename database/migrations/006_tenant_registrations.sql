-- Phase 2: public tenant registration with administrator approval.
-- Run once as the database owner (postgres) against property_mgmt.

CREATE TABLE IF NOT EXISTS tenant_registrations (
    registration_id BIGSERIAL PRIMARY KEY,
    reference_no    VARCHAR(20)  NOT NULL UNIQUE,
    email           VARCHAR(255) NOT NULL,
    full_name       VARCHAR(150) NOT NULL,
    phone           VARCHAR(30)  NOT NULL,
    birth_date      DATE         NOT NULL CHECK (birth_date < CURRENT_DATE),
    address_prev    VARCHAR(255),
    emergency_contact_name  VARCHAR(150),
    emergency_contact_phone VARCHAR(30),
    status          VARCHAR(20)  NOT NULL DEFAULT 'Pending Approval'
                    CHECK (status IN ('Pending Approval','Needs Correction','Approved','Rejected')),
    reviewed_by     BIGINT REFERENCES users(user_id),
    reviewed_at     TIMESTAMPTZ,
    review_notes    TEXT,
    user_id         BIGINT REFERENCES users(user_id),      -- account created on approval
    submitted_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT chk_reg_reviewed CHECK (status = 'Pending Approval' OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)),
    CONSTRAINT chk_reg_approved CHECK ((status = 'Approved') = (user_id IS NOT NULL))
);

-- Duplicate prevention: only one open registration per email (a rejected one may be re-submitted as a new registration)
CREATE UNIQUE INDEX IF NOT EXISTS ux_reg_open_email ON tenant_registrations (lower(email))
    WHERE status IN ('Pending Approval','Needs Correction');
CREATE INDEX IF NOT EXISTS ix_reg_status ON tenant_registrations (status, submitted_at);

-- Registrations are never deleted; Approved and Rejected ones are final; identity fields never change.
CREATE OR REPLACE FUNCTION protect_registrations() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
     RAISE EXCEPTION 'Registrations cannot be deleted';
  END IF;
  IF OLD.status IN ('Approved','Rejected') THEN
     RAISE EXCEPTION 'A % registration is final and cannot be changed', OLD.status;
  END IF;
  IF (NEW.reference_no, NEW.email) IS DISTINCT FROM (OLD.reference_no, OLD.email) THEN
     RAISE EXCEPTION 'The reference number and email of a registration cannot be changed';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_protect_registrations ON tenant_registrations;
CREATE TRIGGER trg_protect_registrations BEFORE UPDATE OR DELETE ON tenant_registrations
  FOR EACH ROW EXECUTE FUNCTION protect_registrations();

GRANT SELECT, INSERT, UPDATE ON tenant_registrations TO pms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pms_app;
