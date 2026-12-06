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
- Phase 0 committed and pushed: commit `7888cb6` (owner output 2026-12-06). Phase 1 documentation delivered; commit hash: (fill in).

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
| 1 | Permission matrix and backend authorization review | Documentation delivered (docs/PERMISSION_MATRIX.md); no backend changes needed; awaiting owner commit |
| 2 | Tenant registration (migration, public form, admin approval, status check, tests) | Not started |
| 3 | CRUD/workflow: maintenance (title, edit, history, detail), complaints, applications, leases/amendments, inspections, properties/units, tenants/users, billing/notices | Not started |
| 4 | Shared UI kit, Back buttons, breadcrumbs, search/filter, dashboards, sidebar | Not started |
| 5 | Integration, security, regression tests; set `MFA_REQUIRED=true` | Not started |

Given the deadline, suggested priority: Phase 2, then maintenance, then UI kit and navigation, then remaining Phase 3 items.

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

## 8. Before the final demo
- Set `MFA_REQUIRED=true` and enroll all seven demo roles.
- Run all smoke tests (older ones with `MFA_REQUIRED=false`; keep `tests/.mfa-secrets.json`).
- Update this file with final commit and test results.
