-- =====================================================================
-- Property Rental and Property Management System - schema.sql
-- PostgreSQL 14+. Run as a DBA/owner account (NOT the app account):
--   psql -U postgres -d pms -f database/schema.sql
-- Conventions: money = NUMERIC(12,2); dates = DATE; timestamps = TIMESTAMPTZ (UTC).
-- Business rule: no hard deletes on audit/financial/lease data; use status or archived_at.
-- =====================================================================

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

-- Which staff (managers, leasing officers, etc.) may work on which property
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
    -- Manual flags only. Occupied/Vacant is DERIVED from leases (see v_unit_occupancy).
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
    CHECK (approved_by IS NULL OR approved_by <> prepared_by),      -- separation of duties
    -- A unit can never have two overlapping ACTIVE leases:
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
     -- Only status transitions to Expired/Terminated (with termination fields) are allowed.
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

-- Amendments keep history instead of rewriting approved leases.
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

-- A payment is money received (manually recorded by accounting; NOT online-verified).
CREATE TABLE payments (
    payment_id   BIGSERIAL PRIMARY KEY,
    lease_id     BIGINT NOT NULL REFERENCES leases(lease_id),
    amount       NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    method       VARCHAR(20) NOT NULL CHECK (method IN ('Cash','Bank Transfer','Check','Other')),
    reference_no VARCHAR(60),
    paid_on      DATE NOT NULL CHECK (paid_on <= CURRENT_DATE),
    recorded_by  BIGINT NOT NULL REFERENCES users(user_id),
    recorded_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    reversed_at  TIMESTAMPTZ,                         -- corrections via reversal, not delete
    reversal_reason TEXT,
    CHECK ((reversed_at IS NULL) = (reversal_reason IS NULL))
);
CREATE UNIQUE INDEX ux_payment_ref ON payments (method, reference_no) WHERE reference_no IS NOT NULL;

-- Allocates a payment to exactly one rent bill OR one utility bill (supports partial/multiple payments)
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

-- Prevent over-allocation (payment > amount received, or bill overpaid). Locks parent rows.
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

-- ---------- Audit log (append-only) ----------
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

-- =====================================================================
-- VIEWS: derived state so numbers never go stale
-- =====================================================================

-- Rent bill balances and status (Overdue = due date passed AND balance > 0)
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

-- Effective occupancy: derived from leases, then manual flags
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

-- Leases that are active but past end date (to be flipped to Expired by a daily job)
CREATE VIEW v_expired_leases AS
SELECT * FROM leases WHERE status = 'Active' AND end_date < CURRENT_DATE;

-- Leases expiring within the configurable warning window
CREATE VIEW v_expiring_leases AS
SELECT l.*, (l.end_date - CURRENT_DATE) AS days_left
FROM leases l
WHERE l.status = 'Active'
  AND l.end_date >= CURRENT_DATE
  AND l.end_date <= CURRENT_DATE +
      (SELECT value::int FROM system_settings WHERE key = 'lease_expiry_warning_days');

-- Open maintenance work
CREATE VIEW v_pending_maintenance AS
SELECT * FROM maintenance_requests WHERE status IN ('Pending','Assigned','In Progress');
