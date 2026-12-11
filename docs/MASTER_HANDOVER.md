# Master Handover: PMS ("Haven")

Keep this file current after every major task. It is the single place a new Claude account (or person) reads first.

## 1. Identity and rules
- Stack: HTML, CSS, vanilla JavaScript, Node.js, Express, PostgreSQL. Do not rebuild or add frameworks.
- Repo branches: `main` (stable; do not modify) and `feature/pms-enhancements` (active). The owner also keeps a local branch `backup-before-cleanup` (old history, not on GitHub). Never force-push, reset or merge into `main` without approval.
- **From 2026-12-10 the owner commits and pushes.** Claude never stages, commits, pushes, merges, rebases, resets, amends or rewrites history; it gives the owner the commands instead. Always check the current `git log` first: recorded hashes can be out of date.
- Deadline for the additional improvements (not the whole project): **2026-12-10**. Must items: Maintenance, Complaints, Applications, shared navigation (Back buttons, breadcrumbs). Should and Could items may follow after that date.
- Backup/restore and the Gmail migration: PAUSED and outside this phase. MFA: complete, preserve it.
- Workflow: one task at a time; plan approved before coding; complete files in one ZIP with original folder structure; exact placement steps; migrations explained before they are run; test steps with expected results; wait for the owner's real results. Remind to commit before replacing files. Never claim a test passed without real output. Simple English.
- Source priority: current source > requirements/rules > handover documents.
- The Claude Project's GitHub connection may lag behind. Obtain current files from the owner's working copy when needed.
- Documents live in `docs/` only (the copies in Git were stale before 2026-12-07).
- **Databases (from 2026-12-11, see section 2a):** `property_mgmt` is the frozen original. Never start the app against it, never change it, never run tests against it; only read-only checks and `pg_dump` backups may touch it.
- Front-end look: follow `docs/DESIGN_SYSTEM.md` (tokens, components, layout helpers, menu groups, dashboards, accessibility checklist).

