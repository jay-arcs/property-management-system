---
title: Haven Property Rental and Management System
subtitle: System Administration Documentation
subject: System Administration
---

# Haven: System Administration Documentation

## 1. Introduction

This document describes how the Haven server is built, configured, run and looked after: the server architecture and specifications, the operating system configuration, user management, deployment, service and log management, backup, recovery, monitoring and updates.

Every value in it was read from the running system on 13 December 2026, and every procedure was carried out on it. Section 14 shows the evidence.

### 1.1 Scope

| Item | In Haven |
|---|---|
| Server | One Windows 10 Pro PC that runs the web server, the database and the scheduled jobs |
| Main instance | `npm start` or the "Haven web server" task: https://localhost:3000, settings in `.env`, database `property_mgmt` |
| Test instance | `npm run start:test`: http://localhost:3100, settings in `.env.test`, database `property_mgmt_test`. Used only by the automated tests; it can never open the main database (each database carries a marker, `PMS_INSTANCE=main` or `test`, that the server checks at start-up). |
| Administrator | The owner of the PC, signed in as the Windows account `Admin` |

### 1.2 Related documents

- **Database Documentation (B):** business rules, ERD, data dictionary, SQL scripts and the backup evidence (section 9).
- **Information Security Documentation (D):** risk assessment, policies, incident response and disaster recovery plans.
- `README.md` in the project: setup steps for developers.

## 2. Server architecture

![Haven system architecture](diagrams/system-architecture.svg)

The system follows the classic three-tier layout: browser, application server, database server, plus file storage and backup storage.

