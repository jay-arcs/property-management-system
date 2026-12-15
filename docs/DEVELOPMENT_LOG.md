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
**Commit:** `4093afc` | **Pushed:** yes (merged through pull request #5)

---

## 2026-12-09: Phase 3, step 3 (Applications): DONE (tested by owner 2026-12-09)

**Decisions (owner, approved).**
- Tenant may edit own application (move-in date, occupants, remarks) only while **Pending**. The unit and the applicant can never be changed (withdraw and apply again instead).
- Property Manager and Leasing Officer (assigned properties only) may edit while Pending or Under Review: move-in date and occupants, **reason required**. Staff never change the applicant's remarks (403, audited as denied).
- New status **Cancelled**: an Approved application ended before any lease exists. Tenant: "Cancel application" (own). Staff: "Release unit" (assigned properties). Reason required in both cases and shown to the tenant; the staff dialog warns about this.
- Who started it is kept: `cancellation_source` = Tenant or Staff; history "Cancelled by applicant" or "Released by staff"; audit `APPLICATION_CANCELLED_BY_TENANT` or `APPLICATION_RELEASED_BY_STAFF`.
- Cancelling releases the unit at once. It is refused if any lease row (any status, including Draft) exists for the application. Rejected, Withdrawn and Cancelled are final. Tenant withdraw is unchanged (Pending or Under Review, no reason).

**Built.**
- Migration `010_applications_edit_cancel.sql`: columns `cancelled_at`, `cancelled_by`, `cancellation_reason`, `cancellation_source`; status rule and decision rule replaced (found by definition) as `chk_app_status` and `chk_app_decided`; rule `chk_app_cancelled` (all cancellation fields together, non-blank reason); trigger `trg_protect_applications` (no delete, identity fixed, final statuses, Approved only to Cancelled, never with a lease); trigger `trg_check_lease_application` on leases (application must be Approved; locks the application row). Rollback `database/rollback/010_rollback_applications.sql` (refuses while a Cancelled application exists).
- `backend/routes/leasing.js`: `PUT /api/applications/:id` (edit), `POST /api/applications/:id/cancel`; submit, review, decide, withdraw and lease-from-application now write `record_history` entries in the same transaction; cancel and lease creation lock the application row (cancel also the unit row), so the two can never both succeed. List search; `can_edit`, `can_withdraw`, `can_cancel`, `can_create_lease` flags. Tenants never see staff names, reasons or old and new values in history. New audit action `APPLICATION_UPDATED`; existing action names unchanged. Notices to the tenant (staff edit, release) and to property staff (tenant edit, tenant cancel).
- Frontend `applications.js`: Back button, Edit, Cancel application / Release unit dialogs, info notes, Cancelled filter, search, activity history, lease link for staff.

**Files added:** `database/migrations/010_applications_edit_cancel.sql`, `database/rollback/010_rollback_applications.sql`, `tests/smoke-applications.js`.
**Files modified:** `backend/routes/leasing.js`, `frontend/js/pages/applications.js`, `docs/DEVELOPMENT_LOG.md`, `docs/MASTER_HANDOVER.md`, `docs/PERMISSION_MATRIX.md`.
**Backup before migration:** `G:\My Drive\PMS-Backups\property_mgmt_before_migration010_20261209-141747.dump` (213,699 bytes, pg_dump custom format, checked with `pg_restore -l`).
**Migration run by owner:** 010 (as postgres, single transaction, no errors). Verified: 4 new columns, 3 new rules, 2 new triggers; 8 existing applications and 22 leases unchanged. Direct database attempts (rolled back) were refused: Cancelled back to Approved, lease from a Cancelled application, cancel with a lease, blank reason, unit change.
**Test result (owner-reported):** `smoke-applications.js`, `smoke-leasing.js`, `smoke-admin.js`, `smoke-ops.js`, `smoke-complaints.js`: all passed, 0 failed (exact counts not recorded). Database rows confirm the applications and leasing tests ran. In the 3 race runs the cancel won each time and the lease request was refused. Manual browser test (tenant, leasing officer, manager): all passed.
**Commit:** `e9fef24` (owner combined the Applications and Shared navigation commits; the original `32aba4e` no longer exists on the branch) | **Pushed:** yes (feature branch)

---

## 2026-12-10: Phase 3, step 4 (Shared navigation): DONE (tested by owner 2026-12-10)

**Decisions (owner, approved).**
- Frontend only: no backend change, no migration, no route or role change.
- Every detail page has one shared Back button, placed first, before all other header actions. Labels: Back to applications, complaints, maintenance, leases, inspections, properties, registrations.
- Back and the first breadcrumb return to the list as the user left it (filters, search, page). The saved list is kept per browser tab, validated before use (must be that list's own path plus a plain query, at most 500 characters), and cleared on sign-in, sign-out and session expiry. Anything invalid falls back to the plain list.
- Browser Back and Forward are not changed (no `history.back()`).
- Not found on a detail page shows "Back to <list>" (only if the role may open that list) plus "Go to dashboard". Access denied for a wrong role shows only "Go to dashboard".

**Built.**
- `ui.js`: `pageHeader` `back` option, `backButton`, `rememberList`, `listHref`, `clearListMemory`; last breadcrumb has the full title as a tooltip.
- `app.js`: list memory cleared on sign-in, sign-out and session expiry; Back link on the Not found and Access denied pages of detail routes.
- `app.css`: long last breadcrumb shortened with "…" (40 characters, 24 on mobile); at 720 px and below Back has its own row.
- Pages: the hand-written Back buttons in Applications, Complaints and Maintenance replaced by the shared one (same labels and targets); new Back buttons in Leases, Inspections and Properties; Registrations Back moved from the bottom to the header.

**Files modified:** `frontend/css/app.css`, `frontend/js/app.js`, `frontend/js/ui.js`, `frontend/js/pages/applications.js`, `complaints.js`, `inspections.js`, `leases.js`, `maintenance.js`, `properties.js`, `registrations.js`, `docs/DEVELOPMENT_LOG.md`, `docs/MASTER_HANDOVER.md`.
**Checks:** `node --check` on all 9 changed JavaScript files: OK. List-memory logic test (fake browser storage): 18 of 18 passed, including tampered values. Found and fixed: `*` in a search was wrongly rejected.
**Test result (owner-reported):** full browser checklist A to G passed: all 7 detail pages (Back and breadcrumbs, per role), filters, search and page kept, direct links, sign-out and session expiry clear saved lists, Not found and Access denied, browser Back and Forward, mobile at 390 px and 768 px, keyboard order.
**Commit:** `e9fef24` (see above; the original `a5558d3` no longer exists on the branch) | **Pushed:** yes (feature branch)

---

## 2026-12-10: Git history rewritten by the owner
The owner replaced the last commits: `e9fef24` "Complete Phase 3 applications and shared navigation" (same files as the earlier `32aba4e`, `18f0086`, `a5558d3`, `c7d2d8a`) and `c0b275f` "Improved pms modules, and registrations" (removes 22 comment lines from 9 files, no code change). From now on the owner commits and pushes; Claude never stages, commits or pushes. A local branch `backup-before-cleanup` keeps the old history (not on GitHub).

---

## 2026-12-10: Read-only assessment of the remaining work
Findings, recommendations and the phase plan P1 to P6 were reported to the owner and accepted. Summary: the property visibility problem came from missing staff assignments and a missing owner (not from broken SQL); Phase 3 Should items are missing except the individual-tenant notice (backend only); Could items are partly done; the email setup link stays postponed (`FUTURE_REQUIREMENTS.md`).

---

## 2026-12-10: P1 Property access and visibility, with P1b: DONE (tested by owner 2026-12-10)

**Cause found.** A property created by a manager had no owner (the form had no owner field) and only its creator assigned. Every role sees properties only through `properties.owner_user_id` (owners) or `property_staff` (managers, leasing officers, accountants), so the owner, leasing officer and accountant could not see the new property or its applications. Tenants saw every vacant unit, including units in properties nobody could process.

**Decisions (owner, approved).**
- Owners see only their own properties; managers, leasing officers and accountants only assigned properties; maintenance staff only assigned jobs and inspections; tenants only eligible units and their own records. The Administrator keeps the separation of duties: no access to applications, leases, bills or payments.
- Ownership is decided by the Administrator only (when adding a property, or on the Property access page). Editing a property cannot set, change or clear the owner (refused with 403 and audited; repeating the current owner unchanged is allowed).
- **P1b:** only the Administrator adds and archives properties. The Administrator and the assigned manager edit property details. Buildings, units, rent and unit archiving stay with the assigned manager.
- A property is **open for applications** when it is not archived and has at least one assigned, active user who still has the Property Manager role ("manager only"; a missing leasing officer is a warning, not a block).
- No database migration (existing `properties.owner_user_id` and `property_staff` are used).

**Built.**
- `services/access.js`: `openForApplicationsSql()` (the readiness rule above).
- `routes/leasing.js`: available units only from open properties; `POST /api/applications` re-checks inside its transaction while holding a shared lock on the property row (409 "This unit is not open for applications yet."). Existing applications are never changed.
- `routes/admin.js`: `GET /api/admin/property-access` (per property: owner, managers, leasing officers, accountants, open or not, issues; property and staff names only); `PUT /api/admin/properties/:id/owner` (set, change, clear; audited `PROPERTY_OWNER_CHANGED`; notices to the new and the former owner name only the property and city); removing staff takes the same property row lock, so removing the last manager blocks new applications at once.
- `routes/properties.js`: create (Administrator, optional owner and first manager, one transaction), edit (Administrator or assigned manager, owner never changed here; it used to be cleared when the field was left out), archive (Administrator); property detail returns the owner's name only.
- Frontend: Admin "Property staff" page became **Property access** (same address `#/admin/staff`): table with readiness badges and issues, Set owner, Assign staff, Add property, warning when removing a property's last manager. Properties page: Add property and Archive for the Administrator, Owner row, Edit for Administrator and manager. `api.js` `getAll()` loads every page of a list for picklists (stops with a clear error above 1,000 rows or when the list keeps changing); used in Admin, Billing, Complaints, Inspections, Leases, Maintenance and Notices dialogs.
- Tests: new `tests/smoke-property-access.js` (with a clean-up block that always runs); `smoke-properties.js` and `smoke-applications.js` updated (Administrator adds and archives test properties; property 1 found by id; the active-lease unit chosen at run time).

**Files added:** `tests/smoke-property-access.js`.
**Files modified:** `backend/services/access.js`, `backend/routes/admin.js`, `backend/routes/leasing.js`, `backend/routes/properties.js`, `frontend/js/api.js`, `frontend/js/pages/admin.js`, `billing.js`, `complaints.js`, `inspections.js`, `leases.js`, `maintenance.js`, `notices.js`, `properties.js`, `tests/smoke-applications.js`, `tests/smoke-properties.js`, `docs/DEVELOPMENT_LOG.md`, `docs/MASTER_HANDOVER.md`, `docs/PERMISSION_MATRIX.md`.
**Checks by Claude:** `node --check` on every changed file: OK. `getAll()` against a fake server: 13 of 13 passed. Database checks in rolled-back transactions: deactivating or changing the role of the only manager closes the property; while an application holds the property lock, removing staff must wait. Access summary checked read-only against real data.
**Test result (owner-reported):** all 9 smoke tests passed, 0 failed (`smoke-property-access`, `smoke-properties`, `smoke-applications`, `smoke-admin`, `smoke-leasing`, `smoke-ops`, `smoke-maintenance`, `smoke-complaints`, `smoke-finance`). Browser checklist A to H and the P1b checks: all passed.
**Problems found during testing and fixed:** the access-summary key check matched the allowed field `open_for_applications` (test bug); `smoke-properties` assumed property 1 is first in the list and that unit 1 has an active lease (its lease expired 2026-11-29); an edit from an already open browser tab sent the unchanged owner and was refused (now allowed when the owner is unchanged).
**Side effects:** the old `smoke-properties` run archived unit 101 (unit id 1, Sampaguita Residences); the owner decided to leave it archived until P2 adds Restore. One `ACCESS_DENIED` audit row (path `/api/admin/property-access`, actor user 1) came from a read-only check by Claude. Each `smoke-property-access` run leaves an archived "Access test" property, a withdrawn application and a deactivated "QA Owner B" account.
**Commit:** `5538ce0` (by the owner) | **Pushed:** by the owner

---

## 2026-12-10: P2 Quick Should and Could items (no migration): DONE (tested by owner 2026-12-10)

**Decisions (owner, approved).**
- Archiving a property or unit checks every lease and application, including records not shown on screen and units that are already archived.
- Restoring a property or unit never makes a unit available while a lease or application still holds it.
- The held-unit rule is the same for the available-units list and for submitting an application (bug fix: before, a unit with a Draft or Pending Approval lease was still offered).
- One-tenant notices only reach tenants with a current Active lease; former tenants are not included.
- Inspection reschedule needs a reason; history keeps the old and new date, the old and new inspector, the reason and the acting user. Completed and cancelled inspections stay locked.
- Billing search and the Tenants page keep every existing role and property restriction; the `tenantId` filter is enforced on the server.
- Left out: building archive and restore, lease cancellation, lease return, amendment workflows (later phases).

**Built.**
- `routes/leasing.js`: `unitHeldSql()` (Draft or Pending Approval lease, Active lease not yet ended, or Approved application without a started lease) used by `/available-units` and by `POST /api/applications` (checked again after the property lock); `tenantId` filter on `GET /api/leases` and `GET /api/applications` (validated, only narrows).
- `routes/properties.js`: `archiveBlockers()` across all units of the property, archived ones included; property and unit archive run in a transaction with the property row locked; `POST /api/properties/:id/restore` (Administrator), `POST /api/units/:id/restore` (assigned manager; refused while the property or building is archived), `GET /api/properties/:id/archived-units`. Archiving something already archived now returns 409 (was 200).
- `routes/operations.js`: inspection history in `record_history` (Scheduled, Rescheduled, Completed, Cancelled); `PUT /api/inspections/:id` (reschedule); detail returns `history` and `can_reschedule`; notices to the new inspector, the replaced inspector, and the tenant when the date changes.
- `routes/notices.js`: one-tenant notice requires `l.status = 'Active'`.
- `routes/finance.js`: `search` on rent bills, utility bills and payments (tenant name, unit number, property name).
- Frontend: Restore button and "Archived units" section on the property page; Reschedule dialog and Activity history on inspections; "Send to" choice in Send notice; search box on Billing (not for tenants); new Tenants page (`#/tenants`, `#/tenants/:id`) for the Property Manager and Leasing Officer, registered in `app.js` and `LIST_PATHS`.
- Tests: new `tests/smoke-p2.js` (own test property and staff, clean-up block that always runs). `smoke-leasing.js`: its second unit keeps a Pending Approval lease, so the test now expects archive to be refused (409) and sets the unit to Under Maintenance. `smoke-applications.js`: when the manager cannot see the reused "Applications scope test" property, the Administrator finds it (active or archived), restores it if needed and assigns the manager, instead of trying to create it again (which failed with 409 because names are unique per address).

**Files added:** `frontend/js/pages/tenants.js`, `tests/smoke-p2.js`.
**Files modified:** `backend/routes/finance.js`, `leasing.js`, `notices.js`, `operations.js`, `properties.js`, `frontend/js/app.js`, `frontend/js/ui.js`, `frontend/js/pages/billing.js`, `inspections.js`, `notices.js`, `properties.js`, `tests/smoke-leasing.js`, `tests/smoke-applications.js`, `docs/DEVELOPMENT_LOG.md`, `docs/MASTER_HANDOVER.md`, `docs/PERMISSION_MATRIX.md`.
**Checks by Claude:** `node --check` on every changed file: OK (frontend files checked as ES modules).
**Test result (owner-reported):** `smoke-p2`, `smoke-property-access`, `smoke-properties`, `smoke-ops`, `smoke-leasing`, `smoke-finance`, `smoke-admin`, `smoke-complaints`, `smoke-maintenance` passed; `smoke-applications` passed after the fix above. Browser checklist (8 items): all passed.
**Problem found during testing and fixed:** `smoke-applications` crashed because the "Applications scope test" property already existed but the manager could no longer see it (test-data state, not a P2 bug).
**Side effects:** unit 101 (unit id 1, Sampaguita Residences) was restored by the owner in the browser; it stays unavailable because lease 14 is still Pending Approval. Each `smoke-p2` run leaves an archived "P2 test" property with a terminated lease, a withdrawn application, a cancelled inspection, a voided bill, history and audit rows, and one notice to tenant1 (marked read). The `smoke-leasing` second unit stays Under Maintenance with a Pending Approval lease.
**Known limitation:** lease drafting does not lock the property, so a lease drafted at the exact moment a property is archived could slip through (very small window).
**Commit:** `84d8897` (by the owner) | **Pushed:** by the owner

---

## 2026-12-10: P3 Shared design system (no migration, front end only): DONE (tested by owner 2026-12-10)

**Decisions (owner, approved).**
- P3 sets up the shared design system, shell, dashboards, landing, sign-in and registration. Phase 4 becomes page-by-page polish of the module screens afterwards.
- Three deliveries, each tested and approved by the owner before the next.
- No dark mode. Dashboards are front end only and use only the `/api/dashboard` data each role already receives. Sign-in uses the two-column layout with a brand panel.
- Keep all functionality, API behaviour, permissions, navigation, Back behaviour, validation, dialogs and authentication flows; navy and teal identity, system fonts, inline SVG, the existing security policy; no frameworks or libraries; no backend or database changes.

**Delivery 1: foundation, components, shell.**
- `css/app.css`: one token block (colours by meaning with the old values kept, spacing scale, type scale, radii, shadows, overlays, sizes). Every hard-coded colour (59) replaced by a token; spacing and font sizes moved onto the scales (small value changes, for example .6rem to .5rem). Layout helper classes at the end of the file. `css/landing.css`: colours and shadows to tokens.
- 66 fixed inline styles in the JavaScript replaced by helper classes; the chart legend colour moved to a class. Only data-driven chart widths stay inline.
- Menu grouped (Overview, Properties and leasing, Operations, Finance, Administration) through a `group` field on each route's `nav` entry and `NAV_GROUPS` in `app.js`. Notices moved under Overview. The account menu shows the role.
- New `docs/DESIGN_SYSTEM.md`.

**Delivery 2: role dashboards (`pages/dashboard.js`).** Same order for all seven roles: greeting, "Needs your attention" (items with a count above zero, most urgent first, linked to the filtered list when the role may open it), the existing sections, quick links. Fixed: number cards whose link has a filter (`/leases?expiring=true`, `/billing?status=Overdue`) were never links, because the access check compared the whole link with the routes; "Overdue utilities" now opens the utility tab.

**Delivery 3: sign-in, registration, landing.** New `js/authLayout.js` shared by `pages/login.js` and `register.js` (brand panel with points or numbered steps; the form on a card; short brand bar on phones). The sign-in, MFA and registration steps are unchanged. `landing.css` spacing, radii and heading sizes moved to tokens (text and HTML unchanged). The noscript notes in `app.html` and `register.html` use a class.

**Files added:** `docs/DESIGN_SYSTEM.md`, `frontend/js/authLayout.js`.
**Files modified:** `frontend/app.html`, `frontend/register.html`, `frontend/css/app.css`, `frontend/css/landing.css`, `frontend/js/app.js`, `charts.js`, `mfaUi.js`, `register.js`, `ui.js`, `frontend/js/pages/account.js`, `admin.js`, `applications.js`, `billing.js`, `complaints.js`, `dashboard.js`, `inspections.js`, `leases.js`, `login.js`, `maintenance.js`, `notices.js`, `properties.js`, `registrations.js`, `tenants.js`, `tests/smoke-p2.js`, `docs/DEVELOPMENT_LOG.md`, `docs/MASTER_HANDOVER.md`.
**Checks by Claude:** `node --check` on every changed file; CSS brace balance; no raw colours outside `:root` and no fixed inline styles left; every token used is defined and every token defined is used; WCAG AA contrast 39 of 39 token pairs (and brand text over the teal glow, lowest 5.05:1); each role's menu items compared with the previous commit in Node (identical for all seven roles); dashboard attention items and quick links simulated for all seven roles with each role's real data shape (no missing data, every link opens a page the role may open).
**Test result (owner-reported):** after each delivery all 10 smoke tests passed and the browser checklist passed. Delivery 3 run: `smoke-p2` first had 1 failure (62 passed), then all passed after the test fix below.
**Problem found during testing and fixed:** `smoke-p2` read only the first page (50 rows, sorted by end date) of tenant1's leases; the other smoke tests add a lease for tenant1 on every run, so the test lease (ending in a year) moved to page 2. All tenantId checks now read every page. Not an application bug.
**Permissions:** unchanged; `PERMISSION_MATRIX.md` needs no update.
**Commit:** `5d1b924` (by the owner) | **Pushed:** by the owner

---

## 2026-12-10: Phase 4 Page-by-page polish (no migration, front end only): DONE (tested by owner 2026-12-10)

**Decisions (owner, approved).**
- Front-end polish only. All functionality, API behaviour, role permissions, property restrictions, business rules and authentication flows stay as they were. No new features, no backend or database changes.
- Four deliveries, each tested and approved by the owner before the next. Each screen belongs to one delivery only (the Registrations list and detail are in Delivery 4).
- Detail pages share one pattern, but each module keeps the fields that matter for its purpose.
- Feedback is the same on every screen: success and error messages, form validation, loading states, confirmation for destructive actions, and protection against double submission.
- When the activity-history helpers were merged, the tenant view had to stay exactly the same: tenants never see internal reasons, old and new values, or administrative details.
- Missing filters and other improvements are recorded in `FUTURE_REQUIREMENTS.md` (FR-5), not built. Automatic browser testing: left out (owner decision).

**Shared helpers added to `ui.js`** (pages no longer keep their own copies):
- Detail pages: `pageHeader({ status })` (status badge beside the title, with "Status:" for screen readers), `textBlock` (long text such as findings, notes, reasons; hidden when empty), `historyList` (one activity-history list for all modules; output compared with the four old copies, 14 of 14 cases identical, including the tenant view).
- Feedback: `actionButton` (shows busy state and ignores a second click while the request runs), `runAction` (error toast on failure), form validation messages for required fields, minimum length and number ranges, `dismissLabel` (the cancel button says "Go back" when the action itself is called "Cancel ...").
- Lists: `filterBar` (search, select, checkbox and date fields; "Search" or "Apply" and "Reset"), `resultsCount` ("Showing 1-50 of 120 matching leases"), `listEmpty` (different messages for "nothing yet", "no matches, reset filters" and "nothing on this page"), `isFiltered`, `tabNav`. `stayOnApply` keeps the screen at the filter after Apply or Reset (used on Property access).
- Other: `tempPasswordDialog` (shared by Users and Registrations, same output), `opts`, `localToday`, `shortValue`, `monthLabel`, `stripSpaces`, `closeDialog`.

**Delivery 1: detail pages.** Applications, Complaints, Maintenance, Inspections, Leases, Properties: status beside the title, long text in text blocks, shared activity history, request buttons with a busy state, minimum title length 3 (same as the server). Maintenance work notes moved above the history.

**Delivery 2: list pages.** Applications, Available units, Complaints, Maintenance, Inspections, Leases, Properties, Tenants: shared filter bar, results line and empty messages. Staff see the applicant or tenant name as the link in the first column. Properties: "Archived properties only" filter and the "Archived" badge (was "Closed"). Role-specific empty messages.

**Delivery 3: Billing, Reports, Notices, Dashboard.** Billing tabs, filter bar and busy buttons (Record payment, new bills, Pay, Void). Record payment says which bill is over its balance, and explains when money is left over with no other unpaid bill. Payment details show the status and the reversal reason. Reports: date filter and results line; the overdue section says that it ignores the period. Notices: "All" and "Unread only" tabs, busy buttons. Dashboard uses the shared `monthLabel`; the owner "no properties" text now says to ask the Administrator.

**Delivery 4: Administration and account.** Users, Property access, Audit log, Settings, Registrations, Account: shared filter bar, results line, empty messages and busy buttons; shared temporary-password dialog; Deactivate asks for confirmation with "Deactivate account". Phone layout: dialogs use less padding and full-width buttons, filter fields are full width, the Record payment rows stack, long names and text wrap.

**Files added:** none.
**Files modified:** `frontend/css/app.css`, `frontend/js/ui.js`, `frontend/js/pages/account.js`, `admin.js`, `applications.js`, `billing.js`, `complaints.js`, `dashboard.js`, `inspections.js`, `leases.js`, `maintenance.js`, `notices.js`, `properties.js`, `registrations.js`, `tenants.js`, `tests/smoke-applications.js`, `tests/smoke-leasing.js`, `docs/DEVELOPMENT_LOG.md`, `docs/MASTER_HANDOVER.md`, `docs/DESIGN_SYSTEM.md`, `docs/FUTURE_REQUIREMENTS.md`.
**Checks by Claude:** syntax check on every changed file (as ES modules); merged helpers compared with the old copies in Node (history 14/14, validation and buttons 19/19); list and detail pages rendered for every role in Node (156 + 160 + 60 renders, no errors); each role's menu unchanged (all seven roles); dashboard simulation for all seven roles with no missing data; no raw colours outside `:root`, no fixed inline styles, no helper copies or hand-built filter forms left, no request button without a busy guard.
**Test result (owner-reported):** all 12 regular smoke tests passed (admin, applications, complaints, contracts, finance, leasing, maintenance, ops, p2, properties, property-access, registration). The browser checklists of Deliveries 1 to 4 passed. `smoke-mfa` is not in the regular list: it needs `MFA_REQUIRED=true` and belongs to Phase 5.
**Problems found during testing and fixed:**
- A list page past the last page showed "nothing yet" (the server returns total 0 there); it now says "Nothing on this page" with a link to the first page.
- Property access: Apply, Reset and the "Reset filters" link jumped to the top of the page; the screen now stays at the filter.
- `smoke-leasing` and `smoke-applications` read only the first page of available units (the API returns at most 50 rows, and test data grows every run); both now read every page. Not an application bug.
- The registration smoke test needs `REG_SUBMIT_MAX` and `REG_STATUS_MAX` raised when started with the other tests (server command corrected).
**Owner questions answered:** a payment larger than the open bills cannot be recorded (existing server rule and database trigger; the message is now clearer); an approved application has no Cancel button once a lease exists from it (existing rule); complaint assignment sends no notification and the Leasing Officer dashboard has no complaint counts (existing backend gaps, recorded as FR-5).
**Permissions:** unchanged; `PERMISSION_MATRIX.md` needs no update.
**Commit:** `a110d97` (by the owner) | **Pushed:** by the owner

---

## 2026-12-10: Phase 5 Deliveries 1 and 2: security review and fixes (no migration): DONE (tested by owner 2026-12-10)

**Decisions (owner, approved).** Phase 5 in four deliveries (security review; approved fixes and permission test; integration test and runner; MFA on). Fix High and Medium findings after showing each one; record Low findings. Remove leftovers only after checking they are unused. MFA option A for Delivery 4. HTTPS out of scope for the local demo but required for public use. No MFA bypass, isolated test data, clean-up that always runs, no deletion of financial or audit records.

**Delivery 1: security review** (code reading only). New `docs/SECURITY_REVIEW.md`: 0 High, 2 Medium (M-1, M-2), 8 Low (L-1 to L-8), 3 leftovers (C-1), deployment notes (D-1).

**Delivery 2: fixes.**
- M-1 (`routes/leasing.js`): a lease drafted without an application is accepted only if the tenant already has an application or lease at the same property as the unit (`tenantAtProperty`); otherwise 404 and an `ACCESS_DENIED` audit row. Stricter than first proposed (owner condition: the same property, not any property of the staff member).
- M-2 (`middleware/passwordChange.js`): temporary-password enforcement is on unless `ENFORCE_PASSWORD_CHANGE=false`; `.env.example` says `true`. The owner set `true` in `.env` after checking that no account used by the tests was on a temporary password.
- Removed: `/api/admin/ping` (`server.js`), `backend/server.old.js`, the unreachable complaints block in `routes/operations.js` (147 lines, 7 routes; `complaints.js` answers those paths).
- Tests: new `tests/smoke-permissions.js` (67 checks: no session or CSRF token, 18 role checks, M-1 with a manager on two test properties, tenant-to-tenant and staff-to-other-property ID tampering; own test properties; clean-up always runs). `smoke-admin`: 3 checks for M-2. `smoke-p2`: tenant1 applies at the test property before the lease is drafted (needed by M-1).
- Low findings recorded in `FUTURE_REQUIREMENTS.md` FR-6.

**Files added:** `docs/SECURITY_REVIEW.md`, `tests/smoke-permissions.js`.
**Files modified:** `.env.example`, `backend/server.js`, `backend/middleware/passwordChange.js`, `backend/routes/leasing.js`, `operations.js`, `complaints.js` (comment), `tests/smoke-admin.js`, `tests/smoke-p2.js`, `docs/DEVELOPMENT_LOG.md`, `docs/MASTER_HANDOVER.md`, `docs/PERMISSION_MATRIX.md`, `docs/FUTURE_REQUIREMENTS.md`.
**Files deleted:** `backend/server.old.js`.
**Checks by Claude:** `node --check` on every backend file and changed test; every router loads (operations 14 routes, was 21); no remaining reference to the removed code.
**Test result (owner-reported):** all 13 smoke tests passed (the 12 regular tests plus `smoke-permissions`) with `ENFORCE_PASSWORD_CHANGE=true`. Browser checks: B1 (lease refusal for a tenant without a record at the property), B2 (temporary password opens only Account until changed), B3 (complaints list and detail) passed.
**Found during testing:** the first B1 attempt (Tina, unit 101, Example Property) was correctly allowed, because Tina has the Pending application 35 there; it created draft lease 146, which stays until drafts can be cancelled (P5). Owner database check: joshuatenant@demo.test and test.reg2@demo.test are active tenants still on a temporary password (not used by the tests).
**Permissions:** `PERMISSION_MATRIX.md` updated (lease drafting rule, temporary-password rule).
**Commit:** `b21e25a` (by the owner) | **Pushed:** by the owner

---

## 2026-12-10: Phase 5 Delivery 3: end-to-end test and test runner (tests only): DONE (tested by owner 2026-12-10)

**Built.**
- New `tests/smoke-e2e.js` (61 checks): one new tenant from registration to approval, forced password change, application, review and approval, lease from the application (manager approval; the leasing officer cannot approve), contract upload and byte-exact download, rent bill and full payment, payments report, maintenance request to completion, complaint to resolution with a follow-up, a notice with unread counts, three dashboards, the Administrator still refused the lease, four audit rows. Checks along the way that the tenant never sees reasons, old and new values, internal work notes or who recorded a payment. Own test property; clean-up always runs (lease terminated, property archived, staff removed, test tenant deactivated). Each run leaves the paid bill and payment, the registration, history, notices and audit rows.
- New `tests/run-all.js`: runs the unit tests and the 14 smoke tests one at a time with live output and a summary table; `--only`, `--mfa`; exit code 1 when anything failed.
- `tests/helpers.js`: shared `readAll` (every page, same shape as `call`). Used where a record may not be on page 1: `smoke-finance` (tenant bills), `smoke-maintenance` (tenant requests), `smoke-ops` (staff jobs and inspections), `smoke-properties` (manager and owner properties). Every other list check was reviewed: newest-first lists, searches or unpaged lists.
- `tests/smoke-properties.js` now uses the shared `client`, `check` and `summary`: its own copy could not complete MFA and would have failed with `MFA_REQUIRED=true`.

**Files added:** `tests/smoke-e2e.js`, `tests/run-all.js`.
**Files modified:** `tests/helpers.js`, `smoke-finance.js`, `smoke-maintenance.js`, `smoke-ops.js`, `smoke-properties.js`, `docs/DEVELOPMENT_LOG.md`, `docs/MASTER_HANDOVER.md`.
**Checks by Claude:** `node --check` on every test file; `unit-mfa` 37 passed / 0 failed and `unit-mfa-flow` 29 passed / 0 failed (run by Claude, no server needed); runner argument handling and summary checked against an unreachable address (no request reached the app).
**Test result (owner-reported):** `node tests/run-all.js` with `ENFORCE_PASSWORD_CHANGE=true` and `MFA_REQUIRED=false`: all 16 tests passed. No browser checks (no screen or server code changed).
**Commit:** `863241a` (by the owner) | **Pushed:** by the owner

---

## 2026-12-11: Phase 5 Delivery 4: MFA on for all seven roles, final regression (no migration): DONE (tested by owner 2026-12-11)

**Built.**
- MFA option A: `MFA_REQUIRED=true` in `.env` (set by the owner) and in `.env.example` (a missing value also means true). The tests enroll the demo accounts at their first sign-in and keep the keys in `tests/.mfa-secrets.json` (ignored by Git, never printed). No bypass: every test sign-in sends a real 6-digit code.
- `tests/smoke-admin.js`: "reactivated user can log in" and "temporary password works and forces change" now do a full sign-in (password and code), so they pass with MFA on or off. The other password-only checks expect 401 and work either way.
- New `tests/show-mfa-key.js`: shows one account's setup key and QR code (`--recovery` adds its recovery codes, `--list` shows emails only) on the owner's screen, so the demo accounts can be added to the owner's authenticator app. Reads the secrets file, writes nothing.

**Files added:** `tests/show-mfa-key.js`.
**Files modified:** `.env.example`, `tests/smoke-admin.js`, `docs/DEVELOPMENT_LOG.md`, `docs/MASTER_HANDOVER.md`, `docs/SECURITY_REVIEW.md`.
**Checks by Claude:** `node --check` on the changed files; `show-mfa-key` usage, unknown-account and `--list` messages; QR output with a throwaway key (no real key was displayed); `tests/.mfa-secrets.json` still ignored.
**Test result (owner-reported):** `node tests/run-all.js $pw --mfa` with `MFA_REQUIRED=true`, `ENFORCE_PASSWORD_CHANGE=true` and `MFA_RATE_MAX` raised for the run: all 17 tests passed (2 unit tests, 14 smoke tests, `smoke-mfa`). Browser: all seven roles signed in with a code from the owner's authenticator app.
**Commit:** `0341058` (by the owner) | **Pushed:** by the owner

---

## 2026-12-11: Database separation D1: frozen original, test and demo databases (no migration to the original): DONE (tested by owner 2026-12-11)

**Why.** The original database `property_mgmt` holds every test run since Phase 0 (141 users, see `DATABASE_CLEANUP_ASSESSMENT.md`). Owner chose Option B: keep it frozen and work in separate databases.

**Built (D1a).**
- Instance guard: `backend/config/env.js` loads exactly one settings file (`.env`, or `.env.demo` with `--instance=demo`); `backend/config/instance.js` checks instance name, database, database comment marker, uploads folder, cookie name, port and a separate `SESSION_SECRET` before the session store or any job starts, and refuses `property_mgmt`. `backend/server.js` restructured in that order; `/api/health` reports the instance. `backend/db/pool.js` uses the shared settings loader. `npm run start:demo` added.
- Test guard: `tests/helpers.js` and `tests/run-all.js` stop (exit 2) unless the server reports the test instance. New `tests/unit-instance.js` (34 checks).
- Tools in `database/tools/`, `database/demo/` and `database/test-env/` (read-only fingerprints and compare, guard check, demo build SQL with guards, account copy with dry run, settings helpers, session clean-up, session isolation check).
- `.env.example` now describes the test instance; new `.env.demo.example`; `.gitignore` ignores `.env.demo`, `.env.original`, `uploads-test/`, `uploads-demo/`.

**Done (D1b, step by step; postgres commands and the account copy run by the owner).**
- Fingerprint F0 of `property_mgmt` (29 tables, 16,699 rows, 24 sequences, 862 structure items, 22 of 22 contract files); backup `property_mgmt_before_D1_20261211-074749.dump`.
- `property_mgmt_test` restored from that backup, its 99 sessions cleared (guarded script), uploads copied to `uploads-test`. Compared with F0: tables, sequences and uploads match; 24 structure items differ in notation only (accepted).
- `property_mgmt_demo` built from the repository schema and migrations in one transaction, with the build check; 4 function texts differ in line endings or one comment line (accepted).
- `.env` changed to the test instance and `.env.demo` created by the owner's scripts; three different session secrets, same MFA key.
- 10 demo accounts (ids 1 to 9 and 15) copied with their MFA secrets and recovery codes, unchanged; `accountant2` and `qa.admin` deactivated; tenants 1 and 2; one `DEMO_ACCOUNTS_COPIED` audit entry (id 2, the dry run used id 1). `compare-accounts`: all 10 match.

**Checks by Claude:** `unit-mfa` 37/0, `unit-mfa-flow` 29/0, `unit-instance` 34/0; server refused to start with old or mixed settings; the guard matrix (`check-instance-guard`) as expected; tests pointed at the demo server stopped with exit 2; fingerprints F1 (after D1b) and F2 (after the full test run) of `property_mgmt` match F0 in every section (sessions still 99).
**Test result (owner-reported):** session isolation 11 passed / 0 failed (old cookies, old and demo secrets, old cookie name and the test session all refused by the other instances); demo browser checks: eight accounts signed in and out with MFA, tenant refused the admin page, `accountant2` and `qa.admin` refused, Users shows 10 (2 inactive), audit log shows `DEMO_ACCOUNTS_COPIED`; test server shows the existing data; `run-all --mfa` against the test instance: all 18 tests passed (978 checks).
**Files added:** `backend/config/env.js`, `backend/config/instance.js`, `tests/unit-instance.js`, `.env.demo.example`, `database/tools/*`, `database/demo/*`, `database/test-env/*`, `docs/DATABASE_CLEANUP_ASSESSMENT.md`.
**Files modified:** `backend/server.js`, `backend/db/pool.js`, `tests/helpers.js`, `tests/run-all.js`, `package.json`, `.env.example`, `.gitignore`, `docs/DEVELOPMENT_LOG.md`, `docs/MASTER_HANDOVER.md`.
**Commit:** `afe2da1` (by the owner) | **Pushed:** by the owner

---

## Final T1: one real database plus the test database (2026-12-12)
**Decision (owner, option A):** keep `property_mgmt` as the main database and `property_mgmt_test` for the automated tests; drop `property_mgmt_demo` and `pms` (old prototype). The "frozen original" rule ends.
**Built:** instances `main` (`.env`, port 3000, `uploads`, cookie `haven.sid`, `npm start`) and `test` (`.env.test`, port 3100, `uploads-test`, `npm run start:test`); `FROZEN` removed; one-off `database/tools/split-env.js` creates `.env.test` and the main `.env` (new session secret, normal rate limits); tests default to port 3100; `.gitignore` ignores every `.env.*` except the examples.
**Removed (owner-approved):** `database/demo/`, `database/test-env/update-env-test.js`, `database/test-env/check-session-isolation.js`, `.env.demo.example`, `.env.demo`, `.env.original`, `uploads-demo/`.
**Checks by Claude:** `unit-instance` 31/0 against the new files.
**Checks by Claude after placement:** only `postgres`, `property_mgmt` (marker main) and `property_mgmt_test` (marker test) remain; `unit-instance` 31/0; `check-instance-guard` as expected; settings files correct (secrets differ, same MFA key); removed files gone.
**Test result (owner-reported):** T1 to T5 passed (server starts on both instances, `run-all --only admin,contracts` against port 3100).
**Commit:** `478c3c7` (by the owner) | **Pushed:** by the owner

---

## Final T2: empty the main database (2026-12-12)
**Built:** `database/tools/reset_data.sql`, run as `postgres` in one transaction. It stops unless connected to `property_mgmt` with the marker `PMS_INSTANCE=main` and no unknown tables exist, then runs one `TRUNCATE ... RESTART IDENTITY CASCADE` of the 27 data tables. It checks that `roles` keeps 7 rows, `system_settings` is unchanged, all triggers are still enabled and every data table has 0 rows; otherwise everything is rolled back. It inserts nothing.
**Why TRUNCATE:** the protecting triggers are row-level DELETE/UPDATE triggers; TRUNCATE removes no single rows, so they do not fire, and nothing is disabled or dropped. There are no TRUNCATE triggers.
**Also:** `uploads/contracts` emptied by the owner (old files are in the backup zip). Backup before the reset: `property_mgmt_before_T2_<time>.dump`.
**Checks by Claude after the reset:** 27 data tables 0 rows, `roles` 7, `system_settings` 1, 17 triggers enabled, 6 views, marker `PMS_INSTANCE=main`, user ids restart at 1, `uploads` has 0 files.
**Test result (owner-reported):** guard refused `property_mgmt_test`; reset passed; server starts.
**Commit:** `caceafc` (by the owner) | **Pushed:** by the owner

---

## Final T3: 7 accounts and emailed temporary passwords (2026-12-12)
**Built:** `services/tempPassword.js` (one generator, checked with `checkPassword()`, bcrypt 12) and `services/mailer.js` (Nodemailer with a Gmail App Password; test-only `EMAIL_MODE=outbox`, refused at start on main). Create user, Reset password and Approve registration send the email inside the transaction and commit only after it was sent; on failure: rollback, 502 with a clear message, `EMAIL_SEND_FAILED` audit row without secrets. The API no longer returns `temporaryPassword`; the screens show "A temporary password was sent to <email>." (`passwordSentDialog` replaces `tempPasswordDialog`). `backend/db/create-initial-accounts.js` creates the 7 accounts (plus an empty tenants row for the Tenant), one transaction each, skips existing ones, never prints passwords. Tests read passwords from the outbox (`takeTempPassword`).
**Unchanged:** MFA, `ENFORCE_PASSWORD_CHANGE`, `passwordChange.js`.
**Checks by Claude:** syntax of every changed file; 2,000 generated passwords pass the policy, all unique; bcrypt cost 12; outbox refused on main, works on test; the test helper reads and deletes the email.
**Also:** `smoke-maintenance` and `smoke-property-access` collect the email of the account they create (found when 2 emails stayed in the outbox). The main `.env` got a new `MFA_ENCRYPTION_KEY` before any enrollment, because part of the old key was shown in a tool output; the test instance keeps its key.
**Checks by Claude after the run:** 7 users with the right roles, 1 tenants row (Cindy); every other business table empty; `USER_CREATED` 7, `PASSWORD_RESET_BY_ADMIN` 1, one `EMAIL_SEND_FAILED` (`EAUTH`, no secret); 6 of 7 enrolled in MFA (Nikky Owner still on her temporary password).
**Later (2026-12-13, owner-reported):** Nikky Owner finished her first sign-in (new password and MFA); all 7 accounts are set up.
**Test result (owner-reported):** `run-all --mfa` all 18 passed (981 checks); `smoke-maintenance` 53 and `smoke-property-access` 57 after the fix, outbox empty; accounts created and emailed; forced password change and MFA enrollment; Reset password email; failure test shows the error and keeps the old password.
**Commit:** `09b3920` (by the owner) | **Pushed:** by the owner

---

## Final T5: remove files no longer needed (2026-12-12)
**Removed (owner-approved):** `database/seed.sql`, `backend/db/seed-users.js` (sample data); `database/tools/split-env.js`, `envfile.js`, `fingerprint.js`, `database/test-env/` (one-off D1 and T1 tools); `docs/HANDOVER_BACKUP_PAUSE_2026-12-06.md`, `docs/COMPLETE_PROJECT_HANDOVER_REPORT.md` (a PDF with an .md name), `docs/DATABASE_CLEANUP_ASSESSMENT.md` (outdated); `server.log` and the local `backups/` folder (old code copies and old test MFA secrets; not in Git).
**Kept:** `tests/show-mfa-key.js`, `reset_data.sql`, `create-initial-accounts.js`, the guard check, `FUTURE_REQUIREMENTS.md`, `docs/testing/`. No unused front-end JavaScript file was found.
**Before:** backup `G:\My Drive\PMS-Backups\after-T3\` (main database and `.env` with the new MFA key).
**Commit:** `c15cb04` (by the owner) | **Pushed:** by the owner

---

## Final T6: design with photos (2026-12-12)
**Built:** 7 Unsplash photos (WebP, 18 to 176 KB) in `frontend/assets/images/`, credits in `docs/IMAGE_CREDITS.md` (photographer and page checked on Unsplash; all free, none Unsplash+). Landing hero photo and a new "In practice" section with three photo cards; sign-in and register brand panels show a photo under a navy layer (tokens `--photo-scrim` 85% and `--photo-scrim-strong` 95%; worst-case contrast over white: `--on-dark-subtle` 4.52:1); `emptyState` shows a small decorative photo (`image: false` for the dashboard chart); a drawn `property-placeholder.svg` on the property list (thumbnail) and detail page ("No photo yet"). Public texts now say the temporary password is emailed. Removed (owner-approved): the unused `frontend/assets/hero.svg` and the footer line calling the system a demonstration with fictional data. Front end only: no route, permission, validation or MFA change.
**Checks by Claude:** syntax of every changed file; no raw colour outside `:root`; every CSS class is used (some are built in code); image sizes under 200 KB.
**Test result (owner-reported):** browser checks 1 to 7 passed (landing photos, phone width, sign-in and register panels, empty states, property placeholder, no console or security-policy errors).
**Commit:** `c15cb04` (by the owner) | **Pushed:** by the owner

---

## Maintenance staff per property (2026-12-13)
**Why:** suggested by the owner: with many maintenance accounts, a manager should only see the maintenance staff of the property.
**Built:** the Administrator can assign Maintenance Staff to a property (Property access, new Maintenance column; "No maintenance staff" shows as an issue but does not close applications). `GET /api/maintenance/staff` now needs `propertyId` and lists only that property's active maintenance staff; assigning a request and choosing an inspector are refused for anyone not assigned to the property. Keeping the current inspector is allowed even after removal; open jobs stay with the person. The schedule dialog refills the inspector list when the unit changes (`onChange` option in `buildForm`). No database change.
**Also (owner's professor):** the top "Assign staff" button on Property access was removed, and the row's Assign staff dialog no longer asks for the property.
**Tests:** `smoke-maintenance`, `smoke-ops`, `smoke-p2` and `smoke-e2e` assign the maintenance account to the property first; new checks for refusals before assignment and after removal. `smoke-property-access` expects the new `maintenance` field. Reschedule now answers "locked" (409) before checking the inspector.
**Test result (owner-reported):** `run-all --mfa` all 18 passed; browser checks 1 to 4 passed (removal with open jobs is allowed, as planned).
**Commit:** `8dc75aa` (by the owner) | **Pushed:** by the owner

---

## Redesign Phase 1: tokens and shared components (2026-12-13)
**Plan approved:** five phases, design only (no route, validation, permission, database or MFA change); files written directly; MFA screens styled with CSS only; suggestions S1 (print), S2 (tables), S4 (micro-animations) and S5 (logo) included.
**Built:** new palette and gradients in `:root` (old token names kept); Plus Jakarta Sans served locally (OFL); 44px buttons with Teal Glow primary and a busy spinner; icon Back button beside the breadcrumb; "More actions" popover when a table row has more than two actions; `avatar()`; icon tiles, highlight and tint cards; skeleton loading; sticky table headers and row hover; Amber notification count; `logo.svg` favicon and brand mark. Contrast of every gradient checked (DESIGN_SYSTEM 2.1a).
**Commit:** `6397545` (by the owner) | **Pushed:** by the owner
**Test result (owner-reported):** Phase 1 browser checklist 1 to 8 passed, MFA sign-in unchanged.

---

## Redesign Phase 2: public and sign-in pages (2026-12-13)
**Built:** landing page with a see-through header over the Aurora hero (solid once scrolled), new hero buttons and a floating feature card, features on Soft Mint, How it works and footer on Night Sky, a new Roles section (the seven roles replace the four-card About section), a Midnight call-to-action band; sign-in and registration panel on Deep Ocean with a framed photo; Show / Hide password on sign-in; registration fields in sections and a large reference number card; MFA screens restyled with CSS only (`mfaUi.js` and the MFA steps unchanged); a password meter on Account. Removed the unused `--photo-scrim` tokens.
**Commit:** `b7ca45c` (by the owner) | **Pushed:** by the owner
**Test result (owner-reported):** Phase 2 browser checklist 1 to 7 passed.

---

## Redesign Phase 3: app shell and dashboards (2026-12-13)
**Built:** sidebar on a subtle Midnight gradient with a Teal Glow current item; white top bar; account menu with role-coloured avatars (`avatar()`). Dashboards for all seven roles: Midnight welcome banner (avatar, date, greeting, top three actions), stat cards with coloured icon tiles and one Midnight highlight card, count-up numbers (S4), tinted attention alerts with a hover lift, Lagoon occupancy bar and collected bars (SVG gradient from CSS tokens `--lagoon-1`, `--lagoon-2`), role cards for the Administrator. Same data as before (no new requests). `.btn-light` moved to `app.css`.
**Commit:** `55e2021` (by the owner) | **Pushed:** by the owner
**Test result (owner-reported):** Phase 3 browser checklist 1 to 8 passed.

---

## Redesign Phase 4: module pages and print (2026-12-13)
**Built:** summary cards on detail pages (`card-summary`), Teal Glow bar on section titles, timelines with a line and dots, buildings as cards, filter bar actions on the right, pager bar, Lagoon tab underline (S4), notice hover lift. Properties list shows property cards (photo placeholder, badges, address, buildings, units, occupancy bar) from the same list API. Print (S1): `printButton()`, Print summary on a lease, Print list on billing tabs, Print receipt in Payment details, `@media print` rules. New icons `mapPin` and `printer`. No API, validation or permission change.
**Commit:** `c29a959` (by the owner) | **Pushed:** by the owner
**Test result (owner-reported):** Phase 4 browser checklist passed.

---

## Redesign Phase 5: dialogs and feedback (2026-12-13)
**Built:** dialogs with a blurred backdrop, open animation and a sticky footer; red warning icon on destructive confirms; phone dialogs stack buttons with the main button on top. Toasts moved top-right (bottom on phones) as white cards with a coloured edge and icon (`warn` and `info` kinds added). Field errors show an alert icon. Soft Mint empty states. New `errorCard()` for not found, access denied and failed loads (Try again, Back to list, Go to dashboard); the old `errorState()` was removed (only `app.js` used it). No API, validation or permission change.
**Commit:** `646ad2d` (by the owner) | **Pushed:** by the owner
**Test result (owner-reported):** Phase 5 browser checklist 1 to 8 passed. The redesign (Phases 1 to 5) is complete.

---

## Redesign extras S3 and S6 (2026-12-13)
**Decision (owner):** build S3 and S6; do not build S7 (dark mode). S8 and S9 not requested (they need new API work).
**Built:** S3: `donutChart()` in `charts.js`; the Property Manager and Property Owner dashboards show occupancy as a donut (rate in the middle, legend with counts and percentages), same data as before. S6: Account > Display, table spacing Comfortable or Compact, saved in this browser only; compact padding applies above 720px. Also fixed the redesign row in `MASTER_HANDOVER.md`. No API change.
**Commit:** `a31ff6f` (by the owner) | **Pushed:** by the owner
**Test result (owner-reported):** S3 and S6 checklist 1 to 4 passed.

---

## S9: top bar search (2026-12-13), removed
**Decision (owner):** built from the approved plan, then removed before commit at the owner's request: the professor does not want a search bar. Nothing was committed; S9 is not planned.

---

## S8: property photo gallery (2026-12-13)
**Decisions (owner, the recommended options):** only the property's assigned Property Manager adds, changes and removes photos; everyone who can already see the property (Administrator, Owner, assigned Manager, Leasing Officer and Accountant) can see them; tenants and applicants do not; at most 10 photos per property, 5 MB each, JPEG, PNG or WebP; location data is removed from JPEGs.
**Built:**
- Migration `011_property_photos.sql` (rollback `011_rollback_property_photos.sql`): table `property_photos`, one cover per property (unique index), photos are hidden (`removed_at`, `removed_by`), never deleted (trigger), file details never change; `pms_app` gets SELECT, INSERT, UPDATE.
- `backend/routes/photos.js`: upload (type checked by the file's bytes, 5 MB, limit 10, not on archived properties), list, image (inline, `nosniff`, SHA-256 check, only for users who can see the property), PUT caption, cover or order, POST remove. Audit: PHOTO_UPLOADED, PHOTO_UPDATED, PHOTO_REMOVED, PHOTO_INTEGRITY_FAILURE, ACCESS_DENIED.
- `backend/services/imageMeta.js`: removes EXIF (GPS), XMP, IPTC and comments from JPEGs, keeps only the rotation.
- `GET /api/properties` adds `cover_photo_id` (the only change to an existing route).
- Front end: Photos section, viewer, upload and caption dialogs, cover on cards (`properties.js`, `app.css`).
- Tests: `unit-image-meta` and `smoke-photos`, added to `run-all.js`; `property_photos` added to `database/tools/reset_data.sql`. Removed photos' files stay in `uploads/properties/`.
**Migration 011:** applied by the owner to `property_mgmt` and `property_mgmt_test` after pg_dump backups to `G:\My Drive\PMS-Backups`.
**Commit:** `db8f0c4` (by the owner) | **Pushed:** by the owner
**Test result (owner-reported):** `node tests/run-all.js $pw --mfa` with `MFA_RATE_MAX` and `LOGIN_RATE_MAX` raised in the test server window only: all 20 tests passed (1052 checks), including `unit-image-meta` (11) and `smoke-photos` (39). An earlier run without the raised limits stopped at 429 (rate limit), not at a code failure.

---

## Sign-out confirmation and Haven calendar (2026-12-13)
**Request:** the professor suggested a sign-out confirmation for all accounts and a better calendar when setting a date. Plan approved by the owner.
**Built:** `app.js`: Sign out asks "Sign out?" first (session expiry still signs out without asking). `ui.js`: `datePicker()` used automatically by `buildForm` (date and month fields) and `filterBar` (date filters), so all 17 date fields and the month field get the Haven calendar; `app.css`: calendar styles. Front end only; values, min/max rules and checks unchanged.
**Checked by Claude:** syntax, CSS checks, and 16 calendar checks in headless Chrome on a scratch test page (open, clamp to min, disabled days, arrow and Page Down keys, pick, focus return, month and year controls, Clear, month grid).
**Commit:** `9dfe969` (by the owner) | **Pushed:** by the owner
**Test result (owner-reported):** browser checklist 1 to 6 and the test suite passed.

---

## Landing: two-factor card under the hero photo (2026-12-13)
**Request:** the "Two-factor sign-in protects every account" card covered part of the hero photo. Claude showed two options as screenshots; the owner chose Option 2 (no overlap).
**Built:** `landing.css`: `.l-float` is no longer positioned over the photo; it sits under it, as wide as its text. The tablet and phone overrides were removed (no longer needed).
**Checked by Claude:** CSS checks (0 raw colours, braces balanced); screenshot of the option before the change.
**Commit:** pending (owner)

---

## P5: lease return and cancel draft, amendment reject and cancel (2026-12-13)
**Request:** the owner asked which items from the earlier list were missing; P5 was the first gap. Plan approved by the owner with Claude's defaults: a draft can be cancelled by its preparer or any property manager; no Notices message when a lease is returned.
**Built:**
- `database/migrations/012_lease_return_cancel.sql` (and `database/rollback/012_rollback_lease_return_cancel.sql`): lease status `Cancelled` with who, when and reason; trigger `lease_workflow`; amendment rejected and cancelled fields, one-decision check, trigger `protect_lease_amendments`; `apply_lease_amendment` refuses rejected and cancelled amendments; `protect_applications` and `check_lease_application` ignore cancelled leases. No tables dropped; grants unchanged.
- `backend/routes/leasing.js`: `POST /leases/:id/return`, `POST /leases/:id/cancel`, `POST /amendments/:id/reject`, `POST /amendments/:id/cancel`; amendment list returns a status and the decision; lease detail returns its history and the latest return note; lease events written to `record_history`; an application whose only lease was cancelled can be used again. `dashboard.js`: approved applications with only a cancelled lease count as waiting for a lease. `contracts.js`: no upload to a cancelled lease.
- `frontend/js/pages/leases.js`: Return for changes, Cancel draft, Reject and Cancel request buttons, return note on the draft, Decision column, Activity history section, Cancelled filter.
- `tests/smoke-p5.js` added to `run-all.js`.
**Checked by Claude:** syntax of all changed files.
**Backups (owner):** `property_mgmt` and `property_mgmt_test` dumped with pg_dump to `G:\My Drive\PMS-Backups` (`*_before_migration012_*.dump`).
**Migration 012:** applied by the owner to `property_mgmt` and `property_mgmt_test`.
**Commit:** `c7c987c` (by the owner)
**Test result (owner-reported):** all tests passed, including `smoke-p5`.

---

## P6: lease renewal as a normal draft (2026-12-13)
**Request:** P6 lease renewal. Plan approved by the owner with Claude's defaults: migration 013 with a `renewal_of` link; only Active leases can be renewed; no Notices message when a renewal is approved. Floors on units and owner-created properties stay after the deadline.
**Built:**
- `database/migrations/013_lease_renewal.sql` (and `database/rollback/013_rollback_lease_renewal.sql`): `leases.renewal_of`, unique index for one open renewal per lease, trigger `check_lease_renewal` (same tenant and unit, starts after the current lease ends, link never changes).
- `backend/routes/leasing.js`: `POST /leases/:id/renew` (defaults: current rent, deposit and due day); lease list and details return the link both ways and `can_renew`; a renewal draft cannot be edited to start before the current lease ends; amendments cannot reach the renewal start. `backend/services/noticeJobs.js`: no expiry notice once an Active renewal exists.
- `frontend/js/pages/leases.js`: Renew lease button and form (start the day after the current end, same term length), "Renewal" tag in the list, "Renewal drafted" tag in Time left, links between the two leases, warning in the Terminate dialog.
- `tests/smoke-p6.js` added to `run-all.js`.
**Changed from the plan:** the billing check was left out of the test, because generating bills for a month also bills the other leases the accountant can see. Billing needed no change: it already bills each lease only inside its own dates.
**Checked by Claude:** syntax of all changed files; the renewal date logic on four sample terms (whole months, month end, half year, 100 days).
**Backups (owner):** both databases dumped with pg_dump to `G:\My Drive\PMS-Backups` (`*_before_migration013_*.dump`).
**Migration 013:** applied by the owner to `property_mgmt` and `property_mgmt_test`.
**Commit:** `c54007b` (by the owner; also contains the P5 result notes) | **Pushed:** by the owner
**Test result (owner-reported):** all tests passed, including `smoke-p6`.

---

## FR-5 quick filters and complaint assignment notification (2026-12-13)
**Request:** the owner asked for the three quick filters and the complaint notification from FR-5. Plan approved with Claude's default (Maintenance Unit filter for the Property Manager only). No migration, no permission change.
**Built:**
- `frontend/js/pages/leases.js`: Property filter (Owner, Manager, Leasing Officer, Accountant).
- `frontend/js/pages/maintenance.js`: Unit filter (Property Manager).
- `frontend/js/pages/billing.js`: Lease filter on Rent bills, Utility bills and Payments; kept when switching tabs; tenants see it only with two or more leases.
- `backend/routes/complaints.js`: notices "Complaint assigned to you" and "Complaint reassigned" after the change is saved; none for your own action; none to the tenant.
- Tests: notice checks in `smoke-complaints.js`; new `tests/smoke-filters.js` (filters only narrow, never widen; invalid id refused), added to `run-all.js`.
- Docs: FUTURE_REQUIREMENTS FR-5 items marked done; MASTER_HANDOVER outdated items corrected (P4 row, return workflow, test list, records that P5 now lets staff close).
**Checked by Claude:** syntax of all changed files.
**Test fix:** the first run failed one new check in `smoke-complaints` (it looked for the complaint's old title; the tenant renames it earlier in the test). The check was corrected; the app code was not changed.
**Commit:** `4fd18ae` (by the owner) | **Pushed:** by the owner
**Test result (owner-reported):** all tests passed, including `smoke-filters`.

---

## Cleanup before the documentation (2026-12-13)
**Request:** the owner approved the cleanup list and asked for a README. No database change, no app code change.
**Removed:** the empty `backend/controllers/` folder (never used, not in Git).
**Renamed tests** (plan names replaced by what they test; older entries in this log keep the old names): `smoke-p2.js` → `smoke-tenants-archive.js`, `smoke-p5.js` → `smoke-lease-return-cancel.js`, `smoke-p6.js` → `smoke-lease-renewal.js`; `run-all.js` updated.
**Fixed:** `package.json` (`main` now `backend/server.js`, description added, the placeholder `test` script removed).
**Added:** `README.md` (what Haven is, setup, running, tests, project layout).
**Recorded:** the owner's 2026-12-13 decisions in `FUTURE_REQUIREMENTS.md` (FR-1 to FR-3, open FR-5 items, FR-6 and P6b dropped; HTTPS kept).
**Kept as they are:** `uploads-test/` and `mail-outbox-test/` (used by the test instance, ignored by Git).
**Checked by Claude:** syntax of the runner and the three renamed tests; `package.json` parses.
**Commit:** (by the owner) | **Pushed:** by the owner
**Test result (owner-reported):** (waiting)

---

## Combined SQL file (2026-12-13)
**Request:** one SQL file that builds the whole database; plan approved with Claude's defaults. The migrations stay as the change history.
**Built:**
- `database/tools/build-full-sql.js`: joins `schema.sql`, `roles.sql` and migrations 001 to 013 (number order) into `database/haven_full.sql`, with a heading per part. Rerun it after adding a migration.
- `database/haven_full.sql` (generated, 1,188 lines): runs in one transaction; a guard at the top stops it on any database that already has tables. It does not set the instance comment.
- `database/roles.sql`: creates `pms_app` only if it is missing (no password in the file; an existing role and its password are not changed); `GRANT CONNECT` uses the current database name; the grants are unchanged.
- `README.md`: setup step 3 uses the combined file.
**Not changed:** app code, migrations, rollback files, both databases, `pms_app`.
**Checked by Claude:** generator syntax; the file has all 15 parts in order, no own BEGIN/COMMIT and no password.
**Check by the owner (2026-12-13):** scratch database `haven_check` built from the file (exit 0); second run stopped by the guard (exit 3, nothing changed); structure and lookup dumps of `haven_check` and `property_mgmt` taken; `haven_check` dropped.
**Comparison by Claude:** the lookup tables (`roles`, `system_settings`) are identical. The structure is identical except one comment line inside the function `protect_leases()`: `property_mgmt` still has it from when migration 001 was first run; the comment was later removed from the migration file (comment cleanup commit). No difference in behaviour, so nothing was changed. The `\restrict` lines differ in every dump (random key added by pg_dump 18).
**Commit:** (by the owner) | **Pushed:** by the owner

---

## Local HTTPS (2026-12-13)
**Request:** the final project rules require HTTPS ("Browser → HTTPS → Web application"); plan approved with Claude's defaults. No database change; MFA files not touched.
**Built:**
- `scripts/make-cert.js`: makes `certs/localhost.pem`, `certs/localhost-key.pem` and `certs/haven-local-ca.pem` with the openssl that comes with Git; refuses to replace existing files without `--force`; checks the result before writing. `certs/` added to `.gitignore`.
- `backend/config/https.js`: reads `HTTPS_CERT` and `HTTPS_KEY`; refuses only one of them, missing files, a key that does not match, an unreadable or expired certificate; warns 30 days before expiry. The main instance refuses to start without HTTPS, unless `NODE_ENV=production` (a reverse proxy does HTTPS there).
- `backend/server.js`: HTTPS server on the same port when HTTPS is on; session cookie `Secure` when HTTPS is on; HSTS only in production; the start line shows the https address.
- `backend/services/mailer.js`: the sign-in link in the temporary-password email uses https when HTTPS is on.
- `.env.example`, `.env.test.example`: the two new settings. README: certificate, trusting the CA, HTTPS test run.
- New `tests/unit-https.js` (12 checks, throwaway certificates, one real HTTPS round trip), added to `run-all.js`.
**Changed from the plan:** instead of one self-signed certificate, a small local certificate authority signs the localhost certificate. Browsers handle a trusted CA plus a server certificate more reliably than a self-signed server certificate. The CA is limited to `localhost` and `127.0.0.1` (name constraints) and its private key is deleted right after signing, so even when trusted it cannot be used for any other site.
**Checked by Claude:** syntax of all changed files; `unit-https` 12/0; `unit-instance` 31/0; certificate made, `openssl verify` OK, SAN `localhost` and `127.0.0.1`, key ignored by Git, second run refused without `--force`; a scratch server with the same helmet, session and HTTPS setup and the real certificate: 200 over https, no HSTS header, cookie flags HttpOnly, Secure, SameSite; plain http refused.
**Check by the owner (2026-12-13):** `.env` settings added, local CA trusted, server on `https://localhost:3000`, sign-in with MFA, upload, cookie `Secure`, no HSTS header, plain http does not open, refusal with a missing certificate: all passed. No padlock is shown (see the note below).
**Test result (owner-reported):** full run over HTTPS (`BASE=https://localhost:3100`): all 24 tests passed (1,158 checks), including `unit-https` 12/0.
**Note:** Chrome (from version 117) and recent Edge no longer show a padlock for secure sites; they show a "site settings" icon, and the page info says "Connection is secure". A warning ("Not secure") would mean the CA is not trusted.
**Commit:** by the owner | **Pushed:** by the owner

---

## Password history (2026-12-13)
**Request:** complete the Password Policy of the final project rules (history was missing); plan approved with Claude's defaults. MFA files not touched.
**Built:**
- Migration `014_password_history.sql`: table `password_history` (user, earlier bcrypt hash, time), index per user; `pms_app` may only read and add rows. Rollback `014_rollback_password_history.sql` drops only that table.
- `backend/validators/password.js`: `PASSWORD_HISTORY = 5`. New `backend/services/passwordHistory.js` (`usedRecently`, `rememberCurrent`).
- `backend/routes/auth.js` change-password: one transaction with the user row locked; a password matching the current one or the last 4 earlier ones is refused (400, "not one of your last 5 passwords") and audited as `PASSWORD_REUSE_REFUSED` (no password or hash in the row); on success the old hash is stored before the new one is saved.
- `backend/routes/admin.js` reset password: the old hash is stored in the same transaction (rolled back with it if the email fails), so the pre-reset password cannot be chosen again.
- `frontend/js/pages/account.js`: the hint mentions the last 5 passwords.
- `database/tools/reset_data.sql`: `password_history` added to the data tables. `database/haven_full.sql` regenerated (16 parts).
- New `tests/smoke-password-history.js`, added to `run-all.js`.
- Docs: README, MASTER_HANDOVER, erd.md, SECURITY_REVIEW.
**Kept as decided:** history rows are never deleted by the app (kept while the account exists).
**Checked by Claude:** syntax of all changed files; the rule simulated offline (T, A, back to T refused, B to E, A and C refused, F, then A accepted).
**Backups (owner):** both databases dumped with pg_dump to `G:\My Drive\PMS-Backups` (`*_before_migration014_20261213-212557.dump`).
**Migration 014:** applied by the owner to `property_mgmt` and `property_mgmt_test`.
**Commit:** `9080a2b` (by the owner) | **Pushed:** by the owner
**Test result (owner-reported):** all tests passed, including `smoke-password-history`; browser checks passed.

---

## Backup script, schedule and restore drill (2026-12-13)
**Request:** the final project rules require daily incremental and weekly full backups and a demonstrated Backup, Simulated failure, Restore, Verify; plan approved with Claude's defaults (real PostgreSQL 18 incremental backups, 20:00, 4 weeks, drill on port 5433). No migration, no app code change.
**Built:**
- `database/tools/backup_setup.sql`: login `pms_backup` (LOGIN REPLICATION only, created if missing, no password in the file); `ALTER SYSTEM SET summarize_wal = on` and reload.
- `scripts/backup-common.js`: settings (`BACKUP_DIR`, `PG_BIN`, read-only use of `.env`), tool runner, SHA-256 index of files, backup chains, read-only database fingerprint (row count and content checksum per table, structure checksum, instance comment).
- `scripts/backup.js`: `full` = `pg_basebackup` (compressed tar) + `pg_dump` of `property_mgmt` + all uploads; `incremental` = `pg_basebackup --incremental` on the previous backup of the week + new or changed uploads (`--dump` adds a dump); `pg_verifybackup` and `pg_restore -l` after each run; `manifest.json` written last; half-made backups removed; lock file; one line per run in `backup.log`; week folders older than the newest 4 deleted (only folders with the script's marker).
- `scripts/restore-drill.js`: refuses while the main server runs; backup; simulated server loss (empty `C:\PMS-Drill`); checksums of every backup file, `pg_combinebackup`, drill server on port 5433 (localhost only, password-free on that copy only), uploads restored; verify against the live fingerprint and upload checksums; simulated deletion (`DROP DATABASE property_mgmt` on the drill server, after checking its data folder); `pg_restore` from the dump; verify again; drill server stopped and folder deleted; report `docs/testing/restore-drill-<time>.md` with RTO and RPO.
- `.env.example` (optional `BACKUP_DIR`, `PG_BIN`), README (Backup and restore section), MASTER_HANDOVER.
**Checked by Claude:** syntax of all scripts; the fingerprint read-only on `property_mgmt` twice (31 tables, identical both times, marker `PMS_INSTANCE=main`); upload index.
**Setup by the owner (2026-12-13):** `backup_setup.sql` run, `pms_backup` password set and saved in the owner's `pgpass.conf`; both tasks registered in Task Scheduler (Sunday full, Monday to Saturday incremental, 20:00).
**Backups (owner-reported, `backup.log`):** full 13.3 MB in 4 s (with dump, 3 uploads); incrementals 0.5 to 0.6 MB in 1 to 2 s; the scheduled daily task, started by hand, wrote `incremental OK` at 14:17 UTC.
**Problem found in the drill and fixed:** the first run stopped at Verify 2 with only "structure differs". The drill was changed to list the differing lines; the second run (`docs/testing/restore-drill-20261213-221205.md`, kept as a record) showed 24 CHECK constraint and index definitions written in a different notation after `pg_restore` (PostgreSQL re-parses `IN (...)` lists and moves the type casts). Same names, columns and values, so the same rules. Verify 2 now ignores casts, brackets and spaces only (a changed value is still caught, tested); Verify 1 (whole server) stays exact. The report of the first failed run was deleted with the owner's approval.
**Drill result (owner-reported):** PASSED, `docs/testing/restore-drill-20261213-221603.md`: chain of 1 full + 4 incremental backups checked and combined; restored server identical to the live `property_mgmt` (31 tables, every row, exact structure, 3 uploads); dropped database restored from the dump and identical again; RTO 31.4 s (server lost) and 1.2 s (database deleted); drill RPO 0 min, scheduled RPO up to 24 hours; clean-up done.
**Commit:** (by the owner) | **Pushed:** by the owner

---

## Documents B and C, keeper and health check (2026-12-13)
**Request:** final project deliverables B (Database) and C (System Administration), as Markdown and PDF; plan approved with Claude's defaults (cover with blanks; B first). For C, the missing service, log and monitoring parts were built first.
**Document B:** `docs/2-database/DATABASE.md` and `DATABASE.pdf` (42 pages): architecture, 42 business rules, ERD (overview and 6 groups), relational schema and data dictionary generated from the live catalog, normalization, SQL scripts, backup evidence. Tools in `docs/tools/` (`db-catalog.js` read-only as `pms_app`, `diagrams-db.js`, `erd.js`, `svg.js`, `build-db-doc.js`, `build-pdf.js` with headless Edge). Commit `6d7cccd` (by the owner).
**Keeper and health check:** `scripts/run-server.js` (starts the web server, logs to `logs/app-YYYY-MM-DD.log` for 30 days, restarts after a crash, gives up after 5 quick failures, logs a closed window), `scripts/exit-with-parent.js` (server stops with the keeper), `scripts/health-check.js` (read-only: web, database, service, disks, last backup, certificate, app log; `logs/monitor-YYYY-MM.log` for 12 months; `--report`), `scripts/ops-rules.js`, `tests/unit-ops.js` (30 checks, added to `run-all.js`), `logs/` in `.gitignore`. No change to `server.js`.
**Owner setup (2026-12-13):** tasks "Haven web server" (at log on) and "Haven health check" (hourly) registered; crash test (server killed, restarted in 2 s), stop and start, health report OK. Hardening: PostgreSQL `listen_addresses = 'localhost'` (now 127.0.0.1 and ::1 only), built-in Administrator disabled, no sleep and no lid action on AC power. Backup taken before.
**Document C:** `docs/3-sysadmin/SYSADMIN.md` and `SYSADMIN.pdf` (20 pages): architecture, network, specifications, OS configuration, user management, deployment, services, logs, backup, recovery, monitoring, updates, maintenance calendar, evidence; diagrams by `docs/tools/diagrams-sys.js`. Findings recorded there: `npm audit` 0 vulnerabilities; 3 minor package updates pending through the change procedure.
**Commit:** (by the owner) | **Pushed:** by the owner

---

## Document D, Information Security (2026-12-14)
**Request:** plan for Documents A and D approved with Claude's defaults (policies inside D; Philippines: Data Privacy Act of 2012; D first; responsible people as roles). No app code change.
**Built:** `docs/4-security/SECURITY.md` and `SECURITY.pdf` (32 pages): roles, legal requirements, security architecture, asset inventory (16 assets), risk method (3 x 3), risk register and treatment plan (24 risks: 20 High before controls, 1 High after; 19 mitigated, 4 accepted, 1 avoided), accepted risks, action plan ACT-1 to ACT-5, access control matrix (summary and full appendix from `PERMISSION_MATRIX.md`), the 10 policies, incident response plan (6 scenarios), disaster recovery plan, audit logging plan (every required event mapped), the 4 Haven security policies. Single source `docs/4-security/risks.js`; `docs/tools/build-sec-doc.js` fills the tables; `docs/tools/diagrams-sec.js` draws the architecture and heat maps. `build-pdf.js`: ids such as R-01 kept on one line.
**Open actions recorded (owner decisions):** ACT-1 BitLocker, ACT-2 backup encryption, ACT-3 monthly offline USB copy, ACT-4 2-step verification on the backup Google account, ACT-5 hosted server before go-live.
**Commit:** (by the owner) | **Pushed:** by the owner

---

## Document A, Web Systems (2026-12-14)
**Request:** screenshot checklist sent; the owner took all 17 screenshots on the main instance. No app code change.
**Built:** `docs/1-web/WEB.md` and `WEB.pdf` (40 pages): system overview (roles, modules, "Needs your attention" per role, technology), user interface (design system, public pages, menus by role, dashboards, tables and filters, forms and client-side validation, detail pages, billing, responsive design), website architecture (three tiers, request flow, folders, two instances), frontend, backend (start-up checks, authentication, authorization, sessions, CRUD, server-side validation, database connectivity, error handling, logging), API documentation (conventions, status codes, 5 worked examples, full reference of 138 endpoints generated from the route files), application security (the 7 required threats with code and evidence, read-only live checks of headers, CSRF, 401 and cookie flags), testing, notes.
**Tools:** `docs/tools/api-catalog.js` (reads every route: method, path, roles from `requireRole`, file and line), `api-meanings.js` (one-line purpose per endpoint; the build stops if one is missing), `build-web-doc.js` (fills the generated tables), `diagrams-web.js` (architecture and request flow), `prep-screens.js` (crops, scales and blurs the screenshots into `docs/1-web/img/`). `build-pdf.js`: compact API tables, a bold label kept with its screenshot, two screenshots side by side, thin frame on screenshots. Public pages captured with headless Edge (no sign-in).
**Privacy:** the raw screenshots in `docs/1-web/screens/` show real emails (Users list), so that folder is in `.gitignore`; only the blurred copies in `docs/1-web/img/` are committed.
**Noted, not changed:** `routes/auth.js` (logout) and `routes/mfa.js` clear the cookie `pms.sid`, but the cookie is `haven.sid`. Harmless (the session is destroyed on the server); listed in WEB.md section 9.
**Commit:** (by the owner) | **Pushed:** by the owner

---

## Logout cookie fix (2026-12-14)
**Request:** fix the logout cookie in `auth.js`.
**Changed:** `backend/routes/auth.js` (logout) now clears `process.env.SESSION_COOKIE` (`haven.sid` or `pms_test.sid`; the instance guard makes sure it is the right one) with the same path and flags, instead of the old name `pms.sid`. `routes/mfa.js` still clears `pms.sid` in 3 places (MFA freeze; harmless, the session is destroyed on the server). WEB.md section 9 updated and the PDF rebuilt.
**Check by Claude:** test instance started by Claude (no sign-in): `POST /api/auth/logout` answered `Set-Cookie: pms_test.sid=; Path=/; Expires=Thu, 01 Jan 1970 …; HttpOnly; SameSite=Lax`; server stopped afterwards.
**Commit:** (by the owner) | **Pushed:** by the owner

---

## Registration page layout and unit status for leases not yet started (2026-12-14)
**Request 1:** on the tenant registration page, raise the heading and steps and remove the empty space in the brand panel.
**Changed:** `authLayout.js` takes `alignTop`; `register.js` turns it on; `app.css`: on screens 900 px and wider the registration brand panel is one window tall and stays in view (sticky) while the form scrolls, content centred, photo up to 520 px, photo hidden on windows under 760 px tall. Sign-in page and phone layout unchanged.
**Request 2:** Sunrise Residences A-102 had an active lease (the tenant saw it) but showed Vacant to Administrator, Manager, Owner, Leasing Officer and Accountant.
**Cause:** approving a lease makes it Active at once, but `v_unit_occupancy` counted a unit as Occupied only while today is between the lease's start and end dates. Lease 1 (A-102) runs 2027-01-01 to 2027-12-31 (owner's check on 2026-12-14), so the unit showed Vacant until move-in. It could not be rented to someone else meanwhile (`unitHeldSql` already blocked it).
**Changed:** migration `015_unit_occupancy_future_lease.sql`: `v_unit_occupancy` shows Reserved when the unit's active lease has not started yet; Occupied rule unchanged (it becomes Occupied on the start date by itself). Rollback `015_rollback_unit_occupancy_future_lease.sql`. `haven_full.sql` rebuilt; DATABASE.md (BR-15, migration list) and SYSADMIN.md updated.
**Backups (owner):** both databases dumped with pg_dump to `G:\My Drive\PMS-Backups` (`*_before_migration015_*.dump`).
**Migration 015:** applied by the owner to `property_mgmt_test` and `property_mgmt`.
**Test result (owner-reported):** `node tests/run-all.js $pw --mfa` with `LOGIN_RATE_MAX` and `MFA_RATE_MAX` raised in the test server window only: all 26 tests passed. An earlier run without the raised limits stopped at 429 (rate limit), not at a code failure. A-102 now shows Reserved.
**Commit:** (by the owner) | **Pushed:** by the owner

---

## Security deposits in the accountant's reports (2026-12-14)
**Request:** the professor asked that the accountant's Reports page also report security deposits (for example a tenant's 24,000 deposit), like other transactions. Owner chose: record deposits as real transactions, including refunds.
**Before:** a lease only stated the deposit amount (`leases.deposit`); nothing recorded that the money was received or returned, so it could not appear in any report.
**Built:**
- Migration `016_security_deposits.sql` (BR-43): table `deposit_transactions` (Received, Refunded, Kept, Carried over; method for cash movements, reason required for Kept, target renewal for Carried over); trigger `trg_check_deposit_txn` (approved leases only; never more received than the deposit; never more refunded, kept or carried over than is held; carry over only to the approved renewal and not above its deposit); trigger `trg_protect_deposit_txn` (no edit or delete; reversal only, and not if it would leave more returned than received); view `v_deposit_balances` (deposit, received, carried in, refunded, kept, carried out, held, due, status). `pms_app` gets SELECT, INSERT, UPDATE (no DELETE). Rollback `016_rollback_security_deposits.sql`. `haven_full.sql` rebuilt.
- `finance.js`: `GET /api/deposits`, `GET /api/deposits/:id` (Tenant own, Accountant, Property Manager), `POST /api/deposits/:id/transactions` and `POST /api/deposit-transactions/:id/reverse` (Accountant). Refund and Kept only after the lease is Expired or Terminated. Audit actions `DEPOSIT_RECEIVED`, `DEPOSIT_REFUNDED`, `DEPOSIT_KEPT`, `DEPOSIT_CARRIED_OVER`, `DEPOSIT_REVERSED`.
- Reports: the payments report (and CSV) now lists deposit records with a Type column ("Payment", "Deposit received", "Deposit refunded", ...); the collections report adds deposits received, refunded and kept in the period, deposits held now and still due on active leases. Deposits are shown apart from "Collected" (the money is held for the tenant, not income).
- Front end: Billing has a "Security deposits" tab (Tenant, Accountant, Property Manager) with Receive, Refund, Keep, Carry over, Details and Reverse for the accountant; Reports has a "Security deposits" section and the "Payments and deposits report". New badge colours for the deposit statuses.
- Test `tests/smoke-deposits.js` added to `run-all.js`. Docs: DATABASE.md (BR-43, tables, views, migration list), `meanings.js`, `api-meanings.js`, WEB.md API reference regenerated (142 endpoints), SECURITY.md audit events, SYSADMIN.md rollback range.
**Checks by Claude:** on a throwaway PostgreSQL 18 cluster in the scratch folder (not the project databases): `haven_full.sql` loads; 016 runs twice without error; SQL checks of every rule; the real `finance.js` routes run against it with stand-in sessions: 31 of 31 API checks passed (roles, totals, reversal, renewal carry-over, reports, CSV). The cluster was removed afterwards.
**Backups (owner):** both databases dumped with pg_dump to `G:\My Drive\PMS-Backups` (`*_before_migration016_*.dump`).
**Migration 016:** applied by the owner to `property_mgmt_test` and `property_mgmt`.
**Test result (owner-reported):** full run `node tests/run-all.js $pw --mfa`: 24 of 27 passed at first. `smoke-deposits` had 1 failure in the test itself (the CSV was read with the JSON helper; fixed to use `raw`), and `smoke-registration` and `smoke-e2e` stopped at 429 because `REG_SUBMIT_MAX` and `REG_STATUS_MAX` were not raised in the test server window. Rerun of those three with all limits raised: all passed.
**After migration (Claude, read-only as pms_app):** `db-catalog.js` (32 tables) and `build-db-doc.js` regenerated the generated sections of DATABASE.md; no missing meanings. `v_deposit_balances` on `property_mgmt` shows Cindy Tenant, A-102: deposit 24,000.00, received 24,000.00, status Held (1 deposit record, entered by the owner as the accountant).
**PDFs:** rebuilt on 2026-12-15 with the change below.
**Commit:** (by the owner) | **Pushed:** by the owner

---

## Collapsed menu hover and cover page clean-up (2026-12-15)
**Collapsed menu:** on hover or keyboard focus an icon gets a lighter tile, a teal icon that grows slightly and a teal bar on the outer edge; a navy label bubble (`navTip()` in `app.js`, `.nav-tip` in `app.css`) replaces the browser tooltip (the links' `title` attribute was removed). Hidden from screen readers (the link label is already read); hidden on leave, click, scroll, Escape and when the menu is expanded; border in forced-colours mode. Expanded menu and phone drawer unchanged.
**Cover pages:** the fill-in lines (Prepared by, Student number, Course and section, Instructor, Date submitted) were removed from every document cover: `build-pdf.js` no longer makes them (code, styles and the `blanks: no` option removed; the line in DATABASE.md front matter removed). WEB.pdf, DATABASE.pdf, SYSADMIN.pdf and SECURITY.pdf rebuilt.
**Commit:** (by the owner) | **Pushed:** by the owner

---

## New database architecture diagram (2026-12-15)
**Request:** easier architecture diagrams; for the database, a layout like the owner's example (users on top, the database boundary, table groups, storage), in Haven's colours with icons and short descriptions. The owner compared three versions and chose the layered one.
**Changed:** `docs/tools/diagrams-db.js` now draws the layered design as `db-architecture.svg` (users and their two steps; PostgreSQL boundary with sign-in and sessions, access control, notices and audit log; `property_mgmt` as a grid of the 6 table groups plus rules, views and the test database, linked by the main foreign keys; file storage and backups). Counts come from `catalog.json`. `db-architecture.png` re-exported from it. The billing ERD layout now includes `deposit_transactions` (all database diagrams regenerated). DATABASE.md section 2 and `DB_ARCHITECTURE_EXPLAINED.md` rewritten to follow the new diagram; DATABASE.pdf rebuilt. The two comparison files (`db-architecture-simple.svg`, `db-architecture-layered.svg`) removed.
**System architecture:** redrawn on 2026-12-16 (entry below).
**Commit:** (by the owner) | **Pushed:** by the owner

---

## Online copy on Vercel (2026-12-15)
**Request:** deploy the system online on Vercel. Owner chose: Vercel (not Render or Railway), with photos and contracts kept in Postgres.
**Problem:** Vercel runs short-lived serverless functions. The server needed a `.env` file, a port, local HTTPS certificates and an `uploads/` folder, ran an hourly `setInterval` job, and accepted 5 and 10 MB uploads. Vercel has none of these and refuses bodies over 4.5 MB.
**Built:**
- Third instance **cloud** in the start-up guard (`config/instance.js`, `config/env.js`). It is selected only by `PMS_INSTANCE=cloud` in the real environment (a `.env` cannot switch it on) and has no settings file, port, certificate or upload folder. It requires `NODE_ENV=production`, `FILE_STORAGE=database`, `DB_SSL=true`, `CRON_SECRET` (32+ characters), an https `APP_URL`, and a database marked `PMS_INSTANCE=cloud`.
- `backend/app.js` builds the app with all the start-up checks from `server.js`, which now only listens. `api/index.js` is the Vercel entry point: if a check fails, it answers 503 and logs the reasons, and tries again on the next request. `vercel.json`: every request goes to the app, Singapore region, daily cron. Vercel serves only `deploy/vercel-public/` (robots.txt) as static files, so the source and documents are never published. `.vercelignore` added.
- `/api/cron/daily` (cloud only, `Authorization: Bearer CRON_SECRET`, compared in constant time): lease expiry, reminder notices, removal of expired sessions. `leaseJobs.runLeaseJobs()` is shared with the hourly job.
- `services/fileStore.js`: `FILE_STORAGE=disk` (the default; main and test unchanged) or `database`. Reads use `file_data` when present, otherwise the folder, and the SHA-256 is still checked on every read. The cloud upload limit is 4 MB for photos and contracts; the local limits are unchanged.
- Migration `017_files_in_database.sql` (BR-44): `file_data BYTEA` on `property_photos` and `contracts` (storage EXTERNAL). The stored bytes must match `size_bytes`, and a photo's bytes can never change (trigger function updated). Rollback `017_rollback_files_in_database.sql`. `haven_full.sql` rebuilt; `meanings.js`, DATABASE.md (BR-44, migration list), SYSADMIN.md (6.2a, rollback range) and README updated; new guide `docs/3-sysadmin/DEPLOY_VERCEL.md`.
- `db/pool.js`: `DB_SSL=true` turns on SSL with certificate checking; the cloud uses 3 connections per function copy. `create-initial-accounts.js` also accepts the cloud instance. `frontend/js/api.js`: a 413 without a JSON message (sent by Vercel) shows "too large" instead of "Something went wrong".
**Checks by Claude:** `unit-instance` 48 of 48 (17 new cloud checks), `unit-https` 12 of 12. Then a throwaway PostgreSQL 18 cluster with SSL in the scratch folder (not the project databases): `haven_full.sql` loads; 017 runs twice; rolling back 017 and applying it again both work. The real `api/index.js` ran in cloud mode, connected as `pms_app` over verified SSL, and passed 13 of 13 HTTP checks: health; a page with CSP and HSTS; `/backend/server.js` answers 404; cron gives 401 without a secret or with a wrong one, and 200 with the right one; sign-in with the session in Postgres; a photo upload stored in `file_data` and read back byte for byte; a caption change; the 4 MB limit gives 413. A database marked `main` was refused as cloud (503, reason logged). The trigger refused a direct UPDATE of `file_data`. The cluster was removed afterwards.
**Test result (owner-reported, after migration 017 on the test database):** 26 of 27 passed. `smoke-finance` failed 1 check: "accountant payment report includes payment" (status 200, payment missing). **Cause:** the test read only page 1 of the report (10 rows, newest first). Since 016 the report also lists deposit records, and earlier runs had left more than 10 rows dated today, which pushed the test's payment (dated yesterday) to page 2. It was a weakness in the test, not a fault in the app. **Fix:** `smoke-finance.js` now reads every page (50 a page) for that check and for "unassigned accountant report excludes this payment" (which could pass by accident for the same reason).
**Rerun (owner-reported):** `smoke-finance` 60 of 60 passed, so all 27 tests pass.
**Migration 017:** applied by the owner to `property_mgmt_test` and `property_mgmt`. Main server restarted with the new code; `health-check.js --report` gave Overall OK. A first check, run less than a second after the restart, failed on the web server only, because it had not started listening yet.
**Deployment (owner, 2026-12-15):** Neon database `property_mgmt` (Singapore) loaded from `haven_full.sql` without errors, `pms_app` password set, marked `PMS_INSTANCE=cloud`, time zone Asia/Manila. Vercel project imported and environment variables set. The first production build showed Vercel's 404: GitHub's `main` was still at pull request #5 (2026-12-09), 54 commits behind the branch. After merging the branch into `main` and turning off Vercel Authentication (Deployment Protection), `https://property-management-system-haven-3ce2.vercel.app/api/health` answered `{"status":"ok","db":"ok","instance":"cloud"}`. **Check by Claude from outside:** `/`, `/app.html`, `/robots.txt` 200; `/backend/server.js`, `/database/haven_full.sql`, `/.env` 404; `/api/cron/daily` 401 without the secret; CSP, HSTS and nosniff headers present. The Neon owner password was shown in the chat; the owner was asked to reset it.
**Blank page online (fix):** the sign-in and registration pages stayed blank. **Cause:** while packaging the function, Vercel's Node builder converted every bundled `.js` file from ES modules to CommonJS, because the root `package.json` says `"type": "commonjs"`. That included the browser scripts in `frontend/` (added through `includeFiles`). The live `js/api.js` began with `"use strict"; Object.defineProperty(exports, ...)`, which a browser cannot run. **Fix:** `frontend/package.json` with `"type": "module"`. The builder skips `.js` files whose nearest `package.json` says `module` (checked in the `@vercel/node` source). Browsers and the local server ignore the file, and no Node code loads `frontend/`.
**Copying the local records online:** the professor will use the online address, so the owner chose to copy the main instance's records to the cloud database instead of starting it empty. Added `scripts/copy-to-cloud.js`. It is a check only unless given `--copy`. It requires the local database to be marked main and the cloud one cloud, both to have the same tables and columns, and the cloud to have no users (`--overwrite` to force). It dumps the local rows (data only, as `pms_app`, without sessions). In one psql transaction as the Neon owner, it empties the cloud tables, switches off the rule triggers (foreign keys and CHECKs stay on), loads the rows, stores each photo and contract from `uploads/` in `file_data` after a SHA-256 check, and switches the triggers back on. Afterwards it compares the row counts, the SHA-256 of every stored file and the trigger state. The temporary dump is always deleted. DEPLOY_VERCEL.md section 4b. After the copy, Vercel's `MFA_ENCRYPTION_KEY` must be the one from `.env`.
**Checks by Claude:** two throwaway PostgreSQL 18 clusters in the scratch folder (a "local" one marked main, and an SSL "cloud" one owned by a non-superuser role like `neondb_owner`), with the script run from a scratch copy of the project and a test `.env`. Test data included a reversed payment, a deposit, a photo and a contract with files, a session and an audit row. The check-only run changed nothing. `--copy`: every table matched, both files were stored with the right SHA-256, no trigger was left off, the reversed payment stayed reversed, the session was not copied, `pms_app` could read everything, new rows continued the numbering, and the triggers refused file and payment edits again. A second `--copy` refused (users present). With a fault planted in the cloud, the load failed and everything was rolled back (users unchanged, no trigger left off), and the dump was deleted. The owner's databases were not used.
**Copy (owner, 2026-12-15):** backup `property_mgmt_before_cloud_copy_*.dump` in `G:\My Drive\PMS-Backups`. Check run: both databases recognised, 32 tables, 7 users, 301 audit rows, 3 files (5.5 MB), no file problems. `--copy` done. Vercel `MFA_ENCRYPTION_KEY` set to the main instance's key, then redeployed. **Check by Claude after redeploy:** health `instance: cloud`, db ok; data and photo endpoints answer 401 without sign-in; login without a CSRF token is refused (403).
**Not done (after deployment):** a sign-in online by the owner; manual run of the daily cron; earlier note: first accounts on the cloud database; a manual run of the daily cron job. Earlier note, before deployment: nothing is deployed to Vercel yet (owner: Neon database, settings and import, see DEPLOY_VERCEL.md). The PDFs were not rebuilt.
**Commit:** (by the owner) | **Pushed:** by the owner

---

## New system architecture diagram: the live site on Vercel (2026-12-16)
**Request:** the system architecture went through three versions on the same day. All were replaced before being committed.
1. The layered style of the database diagram.
2. A left-to-right service view in the style of an example cloud architecture diagram (coloured service tiles, dashed boundaries, logic and data layers), with more detail.
3. Final: the owner pointed out that the live system is now on Vercel, so the diagram must show that deployment instead of the PC server.

**Changed:**
- `docs/tools/diagrams-sys.js`: `architecture()` draws `system-architecture.svg` (1730 x 1165, title "Haven system architecture (online, on Vercel)") with the helpers `tile()`, `region()`, `vtext()` and the `TILE` colours. It shows:
  - users, the browser and the authenticator app;
  - the Vercel box (Hobby plan, `sin1`), with Vercel Cron, environment variables, the edge network and function logs;
  - the serverless function `api/index.js`: security headers, session, CSRF check and role checks, frontend pages, the daily job, notices and the audit log, and the logic layer (8 route areas with their files);
  - source and deployment: the owner's PC, then GitHub, then the deployment;
  - Neon: `property_mgmt` with the tables and views, sessions, photos and contracts in `file_data`, the audit log and the restore history, plus the one-time `copy-to-cloud.js` copy;
  - Gmail SMTP.
- `system-architecture.png` exported for slides.
- `svg.js`:
  - `icon2` and `ibox` moved here from `diagrams-db.js`; `db-architecture.svg` is byte-for-byte unchanged;
  - new icons: `calendar`, `code`, `pen`, `globe`, `triangle`, `branch`.
- `build-pdf.js`: a wide figure that stands alone (not under an h3) is capped at 165 mm high, so it fits its landscape page.
- SYSADMIN.md:
  - Section 2 is renamed "System architecture"; the figure is marked wide (its own landscape page) and the text is rewritten for the Vercel deployment (colour key, the request path, platform parts, Neon, source and deployment).
  - Section 2.1 is renamed "Network (the owner's PC)".
  - Section 1 and the 1.1 scope table now include the online instance.
  - SYSADMIN.pdf rebuilt.
- The comparison files `diagrams-simple.js` and `system-architecture-simple.svg` were removed.

**Then:** the rest of SYSADMIN.md was updated for Vercel too (entry below).
**Commit:** (by the owner) | **Pushed:** by the owner

---

## SYSADMIN.md updated for the online system (2026-12-16)
**Request:** update the rest of the system administration document for Vercel.

**Changed:** every section from 2.1 to 14 now covers the online system (Vercel and Neon) first, then the owner's PC. The PC is described as the development and test server, and its text is kept as it was; section numbers and cross-references were updated.

New online content, section by section:
- **2.1 Network:** addresses, what can be reached, what is hidden.
- **3.1 Platform limits:** plans, region, 30-second requests, 4.5 MB body limit, cron once a day, Neon 0.5 GB and sleep after 5 minutes, 3 connections per copy.
- **3.3 Load:** measured online figures added.
- **3.4 Recommendations for real use:** this replaces the old self-hosted server recommendation. It covers:
  - Vercel Pro, because Hobby is non-commercial;
  - a paid Neon plan;
  - a custom domain;
  - shared rate limits;
  - object storage for files;
  - a Node.js `engines` field in `package.json`;
  - two-step sign-in on the platform accounts.
- **4.1 Platform settings:** in place of the operating system.
- **5.1 Online accounts; 5.3 Database logins:** now include `neondb_owner` and the Neon `pms_app`.
- **5.4 Application users:** a note on the separate online users.
- **6.1 and 6.2 Deployment:** first deployment, and deploying a change (migration on Neon first, then merge to `main`).
- **6.5 Rolling back:** Instant Rollback.
- **7.1 Service management:** status, taking the site off the Internet, redeploy, cron.
- **8.1 Logs:** function logs, build logs, Neon monitoring.
- **9.1 Backups:** Neon restore history, plus a weekly `pg_dump` by the owner to `G:\My Drive\PMS-Backups\cloud\`.
- **10.1 and 10.2 Recovery:** targets, and procedures A to E (503, bad deployment, data damaged, provider lost, secret leaked). The PC procedures are re-lettered F to L.
- **11.1 Monitoring; 12.1 Updates.**
- **13 Maintenance calendar:** two columns, online and PC.
- **14.1 Evidence:** see below.

Section 1 and the 1.1 scope table were updated. SYSADMIN.pdf rebuilt (28 pages, 1 landscape).

**Evidence (Claude, 16 December 2026, 01:16 Manila, read-only requests to the public site):**
- `/api/health` returned `ok/ok/cloud` in 0.29 s, from `sin1`.
- Headers present: HSTS, CSP, nosniff, `X-Frame-Options`.
- The cron address without the secret answered 401; `/.env` and `/backend/server.js` answered 404; `robots.txt` answered 200.

**Not done yet (the owner):**
- The first weekly dump of the online database (section 9.1).
- A test restore of that dump.
- Online recovery targets: not measured yet; the document says so.
- Online values marked to be read in the Vercel and Neon consoles (database size, restore window).
- Document D (SECURITY.md) was updated afterwards (entry below).

**Commit:** (by the owner) | **Pushed:** by the owner

---

## Database and security documents updated for the online system (2026-12-16)
**Request:** update the database documents and Document D for Vercel. The owner also asked whether the database needs changes.

**Answer on the database:** no changes to the database itself. Neon was built from `haven_full.sql`, which already includes migration 017 (`file_data`), so the online and PC databases have the same structure. Only the documents and the storage part of the architecture diagram needed updating.

**Changed (database):**
- `diagrams-db.js` `architecture()`: the subtitle names both places; the database header says "PC: PostgreSQL 18.6 · online: Neon"; the test database box is marked PC-only. The storage cylinder is wider and covers both: PC (uploads folder, nightly backups, restore tested) and online (`file_data`, Neon restore history plus a weekly dump). `db-architecture.svg` and `.png` regenerated.
- DATABASE.md:
  - 1 and 1.2: two places, Neon, files row.
  - 2: the marker includes `cloud`; a PC/online table for files and backups; online logins `pms_app` and `neondb_owner`; where passwords are kept; the internal level.
  - 8: stale counts fixed (17 migrations; `migrations/001` to `017`; `rollback/008` to `017`); `haven_full.sql` is also used for Neon; migrations are applied to Neon too.
  - New 9.4 "The online database (Neon)": restore history, weekly dump, restore steps. Its status says it has not been restore-tested yet.
  - DATABASE.pdf rebuilt.
- `DB_ARCHITECTURE_EXPLAINED.md`: the two places; the marker; test database on the PC only; section 4 as a PC/online table; the deposit example; the presentation script; glossary (Neon, point-in-time restore).

**Changed (security, Document D):**
- `risks.js`:
  - New risks: R-25 platform account takeover (residual High until 2-step verification, ACT-6); R-26 direct access to the online database (Medium); R-27 provider outage or plan change (accepted, Medium); R-28 online data lost beyond the restore window (Medium).
  - R-19 (server down) is now **Transfer**: hosting is with Vercel and Neon; residual Low.
  - R-22 residual is now Medium: the site is on the Internet, and rate limits count per function copy.
  - Controls updated in R-06, R-07, R-11 (now "Owner's PC"), R-12, R-13, R-14, R-16, R-17, R-20, R-23.
  - Generated tables and heat maps rebuilt: 28 risks; with controls 2 High, 11 Medium, 15 Low; 22 mitigated, 4 accepted, 1 avoided, 1 transferred.
- SECURITY.md:
  - Introduction, scope and roles.
  - Assets: A-01 and A-03 are now the PC (availability Medium); A-04 and A-08 to A-14 updated; new A-17 online database, A-18 Vercel project, A-19 platform accounts, A-20 Neon restore history.
  - Treatment options and accepted risks: R-27 replaces R-19.
  - Action plan: ACT-5 marked done (15 December 2026); new ACT-6 (2-step verification on the platform accounts), ACT-7 (paid plans and a domain before real use) and ACT-8 (first online dump and test restore).
  - Policies 7.2, 7.3, 7.5, 7.6, 7.9 and 7.10.
  - Incident process 8.3; scenarios A to F, with the Document C procedure letters updated (online A to E, PC F to L).
  - Disaster recovery plan 9.1 to 9.4.
  - Audit logging 10.3.
- `diagrams-sec.js`: the asset, prevent, detect and recover texts updated.
- SECURITY.pdf rebuilt.

**Update (same day):** the owner confirmed that 2-step verification is on for Vercel, Neon and GitHub. R-25 residual is lowered to Medium (3), and ACT-6 is marked done. With controls: 1 High (R-11, BitLocker), 12 Medium, 15 Low. SECURITY.pdf and SYSADMIN.pdf rebuilt.
**ACT-8 done (same day):**
- **The dump:** the owner took the first online dump, `G:\My Drive\PMS-Backups\cloud\property_mgmt_cloud_2026-12-16.dump`, 6,521,240 bytes, 32 TABLE DATA entries. It was dumped from **Neon PostgreSQL 18.7**.
- **The restore test:** Claude restored it into a throwaway PostgreSQL 18.6 cluster in the scratch folder, without touching the PC or Neon databases, then deleted the cluster and every copy. The results:
  - Structure: the same as a fresh `haven_full.sql` build across 807 items, except 2 definitions written in an equivalent notation.
  - Data: 513 rows; the files match their SHA-256 fingerprints.
  - The protection triggers still refuse changes, and the 27 sequences are correct.
  - The load took 1.3 seconds.
- **Finding:** plain `pg_restore` into ordinary PostgreSQL fails, because Neon adds a `pg_attver` setting to every column and default rights for `cloud_admin` and `neon_superuser`. The tested fix: `pg_restore --no-owner -f`, drop those 298 lines, then load with `psql -1`. The PowerShell version was tested as well. It is documented in SYSADMIN 9.1, with the Evidence in 14.1, and in DATABASE 9.4.
- **Documents updated:** Neon's version in SYSADMIN 3.1 and DATABASE 1.2; SECURITY ACT-8, R-28, 7.5, 9.3 and 9.4. All three PDFs rebuilt.

**Commit:** (by the owner) | **Pushed:** by the owner

---

## Next
Final checks and the demonstration.
