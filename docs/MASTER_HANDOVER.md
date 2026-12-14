# Master Handover: PMS ("Haven")

Keep this file current after every major task. It is the single place a new Claude account (or person) reads first.

## 1. Identity and rules
- Stack: HTML, CSS, vanilla JavaScript, Node.js, Express, PostgreSQL. Do not rebuild or add frameworks.
- Repo branches: `main` (stable; do not modify) and `feature/pms-enhancements` (active). The owner also keeps a local branch `backup-before-cleanup` (old history, not on GitHub). Never force-push, reset or merge into `main` without approval.
- **From 2026-12-10 the owner commits and pushes.** Claude never stages, commits, pushes, merges, rebases, resets, amends or rewrites history; it gives the owner the commands instead. Always check the current `git log` first: recorded hashes can be out of date.
- Deadline for the additional improvements (not the whole project): **2026-12-10**. Must items: Maintenance, Complaints, Applications, shared navigation (Back buttons, breadcrumbs). Should and Could items may follow after that date.
- Backup/restore and the Gmail migration: PAUSED and outside this phase. MFA: complete, preserve it.
- Workflow: one task at a time; plan approved before coding; from 2026-12-12 Claude writes changed files directly into the project (no ZIP) and lists every changed file; migrations explained before they are run; test steps with expected results; wait for the owner's real results. Remind to commit before replacing files. Never claim a test passed without real output. Simple English.
- Source priority: current source > requirements/rules > handover documents.
- The Claude Project's GitHub connection may lag behind. Obtain current files from the owner's working copy when needed.
- Documents live in `docs/` only (the copies in Git were stale before 2026-12-07).
- **Databases (from 2026-12-12, see section 2a):** `property_mgmt` is the real database (`npm start`). `property_mgmt_test` is only for the automated tests (`npm run start:test`). Never run tests against `property_mgmt`.
- Front-end look: follow `docs/DESIGN_SYSTEM.md` (tokens, components, layout helpers, menu groups, dashboards, accessibility checklist).

