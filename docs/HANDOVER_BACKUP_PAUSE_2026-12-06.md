# PMS Handover: Backup/Restore Pause and Project State

Prepared: 2026-12-06, at the end of the backup/restore planning conversation.
Project: Property Rental and Property Management System ("Haven")
Local path: `C:\Users\Admin\property-management-system`

This is a NEW file. It does not replace any existing document in `docs/`.

## How to read the labels

| Label | Meaning |
|---|---|
| **[SOURCE]** | Seen in the source files that were provided in this conversation. The local disk or GitHub may differ. |
| **[USER-RAN]** | The user pasted the real output from their own PC in this conversation. |
| **[REPORTED]** | Stated in the earlier Complete Project Handover Report or by the user, and not re-checked here. |
| **[NOT KNOWN]** | Never seen or checked in this conversation. Do not assume. |
| **[PENDING]** | Planned, not done. |

The assistant has no access to the user's PC, the GitHub repository, or git. No git output was ever shown in this conversation.

---

## 1. Completed work

### 1.1 Application modules (REPORTED, source present)

The earlier handover report says all 14 modules and all 7 roles are feature-complete (backend, database, browser screens). The route and page files for them are present in the provided source **[SOURCE]**. Automated API test results below were reported by the user, not re-run here **[REPORTED]**:

| Test | Reported result |
|---|---|
| tests/smoke-properties.js | 23 passed, 0 failed |
| tests/smoke-leasing.js | 49 passed, 0 failed |
| tests/smoke-finance.js | "all passed" (count not recorded) |
| tests/smoke-ops.js | "all passed, 0 failed" (count not recorded) |
| tests/smoke-admin.js | "all passed 0 failed" after a fix |
| tests/smoke-contracts.js | "all passed 0 failed" after a fix |

### 1.2 MFA backend (REPORTED finished, source present)

Files present **[SOURCE]**: `backend/services/totp.js`, `mfaCrypto.js`, `recoveryCodes.js`, `mfaRepo.js`, `mfaFlow.js`, `mfa.js`; `backend/routes/mfa.js`; `backend/routes/auth.js` (login hands over to MFA); `backend/routes/admin.js` (MFA reset route); `database/migrations/005_mfa.sql`; `.env.example` MFA settings.

Reported test results **[REPORTED]**:

| Test | Result |
|---|---|
| tests/unit-mfa.js | 37 passed |
| tests/unit-mfa-flow.js | 29 passed |
| tests/smoke-mfa.js (MFA enforcement on) | 103 passed, 0 failed |
| tests/smoke-mfa.js ... --expiry-only 20 | 3 passed, 0 failed |
| Database inspection | `mfa_secret_enc` values start with `v1:`, `code_hash` values start with `s1$` |

Not done: the console-secret scan over a **full** smoke-mfa run (the earlier `server.log` was overwritten by the short expiry run). Steps: start the server with `Tee-Object` to `server.log`, run the full `smoke-mfa.js`, then run `Select-String -Path server.log -Pattern 'otpauth|secret|recovery code'` before restarting.

### 1.3 MFA browser screens (Step C): PARTLY present in the provided source

| File | State in the provided source |
|---|---|
| `frontend/js/api.js` | Done: `ApiError.code`, `KEEP_SIGNED_IN_CODES` |
| `frontend/js/ui.js` | Done: `formDialog` accepts `extra` |
| `frontend/css/app.css` | Done: MFA classes added (`.code-input`, `.linkbtn`, `.recovery-grid`, etc.) |
| `frontend/js/mfaUi.js` | Present: `copyText`, `qrBlock`, `recoveryCodesBlock` |
| `frontend/js/pages/login.js` | Password step, authenticator-code step and recovery-code step present. **The enrollment step is a placeholder** (`showEnrollNotReady`, "built in step C3"). The "save your recovery codes" step is missing. |
| `frontend/js/app.js` | Missing: the "N recovery codes left" warning after sign-in |
| `frontend/js/pages/account.js` | Still the original: only change-password. **No MFA card** (status, regenerate codes, replace authenticator). |
| `frontend/js/pages/admin.js` | Missing: "MFA on/off" badge and **Reset MFA** button and dialog |
| `backend/routes/admin.js` | The MFA-reset route's wrong-password 401 does **not** include `code: 'REAUTH_FAILED'`. Once a Reset MFA dialog exists, `api.js` would treat that 401 as an expired session and sign the administrator out. |

Consequences:
- With `MFA_REQUIRED=true`, a user who has never enrolled **cannot finish signing in through the browser** (no enrollment screen). Enrolled users can use the code or recovery-code screens.
- `.env.example` says `MFA_REQUIRED=false`. The value in the user's real `.env` is **[NOT KNOWN]**. A safe check that prints only that one line: `Select-String -Path .env -Pattern '^MFA_REQUIRED='`.
- No browser test results for any Step C screen were ever provided.