1. **Users** reach Haven with a web browser over HTTPS. Each of the seven roles sees only its own pages and records; the server checks the role on every request.
2. **Haven web server** (Node.js and Express) serves the frontend (HTML, CSS and JavaScript files) and the API (`/api/...`). The API handles sign-in, sessions, CSRF protection, rate limits, role checks, validation and the audit log. A small **keeper** (`scripts/run-server.js`) starts the server, restarts it if it crashes and writes its output to log files.
3. **PostgreSQL 18** stores all records. It accepts connections only from the PC itself. The web server uses the `pms_app` login, which cannot change the structure of the database.
4. **File storage** (`uploads\`) holds property photos and signed contracts. Each file's SHA-256 checksum is stored in the database and checked on download.
5. **Task Scheduler** runs the web server, the hourly health check and the backups.
6. **Backup storage** is a Google Drive folder (`G:\My Drive\PMS-Backups`), so every backup is also copied off the PC.
7. **Gmail** (outgoing only) sends each new user a temporary password.

The security controls of section D apply across all of these layers: authentication (password, TOTP two-step sign-in, lockout), authorization (7 roles, checked on the server), detection (audit log, health check) and recovery (tested backups).

### 2.1 Network

![Network and ports](diagrams/network.svg)

| Port | Service | Listens on | Reachable from |
|---|---|---|---|
| 3000 | Haven main instance (HTTPS) | all addresses | this PC only: the firewall has no inbound rule for it |
| 3100 | Haven test instance (HTTP) | all addresses | this PC only; runs only while tests run |
| 5432 | PostgreSQL | `127.0.0.1`, `::1` | this PC only (changed from all addresses on 13 December 2026) |
| 5433 | Restore drill server | `localhost` | this PC only; exists only during a drill |

Outbound connections, all over TLS: `smtp.gmail.com:465` (temporary passwords), Google Drive sync (443), Windows Update and the npm registry (443).

## 3. Server specifications

### 3.1 Current server (measured)

| Item | Value |
|---|---|
| Operating system | Windows 10 Pro, version 10.0.19045, 64-bit |
| CPU | Intel Core i7-4800MQ, 4 cores, 8 threads |
| RAM | 15.9 GB |
| Storage | C: 238 GB SSD, 126 GB free (system, programs, database, uploads, logs) |
| Backup storage | G: Google Drive for desktop, 15 GB, 13.8 GB free (`G:\My Drive\PMS-Backups`) |
| Database server | PostgreSQL 18.6, Windows service `postgresql-x64-18`, runs as `NT AUTHORITY\NetworkService` |
| Web/application server | Node.js 24.21.0, npm 11.19.0, Express 5 |
| Other software | Git 2.56, Microsoft Edge (used to build the PDF documents) |
| Time zone | UTC+8 (Windows: Singapore Standard Time; PostgreSQL: Asia/Kuala_Lumpur, same offset); Windows Time service running |

### 3.2 Load and sizing

| Item | Measured | Note |
|---|---|---|
| Database size | 11 MB (`property_mgmt`) | demonstration data |
| Database connections | pool of at most 10 from the web server | PostgreSQL allows 100 |
| Full backup | about 13 MB, 4 seconds | whole database server, compressed |
| Incremental backup | about 0.5 MB, 1 to 2 seconds | changed blocks only |
| Backup storage for 4 weeks | about 70 MB | 4 full + 24 incremental + dumps and uploads |
| Photos and contracts | at most 5 MB per photo, 10 MB per contract | enforced by the server and the database |

### 3.3 Recommended production server

The current PC is enough for the demonstration and for a small company. For real use by staff and tenants over the Internet, the recommended minimum is:

| Item | Recommended |
|---|---|
| Operating system | Windows Server 2022 or Ubuntu Server 24.04 LTS, with automatic security updates |
| CPU | 2 to 4 cores (virtual or physical) |
| RAM | 8 GB (4 GB is the minimum) |
| Storage | 100 GB SSD, with the database on its own volume; RAID 1 or cloud block storage with snapshots |
| Database server | PostgreSQL 18, same version as development |
| Web/application server | Node.js LTS behind a reverse proxy (IIS or nginx) on port 443 with a certificate from a public authority; `NODE_ENV=production` turns on HSTS |
| Network | Fixed public IP address and domain name; only port 443 open inbound; database never exposed |
| Backup storage | A second location, off the server (cloud storage or another site), with at least 4 weeks of backups, encrypted |
| Power | UPS, so a power cut does not damage the database |

## 4. Operating system configuration

### 4.1 Windows services

| Service | Name | State | Start | Purpose |
|---|---|---|---|---|
| PostgreSQL 18 | `postgresql-x64-18` | Running | Automatic | Database server |
| Windows Defender Firewall | `MpsSvc` | Running | Automatic | Blocks inbound connections |
| Microsoft Defender Antivirus | `WinDefend` | Running | Automatic | Malware protection |
| Windows Time | `W32Time` | Running | Automatic | Correct time for logs, sessions and two-step codes |
| Windows Update | `wuauserv` | Starts when needed | Manual (trigger) | Windows' normal setting for this service |
| Haven web server | Task Scheduler task | Running | At log on | See section 7 |

### 4.2 Firewall and network

- The firewall is on for the Domain, Private and Public profiles, and the network is set to **Public** (the strictest profile).
- There is **no inbound allow rule** for Node.js or PostgreSQL, so other devices cannot reach Haven or the database. For a demonstration on other devices, an administrator would add one rule for port 3000 only, on the Private profile.

### 4.3 Hardening applied on 13 December 2026

| Change | Command (administrator PowerShell) | Result |
|---|---|---|
| PostgreSQL accepts connections from this PC only | `ALTER SYSTEM SET listen_addresses = 'localhost';` (in psql as `postgres`), then `Restart-Service postgresql-x64-18` | Listens on `127.0.0.1:5432` and `[::1]:5432` only |
| Built-in Administrator account disabled | `Disable-LocalUser -Name Administrator` | `Administrator: False`; the owner's account `Admin` keeps administrator rights |
| No sleep while plugged in | `powercfg /change standby-timeout-ac 0`, `powercfg /change hibernate-timeout-ac 0`, lid action "do nothing" on AC | The 20:00 backups and hourly checks always run |

A backup was taken before the changes. Each one can be undone (`listen_addresses = '*'`, `Enable-LocalUser`, `powercfg /change standby-timeout-ac 30`).

### 4.4 PostgreSQL configuration

| Setting | Value | Why |
|---|---|---|
| `listen_addresses` | `localhost` | Only programs on this PC can connect |
| `port` | 5432 | Default |
| `password_encryption` | `scram-sha-256` | Strongest password method PostgreSQL offers |
| `ssl` | `off` | All connections stay inside the PC; a production server that separates web and database servers would turn it on |
| `max_connections` | 100 | The web server uses at most 10 |
| `shared_buffers` | 128 MB | Default; enough for an 11 MB database |
| `data_checksums` | `on` | Damaged data pages are detected |
| `wal_level` | `replica` | Needed for `pg_basebackup` |
| `summarize_wal` | `on` | Needed for incremental backups (PostgreSQL 17 and later) |
| `logging_collector` | `on` | Server messages go to `data\log\`, one new file per day (`log_rotation_age = 1d`) |

### 4.5 Folders and permissions

| Folder or file | Contents | Access |
|---|---|---|
| `C:\Users\Admin\property-management-system\` | Application code (from Git) | `Admin`, `Administrators`, `SYSTEM` only (Windows user-profile default) |
| `.env`, `.env.test` | Database password, session secret, MFA encryption key, Gmail app password | Same as above; never committed to Git (`.gitignore`), never printed in logs |
| `certs\` | Local HTTPS certificate and key | Same; not in Git |
| `uploads\` | Photos and contracts | Same; not in Git; copied by every backup |
| `logs\` | App and monitoring logs | Same; not in Git |
| `C:\Program Files\PostgreSQL\18\data\` | Database files and PostgreSQL log | `Administrators`, `SYSTEM`, the service account `NetworkService`; the `Admin` user can only read |
| `G:\My Drive\PMS-Backups\` | Backups and `backup.log` | The `Admin` user's Google Drive |

## 5. User management

Haven has users at three levels. Each level gives people and programs only the rights they need (least privilege).

### 5.1 Windows accounts

| Account | Type | State | Used for |
|---|---|---|---|
| `Admin` | Administrator (Microsoft account) | Enabled | The owner: administration, scheduled tasks (run with Limited rights) |
| `Administrator` | Built-in administrator | **Disabled** (section 4.3) | Not used |
| `Guest`, `DefaultAccount`, `WDAGUtilityAccount` | Built-in | Disabled | Not used |

**Creating a Windows account** (administrator PowerShell). On a production server, the web server runs under its own standard account rather than the administrator's:

```powershell
$pw = Read-Host -AsSecureString "Password for havensvc"
New-LocalUser -Name havensvc -Password $pw -FullName "Haven service" -Description "Runs the Haven web server" -PasswordNeverExpires
icacls C:\Haven /grant "havensvc:(OI)(CI)RX"            # read the application
icacls C:\Haven\uploads /grant "havensvc:(OI)(CI)M"     # write photos and contracts
icacls C:\Haven\logs /grant "havensvc:(OI)(CI)M"        # write logs
```

The account is not added to any group, so it has standard rights only. On this demonstration PC the tasks run as `Admin` with Limited rights (not elevated).

### 5.2 Database logins

| Login | Rights | Used by | Password kept in |
|---|---|---|---|
| `postgres` | Superuser | The administrator, for setup, migrations and restores only | The administrator's memory; never in a file |
| `pms_app` | Read and add rows; change rows where the business rules allow; delete rows in 4 tables only; no structure changes | The web server and the tests | `.env` / `.env.test` |
| `pms_backup` | `REPLICATION` only: can take backups, cannot read or change tables | `scripts/backup.js` | The owner's `%APPDATA%\postgresql\pgpass.conf` |

**Creating a database login** (in psql as `postgres`). The password is typed at the prompt, never on the command line:

```sql
CREATE ROLE report_reader LOGIN;
\password report_reader
GRANT CONNECT ON DATABASE property_mgmt TO report_reader;
GRANT SELECT ON v_rent_bill_balances, v_unit_occupancy TO report_reader;
```

The exact rights of `pms_app` on every table are listed in the data dictionary of Document B.

### 5.3 Application users

Haven has seven roles: Administrator, Property Owner, Property Manager, Leasing Officer, Accountant, Maintenance Staff and Tenant. The full list of what each role may do is in `docs/PERMISSION_MATRIX.md` and in Document D.

| Task | How | Recorded in the audit log as |
|---|---|---|
| Create a staff account | Administrator → Users → Create user: email, name, role. Haven emails a temporary password. | `USER_CREATED` |
| Tenant account | The applicant registers on the public form; the administrator approves it under Registrations, which creates the account | `REGISTRATION_SUBMITTED`, `REGISTRATION_APPROVED` |
| First sign-in | The user must choose a new password and set up two-step sign-in (authenticator app) | `PASSWORD_CHANGED`, `MFA_ENROLLED` |
| Change role or details | Users → Edit | `ROLE_CHANGED`, `USER_UPDATED` |
| Give staff access to a property | Administrator → Property access | `PROPERTY_STAFF_ASSIGNED` |
| Remove access | Deactivate the account (never deleted, so its history stays). Sessions end at once. | `USER_DEACTIVATED` |
| Unlock after failed sign-ins | Users → Unlock (otherwise the lock ends by itself after 15 minutes) | `USER_UNLOCKED` |
| Forgotten password | Users → Reset password: a new temporary password is emailed | `PASSWORD_RESET_BY_ADMIN` |
| Lost authenticator | Users → Reset MFA | `MFA_RESET_BY_ADMIN` |

**Password and sign-in rules:** at least 12 characters with upper and lower case letters, a number and a symbol; not one of the last 5 passwords; stored only as bcrypt hashes. After 5 wrong passwords the account is locked for 15 minutes. A session ends after 30 minutes without activity.

**Account review:** once a month the administrator lists the users, deactivates accounts that are no longer needed and checks that each role is still right (section 13).

## 6. Deployment procedure

### 6.1 New installation

| Step | Action |
|---|---|
| 1 | Install Node.js LTS and PostgreSQL 18 (EDB installer; service `postgresql-x64-18`). Set `listen_addresses = 'localhost'`. |
| 2 | Copy the application: `git clone <repository> C:\Users\Admin\property-management-system`, then `npm ci` (installs the exact package versions in `package-lock.json`). |
| 3 | Create the database in psql as `postgres`: `CREATE DATABASE property_mgmt;` and `COMMENT ON DATABASE property_mgmt IS 'PMS_INSTANCE=main';` |
| 4 | Build all tables in one transaction: `psql -U postgres -d property_mgmt -v ON_ERROR_STOP=1 --single-transaction -f database/haven_full.sql`. It refuses to run on a database that already has tables. Then set the `pms_app` password with `\password pms_app`. |
| 5 | Copy `.env.example` to `.env` and fill in each value (the file explains how to generate the secrets). |
| 6 | Create the HTTPS certificate: `node scripts/make-cert.js`, and trust the local CA for the user. |
| 7 | Create the first accounts: `node backend/db/create-initial-accounts.js` (emails temporary passwords). |
| 8 | Set up backups: `psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f database/tools/backup_setup.sql`, set the `pms_backup` password, add it to `pgpass.conf`, and register the two backup tasks. |
| 9 | Register the "Haven web server" and "Haven health check" tasks (section 7.2), start the server and run `node scripts/health-check.js --report`. Every line must be OK. |

### 6.2 Deploying a change

Changes follow the change management policy (Document D): **Request → Review → Approval → Testing → Deployment → Documentation**.

| Step | Action |
|---|---|
| Request and review | The change is written down and its plan approved before any code is written |
| Testing | The change is made on the development copy and applied first to the **test** instance: migrations on `property_mgmt_test`, then the full test run `node tests/run-all.js <password> --mfa` (all unit and smoke tests, over 1,100 checks) |
| Backup | `node scripts/backup.js incremental --dump` |
| Deployment | `Stop-ScheduledTask -TaskName 'Haven web server'`; `git pull`; `npm ci`; apply any new migration to `property_mgmt` (`psql ... --single-transaction -f database/migrations/0NN_....sql`); `Start-ScheduledTask -TaskName 'Haven web server'` |
| Check | `node scripts/health-check.js --report`; sign in and try the changed function |
| Documentation | `docs/DEVELOPMENT_LOG.md` and the Git commit record what changed and why |

### 6.2a Online copy (Vercel)

An online copy can run on Vercel as a third instance, `cloud`, with a hosted PostgreSQL database. It is separate from the main and test instances: its own database (comment `PMS_INSTANCE=cloud`), its own secrets, files kept in the database (migration 017), and a daily Vercel Cron job instead of the hourly background job. Setup, settings and limits: [DEPLOY_VERCEL.md](DEPLOY_VERCEL.md).

### 6.3 Rolling back

- **Code:** stop the task, `git checkout <previous commit>`, `npm ci`, start the task.
- **Database:** run the matching file in `database/rollback/` (for migrations 008 to 017), or restore the dump taken before the change (section 10).

## 7. Service management

### 7.1 Commands

| Action | PostgreSQL (administrator PowerShell) | Haven web server (normal PowerShell) |
|---|---|---|
| Status | `Get-Service postgresql-x64-18` | `Get-ScheduledTask 'Haven web server'` (State: Running) |
| Start | `Start-Service postgresql-x64-18` | `Start-ScheduledTask -TaskName 'Haven web server'` |
| Stop | `Stop-Service postgresql-x64-18` (stop Haven first) | `Stop-ScheduledTask -TaskName 'Haven web server'` |
| Restart | `Restart-Service postgresql-x64-18` | Stop, then start |
| Start automatically | Service start type Automatic | Task trigger "at log on" of `Admin` |

The web server runs in its own window, titled "Haven web server (main) - do not close". Closing the window stops Haven (the log records "stop requested (the window was closed)"); start the task again to bring it back.

### 7.2 Scheduled tasks

| Task | When | Runs | Time limit |
|---|---|---|---|
| Haven web server | At log on | `node scripts\run-server.js` | none; Task Scheduler retries 3 times, 5 minutes apart, if it fails |
| Haven health check | Every hour | `node scripts\health-check.js` | 5 minutes |
| Haven daily incremental backup | Monday to Saturday, 20:00 | `node scripts\backup.js incremental` | 1 hour |
| Haven weekly full backup | Sunday, 20:00 | `node scripts\backup.js full` | 1 hour |

All four run as `Admin` with Limited rights and the working folder `C:\Users\Admin\property-management-system`.

### 7.3 The keeper

`scripts/run-server.js` starts the web server and watches it:

- If the server stops unexpectedly, the keeper starts it again after 2 seconds. If it keeps failing within a minute of starting, the wait doubles each time (up to 60 seconds); after 5 failed starts in a row it gives up and writes why, so a broken setting is not retried forever.
- When the keeper is stopped (task stopped, Ctrl+C or window closed), the web server stops with it.
- Its rules are covered by the automated test `tests/unit-ops.js` (30 checks).

## 8. Log management

| Log | Where | What it records | Kept | Reviewed |
|---|---|---|---|---|
| Audit log | Table `audit_logs` (Administrator → Audit log) | Every sign-in, sign-out, failed sign-in, lockout, password change, account change, role change, data change, payment, contract download and denied access, with user, time, IP address and outcome | Permanently; cannot be changed or deleted (database trigger) | Weekly, and during any incident |
| App log | `logs\app-YYYY-MM-DD.log` | Server start and stop, errors (`[err]` lines), keeper restarts | 30 days (deleted by the keeper) | When the health check warns |
| Monitoring log | `logs\monitor-YYYY-MM.log` | One line per hourly health check | 12 months (deleted by the health check) | Daily, through `--report` |
| PostgreSQL log | `C:\Program Files\PostgreSQL\18\data\log\` | Server start and stop, checkpoints, errors, refused connections | New file each day; old files removed monthly by the administrator | Weekly |
| Backup log | `G:\My Drive\PMS-Backups\scheduled\backup.log` | One line per backup run: type, OK or FAILED, size, time | Permanently (one line a day) | Weekly; checked hourly by the health check |
| Windows logs | Event Viewer → System and Application | Service start and stop, Windows Update, disk errors | Windows default sizes | When a service or task fails |

Every log line has a date and time. Logs never contain passwords, secrets or session ids. The audit log is inside the database, so every backup includes it.

## 9. Backup procedure

![Backup cycle](../2-database/diagrams/backup-cycle.svg)

| Backup | When | What it contains | Command |
|---|---|---|---|
| Full | Sunday 20:00 (automatic) | Whole database server (`pg_basebackup`, compressed), a dump of `property_mgmt`, all uploaded files | `node scripts/backup.js full` |
| Incremental | Monday to Saturday 20:00 (automatic) | Database blocks changed since the previous backup, plus new or changed uploads | `node scripts/backup.js incremental` |
| Before a change | Before every deployment or migration | As incremental, plus a dump | `node scripts/backup.js incremental --dump` |

- **Location:** `G:\My Drive\PMS-Backups\scheduled\week-<date>\`, one folder per week. Google Drive copies each file to the cloud, so a copy survives the loss of the PC.
- **Checks:** each backup has a `manifest.json` with the SHA-256 checksum of every file, written only when the backup succeeded. Every run writes an OK or FAILED line to `backup.log`.
- **Retention:** 4 weeks. An older week is deleted only at the end of a backup that succeeded.
- **Login:** `pms_backup` (backup rights only); its password is in `pgpass.conf`, not in the project.
- **Daily check:** the hourly health check warns if the last OK backup is older than 26 hours and fails after 50 hours.

The measured sizes and the full Backup → Delete → Restore → Verify drill are in Document B, section 9.

## 10. Recovery procedure

### 10.1 Targets

| Measure | Target | Measured |
|---|---|---|
| RPO (data that may be lost) | At most 24 hours (daily backup) | 0 minutes in the drill |
| RTO, database deleted or damaged | 15 minutes | 1.2 seconds to restore and verify |
| RTO, database server lost | 1 hour on this PC; 1 working day on a new PC (including installation) | 31.4 seconds to restore and verify |
| RTO, web server stopped | 5 minutes | about 2 seconds (keeper restart) |

### 10.2 Procedures

**A. Web server down** (health check: `web=FAIL`)

1. `Get-ScheduledTask 'Haven web server'`. If it is not running: `Start-ScheduledTask -TaskName 'Haven web server'`.
2. Read the newest `[err]` and `[keeper]` lines in `logs\app-<today>.log`. If the keeper "gave up", fix the cause it shows (for example, the database is down or a setting in `.env` is wrong), then start the task.
3. Run `node scripts/health-check.js --report`.

**B. PostgreSQL stopped** (health check: `pg=FAIL`, `db=FAIL`)

1. `Start-Service postgresql-x64-18` (administrator PowerShell).
2. If it does not start, read the newest file in `C:\Program Files\PostgreSQL\18\data\log\` and the Windows System log. Check that C: is not full.
3. Haven reconnects by itself; confirm with the health check.

**C. Database deleted or damaged** (database `property_mgmt` only)

1. Stop the web server task.
2. Find the newest backup folder that contains `property_mgmt.dump`.
3. In administrator PowerShell, with PostgreSQL's `bin` folder:
   ```
   psql -U postgres -d postgres -c "DROP DATABASE IF EXISTS property_mgmt;"
   psql -U postgres -d postgres -c "CREATE DATABASE property_mgmt;"
   pg_restore -U postgres -d property_mgmt --exit-on-error <backup folder>\property_mgmt.dump
   psql -U postgres -d postgres -c "COMMENT ON DATABASE property_mgmt IS 'PMS_INSTANCE=main';"
   ```
   The `DROP` is done only after the backup has been checked and the owner has agreed.
4. Start the web server task and run the health check.

**D. Database server or disk lost** (whole data folder)

1. On a working PC, install PostgreSQL 18 and stop its service.
2. For the newest week folder, check every backup: `pg_verifybackup -n <backup>\cluster` (each must pass).
3. Unpack each backup's `cluster\base.tar.gz` into its own folder, then combine them, oldest first: `pg_combinebackup <full> <incr 1> ... <incr n> -o <new data folder>`. Unpack the newest backup's `pg_wal.tar.gz` into `<new data folder>\pg_wal`.
4. Point the service at the new folder (or put it in place of `data\`), give `NetworkService` full control of it, and start the service.
5. Copy `uploads\` from the newest backup, restore the project from Git, `.env` from the owner's safe copy, then start Haven and run the health check.

`scripts/restore-drill.js` carries out steps 2 to 4 automatically on a separate port and checks every table and row. Its passed report is the evidence that this procedure works.

**E. Uploaded files lost**

Every backup copies new and changed files to its `uploads\` folder, checked against their SHA-256 checksums. Copy them back into `uploads\`, newest backup last. Haven checks each file's checksum again when it is downloaded.

**F. A deployment went wrong**

Roll back as in section 6.3: the previous code from Git, and either the rollback script or the dump taken just before the change.

**G. Security incident** (compromised account, ransomware, unauthorized access)

Follow the incident response plan in Document D: contain first (deactivate the account or disconnect the PC), then recover from a backup taken before the incident.

## 11. Monitoring procedure

![What runs when](diagrams/operations.svg)

### 11.1 The health check

`scripts/health-check.js` runs every hour from Task Scheduler. It only reads; it changes nothing. Each run adds one line to `logs\monitor-YYYY-MM.log`, and the task's "last result" is 1 when any check fails.

| Check | OK | WARN | FAIL |
|---|---|---|---|
| Web server | `/api/health` answers over HTTPS | | no answer within 5 seconds |
| Database | connects as `pms_app`, shows size and connections | | cannot connect |
| PostgreSQL service | running | | stopped or missing |
| Disk C: | 10 GB or more free | under 10 GB | under 5 GB |
| Disk G: (backups) | 2 GB or more free | under 2 GB | under 1 GB |
| Last backup | last OK under 26 hours ago | older than 26 hours, or the latest run failed | older than 50 hours |
| HTTPS certificate | more than 30 days left | 30 days or less | expired |
| App log today | no errors, no restarts | error lines or restarts | the keeper gave up |

### 11.2 Daily routine

1. `node scripts/health-check.js --report`. Every line should be OK.
2. For each WARN or FAIL, act as in this table:

| Result | Action |
|---|---|
| Web server or database FAIL | Recovery procedure A or B |
| Disk WARN or FAIL | Delete old files from Downloads and temporary folders; check the size of `uploads\` and of `data\log\` |
| Last backup WARN or FAIL | Read the last lines of `backup.log`; run the backup by hand; check that the PC was on at 20:00 and that Google Drive is signed in |
| Certificate WARN | `node scripts/make-cert.js --force`, trust the new CA, restart the task |
| App log WARN | Read the `[err]` lines and restarts in the app log and find the cause |

3. The audit log (Administrator → Audit log) shows failed sign-ins (`LOGIN_FAILED`), lockouts (`LOGIN_BLOCKED_LOCKED`) and denied access (`ACCESS_DENIED`). A burst of these is reported as a possible incident (Document D).

## 12. Software and security updates

| Software | How it is updated | When |
|---|---|---|
| Windows 10 | Settings → Windows Update; restart outside working hours and before 20:00 | Monthly, after the second Tuesday (Microsoft's release day); urgent security updates at once |
| Microsoft Defender | Signatures update automatically | Daily (automatic) |
| PostgreSQL 18 | Minor versions (18.x) with the EDB installer: back up, stop Haven, run the installer, start, run the health check and the full tests | Each quarterly release (PostgreSQL publishes minor releases every three months) |
| Node.js | Install the newest LTS version; run the full tests on the test instance before using it for the main instance | Every 6 months, or at once for a security release |
| npm packages | `npm audit` (known vulnerabilities) and `npm outdated`; update on the development copy, run the full tests, deploy as in section 6.2 | Monthly |
| HTTPS certificate | `node scripts/make-cert.js --force` | Before it expires (825 days; the health check warns 30 days ahead) |

**Status on 13 December 2026:** `npm audit` found **0 vulnerabilities**. `npm outdated` lists three small updates (`dotenv` 18.0.7 → 18.0.10, `express-rate-limit` 8.7.1 → 8.7.6, `helmet` 8.3.0 → 8.3.1, with `helmet` 9 as a new major version). They are scheduled through the change procedure, not applied directly to the running server.

## 13. Maintenance calendar

| When | Task |
|---|---|
| Every day | Read the health report; act on WARN and FAIL (section 11.2) |
| Every Monday | Check that `backup.log` has 7 OK lines for the past week; review the audit log for failed sign-ins and denied access; check Windows Update |
| Every month | Run the restore drill (`node scripts/restore-drill.js`); `npm audit` and `npm outdated`; review user accounts (deactivate unused ones); remove PostgreSQL log files older than 3 months |
| Every 3 months | Apply the PostgreSQL minor release; check the free space trend in `monitor-*.log` |
| Every 6 months | Node.js LTS update; review this document |
| As needed | Certificate renewal (health check warns 30 days ahead) |

## 14. Evidence

All outputs below were produced on the server on 13 December 2026.

**Scheduled tasks registered and running**

```
TaskName                       LastTaskResult NextRunTime
Haven daily incremental backup              0 12/14/2026 8:00:00 PM
Haven health check                          0 12/14/2026 12:00:00 AM
Haven web server                       267009   (0x41301 = currently running)
Haven weekly full backup               267011   12/20/2026 8:00:00 PM (not yet run)
```

**Health report** (after the hardening changes)

```
OK    Web server                  https://localhost:3000 answers (main instance)
OK    Database                    property_mgmt: 11 MB, 2 connection(s)
OK    PostgreSQL service          postgresql-x64-18 is running
OK    Disk C: (system, database)  126.4 GB free of 238 GB
OK    Disk G: (backups)           13.8 GB free of 15 GB
OK    Last backup                 last OK 0.0 h ago (incremental)
OK    HTTPS certificate           valid for 824 more days
WARN  App log today               0 error line(s), 2 restart(s) today
```

The WARN is expected: it counts the two restarts caused by the crash tests that day.

**Crash test: the web server process was killed, and the keeper restarted it**

```
15:10:58.881Z [keeper] started the main web server (process 6656)
15:10:59.699Z [out] PMS (main instance, database property_mgmt) running on https://localhost:3000
15:15:30.050Z [keeper] web server stopped unexpectedly (exit code -1) after 271 s; restarting in 2 s
15:15:32.056Z [keeper] started the main web server (process 16548)
15:15:32.994Z [out] PMS (main instance, database property_mgmt) running on https://localhost:3000
```

**Service stop and start:** after `Stop-ScheduledTask`, port 3000 was closed (`port 3000 open: False`); after `Start-ScheduledTask`, the health check showed the web server OK again.

**Hardening**

```
Get-NetTCPConnection -State Listen -LocalPort 5432
LocalAddress  LocalPort
::1           5432
127.0.0.1     5432

Get-LocalUser
Admin          True
Administrator  False

powercfg (AC sleep, AC lid action)
Current AC Power Setting Index: 0x00000000
Current AC Power Setting Index: 0x00000000
```

**Backup and restore drill:** see Document B, section 9.3 (PASSED; recovery in 31.4 seconds for the whole server and 1.2 seconds for one database).
