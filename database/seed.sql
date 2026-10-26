-- Fictional demo data. All accounts use the SAME DEMO password and must be changed.
-- Hashes below are placeholders: generate real bcrypt hashes with backend/db/seed-users.js
-- (to be built in Stage 4) instead of storing real passwords here.
-- Run as postgres: psql -U postgres -d pms -f database/seed.sql
INSERT INTO users (email, password_hash, full_name, role_id, must_change_password) VALUES
 ('admin@demo.test',     '$2b$12$PLACEHOLDER_HASH_REPLACE_ME', 'Alex Admin',      1, TRUE),
 ('owner@demo.test',     '$2b$12$PLACEHOLDER_HASH_REPLACE_ME', 'Olivia Owner',    2, TRUE),
 ('manager@demo.test',   '$2b$12$PLACEHOLDER_HASH_REPLACE_ME', 'Marco Manager',   3, TRUE),
 ('tenant1@demo.test',   '$2b$12$PLACEHOLDER_HASH_REPLACE_ME', 'Tina Tenant',     4, TRUE),
 ('tenant2@demo.test',   '$2b$12$PLACEHOLDER_HASH_REPLACE_ME', 'Tomas Tenant',    4, TRUE),
 ('maint@demo.test',     '$2b$12$PLACEHOLDER_HASH_REPLACE_ME', 'Mia Maintenance', 5, TRUE),
 ('leasing@demo.test',   '$2b$12$PLACEHOLDER_HASH_REPLACE_ME', 'Lara Leasing',    6, TRUE),
 ('accountant@demo.test','$2b$12$PLACEHOLDER_HASH_REPLACE_ME', 'Alan Accountant', 7, TRUE);

INSERT INTO properties (name, address_line, city, property_type, description, owner_user_id) VALUES
 ('Sampaguita Residences', '12 Demo Street', 'Demo City', 'Apartment', 'Fictional apartment complex', 2);
INSERT INTO property_staff (user_id, property_id) VALUES (3,1),(7,1);
INSERT INTO buildings (property_id, name, floors) VALUES (1,'Building A',4),(1,'Building B',3);
INSERT INTO units (building_id, unit_number, unit_type, rental_rate) VALUES
 (1,'101','Studio',8000),(1,'102','1BR',12000),(1,'201','2BR',16000),(2,'101','1BR',11500);
INSERT INTO tenants (user_id) VALUES (4),(5);

-- Tina: active lease on A-101 (prepared by leasing officer 7, approved by manager 3)
INSERT INTO leases (tenant_id, unit_id, start_date, end_date, monthly_rent, deposit, status,
                    prepared_by, approved_by, approved_at)
VALUES (1, 1, CURRENT_DATE - INTERVAL '120 days', CURRENT_DATE + INTERVAL '45 days', 8000, 16000,
        'Active', 7, 3, now());

INSERT INTO rent_bills (lease_id, period_start, period_end, due_date, amount, created_by) VALUES
 (1, date_trunc('month', CURRENT_DATE - INTERVAL '2 months')::date,
     (date_trunc('month', CURRENT_DATE - INTERVAL '1 month') - INTERVAL '1 day')::date,
     (date_trunc('month', CURRENT_DATE - INTERVAL '2 months') + INTERVAL '4 days')::date, 8000, 8),
 (1, date_trunc('month', CURRENT_DATE - INTERVAL '1 month')::date,
     (date_trunc('month', CURRENT_DATE) - INTERVAL '1 day')::date,
     (date_trunc('month', CURRENT_DATE - INTERVAL '1 month') + INTERVAL '4 days')::date, 8000, 8);

-- First bill fully paid; second bill partially paid -> overdue with balance
INSERT INTO payments (lease_id, amount, method, reference_no, paid_on, recorded_by) VALUES
 (1, 8000, 'Bank Transfer', 'DEMO-0001', CURRENT_DATE - 50, 8),
 (1, 3000, 'Cash',          NULL,         CURRENT_DATE - 10, 8);
INSERT INTO payment_allocations (payment_id, rent_bill_id, amount) VALUES (1,1,8000),(2,2,3000);

INSERT INTO utility_bills (lease_id, utility_type, period_start, period_end, due_date, amount, created_by)
VALUES (1,'Water', CURRENT_DATE - 40, CURRENT_DATE - 10, CURRENT_DATE - 5, 650, 8);

INSERT INTO maintenance_requests (unit_id, submitted_by, category, priority, description)
VALUES (1, 4, 'Plumbing', 'High', 'Kitchen sink is leaking (demo data).');
INSERT INTO maintenance_assignments (request_id, staff_user_id, assigned_by) VALUES (1, 6, 3);
UPDATE maintenance_requests SET status = 'Assigned' WHERE request_id = 1;

INSERT INTO rental_applications (applicant_user_id, unit_id, desired_start_date, occupants)
VALUES (5, 2, CURRENT_DATE + 30, 2);