### 1.4 Landing page

Files present **[SOURCE]**: `frontend/index.html`, `frontend/app.html`, `frontend/css/landing.css`, `frontend/js/landing.js`, `frontend/assets/hero.svg`. The landing page is at `/` and the app at `/app.html`. The user's landing-page test results were never reported **[NOT KNOWN]**.

---

## 2. Backup and restore progress

### 2.1 What was done: investigation and planning only

- Reviewed the PostgreSQL 18 documentation for `summarize_wal`, `wal_summary_keep_time`, `ALTER SYSTEM`, `pg_basebackup --incremental` and `pg_combinebackup`.
- Concluded `ALTER SYSTEM SET summarize_wal = on;` is a supported method (context `sighup`, reload only, no restart). The sentence "can only be set in postgresql.conf or on the command line" means the setting is server-wide, not changeable per session. The `ALTER SYSTEM` page says it writes `postgresql.auto.conf`, which is read in addition to `postgresql.conf`.
- Confirmed `wal_summary_keep_time = 14400` is in **minutes**: 14400 / 60 = 240 hours = **10 days**.
- Reviewed retention and designed a safer incremental scheme (see section 5).
- The user ran read-only checks on their PC (section 3).

### 2.2 Changes actually made to PostgreSQL: NONE

The only commands run were `SELECT` queries (read-only). `ALTER SYSTEM` was **not** run. `pg_reload_conf()` was **not** run.

### 2.3 Items created: NONE

| Item | Created? |
|---|---|
| Backup database role (`pms_backup`) | No. Only `pms_app` and `postgres` exist **[USER-RAN]** |
| `pgpass.conf` | No. `Test-Path` returned False **[USER-RAN]** |
| Backup encryption key file | No |
| Backup scripts or restore scripts | No |
| Scheduled tasks | No |
| `C:\pms-backups\` folders | Not created, and never checked |
| `scripts\backup\` folder in the project | No |

One thing exists from earlier discussion **[REPORTED]**: `G:\My Drive\PMS-Backups`, where the user did a write/read test and the test file appeared in Google Drive online. Whether that test file is still there is **[NOT KNOWN]**.

### 2.4 Step 1A and 1B status

- **Step 1A** (read-only check of `pg_file_settings` plus the `UPLOAD_DIR` line of `.env`) was requested but its output was **never received**. It is not done.
- **Step 1B** (`ALTER SYSTEM SET summarize_wal = on;`, then `SELECT pg_reload_conf();`) was shown for approval and was **not approved and not run**.

---

## 3. Current system state

### 3.1 PostgreSQL settings relevant to backup **[USER-RAN]**

| Setting | Value |
|---|---|
| Version | 18.6 |
| data_directory / config_file | `C:/Program Files/PostgreSQL/18/data` and `.../postgresql.conf` |
| wal_level | replica |
| summarize_wal | **off** (context sighup, no source file) |
| wal_summary_keep_time | 14400 (minutes = 10 days), source: default |
| data_checksums | on |
| full_page_writes | on |
| max_wal_senders | 10 |
| wal_segment_size | 16777216 (16 MB) |
| allow_alter_system | on |
| port | 5432 |
| listen_addresses | `*` (see security finding below) |
| `postgresql.auto.conf` overrides | none (0 rows) |
| Windows service | `postgresql-x64-18`, Running, Automatic |
| Database sizes | pms about 9 MB, postgres about 8 MB, property_mgmt 11 MB |

`pg_hba.conf` rules (six, no errors): `local`, `host 127.0.0.1`, `host ::1` for database `all` and user `all`; and matching `local`, `127.0.0.1`, `::1` rules for database `replication`, user `all`, all `scram-sha-256`. **No `pg_hba.conf` change is needed for a new backup role.**

**Security finding (not yet acted on):** `listen_addresses = '*'` makes PostgreSQL listen on all network interfaces. Remote connections are currently refused only because `pg_hba.conf` has rules for localhost only. Recommended later, separately, with approval: set `listen_addresses = 'localhost'` (context `postmaster`, **needs a service restart**). Also record it in the Information Security risk register.

### 3.2 Environment **[USER-RAN]**

- PowerShell 5.1.19041. Scripts must work on 5.1.
- `tar.exe`, `node.exe`, `psql`, `pg_basebackup`, `pg_combinebackup`, `pg_verifybackup`, `pg_dump`, `pg_dumpall` are on PATH.
- 7-Zip is not at `C:\Program Files\7-Zip\7z.exe` and `7z`/`7za` are not on PATH. The plan does not use 7-Zip.
- Free space: `C:` 129.2 GB, `G:` (Google Drive virtual drive) 13.8 GB.
- `uploads/` in the project folder: 3 files, about 0 MB. Whether this is the folder the app actually uses is **[NOT KNOWN]** (`UPLOAD_DIR` was not checked).
- The laptop is turned on in the morning and shut down at **12 midnight**. It is plugged in while in use.
- Backups should run under the user's usual **non-administrator** Windows account.

### 3.3 Is the PMS application still working?

**[NOT KNOWN].** No backup work touched the application, database settings or project files, so no change is expected. But the application was **not** run or tested in this conversation. A safe check (server must be started with `npm start` first): `Invoke-RestMethod http://localhost:3000/api/health` should return `status ok, db ok`.

