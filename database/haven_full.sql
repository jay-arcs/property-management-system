DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public') THEN
    RAISE EXCEPTION 'haven_full.sql must run on an empty database; % already has tables. Nothing was changed.', current_database();
  END IF;
END $$;

-- ===== schema.sql =====

CREATE EXTENSION IF NOT EXISTS btree_gist;   -- needed for lease-overlap exclusion

-- ---------- Reference: roles ----------
CREATE TABLE roles (
    role_id     SMALLINT PRIMARY KEY,
    name        VARCHAR(30) NOT NULL UNIQUE,
    description TEXT
);
INSERT INTO roles (role_id, name, description) VALUES
 (1,'Administrator','Manages accounts, roles, configuration, audit logs'),
 (2,'Property Owner','Views owned properties and permitted performance summaries'),
 (3,'Property Manager','Manages assigned properties, units, tenants, leases'),
 (4,'Tenant','Accesses own profile, lease, bills, notices, requests'),
 (5,'Maintenance Staff','Works only on assigned maintenance requests'),
 (6,'Leasing Officer','Processes applications and prepares leases'),
 (7,'Accountant','Manages bills, payments, utilities, financial reports');

-- ---------- Users and sessions ----------
CREATE TABLE users (
    user_id             BIGSERIAL PRIMARY KEY,
    email               VARCHAR(255) NOT NULL,
    password_hash       TEXT NOT NULL,                 -- bcrypt hash only
    full_name           VARCHAR(150) NOT NULL,
    phone               VARCHAR(30),
    role_id             SMALLINT NOT NULL REFERENCES roles(role_id),
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    failed_login_count  INTEGER NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
    locked_until        TIMESTAMPTZ,
    must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
    password_changed_at TIMESTAMPTZ,
    created_by          BIGINT REFERENCES users(user_id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_users_email ON users (lower(email));
CREATE INDEX ix_users_role ON users (role_id);

-- Table used by connect-pg-simple (server-side sessions)
CREATE TABLE session (
    sid    VARCHAR NOT NULL PRIMARY KEY,
    sess   JSON NOT NULL,
    expire TIMESTAMP(6) NOT NULL
);
CREATE INDEX ix_session_expire ON session (expire);

-- ---------- Properties, buildings, units ----------
CREATE TABLE properties (
    property_id    BIGSERIAL PRIMARY KEY,
    name           VARCHAR(150) NOT NULL,
    address_line   VARCHAR(255) NOT NULL,
    city           VARCHAR(100) NOT NULL,
    property_type  VARCHAR(20) NOT NULL
                   CHECK (property_type IN ('Apartment','Condominium','Commercial','Mixed-Use')),
    description    TEXT,
    owner_user_id  BIGINT REFERENCES users(user_id),   -- Property Owner account
    archived_at    TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (name, address_line)
);
CREATE INDEX ix_properties_owner ON properties (owner_user_id);

CREATE TABLE property_staff (
    user_id     BIGINT NOT NULL REFERENCES users(user_id),
    property_id BIGINT NOT NULL REFERENCES properties(property_id),
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, property_id)
);

CREATE TABLE buildings (
    building_id BIGSERIAL PRIMARY KEY,
    property_id BIGINT NOT NULL REFERENCES properties(property_id),
    name        VARCHAR(100) NOT NULL,
    floors      SMALLINT CHECK (floors IS NULL OR floors > 0),
    archived_at TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (property_id, name)
);

CREATE TABLE units (
    unit_id      BIGSERIAL PRIMARY KEY,
    building_id  BIGINT NOT NULL REFERENCES buildings(building_id),
    unit_number  VARCHAR(20) NOT NULL,
    unit_type    VARCHAR(20) NOT NULL
                 CHECK (unit_type IN ('Studio','1BR','2BR','3BR','Commercial','Other')),
    floor_area_sqm NUMERIC(8,2) CHECK (floor_area_sqm IS NULL OR floor_area_sqm > 0),
    rental_rate  NUMERIC(12,2) NOT NULL CHECK (rental_rate >= 0),
    manual_status VARCHAR(20) NOT NULL DEFAULT 'Available'
                 CHECK (manual_status IN ('Available','Reserved','Under Maintenance')),
    archived_at  TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (building_id, unit_number)
);

-- ---------- Tenants and applications ----------
CREATE TABLE tenants (
    tenant_id   BIGSERIAL PRIMARY KEY,
    user_id     BIGINT NOT NULL UNIQUE REFERENCES users(user_id),
    birth_date  DATE CHECK (birth_date IS NULL OR birth_date < CURRENT_DATE),
    address_prev VARCHAR(255),
    emergency_contact_name  VARCHAR(150),
    emergency_contact_phone VARCHAR(30),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE rental_applications (
    application_id    BIGSERIAL PRIMARY KEY,
    applicant_user_id BIGINT NOT NULL REFERENCES users(user_id),
    unit_id           BIGINT NOT NULL REFERENCES units(unit_id),
    desired_start_date DATE NOT NULL,
    occupants         SMALLINT NOT NULL DEFAULT 1 CHECK (occupants > 0),
    remarks           TEXT,
    status            VARCHAR(20) NOT NULL DEFAULT 'Pending'
                      CHECK (status IN ('Pending','Under Review','Approved','Rejected','Withdrawn')),
    decided_by        BIGINT REFERENCES users(user_id),
    decided_at        TIMESTAMPTZ,
    decision_notes    TEXT,
    submitted_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((status IN ('Approved','Rejected')) = (decided_by IS NOT NULL AND decided_at IS NOT NULL))
);
CREATE INDEX ix_app_unit   ON rental_applications (unit_id);
CREATE INDEX ix_app_status ON rental_applications (status);

-- ---------- Leases ----------
CREATE TABLE leases (
    lease_id        BIGSERIAL PRIMARY KEY,
    tenant_id       BIGINT NOT NULL REFERENCES tenants(tenant_id),
    unit_id         BIGINT NOT NULL REFERENCES units(unit_id),
    application_id  BIGINT REFERENCES rental_applications(application_id),
    start_date      DATE NOT NULL,
    end_date        DATE NOT NULL,
    monthly_rent    NUMERIC(12,2) NOT NULL CHECK (monthly_rent >= 0),
    deposit         NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (deposit >= 0),
    rent_due_day    SMALLINT NOT NULL DEFAULT 5 CHECK (rent_due_day BETWEEN 1 AND 28),
    status          VARCHAR(20) NOT NULL DEFAULT 'Draft'
                    CHECK (status IN ('Draft','Pending Approval','Active','Expired','Terminated')),
    prepared_by     BIGINT NOT NULL REFERENCES users(user_id),
    approved_by     BIGINT REFERENCES users(user_id),
    approved_at     TIMESTAMPTZ,
    terminated_at   TIMESTAMPTZ,
    termination_reason TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (end_date > start_date),
    CHECK ((status IN ('Active','Expired','Terminated')) = (approved_at IS NOT NULL)
           OR status = 'Terminated'),
    CHECK (approved_by IS NULL OR approved_by <> prepared_by),      
    CONSTRAINT no_overlapping_active_leases
      EXCLUDE USING gist (unit_id WITH =, daterange(start_date, end_date, '[]') WITH &&)
      WHERE (status = 'Active')
);
CREATE INDEX ix_leases_tenant ON leases (tenant_id);
CREATE INDEX ix_leases_unit   ON leases (unit_id);
CREATE INDEX ix_leases_end    ON leases (end_date) WHERE status = 'Active';

-- Lease protection: approved leases cannot be deleted or casually edited.
CREATE OR REPLACE FUNCTION protect_leases() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
     RAISE EXCEPTION 'Leases cannot be deleted; terminate instead (lease %)', OLD.lease_id;
  END IF;
  IF OLD.approved_at IS NOT NULL THEN
     IF NEW.status NOT IN ('Active','Expired','Terminated')
        OR (NEW.tenant_id, NEW.unit_id, NEW.start_date, NEW.end_date, NEW.monthly_rent,
            NEW.deposit, NEW.rent_due_day, NEW.approved_by, NEW.approved_at, NEW.prepared_by)
           IS DISTINCT FROM
           (OLD.tenant_id, OLD.unit_id, OLD.start_date, OLD.end_date, OLD.monthly_rent,
            OLD.deposit, OLD.rent_due_day, OLD.approved_by, OLD.approved_at, OLD.prepared_by)
     THEN
        RAISE EXCEPTION 'Approved lease % is locked; use the amendment/termination workflow', OLD.lease_id;
     END IF;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_protect_leases BEFORE UPDATE OR DELETE ON leases
  FOR EACH ROW EXECUTE FUNCTION protect_leases();

CREATE TABLE lease_amendments (
    amendment_id  BIGSERIAL PRIMARY KEY,
    lease_id      BIGINT NOT NULL REFERENCES leases(lease_id),
    new_end_date  DATE,
    new_monthly_rent NUMERIC(12,2) CHECK (new_monthly_rent IS NULL OR new_monthly_rent >= 0),
    reason        TEXT NOT NULL,
    requested_by  BIGINT NOT NULL REFERENCES users(user_id),
    approved_by   BIGINT REFERENCES users(user_id),
    approved_at   TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (new_end_date IS NOT NULL OR new_monthly_rent IS NOT NULL)
);

-- ---------- Billing and payments ----------
CREATE TABLE rent_bills (
    rent_bill_id   BIGSERIAL PRIMARY KEY,
    lease_id       BIGINT NOT NULL REFERENCES leases(lease_id),
    period_start   DATE NOT NULL,
    period_end     DATE NOT NULL,
    due_date       DATE NOT NULL,
    amount         NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    voided_at      TIMESTAMPTZ,                      -- never delete bills
    created_by     BIGINT NOT NULL REFERENCES users(user_id),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (period_end >= period_start),
    UNIQUE (lease_id, period_start)                  -- one bill per lease per period
);
CREATE INDEX ix_rentbills_due ON rent_bills (due_date);

CREATE TABLE utility_bills (
    utility_bill_id BIGSERIAL PRIMARY KEY,
    lease_id        BIGINT NOT NULL REFERENCES leases(lease_id),
    utility_type    VARCHAR(20) NOT NULL CHECK (utility_type IN ('Electricity','Water','Internet','Gas','Other')),
    period_start    DATE NOT NULL,
    period_end      DATE NOT NULL,
    due_date        DATE NOT NULL,
    amount          NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    voided_at       TIMESTAMPTZ,
    created_by      BIGINT NOT NULL REFERENCES users(user_id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (period_end >= period_start),
    UNIQUE (lease_id, utility_type, period_start)
);

CREATE TABLE payments (
    payment_id   BIGSERIAL PRIMARY KEY,
    lease_id     BIGINT NOT NULL REFERENCES leases(lease_id),
    amount       NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    method       VARCHAR(20) NOT NULL CHECK (method IN ('Cash','Bank Transfer','Check','Other')),
    reference_no VARCHAR(60),
    paid_on      DATE NOT NULL CHECK (paid_on <= CURRENT_DATE),
    recorded_by  BIGINT NOT NULL REFERENCES users(user_id),
    recorded_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    reversed_at  TIMESTAMPTZ,                         
    reversal_reason TEXT,
    CHECK ((reversed_at IS NULL) = (reversal_reason IS NULL))
);
CREATE UNIQUE INDEX ux_payment_ref ON payments (method, reference_no) WHERE reference_no IS NOT NULL;

CREATE TABLE payment_allocations (
    allocation_id   BIGSERIAL PRIMARY KEY,
    payment_id      BIGINT NOT NULL REFERENCES payments(payment_id),
    rent_bill_id    BIGINT REFERENCES rent_bills(rent_bill_id),
    utility_bill_id BIGINT REFERENCES utility_bills(utility_bill_id),
    amount          NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    CHECK ((rent_bill_id IS NOT NULL)::int + (utility_bill_id IS NOT NULL)::int = 1)
);
CREATE INDEX ix_alloc_payment ON payment_allocations (payment_id);
CREATE INDEX ix_alloc_rent    ON payment_allocations (rent_bill_id);
CREATE INDEX ix_alloc_util    ON payment_allocations (utility_bill_id);

CREATE OR REPLACE FUNCTION check_allocation() RETURNS trigger AS $$
DECLARE pay_total NUMERIC; alloc_total NUMERIC; bill_amt NUMERIC; bill_paid NUMERIC;
BEGIN
  SELECT amount INTO pay_total FROM payments WHERE payment_id = NEW.payment_id FOR UPDATE;
  SELECT COALESCE(SUM(amount),0) INTO alloc_total FROM payment_allocations
     WHERE payment_id = NEW.payment_id AND allocation_id IS DISTINCT FROM NEW.allocation_id;
  IF alloc_total + NEW.amount > pay_total THEN
     RAISE EXCEPTION 'Allocations exceed payment amount';
  END IF;
  IF NEW.rent_bill_id IS NOT NULL THEN
     SELECT amount INTO bill_amt FROM rent_bills WHERE rent_bill_id = NEW.rent_bill_id FOR UPDATE;
     SELECT COALESCE(SUM(a.amount),0) INTO bill_paid FROM payment_allocations a
       JOIN payments p USING (payment_id)
       WHERE a.rent_bill_id = NEW.rent_bill_id AND p.reversed_at IS NULL
         AND a.allocation_id IS DISTINCT FROM NEW.allocation_id;
  ELSE
     SELECT amount INTO bill_amt FROM utility_bills WHERE utility_bill_id = NEW.utility_bill_id FOR UPDATE;
     SELECT COALESCE(SUM(a.amount),0) INTO bill_paid FROM payment_allocations a
       JOIN payments p USING (payment_id)
       WHERE a.utility_bill_id = NEW.utility_bill_id AND p.reversed_at IS NULL
         AND a.allocation_id IS DISTINCT FROM NEW.allocation_id;
  END IF;
  IF bill_paid + NEW.amount > bill_amt THEN
     RAISE EXCEPTION 'Allocation would overpay the bill';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_check_allocation BEFORE INSERT ON payment_allocations
  FOR EACH ROW EXECUTE FUNCTION check_allocation();

-- ---------- Maintenance ----------
CREATE TABLE maintenance_requests (
    request_id   BIGSERIAL PRIMARY KEY,
    unit_id      BIGINT NOT NULL REFERENCES units(unit_id),
    submitted_by BIGINT NOT NULL REFERENCES users(user_id),
    category     VARCHAR(30) NOT NULL CHECK (category IN ('Plumbing','Electrical','Appliance','Structural','Pest','Other')),
    priority     VARCHAR(10) NOT NULL DEFAULT 'Normal' CHECK (priority IN ('Low','Normal','High','Urgent')),
    description  TEXT NOT NULL,
    status       VARCHAR(15) NOT NULL DEFAULT 'Pending'
                 CHECK (status IN ('Pending','Assigned','In Progress','Completed','Cancelled')),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at TIMESTAMPTZ,
    CHECK ((status = 'Completed') = (completed_at IS NOT NULL))
);
CREATE INDEX ix_mreq_unit   ON maintenance_requests (unit_id);
CREATE INDEX ix_mreq_status ON maintenance_requests (status);

CREATE TABLE maintenance_assignments (
    assignment_id BIGSERIAL PRIMARY KEY,
    request_id    BIGINT NOT NULL REFERENCES maintenance_requests(request_id),
    staff_user_id BIGINT NOT NULL REFERENCES users(user_id),   -- app must verify role = Maintenance Staff
    assigned_by   BIGINT NOT NULL REFERENCES users(user_id),
    assigned_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    notes         TEXT,
    is_current    BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE UNIQUE INDEX ux_one_current_assignment ON maintenance_assignments (request_id) WHERE is_current;
CREATE INDEX ix_massign_staff ON maintenance_assignments (staff_user_id) WHERE is_current;

-- ---------- Contracts / documents ----------
CREATE TABLE contracts (
    contract_id  BIGSERIAL PRIMARY KEY,
    lease_id     BIGINT NOT NULL REFERENCES leases(lease_id),
    title        VARCHAR(150) NOT NULL,
    stored_filename VARCHAR(255) NOT NULL UNIQUE,   -- server-generated; file kept OUTSIDE web root
    original_filename VARCHAR(255) NOT NULL,
    mime_type    VARCHAR(100) NOT NULL CHECK (mime_type IN ('application/pdf','image/png','image/jpeg')),
    size_bytes   INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
    sha256       CHAR(64) NOT NULL,
    version_no   INTEGER NOT NULL DEFAULT 1 CHECK (version_no > 0),
    signed_at    DATE,
    uploaded_by  BIGINT NOT NULL REFERENCES users(user_id),
    uploaded_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (lease_id, title, version_no)
);

-- ---------- Inspections, complaints, notices ----------
CREATE TABLE inspections (
    inspection_id BIGSERIAL PRIMARY KEY,
    unit_id       BIGINT NOT NULL REFERENCES units(unit_id),
    inspector_id  BIGINT NOT NULL REFERENCES users(user_id),
    scheduled_for DATE NOT NULL,
    status        VARCHAR(15) NOT NULL DEFAULT 'Scheduled' CHECK (status IN ('Scheduled','Completed','Cancelled')),
    findings      TEXT,
    notes         TEXT,
    created_by    BIGINT NOT NULL REFERENCES users(user_id),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_insp_unit ON inspections (unit_id);

CREATE TABLE complaints (
    complaint_id  BIGSERIAL PRIMARY KEY,
    tenant_id     BIGINT NOT NULL REFERENCES tenants(tenant_id),
    unit_id       BIGINT REFERENCES units(unit_id),
    category      VARCHAR(30) NOT NULL CHECK (category IN ('Noise','Neighbor','Facilities','Billing','Staff','Other')),
    description   TEXT NOT NULL,
    status        VARCHAR(15) NOT NULL DEFAULT 'Open' CHECK (status IN ('Open','Under Review','Resolved','Closed')),
    assigned_to   BIGINT REFERENCES users(user_id),
    resolution    TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at   TIMESTAMPTZ,
    CHECK ((status IN ('Resolved','Closed')) = (resolution IS NOT NULL))
);
CREATE INDEX ix_complaints_tenant ON complaints (tenant_id);

CREATE TABLE notices (
    notice_id   BIGSERIAL PRIMARY KEY,
    notice_type VARCHAR(20) NOT NULL CHECK (notice_type IN ('Rent Due','Lease Expiry','Maintenance','Inspection','General')),
    title       VARCHAR(150) NOT NULL,
    body        TEXT NOT NULL,
    created_by  BIGINT NOT NULL REFERENCES users(user_id),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE notice_recipients (
    notice_id    BIGINT NOT NULL REFERENCES notices(notice_id),
    user_id      BIGINT NOT NULL REFERENCES users(user_id),
    read_at      TIMESTAMPTZ,
    PRIMARY KEY (notice_id, user_id)
);
CREATE INDEX ix_notice_rcpt_user ON notice_recipients (user_id);

-- ---------- System configuration ----------
CREATE TABLE system_settings (
    key   VARCHAR(50) PRIMARY KEY,
    value VARCHAR(100) NOT NULL
);
INSERT INTO system_settings VALUES ('lease_expiry_warning_days','60');

-- ---------- Audit log ---------------------
CREATE TABLE audit_logs (
    audit_id    BIGSERIAL PRIMARY KEY,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    actor_user_id BIGINT REFERENCES users(user_id),
    action      VARCHAR(60) NOT NULL,          -- e.g. LOGIN_FAILED, LEASE_APPROVED
    entity_type VARCHAR(40),
    entity_id   BIGINT,
    outcome     VARCHAR(10) NOT NULL DEFAULT 'SUCCESS' CHECK (outcome IN ('SUCCESS','FAILURE','DENIED')),
    ip_address  INET,
    details     JSONB                          -- never put passwords/tokens here
);
CREATE INDEX ix_audit_time  ON audit_logs (occurred_at);
CREATE INDEX ix_audit_actor ON audit_logs (actor_user_id);

CREATE OR REPLACE FUNCTION block_audit_changes() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'audit_logs is append-only'; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_audit_immutable BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION block_audit_changes();

CREATE VIEW v_rent_bill_balances AS
SELECT b.rent_bill_id, b.lease_id, b.period_start, b.due_date, b.amount,
       COALESCE(SUM(a.amount) FILTER (WHERE p.reversed_at IS NULL), 0)            AS paid,
       b.amount - COALESCE(SUM(a.amount) FILTER (WHERE p.reversed_at IS NULL), 0) AS outstanding,
       CASE
         WHEN b.voided_at IS NOT NULL THEN 'Voided'
         WHEN b.amount - COALESCE(SUM(a.amount) FILTER (WHERE p.reversed_at IS NULL),0) = 0 THEN 'Paid'
         WHEN b.due_date < CURRENT_DATE THEN 'Overdue'
         WHEN COALESCE(SUM(a.amount) FILTER (WHERE p.reversed_at IS NULL),0) > 0 THEN 'Partially Paid'
         ELSE 'Unpaid'
       END AS status
FROM rent_bills b
LEFT JOIN payment_allocations a ON a.rent_bill_id = b.rent_bill_id
LEFT JOIN payments p ON p.payment_id = a.payment_id
GROUP BY b.rent_bill_id;

CREATE VIEW v_utility_bill_balances AS
SELECT u.utility_bill_id, u.lease_id, u.utility_type, u.due_date, u.amount,
       COALESCE(SUM(a.amount) FILTER (WHERE p.reversed_at IS NULL), 0)            AS paid,
       u.amount - COALESCE(SUM(a.amount) FILTER (WHERE p.reversed_at IS NULL), 0) AS outstanding,
       CASE
         WHEN u.voided_at IS NOT NULL THEN 'Voided'
         WHEN u.amount - COALESCE(SUM(a.amount) FILTER (WHERE p.reversed_at IS NULL),0) = 0 THEN 'Paid'
         WHEN u.due_date < CURRENT_DATE THEN 'Overdue'
         WHEN COALESCE(SUM(a.amount) FILTER (WHERE p.reversed_at IS NULL),0) > 0 THEN 'Partially Paid'
         ELSE 'Unpaid'
       END AS status
FROM utility_bills u
LEFT JOIN payment_allocations a ON a.utility_bill_id = u.utility_bill_id
LEFT JOIN payments p ON p.payment_id = a.payment_id
GROUP BY u.utility_bill_id;

CREATE VIEW v_unit_occupancy AS
SELECT un.unit_id, un.building_id, un.unit_number,
       CASE
         WHEN EXISTS (SELECT 1 FROM leases l WHERE l.unit_id = un.unit_id AND l.status = 'Active'
                      AND CURRENT_DATE BETWEEN l.start_date AND l.end_date) THEN 'Occupied'
         WHEN un.manual_status = 'Under Maintenance' THEN 'Under Maintenance'
         WHEN un.manual_status = 'Reserved' THEN 'Reserved'
         ELSE 'Vacant'
       END AS effective_status
FROM units un WHERE un.archived_at IS NULL;

CREATE VIEW v_expired_leases AS
SELECT * FROM leases WHERE status = 'Active' AND end_date < CURRENT_DATE;

CREATE VIEW v_expiring_leases AS
SELECT l.*, (l.end_date - CURRENT_DATE) AS days_left
FROM leases l
WHERE l.status = 'Active'
  AND l.end_date >= CURRENT_DATE
  AND l.end_date <= CURRENT_DATE +
      (SELECT value::int FROM system_settings WHERE key = 'lease_expiry_warning_days');

CREATE VIEW v_pending_maintenance AS
SELECT * FROM maintenance_requests WHERE status IN ('Pending','Assigned','In Progress');

-- ===== roles.sql =====

-- Rights of pms_app, the login the server uses. Run as postgres on the Haven database.
-- pms_app is created only if it is missing (an existing role and its password are not changed).
-- No password here: on a new machine set it afterwards in psql with \password pms_app
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pms_app') THEN
    CREATE ROLE pms_app LOGIN;
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO pms_app', current_database());
END $$;
GRANT USAGE ON SCHEMA public TO pms_app;

GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO pms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pms_app;

GRANT DELETE ON session TO pms_app;
GRANT DELETE ON notice_recipients TO pms_app;

REVOKE UPDATE ON audit_logs FROM pms_app;
REVOKE UPDATE ON roles FROM pms_app;
REVOKE INSERT, UPDATE ON roles FROM pms_app;

-- ===== migrations/001_lease_amendments.sql =====

CREATE OR REPLACE FUNCTION protect_leases() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
     RAISE EXCEPTION 'Leases cannot be deleted; terminate instead (lease %)', OLD.lease_id;
  END IF;
  IF OLD.approved_at IS NOT NULL THEN
     -- Identity / signed terms are always locked
     IF (NEW.tenant_id, NEW.unit_id, NEW.start_date, NEW.deposit, NEW.rent_due_day,
         NEW.approved_by, NEW.approved_at, NEW.prepared_by)
        IS DISTINCT FROM
        (OLD.tenant_id, OLD.unit_id, OLD.start_date, OLD.deposit, OLD.rent_due_day,
         OLD.approved_by, OLD.approved_at, OLD.prepared_by) THEN
        RAISE EXCEPTION 'Approved lease % is locked; use the amendment/termination workflow', OLD.lease_id;
     END IF;
     IF NEW.status NOT IN ('Active','Expired','Terminated') THEN
        RAISE EXCEPTION 'Approved lease % cannot return to draft/pending', OLD.lease_id;
     END IF;
     IF OLD.status IN ('Expired','Terminated') AND NEW.status <> OLD.status THEN
        RAISE EXCEPTION 'Lease % is already closed (%)', OLD.lease_id, OLD.status;
     END IF;
     IF (NEW.end_date, NEW.monthly_rent) IS DISTINCT FROM (OLD.end_date, OLD.monthly_rent)
        AND current_user = 'pms_app' THEN
        RAISE EXCEPTION 'Approved lease % can only be changed through an approved amendment', OLD.lease_id;
     END IF;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION apply_lease_amendment(p_amendment_id BIGINT, p_approver BIGINT)
RETURNS VOID AS $$
DECLARE a lease_amendments%ROWTYPE; l leases%ROWTYPE;
BEGIN
  SELECT * INTO a FROM lease_amendments WHERE amendment_id = p_amendment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Amendment not found'; END IF;
  IF a.approved_at IS NOT NULL THEN RAISE EXCEPTION 'This amendment was already approved'; END IF;
  IF a.requested_by = p_approver THEN
     RAISE EXCEPTION 'An amendment must be approved by someone other than the person who requested it';
  END IF;
  SELECT * INTO l FROM leases WHERE lease_id = a.lease_id FOR UPDATE;
  IF l.status <> 'Active' THEN RAISE EXCEPTION 'Only active leases can be amended'; END IF;
  IF COALESCE(a.new_end_date, l.end_date) <= l.start_date THEN
     RAISE EXCEPTION 'Amended end date must be after the lease start date';
  END IF;
  UPDATE leases SET end_date = COALESCE(a.new_end_date, end_date),
                    monthly_rent = COALESCE(a.new_monthly_rent, monthly_rent)
   WHERE lease_id = a.lease_id;
  UPDATE lease_amendments SET approved_by = p_approver, approved_at = now() WHERE amendment_id = p_amendment_id;
END; $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION apply_lease_amendment(BIGINT, BIGINT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION apply_lease_amendment(BIGINT, BIGINT) TO pms_app;

-- ===== migrations/002_financial_controls.sql =====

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

INSERT INTO users (email, password_hash, full_name, role_id, must_change_password)
SELECT 'accountant2@demo.test', password_hash, 'Aria Accountant', 7, TRUE
FROM users WHERE email = 'accountant@demo.test'
ON CONFLICT DO NOTHING;
INSERT INTO property_staff (user_id, property_id)
SELECT user_id, 1 FROM users WHERE email = 'accountant2@demo.test'
ON CONFLICT DO NOTHING;

-- ===== migrations/003_operations.sql =====

ALTER TABLE notices ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE notices ADD COLUMN IF NOT EXISTS dedupe_key VARCHAR(100);
CREATE UNIQUE INDEX IF NOT EXISTS ux_notices_dedupe ON notices (dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS maintenance_notes (
    note_id    BIGSERIAL PRIMARY KEY,
    request_id BIGINT NOT NULL REFERENCES maintenance_requests(request_id),
    author_id  BIGINT NOT NULL REFERENCES users(user_id),
    body       TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_mnotes_request ON maintenance_notes (request_id);

CREATE TABLE IF NOT EXISTS complaint_responses (
    response_id  BIGSERIAL PRIMARY KEY,
    complaint_id BIGINT NOT NULL REFERENCES complaints(complaint_id),
    author_id    BIGINT NOT NULL REFERENCES users(user_id),
    body         TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_cresp_complaint ON complaint_responses (complaint_id);

CREATE OR REPLACE FUNCTION block_record_changes() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION '% is a permanent record and cannot be changed or deleted', TG_TABLE_NAME; END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_mnotes_immutable ON maintenance_notes;
CREATE TRIGGER trg_mnotes_immutable BEFORE UPDATE OR DELETE ON maintenance_notes FOR EACH ROW EXECUTE FUNCTION block_record_changes();
DROP TRIGGER IF EXISTS trg_cresp_immutable ON complaint_responses;
CREATE TRIGGER trg_cresp_immutable BEFORE UPDATE OR DELETE ON complaint_responses FOR EACH ROW EXECUTE FUNCTION block_record_changes();

GRANT SELECT, INSERT ON maintenance_notes, complaint_responses TO pms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pms_app;

-- ===== migrations/004_admin_contracts.sql =====

GRANT DELETE ON property_staff TO pms_app;
DROP TRIGGER IF EXISTS trg_contracts_immutable ON contracts;
CREATE TRIGGER trg_contracts_immutable BEFORE UPDATE OR DELETE ON contracts
  FOR EACH ROW EXECUTE FUNCTION block_record_changes();

-- ===== migrations/005_mfa.sql =====

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS mfa_enabled      BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS mfa_secret_enc   TEXT,
    ADD COLUMN IF NOT EXISTS mfa_enrolled_at  TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS mfa_last_step    BIGINT,
    ADD COLUMN IF NOT EXISTS mfa_failed_count INTEGER NOT NULL DEFAULT 0 CHECK (mfa_failed_count >= 0),
    ADD COLUMN IF NOT EXISTS mfa_locked_until TIMESTAMPTZ;


ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_mfa_has_secret;
ALTER TABLE users ADD CONSTRAINT chk_mfa_has_secret CHECK (mfa_enabled = FALSE OR mfa_secret_enc IS NOT NULL);

CREATE TABLE IF NOT EXISTS mfa_recovery_codes (
    code_id    BIGSERIAL PRIMARY KEY,
    user_id    BIGINT NOT NULL REFERENCES users(user_id),
    code_hash  TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    used_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_mfa_codes_unused ON mfa_recovery_codes (user_id) WHERE used_at IS NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON mfa_recovery_codes TO pms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pms_app;

-- ===== migrations/006_tenant_registrations.sql =====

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

-- ===== migrations/007_registration_minimum_age.sql =====

CREATE OR REPLACE FUNCTION check_registration_age() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.birth_date IS DISTINCT FROM OLD.birth_date THEN
     IF NEW.birth_date > (CURRENT_DATE - make_interval(years => 18))::date THEN
        RAISE EXCEPTION 'Applicants must be at least 18 years old' USING ERRCODE = '23514';
     END IF;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_registration_min_age ON tenant_registrations;
CREATE TRIGGER trg_registration_min_age BEFORE INSERT OR UPDATE ON tenant_registrations
  FOR EACH ROW EXECUTE FUNCTION check_registration_age();

-- ===== migrations/008_maintenance_history.sql =====

ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS title VARCHAR(150);
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS reported_urgency VARCHAR(10);

ALTER TABLE maintenance_requests DROP CONSTRAINT IF EXISTS chk_mreq_title;
ALTER TABLE maintenance_requests ADD CONSTRAINT chk_mreq_title
    CHECK (title IS NULL OR length(btrim(title)) BETWEEN 3 AND 150);
ALTER TABLE maintenance_requests DROP CONSTRAINT IF EXISTS chk_mreq_urgency;
ALTER TABLE maintenance_requests ADD CONSTRAINT chk_mreq_urgency
    CHECK (reported_urgency IS NULL OR reported_urgency IN ('Low','Normal','High','Urgent'));

UPDATE maintenance_requests SET reported_urgency = priority WHERE reported_urgency IS NULL;

-- 2. Maintenance requests can never be deleted (history rows point at them) ------------------
CREATE OR REPLACE FUNCTION block_record_deletes() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION '% records cannot be deleted', TG_TABLE_NAME; END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_mreq_no_delete ON maintenance_requests;
CREATE TRIGGER trg_mreq_no_delete BEFORE DELETE ON maintenance_requests
    FOR EACH ROW EXECUTE FUNCTION block_record_deletes();

CREATE TABLE IF NOT EXISTS record_history (
    history_id             BIGSERIAL PRIMARY KEY,
    maintenance_request_id BIGINT REFERENCES maintenance_requests(request_id),
    complaint_id           BIGINT REFERENCES complaints(complaint_id),
    application_id         BIGINT REFERENCES rental_applications(application_id),
    lease_id               BIGINT REFERENCES leases(lease_id),
    amendment_id           BIGINT REFERENCES lease_amendments(amendment_id),
    inspection_id          BIGINT REFERENCES inspections(inspection_id),
    actor_user_id          BIGINT REFERENCES users(user_id),
    event_type             VARCHAR(40)  NOT NULL,
    summary                VARCHAR(300) NOT NULL,          -- plain sentence, safe to show to the tenant
    changes                JSONB,                          -- old and new values, staff only
    reason                 TEXT,                           -- staff only
    tenant_visible         BOOLEAN NOT NULL DEFAULT FALSE, -- set by the server, never by the browser
    created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_history_one_target CHECK (
        num_nonnulls(maintenance_request_id, complaint_id, application_id, lease_id, amendment_id, inspection_id) = 1)
);
CREATE INDEX IF NOT EXISTS ix_history_mreq  ON record_history (maintenance_request_id, created_at) WHERE maintenance_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_history_cmpl  ON record_history (complaint_id, created_at)           WHERE complaint_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_history_app   ON record_history (application_id, created_at)         WHERE application_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_history_lease ON record_history (lease_id, created_at)               WHERE lease_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_history_amend ON record_history (amendment_id, created_at)           WHERE amendment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_history_insp  ON record_history (inspection_id, created_at)          WHERE inspection_id IS NOT NULL;

-- Rows can be added but never changed or removed (same trigger function as maintenance_notes, migration 003)
DROP TRIGGER IF EXISTS trg_history_immutable ON record_history;
CREATE TRIGGER trg_history_immutable BEFORE UPDATE OR DELETE ON record_history
    FOR EACH ROW EXECUTE FUNCTION block_record_changes();

GRANT SELECT, INSERT ON record_history TO pms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pms_app;

-- ===== migrations/009_complaints_edit_withdraw.sql =====

-- 1. New columns -----------------------------------------------------------------------------
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS title VARCHAR(150);
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS withdrawn_at TIMESTAMPTZ;
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS withdrawal_reason TEXT;

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'complaints'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) LIKE '%Under Review%'
             AND pg_get_constraintdef(oid) LIKE '%Open%'
  LOOP
    EXECUTE format('ALTER TABLE complaints DROP CONSTRAINT %I', r.conname);
    RAISE NOTICE 'Replaced old status rule: %', r.conname;
  END LOOP;
END $$;

ALTER TABLE complaints ADD CONSTRAINT chk_complaints_status
    CHECK (status IN ('Open','Under Review','Resolved','Closed','Withdrawn'));

ALTER TABLE complaints DROP CONSTRAINT IF EXISTS chk_complaints_title;
ALTER TABLE complaints ADD CONSTRAINT chk_complaints_title
    CHECK (title IS NULL OR length(btrim(title)) BETWEEN 3 AND 150);

-- A withdrawn complaint has a date and a reason; no other complaint has either.
ALTER TABLE complaints DROP CONSTRAINT IF EXISTS chk_complaints_withdrawn;
ALTER TABLE complaints ADD CONSTRAINT chk_complaints_withdrawn
    CHECK (((status = 'Withdrawn') = (withdrawn_at IS NOT NULL)) AND ((withdrawn_at IS NULL) = (withdrawal_reason IS NULL)));

-- 3. Complaints can never be deleted (history and responses point at them) ---------------------
-- block_record_deletes() was created by migration 008.
DROP TRIGGER IF EXISTS trg_complaints_no_delete ON complaints;
CREATE TRIGGER trg_complaints_no_delete BEFORE DELETE ON complaints
    FOR EACH ROW EXECUTE FUNCTION block_record_deletes();

-- ===== migrations/010_applications_edit_cancel.sql =====

ALTER TABLE rental_applications ADD COLUMN IF NOT EXISTS cancelled_at        TIMESTAMPTZ;
ALTER TABLE rental_applications ADD COLUMN IF NOT EXISTS cancelled_by        BIGINT REFERENCES users(user_id);
ALTER TABLE rental_applications ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;
ALTER TABLE rental_applications ADD COLUMN IF NOT EXISTS cancellation_source VARCHAR(10);

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'rental_applications'::regclass AND contype = 'c'
             AND ((pg_get_constraintdef(oid) LIKE '%Withdrawn%' AND pg_get_constraintdef(oid) LIKE '%Under Review%')
                  OR pg_get_constraintdef(oid) LIKE '%decided_by%')
  LOOP
    EXECUTE format('ALTER TABLE rental_applications DROP CONSTRAINT %I', r.conname);
    RAISE NOTICE 'Replaced old rule: %', r.conname;
  END LOOP;
END $$;

ALTER TABLE rental_applications ADD CONSTRAINT chk_app_status
    CHECK (status IN ('Pending','Under Review','Approved','Rejected','Withdrawn','Cancelled'));

ALTER TABLE rental_applications ADD CONSTRAINT chk_app_decided
    CHECK ((status IN ('Approved','Rejected','Cancelled')) = (decided_by IS NOT NULL AND decided_at IS NOT NULL));

ALTER TABLE rental_applications DROP CONSTRAINT IF EXISTS chk_app_cancelled;
ALTER TABLE rental_applications ADD CONSTRAINT chk_app_cancelled
    CHECK ((status = 'Cancelled') = (cancelled_at IS NOT NULL)
       AND (cancelled_at IS NULL) = (cancelled_by IS NULL)
       AND (cancelled_at IS NULL) = (cancellation_reason IS NULL)
       AND (cancelled_at IS NULL) = (cancellation_source IS NULL)
       AND (cancellation_source IS NULL OR cancellation_source IN ('Tenant','Staff'))
       AND (cancellation_reason IS NULL OR btrim(cancellation_reason) <> ''));

CREATE OR REPLACE FUNCTION protect_applications() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
     RAISE EXCEPTION 'Rental applications cannot be deleted; withdraw, reject or cancel them instead';
  END IF;
  IF (NEW.applicant_user_id, NEW.unit_id, NEW.submitted_at) IS DISTINCT FROM (OLD.applicant_user_id, OLD.unit_id, OLD.submitted_at) THEN
     RAISE EXCEPTION 'The applicant, unit and submission date of an application cannot be changed';
  END IF;
  IF OLD.status IN ('Rejected','Withdrawn','Cancelled') THEN
     RAISE EXCEPTION 'This application is % and can no longer be changed', lower(OLD.status);
  END IF;
  IF NEW.status = 'Cancelled' AND OLD.status <> 'Approved' THEN
     RAISE EXCEPTION 'Only approved applications can be cancelled';
  END IF;
  IF OLD.status = 'Approved' THEN
     IF NEW.status NOT IN ('Approved','Cancelled') THEN
        RAISE EXCEPTION 'An approved application can only be cancelled';
     END IF;
     IF (NEW.desired_start_date, NEW.occupants, NEW.remarks, NEW.decided_by, NEW.decided_at, NEW.decision_notes)
        IS DISTINCT FROM (OLD.desired_start_date, OLD.occupants, OLD.remarks, OLD.decided_by, OLD.decided_at, OLD.decision_notes) THEN
        RAISE EXCEPTION 'An approved application cannot be edited';
     END IF;
     IF NEW.status = 'Cancelled' AND EXISTS (SELECT 1 FROM leases WHERE application_id = OLD.application_id) THEN
        RAISE EXCEPTION 'A lease has already been created from this application, so it cannot be cancelled';
     END IF;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_protect_applications ON rental_applications;
CREATE TRIGGER trg_protect_applications BEFORE UPDATE OR DELETE ON rental_applications
  FOR EACH ROW EXECUTE FUNCTION protect_applications();

CREATE OR REPLACE FUNCTION check_lease_application() RETURNS trigger AS $$
DECLARE st VARCHAR(20);
BEGIN
  IF NEW.application_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.application_id IS NOT DISTINCT FROM OLD.application_id THEN RETURN NEW; END IF;
  SELECT status INTO st FROM rental_applications WHERE application_id = NEW.application_id FOR UPDATE;
  IF st IS DISTINCT FROM 'Approved' THEN
     RAISE EXCEPTION 'Only approved applications can become leases (this application is %)', COALESCE(lower(st), 'missing');
  END IF;
  IF EXISTS (SELECT 1 FROM leases WHERE application_id = NEW.application_id AND lease_id IS DISTINCT FROM NEW.lease_id) THEN
     RAISE EXCEPTION 'A lease was already created from this application';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_check_lease_application ON leases;
CREATE TRIGGER trg_check_lease_application BEFORE INSERT OR UPDATE OF application_id ON leases
  FOR EACH ROW EXECUTE FUNCTION check_lease_application();

-- ===== migrations/011_property_photos.sql =====

-- 011: property photo gallery (S8). Run as postgres with -v ON_ERROR_STOP=1 --single-transaction,
-- on property_mgmt and on property_mgmt_test.

CREATE TABLE IF NOT EXISTS property_photos (
    photo_id          BIGSERIAL PRIMARY KEY,
    property_id       BIGINT NOT NULL REFERENCES properties(property_id),
    stored_filename   VARCHAR(255) NOT NULL UNIQUE,      -- server-generated; file kept OUTSIDE the web root
    original_filename VARCHAR(255) NOT NULL,
    mime_type         VARCHAR(20) NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
    size_bytes        INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
    sha256            CHAR(64) NOT NULL,
    caption           VARCHAR(150),
    sort_order        INTEGER NOT NULL DEFAULT 0,
    is_cover          BOOLEAN NOT NULL DEFAULT FALSE,
    uploaded_by       BIGINT NOT NULL REFERENCES users(user_id),
    uploaded_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    removed_at        TIMESTAMPTZ,                        -- photos are hidden, never deleted
    removed_by        BIGINT REFERENCES users(user_id),
    CONSTRAINT chk_photo_removed CHECK ((removed_at IS NULL) = (removed_by IS NULL)),
    CONSTRAINT chk_photo_cover_visible CHECK (NOT (is_cover AND removed_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_one_cover_per_property ON property_photos (property_id) WHERE is_cover;
CREATE INDEX IF NOT EXISTS ix_property_photos_property ON property_photos (property_id) WHERE removed_at IS NULL;

-- No deletes; the file details never change; a removed photo stays removed
CREATE OR REPLACE FUNCTION protect_property_photos() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Property photos cannot be deleted. Remove (hide) them instead.';
  END IF;
  IF OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'A removed photo cannot be changed.';
  END IF;
  IF NEW.property_id <> OLD.property_id OR NEW.stored_filename <> OLD.stored_filename
     OR NEW.original_filename <> OLD.original_filename OR NEW.mime_type <> OLD.mime_type
     OR NEW.size_bytes <> OLD.size_bytes OR NEW.sha256 <> OLD.sha256
     OR NEW.uploaded_by <> OLD.uploaded_by OR NEW.uploaded_at <> OLD.uploaded_at THEN
    RAISE EXCEPTION 'The file details of a photo cannot be changed.';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_protect_property_photos ON property_photos;
CREATE TRIGGER trg_protect_property_photos BEFORE UPDATE OR DELETE ON property_photos
    FOR EACH ROW EXECUTE FUNCTION protect_property_photos();

GRANT SELECT, INSERT, UPDATE ON property_photos TO pms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pms_app;

-- ===== migrations/012_lease_return_cancel.sql =====

-- 012: lease return and cancel draft, amendment reject and cancel (P5). Run as postgres with -v ON_ERROR_STOP=1 --single-transaction,
-- on property_mgmt and on property_mgmt_test. No tables are dropped; pms_app keeps its grants.

-- 1. Leases: new final status Cancelled (drafts only) ---------------------------------------
ALTER TABLE leases ADD COLUMN IF NOT EXISTS cancelled_at        TIMESTAMPTZ;
ALTER TABLE leases ADD COLUMN IF NOT EXISTS cancelled_by        BIGINT REFERENCES users(user_id);
ALTER TABLE leases ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;

-- Replace the old status list (its name was chosen by PostgreSQL, so find it by its text)
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'leases'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) LIKE '%Pending Approval%' AND pg_get_constraintdef(oid) NOT LIKE '%approved_at%'
  LOOP
    EXECUTE format('ALTER TABLE leases DROP CONSTRAINT %I', r.conname);
    RAISE NOTICE 'Replaced old rule: %', r.conname;
  END LOOP;
END $$;

ALTER TABLE leases ADD CONSTRAINT chk_lease_status
    CHECK (status IN ('Draft','Pending Approval','Active','Expired','Terminated','Cancelled'));

ALTER TABLE leases DROP CONSTRAINT IF EXISTS chk_lease_cancelled;
ALTER TABLE leases ADD CONSTRAINT chk_lease_cancelled
    CHECK ((status = 'Cancelled') = (cancelled_at IS NOT NULL)
       AND (cancelled_at IS NULL) = (cancelled_by IS NULL)
       AND (cancelled_at IS NULL) = (cancellation_reason IS NULL)
       AND (cancellation_reason IS NULL OR btrim(cancellation_reason) <> ''));

-- Draft and pending rules (approved leases keep the protect_leases rules from migration 001)
CREATE OR REPLACE FUNCTION lease_workflow() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'Cancelled' THEN
     RAISE EXCEPTION 'Lease % was cancelled and can no longer be changed', OLD.lease_id;
  END IF;
  IF NEW.status = 'Cancelled' AND OLD.status <> 'Draft' THEN
     RAISE EXCEPTION 'Only draft leases can be cancelled (lease % is %)', OLD.lease_id, lower(OLD.status);
  END IF;
  IF NEW.status = 'Draft' AND OLD.status NOT IN ('Draft','Pending Approval') THEN
     RAISE EXCEPTION 'Only a lease pending approval can go back to draft (lease % is %)', OLD.lease_id, lower(OLD.status);
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_lease_workflow ON leases;
CREATE TRIGGER trg_lease_workflow BEFORE UPDATE ON leases
  FOR EACH ROW EXECUTE FUNCTION lease_workflow();

-- 2. An application can be used again when its only lease was cancelled ----------------------
-- Same as migration 010, except that cancelled leases are ignored.
CREATE OR REPLACE FUNCTION protect_applications() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
     RAISE EXCEPTION 'Rental applications cannot be deleted; withdraw, reject or cancel them instead';
  END IF;
  IF (NEW.applicant_user_id, NEW.unit_id, NEW.submitted_at) IS DISTINCT FROM (OLD.applicant_user_id, OLD.unit_id, OLD.submitted_at) THEN
     RAISE EXCEPTION 'The applicant, unit and submission date of an application cannot be changed';
  END IF;
  IF OLD.status IN ('Rejected','Withdrawn','Cancelled') THEN
     RAISE EXCEPTION 'This application is % and can no longer be changed', lower(OLD.status);
  END IF;
  IF NEW.status = 'Cancelled' AND OLD.status <> 'Approved' THEN
     RAISE EXCEPTION 'Only approved applications can be cancelled';
  END IF;
  IF OLD.status = 'Approved' THEN
     IF NEW.status NOT IN ('Approved','Cancelled') THEN
        RAISE EXCEPTION 'An approved application can only be cancelled';
     END IF;
     IF (NEW.desired_start_date, NEW.occupants, NEW.remarks, NEW.decided_by, NEW.decided_at, NEW.decision_notes)
        IS DISTINCT FROM (OLD.desired_start_date, OLD.occupants, OLD.remarks, OLD.decided_by, OLD.decided_at, OLD.decision_notes) THEN
        RAISE EXCEPTION 'An approved application cannot be edited';
     END IF;
     IF NEW.status = 'Cancelled' AND EXISTS (SELECT 1 FROM leases WHERE application_id = OLD.application_id AND status <> 'Cancelled') THEN
        RAISE EXCEPTION 'A lease has already been created from this application, so it cannot be cancelled';
     END IF;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION check_lease_application() RETURNS trigger AS $$
DECLARE st VARCHAR(20);
BEGIN
  IF NEW.application_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.application_id IS NOT DISTINCT FROM OLD.application_id THEN RETURN NEW; END IF;
  SELECT status INTO st FROM rental_applications WHERE application_id = NEW.application_id FOR UPDATE;
  IF st IS DISTINCT FROM 'Approved' THEN
     RAISE EXCEPTION 'Only approved applications can become leases (this application is %)', COALESCE(lower(st), 'missing');
  END IF;
  IF EXISTS (SELECT 1 FROM leases WHERE application_id = NEW.application_id AND lease_id IS DISTINCT FROM NEW.lease_id
             AND status <> 'Cancelled') THEN
     RAISE EXCEPTION 'A lease was already created from this application';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

-- 3. Amendments: reject and cancel ---------------------------------------------------------
ALTER TABLE lease_amendments ADD COLUMN IF NOT EXISTS rejected_at     TIMESTAMPTZ;
ALTER TABLE lease_amendments ADD COLUMN IF NOT EXISTS rejected_by     BIGINT REFERENCES users(user_id);
ALTER TABLE lease_amendments ADD COLUMN IF NOT EXISTS cancelled_at    TIMESTAMPTZ;
ALTER TABLE lease_amendments ADD COLUMN IF NOT EXISTS cancelled_by    BIGINT REFERENCES users(user_id);
ALTER TABLE lease_amendments ADD COLUMN IF NOT EXISTS decision_reason TEXT;

-- At most one decision: approved, rejected or cancelled
ALTER TABLE lease_amendments DROP CONSTRAINT IF EXISTS chk_amend_decision;
ALTER TABLE lease_amendments ADD CONSTRAINT chk_amend_decision
    CHECK (num_nonnulls(approved_at, rejected_at, cancelled_at) <= 1
       AND (rejected_at IS NULL) = (rejected_by IS NULL)
       AND (cancelled_at IS NULL) = (cancelled_by IS NULL)
       AND (rejected_at IS NOT NULL OR cancelled_at IS NOT NULL) = (decision_reason IS NOT NULL)
       AND (decision_reason IS NULL OR btrim(decision_reason) <> ''));

CREATE OR REPLACE FUNCTION protect_lease_amendments() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
     RAISE EXCEPTION 'Lease amendments cannot be deleted; reject or cancel them instead';
  END IF;
  IF num_nonnulls(OLD.approved_at, OLD.rejected_at, OLD.cancelled_at) > 0 THEN
     RAISE EXCEPTION 'This amendment was already decided and can no longer be changed';
  END IF;
  IF (NEW.lease_id, NEW.new_end_date, NEW.new_monthly_rent, NEW.reason, NEW.requested_by, NEW.created_at)
     IS DISTINCT FROM (OLD.lease_id, OLD.new_end_date, OLD.new_monthly_rent, OLD.reason, OLD.requested_by, OLD.created_at) THEN
     RAISE EXCEPTION 'The requested change of an amendment cannot be edited';
  END IF;
  IF NEW.rejected_by IS NOT NULL AND NEW.rejected_by = OLD.requested_by THEN
     RAISE EXCEPTION 'An amendment must be rejected by someone other than the person who requested it';
  END IF;
  IF NEW.cancelled_by IS NOT NULL AND NEW.cancelled_by <> OLD.requested_by THEN
     RAISE EXCEPTION 'Only the person who requested an amendment can cancel it';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_protect_lease_amendments ON lease_amendments;
CREATE TRIGGER trg_protect_lease_amendments BEFORE UPDATE OR DELETE ON lease_amendments
  FOR EACH ROW EXECUTE FUNCTION protect_lease_amendments();

-- Same as migration 001, plus: rejected and cancelled amendments cannot be approved
CREATE OR REPLACE FUNCTION apply_lease_amendment(p_amendment_id BIGINT, p_approver BIGINT)
RETURNS VOID AS $$
DECLARE a lease_amendments%ROWTYPE; l leases%ROWTYPE;
BEGIN
  SELECT * INTO a FROM lease_amendments WHERE amendment_id = p_amendment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Amendment not found'; END IF;
  IF a.approved_at IS NOT NULL THEN RAISE EXCEPTION 'This amendment was already approved'; END IF;
  IF a.rejected_at IS NOT NULL THEN RAISE EXCEPTION 'This amendment was rejected and cannot be approved'; END IF;
  IF a.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'This amendment was cancelled and cannot be approved'; END IF;
  IF a.requested_by = p_approver THEN
     RAISE EXCEPTION 'An amendment must be approved by someone other than the person who requested it';
  END IF;
  SELECT * INTO l FROM leases WHERE lease_id = a.lease_id FOR UPDATE;
  IF l.status <> 'Active' THEN RAISE EXCEPTION 'Only active leases can be amended'; END IF;
  IF COALESCE(a.new_end_date, l.end_date) <= l.start_date THEN
     RAISE EXCEPTION 'Amended end date must be after the lease start date';
  END IF;
  UPDATE leases SET end_date = COALESCE(a.new_end_date, end_date),
                    monthly_rent = COALESCE(a.new_monthly_rent, monthly_rent)
   WHERE lease_id = a.lease_id;
  UPDATE lease_amendments SET approved_by = p_approver, approved_at = now() WHERE amendment_id = p_amendment_id;
END; $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION apply_lease_amendment(BIGINT, BIGINT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION apply_lease_amendment(BIGINT, BIGINT) TO pms_app;

-- ===== migrations/013_lease_renewal.sql =====

-- 013: lease renewal as a normal draft (P6). Run as postgres with -v ON_ERROR_STOP=1 --single-transaction,
-- on property_mgmt and on property_mgmt_test. No tables are dropped; pms_app keeps its grants.

-- The lease this one renews (empty for an ordinary lease)
ALTER TABLE leases ADD COLUMN IF NOT EXISTS renewal_of BIGINT REFERENCES leases(lease_id);

-- At most one open renewal per lease (a cancelled renewal does not count)
CREATE UNIQUE INDEX IF NOT EXISTS ux_lease_one_open_renewal ON leases (renewal_of)
    WHERE renewal_of IS NOT NULL AND status <> 'Cancelled';

-- Same tenant and unit, starts after the original ends; the link never changes
CREATE OR REPLACE FUNCTION check_lease_renewal() RETURNS trigger AS $$
DECLARE o leases%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.renewal_of IS DISTINCT FROM OLD.renewal_of THEN
     RAISE EXCEPTION 'The renewal link of a lease cannot be changed';
  END IF;
  IF NEW.renewal_of IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO o FROM leases WHERE lease_id = NEW.renewal_of;
  IF NOT FOUND THEN RAISE EXCEPTION 'The lease being renewed was not found'; END IF;
  IF (NEW.tenant_id, NEW.unit_id) IS DISTINCT FROM (o.tenant_id, o.unit_id) THEN
     RAISE EXCEPTION 'A renewal must be for the same tenant and unit as the lease it renews';
  END IF;
  IF NEW.start_date <= o.end_date THEN
     RAISE EXCEPTION 'A renewal must start after the current lease ends (%)', o.end_date;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_check_lease_renewal ON leases;
CREATE TRIGGER trg_check_lease_renewal BEFORE INSERT OR UPDATE OF renewal_of, start_date, tenant_id, unit_id ON leases
  FOR EACH ROW EXECUTE FUNCTION check_lease_renewal();

-- ===== migrations/014_password_history.sql =====

-- 014: password history (users cannot reuse their last 5 passwords). Run as postgres with
-- -v ON_ERROR_STOP=1 --single-transaction, on property_mgmt and on property_mgmt_test. No table is changed or dropped.

CREATE TABLE IF NOT EXISTS password_history (
    history_id    BIGSERIAL PRIMARY KEY,
    user_id       BIGINT NOT NULL REFERENCES users(user_id),
    password_hash TEXT NOT NULL CHECK (password_hash LIKE '$2%'),   -- an earlier bcrypt hash, never the password
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()                -- when this password stopped being used
);
CREATE INDEX IF NOT EXISTS ix_password_history_user ON password_history (user_id, created_at DESC);

-- The app may only read and add rows: the history cannot be edited or removed through it.
GRANT SELECT, INSERT ON password_history TO pms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pms_app;

-- ===== migrations/015_unit_occupancy_future_lease.sql =====

-- 015: a unit whose lease is approved (Active) but has not started yet shows as Reserved, not Vacant.
-- Before this, v_unit_occupancy only looked at leases covering today, so a lease approved ahead of
-- its move-in date left the unit showing "Vacant" to staff while the tenant already saw an active lease.
-- Run as postgres with -v ON_ERROR_STOP=1 --single-transaction, on property_mgmt and on property_mgmt_test.
-- Only the view is replaced (same columns, same order); no table or data is changed.

CREATE OR REPLACE VIEW v_unit_occupancy AS
SELECT un.unit_id, un.building_id, un.unit_number,
       CASE
         WHEN EXISTS (SELECT 1 FROM leases l WHERE l.unit_id = un.unit_id AND l.status = 'Active'
                      AND CURRENT_DATE BETWEEN l.start_date AND l.end_date) THEN 'Occupied'
         WHEN un.manual_status = 'Under Maintenance' THEN 'Under Maintenance'
         WHEN un.manual_status = 'Reserved' THEN 'Reserved'
         WHEN EXISTS (SELECT 1 FROM leases l WHERE l.unit_id = un.unit_id AND l.status = 'Active'
                      AND l.start_date > CURRENT_DATE) THEN 'Reserved'
         ELSE 'Vacant'
       END AS effective_status
FROM units un WHERE un.archived_at IS NULL;

-- ===== migrations/016_security_deposits.sql =====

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

-- ===== migrations/017_files_in_database.sql =====

-- 017: photo and contract files may be kept in the database (BR-44). Run as postgres with -v ON_ERROR_STOP=1 --single-transaction,
-- on property_mgmt and on property_mgmt_test (and on the cloud database, where haven_full.sql already includes it).
--
-- The main and test instances keep files on disk (FILE_STORAGE=disk, the default): file_data stays empty and nothing
-- changes for them. The cloud instance (Vercel) has no lasting disk, so it uses FILE_STORAGE=database and stores the
-- bytes here. The SHA-256 is still checked on every read. Adds one column to each table; no existing row is changed.

ALTER TABLE property_photos ADD COLUMN IF NOT EXISTS file_data BYTEA;
ALTER TABLE contracts       ADD COLUMN IF NOT EXISTS file_data BYTEA;

-- Images and PDFs are already compressed: store them as they are, without trying to compress them again
ALTER TABLE property_photos ALTER COLUMN file_data SET STORAGE EXTERNAL;
ALTER TABLE contracts       ALTER COLUMN file_data SET STORAGE EXTERNAL;

-- When the bytes are kept, they must be exactly the size recorded for the file
ALTER TABLE property_photos DROP CONSTRAINT IF EXISTS chk_photo_file_size;
ALTER TABLE property_photos ADD CONSTRAINT chk_photo_file_size CHECK (file_data IS NULL OR octet_length(file_data) = size_bytes);
ALTER TABLE contracts DROP CONSTRAINT IF EXISTS chk_contract_file_size;
ALTER TABLE contracts ADD CONSTRAINT chk_contract_file_size CHECK (file_data IS NULL OR octet_length(file_data) = size_bytes);

-- Photos: the stored bytes are file details too and can never change (contracts already allow no change at all,
-- trigger trg_contracts_immutable). Same function as in 011 with file_data added.
CREATE OR REPLACE FUNCTION protect_property_photos() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Property photos cannot be deleted. Remove (hide) them instead.';
  END IF;
  IF OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'A removed photo cannot be changed.';
  END IF;
  IF NEW.property_id <> OLD.property_id OR NEW.stored_filename <> OLD.stored_filename
     OR NEW.original_filename <> OLD.original_filename OR NEW.mime_type <> OLD.mime_type
     OR NEW.size_bytes <> OLD.size_bytes OR NEW.sha256 <> OLD.sha256
     OR NEW.uploaded_by <> OLD.uploaded_by OR NEW.uploaded_at <> OLD.uploaded_at
     OR NEW.file_data IS DISTINCT FROM OLD.file_data THEN
    RAISE EXCEPTION 'The file details of a photo cannot be changed.';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

-- pms_app already has SELECT, INSERT (and UPDATE on photos) on both tables; the new column is covered.