## 2. Latest confirmed state (checked 2026-12-13)
- `main` = `origin/main` = `32d593a` (merge of pull request #5). Not modified since.
- `feature/pms-enhancements` = `origin/feature/pms-enhancements` = `c15cb04` (Final T5 and T6, pushed by the owner 2026-12-12) plus the docs commit that records this hash. All 7 accounts from Final T3 have finished their first sign-in (new password and MFA; owner-reported 2026-12-13).
- Commits: Phase 0 `7888cb6`, Phase 1 `f9b94ac`, Phase 2 `859a3a8`, Phase 2B `5b261fb`, Phase 3 Maintenance `1cee59d`, Complaints `4093afc` (merged through pull request #5).
- Phase 3 Applications and Shared navigation: `e9fef24` (the owner combined the earlier `32aba4e` and `a5558d3` into this commit). `c0b275f` only removes comments.
- P1 Property access (with P1b), 2026-12-10: no migration; all 9 smoke tests and the browser checklist passed (owner-reported). Commit `5538ce0`, pushed by the owner.
- P2 Quick Should and Could items, 2026-12-10: no migration; all 10 smoke tests (including the new `smoke-p2`, renamed `smoke-tenants-archive` on 2026-12-13) and the 8-item browser checklist passed (owner-reported). Commit `84d8897`, pushed by the owner.
- P3 Shared design system, 2026-12-10: front end only, three deliveries; all 10 smoke tests and each browser checklist passed after every delivery (owner-reported). Commit `5d1b924`, pushed by the owner.
- Phase 4 Page-by-page polish, 2026-12-10: front end only, four deliveries; all 12 regular smoke tests and each browser checklist passed (owner-reported). Commit `a110d97`, pushed by the owner.
- Phase 5 (in progress), 2026-12-10: Delivery 1 security review (`docs/SECURITY_REVIEW.md`); Delivery 2 fixed M-1 and M-2 and removed three leftovers; all 13 smoke tests (including the new `smoke-permissions`) and browser checks B1 to B3 passed with `ENFORCE_PASSWORD_CHANGE=true` (owner-reported). Commit `b21e25a`, pushed by the owner.
- Phase 5 Delivery 3, 2026-12-10: end-to-end test `smoke-e2e`, test runner `tests/run-all.js`, every-page reads in five tests, `smoke-properties` on the shared helpers; all 16 tests in the runner passed (owner-reported). Commit `863241a`, pushed by the owner.
- Phase 5 Delivery 4, 2026-12-11: MFA on for all seven roles (option A); `.env` has `MFA_REQUIRED=true` and `ENFORCE_PASSWORD_CHANGE=true`; `run-all --mfa` all 17 tests passed and all seven roles signed in with the authenticator app in the browser (owner-reported). Commit `0341058`, pushed by the owner.
- Demo accounts are enrolled in MFA. Their keys are in `tests/.mfa-secrets.json` (ignored by Git) and in the owner's authenticator app; recovery codes are kept by the owner in a password manager.
- Database separation D1, 2026-12-11: test database `property_mgmt_test` and demo database `property_mgmt_demo` created; `property_mgmt` frozen and unchanged (fingerprints before and after match). `run-all --mfa` against the test instance: all 18 tests passed (978 checks); session isolation 11 passed / 0 failed; demo browser checks for all eight demo accounts passed (owner-reported). Commit `afe2da1`, pushed by the owner.
- Migrations applied to `property_mgmt` (and therefore to its copy `property_mgmt_test`): 001 to 010. Migration 011 (property photos, S8) applied by the owner to both databases on 2026-12-13. Migration 012 (P5) applied by the owner to both databases on 2026-12-13, after pg_dump backups. Migration 013 (P6) applied by the owner to both databases on 2026-12-13, after pg_dump backups. Migration 014 (password history) applied by the owner to both databases on 2026-12-13, after pg_dump backups (commit `9080a2b`). `property_mgmt_demo` was built from the repository files (`schema.sql` and migrations 001 to 010). Backup taken before 010: `G:\My Drive\PMS-Backups\property_mgmt_before_migration010_20261209-141747.dump`.

## 2a. Databases and instances (from 2026-12-12)
| | Main | Test |
|---|---|---|
| Database | `property_mgmt` (marker `PMS_INSTANCE=main`) | `property_mgmt_test` (marker `PMS_INSTANCE=test`) |
| Contents | Emptied on 2026-12-12 (`database/tools/reset_data.sql`); only `roles`, `system_settings` and the accounts from Task 3. All other records are entered by hand through the website | Copy of the old data with the `@demo.test` accounts; tests add records on every run |
| Uploads folder | `uploads` | `uploads-test` |
| Settings file | `.env` | `.env.test` |
| Start | `npm start`, port 3000 | `npm run start:test`, port 3100 |
| Session cookie | `haven.sid` | `pms_test.sid` |

- Both use the `pms_app` login. The server refuses to start unless `PMS_INSTANCE`, the database name, the database comment (settable only by `postgres`), the uploads folder, cookie and port all agree (`backend/config/instance.js`). The tests stop (exit 2) unless `/api/health` reports `instance: "test"`.
- Each instance has its own `SESSION_SECRET` (checked at start). Since 2026-12-12 each also has its own `MFA_ENCRYPTION_KEY` (main got a new key before any account enrolled); the main key must be backed up with the main database.
- Dropped on 2026-12-12 (owner's approval, backups in `G:\My Drive\PMS-Backups\before-final-reset`): `property_mgmt_demo` (the D1 demo copy) and `pms` (an old prototype schema).
- Read-only guard check: `node database/tools/check-instance-guard.js`.
- Backups (2026-12-13): `node scripts/backup.js full|incremental` (weekly full Sunday 20:00, daily incremental Monday to Saturday 20:00, Windows Task Scheduler), to `G:\My Drive\PMS-Backups\scheduled`, last 4 weeks kept; login `pms_backup` (REPLICATION only, password in the owner's `pgpass.conf`); `summarize_wal = on`. Restore drill: `node scripts/restore-drill.js` (main server stopped; port 5433 and `C:\PMS-Drill`, removed afterwards); reports in `docs/testing/`. See README.
- Whole database in one file: `database/haven_full.sql` (empty databases only). It is generated: after adding a migration run `node database/tools/build-full-sql.js` again.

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
| P4 | Property images | Done as S8 photo gallery (`db8f0c4`, migration 011 `property_photos`) |
| P5 | Lease return and cancel draft, amendment reject and cancel (migration 012) | Done 2026-12-13 (`c7c987c`, migration 012 applied to both databases) |
| P6 | Lease renewal as draft (migration 013) | Done 2026-12-13 (`c54007b`, migration 013 applied to both databases) |
| P6b | Floors on units, owner-created properties | Dropped by the owner 2026-12-13 |
| 4 | Page-by-page UI/UX polish of the module screens, following `DESIGN_SYSTEM.md` (the UI kit, dashboards and sidebar were done in P3) | Done (`a110d97`) |
| 5 | Integration, security, regression tests; set `MFA_REQUIRED=true` | Done: Deliveries 1 (security review), 2 (fixes, permission test), 3 (end-to-end test, runner) and 4 (MFA on, final regression) |
| DB D1 | Separate databases: frozen original, test copy, clean demo with the demo accounts; instance guard; session isolation | Done 2026-12-11 (`afe2da1`) |
| DB D2 | Demo data seed in `property_mgmt_demo` | Cancelled 2026-12-12 (no sample data; demo database dropped) |
| Final T1 | Keep `property_mgmt` (main) and `property_mgmt_test` (tests); drop `property_mgmt_demo` and `pms` | Done 2026-12-12 (`478c3c7`) |
| Final T2 | Empty `property_mgmt` with `reset_data.sql` (TRUNCATE as postgres; structure kept) | Done 2026-12-12 (`caceafc`) |
| Final T3 | 7 Gmail accounts (`backend/db/create-initial-accounts.js`); temporary passwords emailed, never shown or returned | Done 2026-12-12 (`09b3920`) |
| Final T5 | Remove files no longer needed (seed data, one-off D1/T1 tools, outdated reports, old local backups) | Done 2026-12-12 (`c15cb04`) |
| Final T6 | Design with photos: landing, sign-in and register panels, empty states, property placeholder; `docs/IMAGE_CREDITS.md` | Done 2026-12-12 (`c15cb04`) |
| Maint per property | Administrator assigns maintenance staff to properties; managers assign jobs and inspections only to that property's maintenance staff | Done 2026-12-13 (`8dc75aa`) |
| Redesign 1 to 5 | Visual redesign (navy and teal gradients), design only, five phases | Done: Phase 1 `6397545`, Phase 2 `b7ca45c`, Phase 3 `55e2021`, Phase 4 `c29a959`, Phase 5 `646ad2d`. Extras S3 and S6 done (`a31ff6f`); S7 (dark mode) not planned. S9 (top bar search) not wanted by the professor. S8 photo gallery done (`db8f0c4`, migration 011). Sign-out confirmation and Haven calendar done (`9dfe969`) |

## 6a. Notes for the next steps
- Rule for new statuses: allowed transitions and permissions must be written down before coding.
- Property access (built, P1): visibility still comes only from `propertyFilter` in `services/access.js` (owner = `properties.owner_user_id`, staff = `property_staff`). Tenants see and apply only for units in properties that pass `openForApplicationsSql()` (not archived, an active assigned Property Manager). Removing staff and submitting an application lock the same property row. Owner changes only through `PUT /api/admin/properties/:id/owner`.
- Held units and archiving (built, P2): `unitHeldSql()` in `routes/leasing.js` decides whether a unit is held (Draft or Pending Approval lease, Active lease not yet ended, Approved application without a started lease); `archiveBlockers()` in `routes/properties.js` decides whether a property or unit can be archived and looks at every unit, archived ones included. Restore never changes `manual_status`; availability is always worked out from leases and applications. Building archive and restore are not built.
- Inspections (built, P2): history goes to `record_history` (`inspection_id`); reschedule is `PUT /api/inspections/:id` (manager, reason required).
- Tenants page (built, P2): `frontend/js/pages/tenants.js`; it uses the `tenantId` filter on leases and applications, which only narrows the normal visibility rule.
- Design system (built, P3): tokens and layout helpers in `css/app.css` (no raw colours or fixed inline styles outside `:root`); menu groups from `nav.group` and `NAV_GROUPS` in `app.js`; dashboards built only from `/api/dashboard` data (`ATTENTION` and `QUICK` in `pages/dashboard.js`, links only when `canAccess` allows the path); sign-in and registration frame from `js/authLayout.js`. Check contrast when adding colours.
- Page polish (built, Phase 4): list pages use `filterBar`, `resultsCount` and `listEmpty`; detail pages use `pageHeader({ status })`, `textBlock` and `historyList`; buttons that send a request use `actionButton` or `runAction`. See `DESIGN_SYSTEM.md` sections 11 to 13. `historyList` with `tenantView` must keep hiding reasons, old and new values and staff details from tenants.
- Tests: run them all with `node tests/run-all.js $pw` (one at a time, summary table at the end; `--only a,b` for some, `--mfa` adds `smoke-mfa` when `MFA_REQUIRED=true`). Tests run only against the test instance (`npm run start:test`, port 3100, database `property_mgmt_test`); pointed anywhere else they stop with exit code 2 and run nothing. It runs `unit-mfa`, `unit-mfa-flow`, `unit-instance`, `unit-image-meta`, `unit-https` and 19 smoke tests: admin, applications, complaints, contracts, finance, leasing, maintenance, filters, ops, tenants-archive, lease-return-cancel, lease-renewal, permissions, photos, properties, property-access, registration, password-history, e2e. Start the server with `LOGIN_RATE_MAX`, `REG_SUBMIT_MAX`, `REG_STATUS_MAX` and `MFA_RATE_MAX` raised (for example 500) and `ENFORCE_PASSWORD_CHANGE=true`; restart with plain `npm run start:test` afterwards. Do not sign in by hand during the run, and wait about one minute after a manual sign-in before running tests (a code cannot be used twice, so the test would be refused). `tests/.mfa-secrets.json` must be kept: without it the tests cannot sign in to the enrolled demo accounts. `node tests/show-mfa-key.js <email>` shows one account's key on screen (never paste its output). List APIs return at most 50 rows per page: use `readAll` from `tests/helpers.js` when a record may not be on page 1. Every test must use the shared `client` from `helpers.js` (it completes MFA).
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
- Since Final T2 the main database holds no test records. The open issues below that name specific records (leases 14, 29, 146, unit 101, test properties, demo accounts) now apply only to `property_mgmt_test`.
- Applications: rows from before migration 010 have no history (same as old maintenance requests and complaints). Smoke tests leave a property named "Applications scope test" (reused on every run).
- Smoke tests leave test data (registrations, maintenance requests, complaints and history cannot be deleted by design). Test data grows with every run (for example tenant1 gains a lease per run of several tests), so tests must read every page of a list instead of assuming one page is enough. `smoke-property-access` leaves an archived "Access test" property, a withdrawn application and a deactivated "QA Owner B" account per run.
- Unit 101 (unit id 1, Sampaguita Residences) was restored on 2026-12-10 (P2). It stays unavailable while lease 14 is Pending Approval; since P5 a manager can return it to draft and cancel it (test database only).
- Lease drafting does not lock the property row, so a lease drafted at the exact moment the property is archived could slip past the archive check (very small window).
- Each `smoke-tenants-archive` run leaves an archived "P2 test" property (terminated lease, withdrawn application, cancelled inspection, voided bill, history, one notice to tenant1). The `smoke-leasing` second test unit stays Under Maintenance with a Pending Approval lease; since P5 it can be returned and cancelled by hand (the test itself was not changed).
- Search fields treat `%` and `_` as wildcards (same as the older searches).
- `getAll()` limit: if one row is added and another removed between two page loads, a picklist can miss or repeat one row (reopening the dialog fixes it).
- Deactivating a manager or changing their role does not take the property lock, so an application already being submitted at that exact moment can still complete (removing the assignment is fully protected).
- Property Owners see lease details (approved; keep scoped to own properties).
- Inspection activity history is stored in the insert-only `record_history` (P2); completed findings are still protected by application code only.
- `listen_addresses = '*'` in PostgreSQL (localhost-only rules in `pg_hba.conf` protect it); consider `localhost`, needs a service restart.
- HTTPS (2026-12-13): the main instance runs only over HTTPS (`https://localhost:3000`) with a local certificate from `node scripts/make-cert.js` (`certs/`, not in Git); `.env` has `HTTPS_CERT` and `HTTPS_KEY`. The test instance stays on HTTP unless the same two settings are given (see README). A real deployment puts a reverse proxy with a public certificate in front and sets `NODE_ENV=production` (then HSTS is sent).
- Temporary passwords are emailed (Final T3): Gmail with an App Password (`EMAIL_USER`, `EMAIL_APP_PASSWORD`, `EMAIL_FROM_NAME` in `.env`). The account change is committed only after Gmail accepts the email; a failure rolls it back and writes `EMAIL_SEND_FAILED` (no secret). The test instance uses `EMAIL_MODE=outbox` (`mail-outbox-test/`, refused on main); tests read it with `takeTempPassword` from `tests/helpers.js`.
- Lease 146 (Draft, Tina, unit 101, Example Property) was created during the Phase 5 browser check B1 (allowed, because Tina has the Pending application 35 for that unit). It holds unit 101 and blocks archiving Example Property; since P5 it can be cancelled with Cancel draft (test database only).
- Demo data: Tomas (tenant2) has an Active lease on unit 102 (lease 13). Tests must not assume he has no lease.
- Test label "a 10-year-old applicant" in `smoke-registration.js` is inaccurate (cosmetic).
- Maintenance: old requests have no history and no title (they show their category). Same for old complaints.
- Found in Phase 4 (backend gaps, not fixed; see `FUTURE_REQUIREMENTS.md` FR-5; the complaint assignment notice and three quick filters were done on 2026-12-13): the Leasing Officer dashboard has no complaint counts and the manager dashboard counts all open complaints, not "assigned to me"; advance payments are not possible; some list filters are missing.
- Pager text "Page x of y (n results)" repeats part of the new results line (cosmetic).

## 8. Demo-day checklist
From 2026-12-12 the demonstration uses the main instance (`npm start`, `http://localhost:3000`, database `property_mgmt`); tests use only the test instance (`npm run start:test`, port 3100).

**The day before**
1. Take a backup of `property_mgmt` as `pms_app` to `G:\My Drive\PMS-Backups` and check the file is there.
2. Check `.env` (and `.env.test`): `MFA_REQUIRED=true`, `ENFORCE_PASSWORD_CHANGE=true`, `MFA_RATE_MAX=30`.
3. Start the test server (`npm run start:test`, port 3100) with the raised test limits and run `node tests/run-all.js $pw --mfa` once. Then stop it.
4. Check the phone's authenticator app has all seven role accounts and the phone is charged. Keep the recovery codes (password manager) at hand.

**On the day**
1. Start the server with plain `npm start` (normal limits). Do not run tests during the demonstration.
2. Open `http://localhost:3000` and sign in as each role you will show, with the code from the phone. Wait for a new code before signing in to the same account twice within 30 seconds.
3. Suggested order: Administrator (users, property access, audit), Property Owner (dashboard), Property Manager (properties, applications, lease approval), Leasing Officer (lease draft), Tenant (registration status, application, bills, maintenance, complaint), Maintenance Staff (job), Accountant (record payment, reports).
4. If a code is refused: check the phone's time is set automatically, wait for the next code. After 5 wrong codes the account is locked for 15 minutes; use a recovery code or another role meanwhile.
5. Mention for public use: HTTPS, `NODE_ENV=production`, and the other notes in `SECURITY_REVIEW.md` section 7.

**Afterwards**
- Update this file with the final commit and any notes.
