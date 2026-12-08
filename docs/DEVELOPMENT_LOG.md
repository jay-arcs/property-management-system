# Development Log: Property Rental and Property Management System ("Haven")

Active branch: `feature/pms-enhancements` (never develop on `main`).
Rule: a feature is marked **Done** only after the project owner has tested it and reported the result.

## Entry format
Date | Phase / task | Decision or change | Files added | Files modified | Test result | Commit | Pushed?

---

## 2026-12-06: Phase 0 (assessment and baseline)

**Context.** Development moved from Claude Account 3 to this account (usage limit). Same project, no restart.

**Verified baseline (project owner's own command output).**
- Branch: `feature/pms-enhancements`
- Latest commit: `1bcacd4` "Update property management system"
- Local and `origin/feature/pms-enhancements` in sync; working tree clean.
- `MFA_REQUIRED=false` (development setting; must be `true` for the final demo).

**Reconciliation note.** `HANDOVER_BACKUP_PAUSE_2026-12-06.md` section 1.3 lists MFA browser screens as missing. The source and `docs/testing/mfa-test-record.md` show them implemented and tested (smoke-mfa: 103 passed, 0 failed). That section is out of date.

**Approved decisions (do not re-ask).**
1. Tenant registration: separate `tenant_registrations` table; administrator Approve / Reject / Request Corrections; approval creates the user account and tenant profile in ONE transaction; pending/rejected cannot use the tenant dashboard; reference number, status checking, audit history, rate limiting.
2. No ordinary permanent deletes. Use Archive / Void / Cancel / Withdraw / Reject / Terminate, with reasons and audit history.
3. Property Owner may view tenant names, unit numbers, lease dates, rent, deposits and lease status for OWN properties only. Sensitive personal and authentication data stays protected. Enforced on the backend.
4. New maintenance requests require a title. Existing records without one display their category.
5. Tenant editing: complaints while Open and without responses; maintenance while Pending; applications only at permitted correction stages; finalized leases and restricted records are never directly edited.
6. Build a shared UI kit at the start of Phase 4. Keep the navy and teal identity. No new frameworks; system fonts and inline SVG only (security headers block external fonts/images).

**Intentionally not done.**
- Backup and restore: paused. Resume only on explicit instruction.
- No migration of demo accounts to Gmail; no email verification.

**Housekeeping findings.**
- `database/roles.sql` had a hardcoded password literal. Owner states the real password was already changed. The old literal remains in git history (commit `2e67838`), so it must never be reused. File now uses a placeholder.
- `database/schema.sql` does not include migrations 001 to 008 (open).
- Leftover `/api/admin/ping` route in `backend/server.js` (open).
- Smoke tests leave test data behind (open).
- `/api/tenants/me` returns 404 for a tenant without a tenants row (open; relevant to Phase 2).

**Files in this step.**
- Added: `docs/DEVELOPMENT_LOG.md`, `docs/MASTER_HANDOVER.md`
- Modified: `database/roles.sql` (password literal replaced by `CHANGE_ME_STRONG_PASSWORD`)

**Test result:** none required (documentation and a placeholder only).
**Commit:** `7888cb6` | **Pushed:** yes (origin in sync, owner output 2026-12-06)

---

## 2026-12-06: Phase 1 (role and permission review)

**Method.** Read the backend routes and access helpers (`services/access.js`, `services/leasingAccess.js`, `middleware/auth.js`, and every file in `backend/routes/`). Matrix is in `docs/PERMISSION_MATRIX.md`.

**Result.** The four required security policies are enforced on the backend (tenant privacy, financial security, maintenance access, lease protection). No authorization bugs were found. No backend changes were made.

**Decisions accepted by the owner.**
- Property Managers may create properties without administrator approval (documented design choice).
- Maintenance staff see the requesting tenant's name on assigned jobs (needed to do the work).
- Inspection findings are protected in code but not by a database trigger (documented limitation).

**New permission needed in Phase 2.** The Administrator must read and decide on tenant registrations. Limited to registration data only. Administrator keeps no access to leases, payments or applications.

**Files in this step.** Added: `docs/PERMISSION_MATRIX.md`. Modified: `docs/DEVELOPMENT_LOG.md`, `docs/MASTER_HANDOVER.md`.
**Test result:** none required (documentation only).
**Commit:** `f9b94ac` | **Pushed:** yes

---

## 2026-12-06: Phase 2 (tenant registration), delivery 1

**Built.** Public registration (`register.html`), reference number, status check (reference + email), correction and resubmission, administrator Registrations page (approve / reject / request corrections), approval creating the user and tenant profile in ONE transaction, in-app notice to administrators, audit events, rate limits, database trigger blocking deletes and changes to final registrations.

**Files added:** `database/migrations/006_tenant_registrations.sql`, `backend/routes/registrations.js`, `frontend/register.html`, `frontend/js/register.js`, `frontend/js/pages/registrations.js`, `tests/smoke-registration.js`.
**Files modified:** `backend/server.js` (mount), `frontend/js/app.js` (route), `frontend/index.html` (links, wording).
**Migration run by owner:** 006, all statements succeeded.
**Test result (owner-reported):** `smoke-registration.js` 48 passed, 0 failed.
**Commit:** `859a3a8` (the commit that contains the Phase 2 files) | **Pushed:** yes (origin in sync, owner output 2026-12-07)

---

## 2026-12-07: Phase 2B (minimum age, dialogs, future requirements): Done

**A. Minimum age 18.** Enforced on the server for new registrations AND resubmissions. Age is calculated by PostgreSQL from the server date (`CURRENT_DATE - 18 years`), never from the browser. The registration page asks the server for the cutoff (`GET /api/registrations/requirements`), limits the date picker and shows a message, but this is only a convenience: the API rejects under-18 birth dates with 400 even if the page is changed in developer tools. Leap day: a person born on 29 February counts as 18 from 1 March in years without a 29 February. Database backstop: migration `007_registration_minimum_age.sql` (trigger on insert and birth-date change).

**B. Temporary password delivery.** No code change (owner decision: Gmail/email postponed; keep the existing temporary-password mechanism). Future design recorded in `docs/FUTURE_REQUIREMENTS.md`.

**C. Dialogs.** `openDialog` in `frontend/js/ui.js` no longer closes when the area outside is clicked. All dialogs share this function. Cancel, Close and action buttons still work; the Esc key still closes dialogs (the recovery-codes dialog still blocks Esc until its codes are saved).

**Files added:** `database/migrations/007_registration_minimum_age.sql`, `docs/FUTURE_REQUIREMENTS.md`.
**Files modified:** `backend/routes/registrations.js`, `frontend/js/register.js`, `frontend/js/ui.js`, `tests/smoke-registration.js`, docs.

**Owner-reported results.**
- Migration 007 applied. Trigger `trg_registration_min_age` exists. Leap-year checks in `psql` passed.
- `tests/smoke-registration.js`: **54 passed, 0 failed.**
- Manual browser tests (date picker limit, under-18 message, valid registration, status check, a direct API call with a 2018 birth date returning 400, administrator approval, dialogs staying open on outside click, MFA recovery-codes dialog): reported as passed.

**Commit:** `5b261fb` | **Pushed:** yes

---

## 2026-12-07: Phase 3, step 1 (Maintenance): Done

**Decisions (owner).**
- Title required on new requests; old requests without a title show their category.
- The tenant may edit own request only while **Pending**. The tenant gives an "urgency" indication; the **manager** sets the real priority (starts at Normal).
- The manager may edit before Completed. Once the job is **In Progress**, changing the title, category or description needs a reason. Priority changes never need a reason but are always recorded. Completed and Cancelled requests are locked.
- A manager cancelling an Assigned or In Progress request must give a reason.
- Reassigning an In Progress job keeps it In Progress.
- Tenants see status changes and updates to their own request, never reasons, old/new values or internal work notes.
- One shared history table for all modules.

**Built.** Migration `008_maintenance_history.sql` (title, reported_urgency, delete guard, shared `record_history` table with one real foreign key per module, exactly one filled; SELECT and INSERT only for the app login; trigger blocks UPDATE and DELETE). Backend changes in the maintenance section of `operations.js`. New list and detail screens in `maintenance.js`. Rollback script `database/rollback/008_rollback_maintenance_history.sql`.

**Files added:** migration 008, rollback 008, `tests/smoke-maintenance.js`.
**Files modified:** `backend/routes/operations.js`, `frontend/js/pages/maintenance.js`, `tests/smoke-ops.js`.

**Owner-reported results.**
- Migration 008 ran without errors (`UPDATE 9`). `pms_app` privileges on `record_history` are SELECT and INSERT only. An UPDATE attempted as `postgres` was refused by the trigger.
- `tests/smoke-maintenance.js`: **52 passed, 0 failed.** `tests/smoke-admin.js`: **52 passed, 0 failed.**
- `tests/smoke-ops.js`: first run 64 passed, 1 failed (test assumed another tenant had no active lease; the demo data gives Tomas an Active lease on unit 102). The check now uses the accountant. Re-run: **65 passed, 0 failed.**
- Manual browser tests 1 to 9 (tenant, manager, maintenance staff): reported as passed.

**Not verified.** Old requests without a title were not checked separately in the browser. The finance, leasing, contracts, properties and MFA smoke tests were not re-run after this change.

**Commit:** `1cee59d` | **Pushed:** yes

---

## 2026-12-07: Repository check (owner output)

- `feature/pms-enhancements` at `114d201` (a merge of `main` into the branch), in sync with origin, clean tree. `origin/main` at `0eb23f2` (merge of pull request #2). `git diff --stat origin/main HEAD` printed nothing: `main` and the feature branch have the same files.
- The copies of `DEVELOPMENT_LOG.md` and `MASTER_HANDOVER.md` tracked in Git (`docs/`) were out of date (no mention of `1cee59d`). This update replaces them. Keep the files in `docs/` as the only copies.

---

## 2026-12-07: Phase 3, step 2 (Complaints): DONE (tested by owner 2026-12-08)

**Decisions (owner, approved).**
- A short title is required on new complaints; old complaints show their category.
- The tenant may edit own complaint (title, category, description) only while **Open** and with **no responses**. Staff may never edit the original complaint.
- The tenant may **withdraw** while Open or Under Review, with a reason. Withdrawn is final (a new complaint is filed instead).
- A tenant **follow-up** message is allowed only while Open or Under Review, only after a staff response, and not twice in a row. It never changes the original complaint.
- Resolved, Closed and Withdrawn complaints are locked for everyone.
- Notes: assigning a complaint moves it to Under Review, so the tenant edit window closes at assignment or the first response, whichever comes first.

**Built.**
- Migration `009_complaints_edit_withdraw.sql`: columns `title`, `withdrawn_at`, `withdrawal_reason`; status rule now allows `Withdrawn` (the old rule is found by its definition and replaced); rules for title length and for withdrawn complaints; trigger blocking deletes (uses `block_record_deletes()` from 008). Rollback `database/rollback/009_rollback_complaints.sql` (refuses to run while a Withdrawn complaint exists).
- New backend file `backend/routes/complaints.js`, mounted in `server.js` BEFORE `operations.js`. It handles file, list, search, detail, edit, follow-up, withdraw, assign, respond and resolve. Each state change locks the complaint row inside a transaction and writes a `record_history` entry; tenants see only `tenant_visible` entries with safe fields. Audit actions: COMPLAINT_FILED, COMPLAINT_UPDATED, COMPLAINT_FOLLOW_UP, COMPLAINT_WITHDRAWN, COMPLAINT_ASSIGNED, COMPLAINT_RESPONDED, COMPLAINT_RESOLVED, COMPLAINT_CLOSED. Notices: managers are told about tenant edits; the assignee (or managers) about follow-ups; assignee and managers about withdrawals.
- Frontend `complaints.js`: title, search, status filter incl. Withdrawn, Edit / Follow-up / Withdraw actions, Back button, breadcrumbs, activity history.

**Known limitation.** The older complaints block inside `backend/routes/operations.js` is no longer reached (the new router answers first). It is dead code and should be deleted in a later cleanup step, after this step is tested.

**Files added:** `database/migrations/009_complaints_edit_withdraw.sql`, `database/rollback/009_rollback_complaints.sql`, `backend/routes/complaints.js`, `tests/smoke-complaints.js`.
**Files modified:** `backend/server.js`, `frontend/js/pages/complaints.js`, `tests/smoke-ops.js` (two complaint calls now send a title), `docs/DEVELOPMENT_LOG.md`, `docs/MASTER_HANDOVER.md`, `docs/PERMISSION_MATRIX.md`.
**Migration run by owner:** 009 (as postgres, single transaction). Verified: new status rule, title and withdrawal rules, 3 new columns, no-delete trigger.
**Test result (owner-reported):** `smoke-complaints.js` 68 passed, 0 failed; `smoke-ops.js` 65 passed, 0 failed; `smoke-maintenance.js` 52 passed, 0 failed. Manual browser test (tenant, manager, leasing officer, privacy check): all steps passed.
**Commit:** (fill in) | **Pushed:** (fill in)

---

## Next: Phase 3, step 3 (Applications)
Plan to be approved by the owner before any code (tenant edit while Pending, staff edit with reason, release of an Approved application that has no lease).