---

## 4. GitHub and file status

**None of this can be stated from this conversation.** The assistant never saw `git` output and has no access to the repository. Please fill in the table from the user's own commands. All of these are read-only:

```powershell
cd C:\Users\Admin\property-management-system
git branch --show-current
git log -1 --format="%H %ad %s"
git remote -v
git status --short --branch
git fetch
git status -sb
git diff --stat
```

| Item | Value (to be filled in) |
|---|---|
| Current branch | |
| Latest commit hash and message | |
| Commits not pushed (`ahead N` in `git status -sb`) | |
| Modified / untracked files | |
| Does GitHub reflect the latest work? | |

Facts from the source files:
- `.gitignore` ignores `node_modules/`, `.env`, `uploads/`, `backups/`, `*.log`, `tests/.mfa-secrets.json`.
- Backup work created **no** files in the repository. This handover file is the only new file, and it was prepared outside the repository.
- **Check before any commit or push:** `database/roles.sql` contains a literal password (`CREATE ROLE pms_app LOGIN PASSWORD '...'`). The earlier handover says the real `pms_app` password was changed with `ALTER ROLE`, so the file's value may be stale, but a password literal should not sit in a file on GitHub. Replace it with a clear placeholder in a future change, and consider whether the old value was ever reused.
- `backend/server.old.js` and the leftover `/api/admin/ping` route in `server.js` are harmless leftovers noted earlier.

---

## 5. Remaining backup and restore tasks: ALL PENDING, NONE APPROVED

Do not start any of these without the user's explicit approval.

### 5.1 Proposed order

