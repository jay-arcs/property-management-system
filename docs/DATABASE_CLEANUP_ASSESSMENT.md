# Database Cleanup Assessment: Haven PMS (inspection only)

Date: 2026-12-11. Prepared by: Claude, at the owner's request.
**Nothing was changed.** Every query ran as `pms_app` inside `BEGIN READ ONLY` with `default_transaction_read_only=on`, and ended with `ROLLBACK`. No file, backup, password, setting or record was changed. The only new file is this report.
Counts are as of 2026-12-11. Dates are the database's UTC dates, so a few look one day earlier than local time.

## 1. Database connection overview

| Item | Value |
|---|---|
| Database | `property_mgmt` |
| Host | `localhost` (the server answered on `::1`, the local machine) |
| Port | 5432 |
| User used for this inspection | `pms_app` (the application's own account, password from `.env`, not displayed) |
| Server | PostgreSQL 18.6, Windows, 64-bit |
| Environment | `NODE_ENV=development`; uploads in `./uploads` |

**This is the intended local development database.** It is the same database the application and every smoke test use. Its data matches the project history: demo accounts from `seed.sql`, Phase 5 test runs and lease 146.

**Permissions of `pms_app` matter for any cleanup:**
- It **cannot DELETE** from `users`, `tenants`, `properties`, `buildings`, `units`, `leases`, `payments` or any other business table.
- It can DELETE only from `session`, `mfa_recovery_codes`, `notice_recipients` and `property_staff`.
- Any real deletion would need the `postgres` superuser, which only the owner can use.

## 2. Table inventory (29 tables, 6 views)

| Table | Rows | Protection in the database |
|---|---:|---|
| audit_logs | 9,605 | Append-only (trigger blocks UPDATE and DELETE) |
| buildings | 86 | |
| complaint_responses | 103 | Permanent (no UPDATE or DELETE) |
| complaints | 88 | DELETE blocked |
| contracts | 22 | Permanent (no UPDATE or DELETE) |
| inspections | 67 | |
| lease_amendments | 44 | |
| leases | 178 | DELETE blocked; approved leases locked |
| maintenance_assignments | 111 | |
| maintenance_notes | 92 | Permanent |
| maintenance_requests | 120 | DELETE blocked |
| mfa_recovery_codes | 580 | |
| notice_recipients | 1,439 | |
| notices | 1,229 | |
| payment_allocations | 82 | Permanent |
| payments | 62 | DELETE blocked; only reversal allowed |
| properties | 78 | |
| property_staff | 37 | |
| record_history | 1,588 | Permanent |
| rent_bills | 82 | DELETE blocked; void instead |
| rental_applications | 241 | DELETE blocked; closed statuses are final |
| roles | 7 | Read-only for the app |
| session | 99 | (all 99 already expired) |
| system_settings | 1 | (`lease_expiry_warning_days`) |
| tenant_registrations | 59 | DELETE blocked; Approved and Rejected are final |
| tenants | 18 | |
| units | 421 | |
| users | 141 | |
| utility_bills | 19 | DELETE blocked; void instead |

Views: `v_expired_leases`, `v_expiring_leases`, `v_pending_maintenance`, `v_rent_bill_balances`, `v_unit_occupancy`, `v_utility_bill_balances`.

## 3. Foreign keys and dependencies

There are 60 foreign keys. Every one is `NO ACTION`, so the database refuses to delete a parent while any child row points to it. There are no cascades.

| Parent | Children that point to it |
|---|---|
| users | 30 columns, including **audit_logs.actor_user_id**, record_history.actor_user_id, payments.recorded_by, rent_bills.created_by, leases.prepared_by/approved_by, rental_applications (applicant, decided_by, cancelled_by), tenants.user_id, tenant_registrations (user_id, reviewed_by), mfa_recovery_codes, notice_recipients, notices.created_by, property_staff, properties.owner_user_id, maintenance_* , complaints.assigned_to, complaint_responses.author_id, inspections, contracts.uploaded_by, lease_amendments, utility_bills.created_by, users.created_by |
| tenants | leases, complaints |
| properties | buildings, property_staff |
| buildings | units |
| units | leases, rental_applications, maintenance_requests, complaints, inspections |
| rental_applications | leases.application_id, record_history |
| leases | payments, rent_bills, utility_bills, contracts, lease_amendments, record_history |
| payments, rent_bills, utility_bills | payment_allocations |
| maintenance_requests | maintenance_assignments, maintenance_notes, record_history |
| complaints | complaint_responses, record_history |
| inspections, lease_amendments | record_history |
| notices | notice_recipients |
| roles | users |

**What this means in practice:**
- `audit_logs` points to users and can never be changed or deleted. So **any account that appears in the audit log can never be deleted**, only deactivated. That covers 128 of the 141 accounts.
- `record_history`, payments, bills, contracts and applications are also permanent. So any property, unit, lease or tenant that has them can only be closed (archived, terminated, withdrawn), never deleted.

## 4. User account inventory (141 accounts)

There are 14 active and 127 inactive accounts. No password hashes, MFA secrets or recovery codes were read or are shown here.

### 4a. The nine seeded demo accounts and qa.admin (all active, all MFA enrolled)

| ID | Email | Role | Notes |
|---:|---|---|---|
| 1 | admin@demo.test | Administrator | 1,460 audit rows; created 78 accounts; reviewed 58 registrations |
| 2 | owner@demo.test | Property Owner | Owns properties 1, 16, 18, 29 |
| 3 | manager@demo.test | Property Manager | Staff on 33 properties; approved 136 leases |
| 4 | tenant1@demo.test | Tenant (tenant 1) | 152 leases, 178 applications, 84 complaints, 96 maintenance requests (almost all test-generated) |
| 5 | tenant2@demo.test | Tenant (tenant 2) | 23 leases (lease 13 Active), 60 applications |
| 6 | maint@demo.test | Maintenance Staff | 91 jobs, 47 inspections |
| 7 | leasing@demo.test | Leasing Officer | Prepared 153 leases; decided 122 applications |
| 8 | accountant@demo.test | Accountant | 5 payments, 25 rent bills; not assigned to any property |
| 9 | accountant2@demo.test | Accountant | 57 payments, 57 rent bills, 18 utility bills; staff on properties 1 and 18 |
| 15 | qa.admin@demo.test | Administrator | Second administrator used by `smoke-mfa` (MFA reset and separation of duties); created 53 test accounts |

### 4b. Other active accounts

| ID | Email | Name | Role | Records |
|---:|---|---|---|---|
| 35 | mfa.phone.test@demo.test | Clarence Tenant | Tenant | Created by admin 2026-11-29; MFA enrolled; 65 audit rows; no tenant row, lease or application |
| 48 | tenant3@demo.test | Ryan Tenant | Tenant | Approved registration (2026-12-06); tenant 11; no lease, application or complaint |
| 116 | joshuatenant@demo.test | Joshua Tenant | Tenant | Temporary password; **no records at all** (no audit row, no tenant row) |
| 117 | test.reg2@demo.test | Test 2 Tenant | Tenant | Temporary password; approved registration; tenant 107; nothing else |

### 4c. Inactive accounts created by tests (127)

| Group (email pattern) | Count | Role(s) | Created by | What they hold |
|---|---:|---|---|---|
| `mfa.<role>.<run>@demo.test` | 53 | All seven roles | qa.admin (smoke-mfa) | Audit rows (most), recovery codes (most), a few notices |
| `qa.<number>@demo.test` "QA User" | 20 | Accountant | admin (smoke-admin) | 9 to 16 audit rows each |
| `qa.owner.<number>@demo.test` "QA Owner B" | 19 | Property Owner | admin (smoke-property-access) | 2 notices each; no audit rows |
| `maint2.<number>@demo.test` "Second Maint" | 20 | Maintenance Staff | admin (smoke-maintenance) | 1 job assignment and 2 notices each |
| `reg.<number>.a@demo.test` "Reg Test" | 10 | Tenant | admin (smoke-registration) | Registration, tenant row, a few audit rows |
| `e2e.<number>@demo.test` "E2E Tenant" | 3 | Tenant | admin (smoke-e2e) | Full story each: lease (Terminated), paid bill and payment, application, maintenance request, complaint, notices, history |
| manual.test1@demo.test (Donald Tenant), test.reg4@demo.test (Test 4 Tenant) | 2 | Tenant | admin | Registration or audit rows |

**Accounts with no records pointing to them (6):** 19, 26, 38, 138, 155 (`mfa.leasing-officer.*`, inactive) and 116 (joshuatenant, active). These are the only accounts a `postgres` DELETE could remove without breaking a foreign key.

## 5. Operational record counts by status

| Records | Breakdown |
|---|---|
| Properties (78) | 5 not archived: 1 Sampaguita Residences, 15 Combastute, 16 Applications scope test, 18 Example Property, 43 Example 3; 73 archived (test properties, plus 14 SLAC Residences and 29 Example 2 Property made by hand) |
| Buildings / units | 86 buildings; 421 units (157 archived; 130 of the units are inside archived properties) |
| Leases (178) | Active 2, Expired 1, Pending Approval 24, Draft 18, Terminated 133 |
| Applications (241) | Approved 47, Cancelled 80, Pending 32, Under Review 22, Withdrawn 60 |
| Registrations (59) | Approved 16, Rejected 40, Needs Correction 2, Pending Approval 1 |
| Payments (62) | 19 reversed; total 153,150.00; paid dates 2026-08-25 to 2026-12-09 |
| Rent bills (82) / utility bills (19) | 38 rent bills voided; no utility bill voided |
| Maintenance requests (120) | Completed 50, Cancelled 68, Assigned 1, Pending 1 |
| Complaints (88) | Resolved 46, Withdrawn 41, Under Review 1 |
| Inspections (67) | Completed 24, Cancelled 42, Scheduled 1 |
| Contracts (22) | All 22 files are on disk in `uploads/contracts` (22 files, about 57 KB), with no missing and no extra files |
| Notices (1,229) | General 587, Maintenance 435, Inspection 179, Rent Due 24, Lease Expiry 4; 16 are titled "P2 test notice" |
| record_history (1,588) | Applications 643, maintenance 500, complaints 324, inspections 121 |

## 6. Property and operational data inventory

### Properties that are not archived
| ID | Name | Owner | Created | Contents | Evidence |
|---:|---|---|---|---|---|
| 1 | Sampaguita Residences | owner@ | 2026-10-14 (seed) | 3 buildings, 272 units (154 live), staff manager, leasing and accountant2. Leases: Active 2, Pending 24, Draft 16, Expired 1, Terminated 110. 176 applications, 59 payments, 113 maintenance requests, 81 complaints, 47 inspections | Seed property, but most of its contents are test data (see below) |
| 15 | Combastute | none | 2026-11-07, by manager | 2 buildings, 2 units, Draft lease 30 (tenant1, from application 6) | Created by hand in the browser; not by a test |
| 16 | Applications scope test | owner@ | 2026-12-08 | 1 building, 16 units, 17 applications (tenant2 Pending) | Name and creator are `smoke-applications` (reused every run) |
| 18 | Example Property | owner@ | 2026-12-09, by manager | 1 unit (101), application 35 Pending, Draft lease 146 (tenant1); staff manager, leasing, accountant2 | Owner's browser checks (Phase 5 B1) |
| 43 | Example 3 | none | 2026-12-09, by admin | No buildings | Created by hand, archived twice and restored |

### Test-generated contents of property 1 (Sampaguita Residences)

**Seed records (keep):** buildings A and B; units 101, 102, 201 (A) and 101 (B); lease 1 (now Expired); application 1 (tenant2, unit 102, which became the Active lease 13); 2 payments; 2 rent bills; 1 utility bill; 1 maintenance request. Leases 2 and 3 were made on the same day by the first test run, not by the seed.

**Test records:**
- **Units.** About 150 live test units: names `AP<run>-<n>` from `smoke-applications` and `S<run>` from `smoke-leasing`; `S...` units are Under Maintenance. Plus building C (C101, 2026-12-06), unit C365564 and archived units such as T96714.
- **Leases.** 22 Pending Approval with no application, on `S...` units, all for tenant1 from `smoke-leasing`. 16 Draft from applications on `AP...-5` units (`smoke-applications`). About 110 Terminated test leases. Pending Approval leases 14 (unit 101) and 29 (unit 201) from earlier test applications. Active lease 19 for tenant1 on unit 101.
- **Applications.** 53 open test applications: tenant1 Under Review on `AP...-1` units; tenant2 Pending on `AP...-2` (property 16) and `AP...-3` units.
- **Finance.** 57 payments and their bills on terminated tenant1 leases (accountant2, `smoke-finance`), one reversed per lease.
- **Other.** Most of the 113 maintenance requests, 81 complaints and 47 inspections.

### Open operational items
| Type | ID | Status | Unit | Created | Likely source |
|---|---:|---|---:|---|---|
| Maintenance | 6 | Assigned | 1 (101) | 2026-11-08 | Unclear (before the automated history tests) |
| Maintenance | 78 | Pending | 4 (B-101) | 2026-12-09 | Test run |
| Complaint | 53 | Under Review | 4 | 2026-12-09 | Test run |
| Inspection | 25 | Scheduled | 1 | 2026-12-09 | Test run |
| Registration | 12 (reg.685138.a) | Needs Correction | | 2026-12-09 | smoke-registration |
| Registration | 34 (test.reg1) | Needs Correction | | 2026-12-09 | Manual test |
| Registration | 36 (test.reg3) | Pending Approval | | 2026-12-09 | Manual test |
| Application | 2 (tenant2, unit T96714) | Approved, no lease | 9 (archived) | 2026-10-14 | Seed or early test |

## 7. Audit and security records

| Record | Count | Notes |
|---|---:|---|
| audit_logs | 9,605 | 2026-10-14 to 2026-12-10. LOGIN 1,975; ACCESS_DENIED 1,873; LOGIN_PASSWORD_VERIFIED 383; LOGIN_FAILED 105; MFA_VERIFY_FAILED 97; MFA_ENROLLED 65; MFA_RECOVERY_CODE_USED 19; MFA_LOCKED 12; MFA_RESET_BY_ADMIN 6; USER_DEACTIVATED 139; PASSWORD_RESET_BY_ADMIN 26 and so on. 122 rows have no actor (public registration, failed sign-ins, the expiry job) |
| mfa_recovery_codes | 580 | 58 accounts with 10 codes each; 3 used. 41 of these accounts are inactive test accounts |
| MFA enrolment | 58 accounts | All 10 accounts in 4a, mfa.phone.test, and 47 inactive test accounts (their encrypted secrets stay on the user row) |
| session | 99 | All expired; the session store removes them on its own |
| record_history | 1,588 | Insert-only activity history |

## 8. Migration history

- **There is no migration-history table.** Migrations are run by hand and recorded in `MASTER_HANDOVER.md` section 2 ("001 to 010 applied").
- I checked the database for the objects each migration creates. **All 10 are present:**
  - 001: `apply_lease_amendment`, `protect_leases`.
  - 002: the financial triggers.
  - 003: `complaint_responses`, `maintenance_notes`, `notices.dedupe_key`.
  - 004: the contract trigger.
  - 005: the MFA columns.
  - 006: `tenant_registrations`.
  - 007: the age trigger.
  - 008: `record_history` and the maintenance columns.
  - 009: the complaint columns and trigger.
  - 010: the application cancel columns and triggers.
- Rollback scripts exist for 008 to 010 in `database/rollback`.
- **Not applied:** migrations 011 and 012 (P4 and P5) do not exist yet.

## 9. Accounts recommended for retention (RETAIN)

| Target role | Account | Why |
|---|---|---|
| Administrator | admin@demo.test (1) | Seed account; enrolled; holds the review and audit history |
| Property Owner | owner@demo.test (2) | Owns the main property |
| Property Manager | manager@demo.test (3) | Staff on property 1 |
| Leasing Officer | leasing@demo.test (7) | Staff on property 1 |
| Accountant | accountant@demo.test (8) | Seed account |
| Maintenance Staff | maint@demo.test (6) | Seed account |
| Tenant | tenant1@demo.test (4), tenant2@demo.test (5) | Seed tenants; tenant2 has the real-looking Active lease 13 |

## 10. Accounts that appear unnecessary

| Accounts | Classification | Evidence | Recommended action |
|---|---|---|---|
| 127 inactive test accounts (section 4c) | CANDIDATE FOR CLEANUP, **already done** | Created by test scripts (pattern, name, creator, same-day batches) and deactivated by their own clean-up | **No further action.** They cannot be deleted (audit rows), and deactivated accounts cannot sign in. Optionally delete the 5 with no records (19, 26, 38, 138, 155); this needs `postgres` and has almost no benefit |
| joshuatenant@demo.test (116) | CANDIDATE | You said on 2026-12-10 it is not necessary; temporary password; no records at all | Deactivate (or delete with `postgres`: no dependencies) |
| test.reg2@demo.test (117) | CANDIDATE | You said it is not necessary; "Test 2 Tenant"; temporary password | Deactivate (tenant row 107 and registration stay) |
| accountant2@demo.test (9) | **NEEDS YOUR DECISION** | A second accountant beyond the target. It recorded 57 payments, is staff on properties 1 and 18, and `smoke-finance` needs two accountants (one assigned, one not) | Keep active if the tests must keep working; otherwise deactivate and change `smoke-finance`. Never delete |
| qa.admin@demo.test (15) | **NEEDS YOUR DECISION** | A second administrator beyond the target. `smoke-mfa` needs a second administrator, because an administrator can never reset their own MFA | Keep active if `run-all --mfa` must keep working; otherwise deactivate and drop `smoke-mfa` from the final checks. Never delete |
| mfa.phone.test@demo.test (35), "Clarence Tenant" | **NEEDS YOUR DECISION** | Created by admin on 2026-11-29; looks like your own phone-MFA check; MFA enrolled; no tenant data | Deactivate if it was only a test |
| tenant3@demo.test (48), "Ryan Tenant" | **NEEDS YOUR DECISION** | Realistic name, approved registration, but no lease or application | Deactivate if it is not part of the demo story |

## 11. Records recommended for preservation (PRESERVE / DO NOT DELETE)

- **Audit and security:** all 9,605 `audit_logs` rows, the `record_history` rows, all `mfa_recovery_codes`, and the MFA fields on user rows. The audit log is append-only by design; deleting it would also hide security events.
- **Finance:** all 62 payments (including the 19 reversals), 82 rent bills, 19 utility bills and 82 allocations. Each is protected by a trigger; corrections are reversal or void only.
- **Contracts:** all 22 contract rows and their 22 files in `uploads/contracts`. They are permanent rows with a SHA-256 hash, so a missing file would break downloads.
- **Lease history:** all Terminated and Expired leases (133 + 1) and lease amendments.
- **Registrations, applications, complaints and maintenance:** closed ones are final by design.
- **Seed data:** properties, buildings, units 1 to 4, leases 1 to 3, and the seed payments and bills.
- **Database structure:** the migration objects, triggers, views, `roles` and `system_settings`.
- **Records that must stay if an account is deactivated:** the user row itself (the audit log and history point to it), its tenant row, registrations, applications, leases, payments it recorded, bills it created, notices it sent, and its history and audit rows. Deactivation already ends the account's sessions.

## 12. Cleanup candidates with evidence

**None of these can be deleted;** each one can only be closed through the normal workflow.

| # | Records | Current status | Dependencies | Evidence it is test data | Recommended action | Effect on other modules |
|---|---|---|---|---|---|---|
| C1 | Registrations 12, 34, 36 | Needs Correction (2), Pending Approval (1) | None (no account yet) | Test email names; created 2026-12-09 during testing | Reject, with the reason "test data" | Leaves the Admin registration queue empty |
| C2 | 53 open test applications (tenant1 Under Review on `AP…-1`; tenant2 Pending on `AP…-2` and `AP…-3`) | Pending / Under Review | Units; history | Units named `AP<run>`; one batch per `smoke-applications` run | Tenant withdraws them (existing workflow), or staff reject them | Clears the "Needs your attention" counts on manager and leasing dashboards |
| C3 | Application 2 (tenant2, archived unit T96714) | Approved, no lease | Unit 9 | From 2026-10-14, on an archived test unit | Staff release it (existing "release" workflow) | Frees tenant2's approved-application count |
| C4 | 22 Pending Approval leases without application (on `S…` units; IDs 3, 6, 10, 25, 32, 39, 47, 55, 62, 67, 75, 83, 92, 102, 107, 113, 122, 132, 141, 152, 163, 174) | Pending Approval | Units (held), history | `smoke-leasing` units `S<run>` | **No safe way today**: approving would make real leases. Needs P5 "return / cancel draft" (migration 012), then cancel. | They hold their units, so the units cannot be archived until the leases are closed |
| C5 | 16 Draft leases from test applications (23, 33, 63, 68, 76, 84, 93, 97, 108, 117, 126, 127, 136, 147, 158, 169) | Draft | Applications (Approved), units | `AP<run>-5` units | Same as C4: needs P5 cancel-draft | Same as C4 |
| C6 | Leases 14 (tenant1, unit 101, application 7) and 29 (tenant1, unit 201, application 21) | Pending Approval | Applications, units 1 and 3 | Created 2026-12-04 and 2026-12-08 during Phase 3 testing, on seed units | **NEEDS YOUR DECISION:** cancel after P5, or approve if meant for the demo | Unit 101 also has Active lease 19 for tenant1 |
| C7 | About 150 live test units in property 1 (`AP…`, `S…`, `C365564`, building C with `C101`) | Available / Under Maintenance | Leases, applications | Test-run names and dates | Archive (manager, existing workflow) after C2 to C5 are closed | The unit lists and occupancy reports become accurate |
| C8 | Property 16 "Applications scope test" | Active | 16 units, 17 applications | Test name; `smoke-applications` reuses it every run | Archive after C2 (Administrator, existing workflow) | `smoke-applications` will recreate it at its next run |
| C9 | Open items: maintenance 78, complaint 53, inspection 25 | Pending / Under Review / Scheduled | History | Created 2026-12-09 during test runs | Cancel / resolve / cancel through the screens | Dashboard counts |
| C10 | Maintenance 6 (unit 101) | Assigned | Assignment to maint@ | 2026-11-08; source unclear | **NEEDS YOUR DECISION** | Maintenance dashboard |
| C11 | Properties 15 "Combastute", 18 "Example Property", 43 "Example 3" | Active | Property 15 has Draft lease 30. Property 18 has Draft lease 146 and application 35. Property 43 is empty. | Created by hand in the browser during your checks | **NEEDS YOUR DECISION:** archive (property 43 can be archived now; 15 and 18 only after their draft leases are closed, which needs P5) | Property pickers and lists |
| C12 | 99 expired sessions | Expired | None | Expired | No action; the session store removes them | None |
| C13 | 16 "P2 test notice" notices and other test notices | Sent | notice_recipients | Title | Keep (notices are part of the record), or delete only the recipient rows so they disappear from inboxes | Notification counts |
| C14 | Recovery codes of 41 inactive test accounts | Unused | Users | Test accounts | Keep (MFA records are protected; the accounts cannot sign in anyway) | None |
| C15 | Entries for test accounts in `tests/.mfa-secrets.json` | File (not database) | Tests | Test accounts | Optional: remove entries for inactive accounts; keep the 10 in section 4a | The tests need the entries for the 10 active accounts |

## 13. Records that cannot safely be deleted

- **Any user with audit rows (128 accounts),** any tenant with leases or complaints, and any property, building or unit with leases, applications, maintenance, complaints or inspections. The foreign keys block it, and the audit and history triggers make the children permanent.
- **Leases, payments, rent and utility bills, allocations, contracts, registrations, applications, maintenance requests, complaints, complaint responses, maintenance notes, record history and audit logs.** Database triggers forbid deleting them.
- **The 3 E2E test tenants (129, 135, 152)** each have a lease, a paid bill and a payment. Their financial history must stay.
- **Workarounds:** removing any of these would mean turning off triggers or foreign keys as `postgres`. That would break the integrity rules the project is built on, and you have ruled it out.

## 14. Recommended cleanup order (for a later, separately approved plan)

1. Agree the decisions in sections 10 and 12 (accountant2, qa.admin, mfa.phone.test, tenant3, leases 14 and 29, maintenance 6, properties 15, 18, 43).
2. Take and **verify** the backup (section 15). Stop the tests and avoid sign-ins during the clean-up.
3. Reject the test registrations (C1).
4. Withdraw or reject the open test applications (C2), and release application 2 (C3).
5. Build P5 "return / cancel draft" (migration 012, separate approval). Then cancel the test Draft and Pending Approval leases (C4, C5, C6), the children before their units.
6. Cancel or resolve the open test maintenance, complaint and inspection items (C9, C10).
7. Archive the test units in property 1 (C7). Then archive property 16 and the agreed properties among 15, 18 and 43 (C8, C11).
8. Remove staff assignments on archived test properties (optional; `property_staff` rows).
9. Deactivate the agreed active accounts (joshuatenant, test.reg2 and any decided in section 10).
10. Optional: delete the 6 accounts with no records (needs `postgres`).
11. Verify with read-only counts (the same queries as this report) and a browser check of each role. **Do not run the full test set straight after**, because each run adds new test data (see section 16).

All steps use the application's own workflows, so each change is audited. No step deletes a parent while its children remain.

## 15. Backup and verification requirements (before any cleanup)

**Make these four backups:**
1. **Full database dump.** Run `pg_dump -Fc` as `pms_app` (password from `.env`, never typed into chat). Save it to `G:\My Drive\PMS-Backups\property_mgmt_before_cleanup_<date-time>.dump`.
2. **Roles and settings.** Run `pg_dumpall --globals-only` as `postgres`, by the owner. This keeps the database roles if a restore is ever needed on a new server.
3. **Uploaded files.** Copy all of `uploads/` (22 contract files) to the same backup folder, for example as a zip.
4. **Secrets, stored separately from the dump.** These are `.env` (it holds the MFA encryption key; without it no enrolled user can sign in after a restore) and `tests/.mfa-secrets.json`. Keep them in your password manager or an encrypted location.

**Then verify them:**
- **Dump readable:** `pg_restore --list <file>` lists every table without errors.
- **Dump restores:** restore into a temporary database (for example `property_mgmt_verify`, created by `postgres`). Compare the row counts of every table with section 2, then drop the temporary database.
- **Files match the database:** the uploads copy has 22 files. Each file's SHA-256 (`Get-FileHash`) matches the `sha256` column in `contracts`.
- **Checksums recorded:** record a SHA-256 of the dump file and the zip in a short text file next to them.

**Existing backups:** the project's own `backups/` folder (ignored by Git) holds `before-C1` to `before-C5` and `mfa-secrets.before-fix.json`. That last file is an older copy of test MFA secrets. **NEEDS YOUR DECISION:** move it to secure storage or delete it. I did not open it.

## 16. Risks and effects on the application

- **The tests will add test data again.** Every `run-all` run creates new accounts, properties, units, leases, payments and notices, as shown in section 4c. A cleaned database will stay clean only if the final tests run *before* the clean-up, or against a separate test database. A separate database is suggested as a future requirement.
- **Removing qa.admin or accountant2 breaks tests.** Deactivating either makes `smoke-mfa` or `smoke-finance` fail. Changing the account structure to exactly 8 therefore needs test changes or dropping those tests from the final checks.
- **Lease closure needs P5.** No current workflow can cancel a Draft or Pending Approval lease. Changing their status directly in SQL would skip the audit and history the application writes, and calling them "Terminated" would misrepresent them.
- **Archiving is blocked by held units.** Draft and Pending leases and approved applications hold units (`unitHeldSql`), so order matters (section 14).
- **The MFA key is critical.** Restoring the dump without the same `MFA_ENCRYPTION_KEY` locks every enrolled user out.
- **Shared demo accounts.** tenant1 and tenant2 carry hundreds of test rows that cannot be removed. Their history pages will stay long even after the clean-up. The only way to a truly clean history is a **fresh database** (schema, migrations 001 to 010 and seed, then re-enrolling MFA). That would **discard all audit and financial history**, so it conflicts with the protected-data rules, and it should only be chosen by your explicit decision.
- **Reports and dashboards.** Archiving and closing records changes occupancy, collection and attention counts. This is expected, but numbers in earlier screenshots or test records will no longer match.
