# Master Handover: PMS ("Haven")

Keep this file current after every major task. It is the single place a new Claude account (or person) reads first.

## 1. Identity and rules
- Stack: HTML, CSS, vanilla JavaScript, Node.js, Express, PostgreSQL. Do not rebuild or add frameworks.
- Repo branches: `main` (stable; do not modify) and `feature/pms-enhancements` (active). No other branches. Never force-push, reset or merge into `main` without approval.
- Deadline: **2026-12-10**.
- Backup/restore: PAUSED. MFA: complete, preserve it.
- Workflow: one task at a time; complete files in one ZIP with original folder structure; exact placement steps; migrations explained; test steps with expected results; wait for the owner's real results. Remind to commit before replacing files. Never claim a test passed without real output.
- Source priority: current source > requirements/rules > handover documents.
- The Claude Project's GitHub connection shows only `main`. Obtain current files from the owner's working copy when needed.

## 2. Latest confirmed state
- Before Phase 0: commit `1bcacd4`, in sync, clean tree. After Phase 0: `7888cb6`, in sync with origin.
- Phase 0: `7888cb6`. Phase 1: `f9b94ac` (pushed). Phase 2 and its improvements: delivered, commit hash (fill in).

## 3. Completed
- 14 original modules, 7 roles, MFA (backend, screens, admin reset). MFA smoke test 103 passed / 0 failed (`docs/testing/mfa-test-record.md`).

## 4. Roles (keep all seven)
Administrator, Property Owner, Property Manager, Leasing Officer, Accountant, Maintenance Staff, Tenant.
Backend scoping lives in `services/access.js`, `services/leasingAccess.js`, `middleware/auth.js`.

## 5. Approved decisions
See `DEVELOPMENT_LOG.md`, entry 2026-12-06.

## 6. Plan
| Phase | Scope | Status |
|---|---|---|
| 0 | Baseline, docs, roles.sql placeholder | Done (commit 7888cb6, pushed) |
| 1 | Permission matrix and backend authorization review | Done (commit f9b94ac, pushed) |
| 2 | Tenant registration (migrations 006 and 007, public form, admin approval, status check, minimum age 18, dialog fix) | Delivered. Automated: 48 passed (owner, delivery 1). Improvements delivered, tests and manual browser test pending |
| 3 | CRUD/workflow: maintenance (title, edit, history, detail), complaints, applications, leases/amendments, inspections, properties/units, tenants/users, billing/notices | Not started |
| 4 | Shared UI kit, Back buttons, breadcrumbs, search/filter, dashboards, sidebar | Not started |
| 5 | Integration, security, regression tests; set `MFA_REQUIRED=true` | Not started |

Given the deadline, suggested priority: Phase 2, then maintenance, then UI kit and navigation, then remaining Phase 3 items.

## 6a. Phase 2 notes
- Migrations to run once as postgres on `property_mgmt`: `006_tenant_registrations.sql` (done), `007_registration_minimum_age.sql` (pending).
- Registration test needs `REG_SUBMIT_MAX` and `REG_STATUS_MAX` raised when starting the server (see the test file header).
- Approved tenants get a temporary password shown once to the administrator. Email delivery and one-time setup links are a FUTURE requirement: `docs/FUTURE_REQUIREMENTS.md`.
- Dialogs no longer close on outside click (shared `openDialog` in `ui.js`).

## 7. Open issues
- `schema.sql` lacks migrations 001 to 005.
- `/api/admin/ping` leftover in `backend/server.js`.
- Smoke tests leave test data.
- `/api/tenants/me` 404 without a tenants row.
- Property Owners see lease details (approved; keep scoped to own properties).
- Property Managers create properties without admin approval (review in Phase 1).
- No return-for-correction workflow for leases/amendments.
- Inspection history has no immutability trigger.
- `listen_addresses = '*'` (localhost-only rules in `pg_hba.conf` currently protect it); consider `localhost`, needs a service restart.
- No HTTPS yet.
- Registration data cannot be deleted by design; smoke tests leave registration rows behind.
- Temporary password hand-over is manual until the email phase.

## 8. Before the final demo
- Set `MFA_REQUIRED=true` and enroll all seven demo roles.
- Run all smoke tests (older ones with `MFA_REQUIRED=false`; keep `tests/.mfa-secrets.json`).
- Update this file with final commit and test results.