1. **[PENDING]** Step 1A: read-only check (`pg_file_settings`, the `UPLOAD_DIR` line of `.env` only).
2. **[PENDING]** Step 1B: `ALTER SYSTEM SET summarize_wal = on;` then `SELECT pg_reload_conf();` (run as two separate commands). Verify in `pg_settings` (source file `postgresql.auto.conf`) and that the WAL summarizer process runs. Rollback: `ALTER SYSTEM RESET summarize_wal;` and reload. It must be on **before** the first full backup.
3. **[PENDING]** Create role `pms_backup`: `LOGIN`, `REPLICATION`, member of `pg_read_all_data`, not superuser. The user types its password into `psql` (`\password`), never in chat.
4. **[PENDING]** Create `C:\pms-backups\` folders, a 32-byte random backup key file stored **outside the project and outside Google Drive** (with an offline copy), and `pgpass.conf` under `%APPDATA%\postgresql\` with restricted permissions. The backup key must differ from `MFA_ENCRYPTION_KEY`.
5. **[PENDING]** Write the scripts (PowerShell 5.1): backup, encrypt/decrypt (Node.js AES-256-GCM), restore, cleanup, verify. Place them in `scripts\backup\`.
6. **[PENDING]** Run a first manual full backup, then an incremental; verify.
7. **[PENDING]** **Real restore test** (section 5.4).
8. **[PENDING]** Create the scheduled tasks (section 5.3).
9. **[PENDING, separate]** Security hardening: `listen_addresses = 'localhost'` plus a restart.
10. **[PENDING]** Documentation: backup policy, retention, RTO/RPO from the measured restore time, disaster recovery plan, backup/restore procedure.

### 5.2 Proposed architecture

- Physical backups: weekly **full** (`pg_basebackup`), daily **incremental** (`pg_basebackup --incremental`). **Every incremental is built from that week's full backup's manifest**, not from the previous day, so a restore needs only two pieces and deleting old incrementals never breaks newer ones.
- If an incremental fails (for example summaries removed after a very long shutdown), the script automatically takes a **new full** backup.
- Weekly logical backups: `pg_dump` of `property_mgmt`, plus `pg_dumpall --globals-only --no-role-passwords` for roles (to be checked against the 18.6 documentation before use).
- `uploads/` copied **after** the database backup, so no uploaded file can be missing for a database row. The app's SHA-256 check on contract download can verify restored files.
- Encrypted copy of `.env` using the backup key (not `MFA_ENCRYPTION_KEY`).
- Pack with `tar.exe`, encrypt with a Node.js script (AES-256-GCM, key from the key file), copy **only encrypted files** to `G:\My Drive\PMS-Backups`. Back up to `C:\pms-backups` first, never directly into the Drive folder.
- Connections use `-h localhost`, port 5432.

### 5.3 Proposed schedule (the 9:00 PM time is NOT confirmed)

- Main trigger: daily at 9:00 PM (the laptop is on from morning to midnight).
- Catch-up trigger: at log on, 10-minute delay, running only if the last successful backup is older than 24 hours.
- Run as soon as possible after a missed start: on. Allow on battery. Do not start a second instance. Stop after about 2 hours. Run as the user's normal account **only when logged on** (so `G:` is visible, no stored password).
- The script decides what is due: full if no full in the last 7 days, otherwise incremental. It waits for PostgreSQL after boot.

### 5.4 Retention (proposed, local numbers discussed earlier)

| | Weekly full backups | Daily incrementals |
|---|---|---|
| Local `C:\pms-backups` | 4 | 14 days |
| Google Drive | 8 | 14 days |

Rules: never delete a full backup that a kept incremental depends on; never delete the newest full; never delete anything if the latest backup failed verification. Estimated storage is well under 1.5 GB (estimate, not measured). Worst-case data loss (RPO) is the work since the last successful daily backup. RTO must be measured in the restore test.

### 5.5 Restore-testing requirements

A backup is only reliable after a real restore. The test must:
- run in a **separate folder** and a **temporary PostgreSQL on another port (for example 5433)**, never against live `property_mgmt`;
- start from a copy **downloaded from Google Drive online**, not the local file;
- decrypt with the key file, run `pg_combinebackup` (full + incremental), and check with `pg_verifybackup` (confirm in the 18.6 documentation whether it can check incrementals directly or only after combining);
- compare row counts and key data with the live database, check the audit log, and check the SHA-256 of a restored uploaded contract;
- also test restoring from the weekly `pg_dump`;
- record the elapsed time (this gives the RTO) and the result as evidence (Backup, then Simulate failure, then Restore, then Verify).

---

## 6. Instructions for the next Claude account

1. **Do not resume backup and restore unless the user explicitly approves.**
2. **Do not change any PostgreSQL setting.** Do not run `ALTER SYSTEM`, `pg_reload_conf()`, edit `postgresql.conf` or `pg_hba.conf`, or create roles for backups.
3. **Do not modify existing PMS functionality** unless it is specifically required for the task and the user approves.
4. Treat the latest source and the user's real command output as the truth. Never claim a test passed unless the user ran it and pasted the result. Mark anything unperformed "not run".
5. Never ask the user to paste passwords, tokens or secrets (`DB_PASSWORD`, `SESSION_SECRET`, `MFA_ENCRYPTION_KEY`, the backup key).
6. Work one task at a time in simple English, give exact file paths and PowerShell commands, explain what each command does, and separate read-only commands from commands that change things. Ask for the current content of a file before editing it.
7. Tell the user which files changed before any commit.

---

## Appendix A. Pointers for the next phase (from the provided source)

**Tenant registration**
- There is no public sign-up. Administrators create accounts at `POST /api/admin/users` (a temporary password is shown once). The landing page says accounts are created for the user.
- A `tenants` row is created automatically only when an application is **approved** (`INSERT INTO tenants ... ON CONFLICT DO NOTHING` in `backend/routes/leasing.js`).
- `GET/PUT /api/tenants/me` exist but return 404 until that row exists. No browser screen uses them (no tenant profile page).
- Tenants can only file maintenance requests and complaints for a unit with their own **Active** lease.

**Role and permission review**
- Server-side rules: `services/access.js` (`propertyFilter`), `services/leasingAccess.js`, `middleware/auth.js` (`requireRole`). Records a user cannot see return 404.
- The Administrator has no routes to leases, payments, tenants or applications. Accountant is the only role that records payments and sees payment reports. Property Manager is the only role that creates or edits properties, buildings and units.
- Property Owner is linked to a property only through `properties.owner_user_id`. The property forms have no owner field, so there is no screen to link an owner.
- The permission-related automated tests are in `tests/smoke-*.js` (they enforce the four required security policies).

**Testing notes**
- `tests/helpers.js` is MFA-aware. Running older smoke tests with MFA on enrolls the demo accounts and saves their secrets in `tests/.mfa-secrets.json`. **Keep that file.** Run the older smoke tests with `MFA_REQUIRED=false`.
- Demo accounts are flagged "temporary password". Changing a demo account's password breaks the test scripts for that account.
- Known gaps (no HTTPS, no password history, rate limiting only on sign-in and MFA, notices in-app only, no log files, test data left in the database, no accessibility scan) are listed in the Complete Project Handover Report, section 3.2.