## 2. Latest confirmed state (checked 2026-12-11)
- `main` = `origin/main` = `32d593a` (merge of pull request #5). Not modified since.
- `feature/pms-enhancements` = `origin/feature/pms-enhancements` = `0341058` (Phase 5 Delivery 4) plus the docs commit that records this hash, checked 2026-12-11.
- Commits: Phase 0 `7888cb6`, Phase 1 `f9b94ac`, Phase 2 `859a3a8`, Phase 2B `5b261fb`, Phase 3 Maintenance `1cee59d`, Complaints `4093afc` (merged through pull request #5).
- Phase 3 Applications and Shared navigation: `e9fef24` (the owner combined the earlier `32aba4e` and `a5558d3` into this commit). `c0b275f` only removes comments.
- P1 Property access (with P1b), 2026-12-10: no migration; all 9 smoke tests and the browser checklist passed (owner-reported). Commit `5538ce0`, pushed by the owner.
- P2 Quick Should and Could items, 2026-12-10: no migration; all 10 smoke tests (including the new `smoke-p2`) and the 8-item browser checklist passed (owner-reported). Commit `84d8897`, pushed by the owner.
- P3 Shared design system, 2026-12-10: front end only, three deliveries; all 10 smoke tests and each browser checklist passed after every delivery (owner-reported). Commit `5d1b924`, pushed by the owner.
- Phase 4 Page-by-page polish, 2026-12-10: front end only, four deliveries; all 12 regular smoke tests and each browser checklist passed (owner-reported). Commit `a110d97`, pushed by the owner.
- Phase 5 (in progress), 2026-12-10: Delivery 1 security review (`docs/SECURITY_REVIEW.md`); Delivery 2 fixed M-1 and M-2 and removed three leftovers; all 13 smoke tests (including the new `smoke-permissions`) and browser checks B1 to B3 passed with `ENFORCE_PASSWORD_CHANGE=true` (owner-reported). Commit `b21e25a`, pushed by the owner.
- Phase 5 Delivery 3, 2026-12-10: end-to-end test `smoke-e2e`, test runner `tests/run-all.js`, every-page reads in five tests, `smoke-properties` on the shared helpers; all 16 tests in the runner passed (owner-reported). Commit `863241a`, pushed by the owner.
- Phase 5 Delivery 4, 2026-12-11: MFA on for all seven roles (option A); `.env` has `MFA_REQUIRED=true` and `ENFORCE_PASSWORD_CHANGE=true`; `run-all --mfa` all 17 tests passed and all seven roles signed in with the authenticator app in the browser (owner-reported). Commit `0341058`, pushed by the owner.
- Demo accounts are enrolled in MFA. Their keys are in `tests/.mfa-secrets.json` (ignored by Git) and in the owner's authenticator app; recovery codes are kept by the owner in a password manager.
- Database separation D1, 2026-12-11: test database `property_mgmt_test` and demo database `property_mgmt_demo` created; `property_mgmt` frozen and unchanged (fingerprints before and after match). `run-all --mfa` against the test instance: all 18 tests passed (978 checks); session isolation 11 passed / 0 failed; demo browser checks for all eight demo accounts passed (owner-reported). Not committed yet: the owner commits.
- Migrations applied to `property_mgmt` (and therefore to its copy `property_mgmt_test`): 001 to 010. `property_mgmt_demo` was built from the repository files (`schema.sql` and migrations 001 to 010). Backup taken before 010: `G:\My Drive\PMS-Backups\property_mgmt_before_migration010_20261209-141747.dump`.

## 2a. Databases and instances (D1, 2026-12-11)
| | Original | Test | Demo |
|---|---|---|---|
| Database | `property_mgmt` (frozen) | `property_mgmt_test` | `property_mgmt_demo` |
| Contents | Everything up to 2026-12-11 | Copy of the original (from the D1 backup), sessions cleared | The 10 demo accounts only (8 active; `accountant2` and `qa.admin` inactive), tenants 1 and 2, recovery codes, one `DEMO_ACCOUNTS_COPIED` audit entry; no other data yet (demo data is D2) |
| Uploads folder | `uploads` (do not change) | `uploads-test` (copy, 22 files) | `uploads-demo` (empty) |
| Settings file | `.env.original` (old settings, kept only for reference) | `.env` | `.env.demo` |
| Start | Never | `npm start`, port 3000 | `npm run start:demo`, port 3100 |
| Session cookie | (`pms.sid`, old) | `pms_test.sid` | `pms_demo.sid` |

- All three use the same `pms_app` login (the `protect_leases()` trigger requires it), so database permissions do not keep them apart. What does: the server refuses to start unless `PMS_INSTANCE`, the database name, the database comment (`PMS_INSTANCE=test` or `PMS_INSTANCE=demo`, settable only by `postgres`), the uploads folder, cookie and port all agree (`backend/config/instance.js`); it refuses `property_mgmt` outright. The tests stop (exit 2) unless `/api/health` reports `instance: "test"`.
- Each instance has its own `SESSION_SECRET`; `.env` and `.env.demo` must not share a secret, cookie, database or uploads folder (checked at start). `MFA_ENCRYPTION_KEY` is the same in all files, because the MFA secrets are tied to it and to the user ids (the demo accounts keep their original ids).
- Tools: `database/tools/` (`fingerprint.js` read-only fingerprints and compare, `check-instance-guard.js` read-only guard check, `db.js`, `envfile.js`); `database/demo/` (demo build SQL, `make-env-demo.js`, `copy-accounts.js`, `compare-accounts.js`); `database/test-env/` (`update-env-test.js`, `clear-test-sessions.sql`, `check-session-isolation.js`). D1 fingerprints and the pre-D1 backup `property_mgmt_before_D1_20261211-074749.dump` are in `G:\My Drive\PMS-Backups` (`D1-fingerprints\`).
- Do not drop or rebuild `property_mgmt_test` or `property_mgmt_demo` without the owner's separate approval.

## 3. Completed
- 14 original modules, 7 roles, MFA (backend, screens, admin reset). MFA smoke test 103 passed / 0 failed (`docs/testing/mfa-test-record.md`).
- Phase 2 tenant registration and Phase 2B (minimum age 18, dialogs stay open on outside click): smoke-registration 54 passed.
- Phase 3 step 1, Maintenance: smoke-maintenance 52 passed, smoke-ops 65 passed, smoke-admin 52 passed (owner-reported).
- Phase 3 Must 2 to 4: Complaints, Applications (migration 010), Shared navigation.
- P1 Property access: Administrator-only ownership and property creation/archiving, Property access page, readiness rule for applications, complete picklists.
- P2: restore archived property (Administrator) and unit (manager), safer archiving, held-unit rule, inspection reschedule with history, one-tenant notices, Tenants page, billing search.
- P3: design tokens and layout helpers, grouped menu, role dashboards with "Needs your attention" and quick links, shared sign-in and registration layout, landing on tokens, `DESIGN_SYSTEM.md`.
- Phase 4: page-by-page polish of every module screen with shared detail, list and feedback helpers; phone layout of filters and dialogs; clearer Record payment messages.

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
| 3 Must 2 | Complaints (migration 009, new `routes/complaints.js`) | Done (`4093afc`) |
| 3 Must 3 | Applications (migration 010: tenant and staff edit, tenant cancel and staff release of an approved application, `Cancelled` status) | Done (`e9fef24`) |
| 3 Must 4 | Shared navigation: Back buttons and breadcrumbs (minimal, before the full Phase 4 redesign) | Done (`e9fef24`) |
| P1 (+P1b) | Property access and visibility: Administrator decides ownership, adds and archives properties; Property access page; open-for-applications rule; complete picklists (no migration) | Done (`5538ce0`) |
| P2 | Without migrations: individual-tenant notice screen, inspection reschedule, Tenants page, billing text search, restore archived property/unit, safer archiving, held-unit rule | Done (`84d8897`) |
| P3 | Shared design system: tokens, shell, components, role dashboards, landing, sign-in and registration (front end only) | Done (`5d1b924`) |
| P4 | Property images (migration 011 `property_images`, files on disk, browser-side resize) | Not started |
| P5 | Lease return and cancel draft, amendment reject and cancel (migration 012) | If time allows |
| P6 | Lease renewal as draft, floors on units, owner-created properties | After the deadline |
| 4 | Page-by-page UI/UX polish of the module screens, following `DESIGN_SYSTEM.md` (the UI kit, dashboards and sidebar were done in P3) | Done (`a110d97`) |
| 5 | Integration, security, regression tests; set `MFA_REQUIRED=true` | Done: Deliveries 1 (security review), 2 (fixes, permission test), 3 (end-to-end test, runner) and 4 (MFA on, final regression) |
| DB D1 | Separate databases: frozen original, test copy, clean demo with the demo accounts; instance guard; session isolation | Done 2026-12-11 (commit by the owner pending) |
| DB D2 | Demo data seed in `property_mgmt_demo` | Not started (needs approval) |
| DB D3 | Switch-over and final docs | Not started (needs approval) |

## 6a. Notes for the next steps
- Rule for new statuses: allowed transitions and permissions must be written down before coding.
- Property access (built, P1): visibility still comes only from `propertyFilter` in `services/access.js` (owner = `properties.owner_user_id`, staff = `property_staff`). Tenants see and apply only for units in properties that pass `openForApplicationsSql()` (not archived, an active assigned Property Manager). Removing staff and submitting an application lock the same property row. Owner changes only through `PUT /api/admin/properties/:id/owner`.
- Held units and archiving (built, P2): `unitHeldSql()` in `routes/leasing.js` decides whether a unit is held (Draft or Pending Approval lease, Active lease not yet ended, Approved application without a started lease); `archiveBlockers()` in `routes/properties.js` decides whether a property or unit can be archived and looks at every unit, archived ones included. Restore never changes `manual_status`; availability is always worked out from leases and applications. Building archive and restore are not built.
- Inspections (built, P2): history goes to `record_history` (`inspection_id`); reschedule is `PUT /api/inspections/:id` (manager, reason required).
- Tenants page (built, P2): `frontend/js/pages/tenants.js`; it uses the `tenantId` filter on leases and applications, which only narrows the normal visibility rule.
- Design system (built, P3): tokens and layout helpers in `css/app.css` (no raw colours or fixed inline styles outside `:root`); menu groups from `nav.group` and `NAV_GROUPS` in `app.js`; dashboards built only from `/api/dashboard` data (`ATTENTION` and `QUICK` in `pages/dashboard.js`, links only when `canAccess` allows the path); sign-in and registration frame from `js/authLayout.js`. Check contrast when adding colours.
- Page polish (built, Phase 4): list pages use `filterBar`, `resultsCount` and `listEmpty`; detail pages use `pageHeader({ status })`, `textBlock` and `historyList`; buttons that send a request use `actionButton` or `runAction`. See `DESIGN_SYSTEM.md` sections 11 to 13. `historyList` with `tenantView` must keep hiding reasons, old and new values and staff details from tenants.
- Tests: run them all with `node tests/run-all.js $pw` (one at a time, summary table at the end; `--only a,b` for some, `--mfa` adds `smoke-mfa` when `MFA_REQUIRED=true`). Tests run only against the test instance (`npm start`, port 3000, database `property_mgmt_test`); pointed anywhere else they stop with exit code 2 and run nothing. It runs `unit-mfa`, `unit-mfa-flow`, `unit-instance` and 14 smoke tests: admin, applications, complaints, contracts, finance, leasing, maintenance, ops, p2, permissions, properties, property-access, registration, e2e. Start the server with `LOGIN_RATE_MAX`, `REG_SUBMIT_MAX`, `REG_STATUS_MAX` and `MFA_RATE_MAX` raised (for example 500) and `ENFORCE_PASSWORD_CHANGE=true`; restart with plain `npm start` afterwards. Do not sign in by hand during the run, and wait about one minute after a manual sign-in before running tests (a code cannot be used twice, so the test would be refused). `tests/.mfa-secrets.json` must be kept: without it the tests cannot sign in to the enrolled demo accounts. `node tests/show-mfa-key.js <email>` shows one account's key on screen (never paste its output). List APIs return at most 50 rows per page: use `readAll` from `tests/helpers.js` when a record may not be on page 1. Every test must use the shared `client` from `helpers.js` (it completes MFA).
- Picklists in dialogs use `getAll()` from `api.js` (all pages, up to 1,000 rows); normal list pages keep paging.
- Shared navigation (built): detail pages use `pageHeader({ back })`; list pages call `rememberList(path)` and detail pages use `listHref(path)` for Back and the first breadcrumb. A new list must also be added to `LIST_PATHS` in `ui.js`.
- Applications (built): cancelling or releasing an approved application locks the application and unit rows and is refused if any lease exists from that application (also enforced by the database triggers from migration 010).
- Running postgres commands and smoke tests: no postgres password is stored on this machine, and the tests take the demo password as an argument. The owner runs these in their own PowerShell window and pastes the output.
- Complaints: a tenant follow-up never changes the original complaint (built that way).
- Billing: partly paid bills need a controlled correction process (reverse and re-enter with a linked note); ordinary editing stays prohibited.
- Run migrations as `postgres`, one at a time, and keep a rollback script outside `database/migrations`.
- The registration test needs `REG_SUBMIT_MAX` and `REG_STATUS_MAX` raised. Other smoke tests need `LOGIN_RATE_MAX` raised (for example 500) when run together.
- Security (Phase 5): `ENFORCE_PASSWORD_CHANGE` is on unless set to `false` (a temporary password only opens Account). A lease without an application needs the tenant to have an application or lease at the same property (`tenantAtProperty` in `routes/leasing.js`). Before turning enforcement on anywhere, check for active accounts with `must_change_password`; demo accounts used by the tests must not be on a temporary password. Low findings: `FUTURE_REQUIREMENTS.md` FR-6.

## 7. Open issues
- `schema.sql` lacks migrations 001 to 010 (a consolidated schema is a documentation task). Note for it: migrations 006 to 008 have CRLF line endings, and the live `protect_leases()` in `property_mgmt` has a comment line ("-- end date / rent may only change through the definer function ...") that is in no repository file.
- D1 differences accepted by the owner (harmless): `property_mgmt_test` shows 24 structure items written differently from the original (22 CHECK constraints, index `ux_reg_open_email`, view `v_pending_maintenance`: cast notation only, PostgreSQL re-prints them after a restore); `property_mgmt_demo` shows 4 function texts that differ only in line endings (`check_registration_age`, `protect_registrations`, `block_record_deletes`) or the comment line above (`protect_leases`). The `DEMO_ACCOUNTS_COPIED` audit entry has id 2, not 1 (the dry run used up id 1).
- `backups/mfa-secrets.before-fix.json` still needs an owner decision (see `DATABASE_CLEANUP_ASSESSMENT.md`).
- Applications: rows from before migration 010 have no history (same as old maintenance requests and complaints). Smoke tests leave a property named "Applications scope test" (reused on every run).
- Smoke tests leave test data (registrations, maintenance requests, complaints and history cannot be deleted by design). Test data grows with every run (for example tenant1 gains a lease per run of several tests), so tests must read every page of a list instead of assuming one page is enough. `smoke-property-access` leaves an archived "Access test" property, a withdrawn application and a deactivated "QA Owner B" account per run.
- Unit 101 (unit id 1, Sampaguita Residences) was restored on 2026-12-10 (P2). It stays unavailable while lease 14 is Pending Approval; that lease can only be closed once lease cancellation exists (P5).
- Lease drafting does not lock the property row, so a lease drafted at the exact moment the property is archived could slip past the archive check (very small window).
- Each `smoke-p2` run leaves an archived "P2 test" property (terminated lease, withdrawn application, cancelled inspection, voided bill, history, one notice to tenant1). The `smoke-leasing` second test unit stays Under Maintenance with a Pending Approval lease until P5.
- Search fields treat `%` and `_` as wildcards (same as the older searches).
- `getAll()` limit: if one row is added and another removed between two page loads, a picklist can miss or repeat one row (reopening the dialog fixes it).
- Deactivating a manager or changing their role does not take the property lock, so an application already being submitted at that exact moment can still complete (removing the assignment is fully protected).
- Property Owners see lease details (approved; keep scoped to own properties).
- No return-for-correction workflow for leases and amendments yet (Should tier).
- Inspection activity history is stored in the insert-only `record_history` (P2); completed findings are still protected by application code only.
- `listen_addresses = '*'` in PostgreSQL (localhost-only rules in `pg_hba.conf` protect it); consider `localhost`, needs a service restart.
- No HTTPS yet.
- Temporary password hand-over is manual until the email phase (`docs/FUTURE_REQUIREMENTS.md`).
- Lease 146 (Draft, Tina, unit 101, Example Property) was created during the Phase 5 browser check B1 (allowed, because Tina has the Pending application 35 for that unit). It holds unit 101 and blocks archiving Example Property until drafts can be cancelled (P5).
- Active tenant accounts still on a temporary password (2026-12-10): joshuatenant@demo.test and test.reg2@demo.test; they must change it at their next sign-in.
- Demo data: Tomas (tenant2) has an Active lease on unit 102 (lease 13). Tests must not assume he has no lease.
- Test label "a 10-year-old applicant" in `smoke-registration.js` is inaccurate (cosmetic).
- Maintenance: old requests have no history and no title (they show their category). Same for old complaints.
- Found in Phase 4 (backend gaps, not fixed; see `FUTURE_REQUIREMENTS.md` FR-5): assigning a complaint sends no notification; the Leasing Officer dashboard has no complaint counts and the manager dashboard counts all open complaints, not "assigned to me"; advance payments are not possible; some list filters are missing.
- Pager text "Page x of y (n results)" repeats part of the new results line (cosmetic).

## 8. Demo-day checklist
Done in Phase 5 Delivery 4: `MFA_REQUIRED=true`, all seven demo roles enrolled, `run-all --mfa` passed (owner-reported 2026-12-11). From D1 (2026-12-11) the demonstration uses the demo instance (`npm run start:demo`, `http://localhost:3100`, database `property_mgmt_demo`); tests use only the test instance (port 3000). Never start the app against `property_mgmt`.

**The day before**
1. Take a backup of `property_mgmt_demo` as `pms_app` to `G:\My Drive\PMS-Backups` and check the file is there.
2. Check `.env.demo` (and `.env`): `MFA_REQUIRED=true`, `ENFORCE_PASSWORD_CHANGE=true`, `MFA_RATE_MAX=30`.
3. Start the test server (`npm start`, port 3000) with the raised test limits and run `node tests/run-all.js $pw --mfa` once. Then stop it.
4. Check the phone's authenticator app has all seven role accounts and the phone is charged. Keep the recovery codes (password manager) at hand.

**On the day**
1. Start the demo server with plain `npm run start:demo` (normal limits). Do not run tests during the demonstration.
2. Open `http://localhost:3100` and sign in as each role you will show, with the code from the phone. Wait for a new code before signing in to the same account twice within 30 seconds.
3. Suggested order: Administrator (users, property access, audit), Property Owner (dashboard), Property Manager (properties, applications, lease approval), Leasing Officer (lease draft), Tenant (registration status, application, bills, maintenance, complaint), Maintenance Staff (job), Accountant (record payment, reports).
4. If a code is refused: check the phone's time is set automatically, wait for the next code. After 5 wrong codes the account is locked for 15 minutes; use a recovery code or another role meanwhile.
5. Mention for public use: HTTPS, `NODE_ENV=production`, and the other notes in `SECURITY_REVIEW.md` section 7.

**Afterwards**
- Update this file with the final commit and any notes.
