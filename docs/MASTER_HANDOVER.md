# Master Handover: PMS ("Haven")

Keep this file current after every major task. It is the single place a new Claude account (or person) reads first.

## 1. Identity and rules
- Stack: HTML, CSS, vanilla JavaScript, Node.js, Express, PostgreSQL. Do not rebuild or add frameworks.
- Repo branches: `main` (stable; do not modify) and `feature/pms-enhancements` (active). No other branches. Never force-push, reset or merge into `main` without approval.
- Deadline for the additional improvements (not the whole project): **2026-12-10**. Must items: Maintenance, Complaints, Applications, shared navigation (Back buttons, breadcrumbs). Should and Could items may follow after that date.
- Backup/restore and the Gmail migration: PAUSED and outside this phase. MFA: complete, preserve it.
- Workflow: one task at a time; plan approved before coding; complete files in one ZIP with original folder structure; exact placement steps; migrations explained before they are run; test steps with expected results; wait for the owner's real results. Remind to commit before replacing files. Never claim a test passed without real output. Simple English.
- Source priority: current source > requirements/rules > handover documents.
- The Claude Project's GitHub connection may lag behind. Obtain current files from the owner's working copy when needed.
- Documents live in `docs/` only (the copies in Git were stale before 2026-12-07).

## 2. Latest confirmed state (owner command output, 2026-12-07)
- Branch `feature/pms-enhancements` at `114d201` (merge of `main`), in sync with origin, clean tree. `origin/main` at `0eb23f2`; `main` and the feature branch have identical files.
- Commits: Phase 0 `7888cb6`, Phase 1 `f9b94ac`, Phase 2 `859a3a8`, Phase 2B `5b261fb`, Phase 3 Maintenance `1cee59d` (all pushed).
- Phase 3 Complaints: tested by the owner (automated and browser), commit hash to fill in.
- `.env` has `MFA_REQUIRED=false` (development). Must be `true` for the final demonstration.
- Migrations applied to `property_mgmt`: 001 to 009.

## 3. Completed
- 14 original modules, 7 roles, MFA (backend, screens, admin reset). MFA smoke test 103 passed / 0 failed (`docs/testing/mfa-test-record.md`).
- Phase 2 tenant registration and Phase 2B (minimum age 18, dialogs stay open on outside click): smoke-registration 54 passed.
- Phase 3 step 1, Maintenance: smoke-maintenance 52 passed, smoke-ops 65 passed, smoke-admin 52 passed (owner-reported).

## 4. Roles (keep all seven)
Administrator, Property Owner, Property Manager, Leasing Officer, Accountant, Maintenance Staff, Tenant.
Backend scoping lives in `services/access.js`, `services/leasingAccess.js`, `middleware/auth.js`.

## 5. Approved decisions
See `DEVELOPMENT_LOG.md`. Shared history design: table `record_history`, one real foreign key per module, `tenant_visible` set by the server only, no UPDATE or DELETE for anyone.

## 6. Plan
| Phase | Scope | Status |
|---|---|---|
| 0 | Baseline, docs, roles.sql placeholder | Done (`7888cb6`) |
| 1 | Permission matrix and backend authorization review | Done (`f9b94ac`) |
| 2 | Tenant registration (migration 006) | Done (`859a3a8`) |
| 2B | Minimum age 18 (migration 007), dialog fix, future requirements | Done (`5b261fb`) |
| 3 Must 1 | Maintenance (migration 008, shared `record_history`) | Done (`1cee59d`) |
| 3 Must 2 | Complaints (migration 009, new `routes/complaints.js`) | Done (tests passed; hash to fill in) |
| 3 Must 3 | Applications (tenant and staff edit, release of an approved application; needs a `Cancelled` status) | Not started |
| 3 Must 4 | Shared navigation: Back buttons and breadcrumbs (minimal, before the full Phase 4 redesign) | Not started |
| 3 Should | Lease return and cancel draft, amendment reject and cancel, inspection edit and reschedule, individual-tenant notice | Not started |
| 3 Could | Billing edits and search, Users and Tenants pages, archive and restore, lease renewal (as a normal draft) | Not started |
| 4 | Complete UI/UX (shared UI kit, dashboards, sidebar, forms) | Not started |
| 5 | Integration, security, regression tests; set `MFA_REQUIRED=true` | Not started |

## 6a. Notes for the next steps
- Rule for new statuses: allowed transitions and permissions must be written down before coding.
- Applications: releasing an approved application must lock the application and unit rows and refuse if any lease exists from that application.
- Complaints: a tenant follow-up never changes the original complaint (built that way).
- Billing: partly paid bills need a controlled correction process (reverse and re-enter with a linked note); ordinary editing stays prohibited.
- Run migrations as `postgres`, one at a time, and keep a rollback script outside `database/migrations`.
- The registration test needs `REG_SUBMIT_MAX` and `REG_STATUS_MAX` raised. Other smoke tests need `LOGIN_RATE_MAX` raised (for example 500) when run together.
- Complaints: the old complaints block inside `operations.js` is dead code now (`complaints.js` is mounted first). Delete it in a cleanup step once Complaints is tested.

## 7. Open issues
- `schema.sql` lacks migrations 001 to 009 (a consolidated schema is a documentation task).
- `/api/admin/ping` leftover in `backend/server.js`.
- Smoke tests leave test data (registrations, maintenance requests, complaints and history cannot be deleted by design).
- Property Owners see lease details (approved; keep scoped to own properties).
- No return-for-correction workflow for leases and amendments yet (Should tier).
- Inspection history has no immutability trigger yet (Should tier).
- `listen_addresses = '*'` in PostgreSQL (localhost-only rules in `pg_hba.conf` protect it); consider `localhost`, needs a service restart.
- No HTTPS yet.
- Temporary password hand-over is manual until the email phase (`docs/FUTURE_REQUIREMENTS.md`).
- Demo data: Tomas (tenant2) has an Active lease on unit 102 (lease 13). Tests must not assume he has no lease.
- Test label "a 10-year-old applicant" in `smoke-registration.js` is inaccurate (cosmetic).
- Maintenance: old requests have no history and no title (they show their category). Same for old complaints.

## 8. Before the final demo
- Set `MFA_REQUIRED=true` and enroll all seven demo roles.
- Run all smoke tests (older ones with `MFA_REQUIRED=false`; keep `tests/.mfa-secrets.json`).
- Update this file with final commit and test results.
