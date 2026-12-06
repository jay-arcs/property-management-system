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
- `database/schema.sql` does not include migrations 001 to 005 (open).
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
**Test result (owner-reported):** `smoke-registration.js` 48 passed, 0 failed. Manual browser test: **pending**.
**Commit:** (fill in) | **Pushed:** (fill in)

---

## 2026-12-06: Phase 2 improvements (owner review)

**A. Minimum age 18.** Enforced on the server for new registrations AND resubmissions. Age is calculated by PostgreSQL from the server date (`CURRENT_DATE - 18 years`), never from the browser. The registration page asks the server for the cutoff (`GET /api/registrations/requirements`), limits the date picker and shows a message, but this is only a convenience: the API rejects under-18 birth dates with 400 even if the page is changed in developer tools. Leap day: a person born on 29 February counts as 18 from 1 March in years without a 29 February. Database backstop: migration `007_registration_minimum_age.sql` (trigger on insert and birth-date change). The existing 006 CHECK only required a past date, so a new migration was needed.

**B. Temporary password delivery.** No code change (owner decision: Gmail/email postponed; keep the existing temporary-password mechanism). Future design recorded in `docs/FUTURE_REQUIREMENTS.md`.

**C. Dialogs.** `openDialog` in `frontend/js/ui.js` no longer closes when the area outside is clicked. All dialogs (confirm, form, details, temporary password, recovery codes) share this function, so the change applies everywhere. Cancel, Close and action buttons still work; the Esc key still closes dialogs (the recovery-codes dialog still blocks Esc until its codes are saved).

**Files added:** `database/migrations/007_registration_minimum_age.sql`, `docs/FUTURE_REQUIREMENTS.md`.
**Files modified:** `backend/routes/registrations.js`, `frontend/js/register.js`, `frontend/js/ui.js`, `tests/smoke-registration.js`, `docs/DEVELOPMENT_LOG.md`, `docs/MASTER_HANDOVER.md`, `docs/PERMISSION_MATRIX.md`.
**Tests added:** server publishes age rule; under 18 (turns 18 tomorrow, 10 years old); exactly 18 today; turned 18 yesterday; resubmission under 18. Expected total: 54.
**Test result:** syntax checks passed in the build environment; automated and manual tests **pending** (owner).
**Commit:** (fill in) | **Pushed:** (fill in)
