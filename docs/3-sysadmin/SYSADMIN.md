---
title: Haven Property Rental and Management System
subtitle: System Administration Documentation
subject: System Administration
---

# Haven: System Administration Documentation

## 1. Introduction

This document describes how the Haven server is built, configured, run and looked after: the system architecture (the live site on Vercel), the server architecture and specifications, the operating system configuration, user management, deployment, service and log management, backup, recovery, monitoring and updates.

The values for the owner's PC were read from the running system on 13 December 2026, and its procedures were carried out on it. The online checks were made on 16 December 2026. Section 14 shows the evidence.

### 1.1 Scope

| Item | In Haven |
|---|---|
| Owner's PC (development and test) | One Windows 10 Pro PC that runs the main and test instances, their database and the scheduled jobs |
| Main instance | `npm start` or the "Haven web server" task: https://localhost:3000, settings in `.env`, database `property_mgmt` |
| Test instance | `npm run start:test`: http://localhost:3100, settings in `.env.test`, database `property_mgmt_test`. Used only by the automated tests; it can never open the main database (each database carries a marker, `PMS_INSTANCE=main` or `test`, that the server checks at start-up). |
| Online instance (live site) | `cloud`: Vercel serverless function plus a Neon PostgreSQL database, deployed from the `main` branch on GitHub. Its own settings, secrets and database. See section 2 and [DEPLOY_VERCEL.md](DEPLOY_VERCEL.md). |
| Administrator | The owner of the PC, signed in as the Windows account `Admin` |

### 1.2 Related documents

- **Database Documentation (B):** business rules, ERD, data dictionary, SQL scripts and the backup evidence (section 9).
- **Information Security Documentation (D):** risk assessment, policies, incident response and disaster recovery plans.
- `README.md` in the project: setup steps for developers.

## 2. System architecture

![Haven system architecture (online, on Vercel)](diagrams/system-architecture.svg "wide")

Haven is live on **Vercel**, at the site address the professor uses. The diagram follows one request from left to right, from the user to the data. The colour of each tile shows what kind of part it is:

| Colour | Kind of part |
|---|---|
| Teal | What the user sees: the browser and the pages |
| Purple | Connection and identity: Vercel's edge network and the authenticator app |
| Red | Security checks on every request |
| Orange | Haven's own code: the route modules and the daily job |
| Pink | Notices, the audit log and email |
| Grey | Platform and tooling: Vercel Cron, settings, logs, GitHub, the owner's PC |
| Blue | The data in the Neon database |
| Green | Restore history |

The diagram has seven parts.

**1. Users and the phone (left).** Tenants, applicants and the six staff roles use a web browser on any phone or computer, from anywhere. At sign-in they also type the 6-digit code from the **authenticator app** on their phone (TOTP, a new code every 30 seconds).

**2. Vercel's edge network.** The browser connects over HTTPS. Vercel provides the certificate and sends every path to Haven's serverless function (`vercel.json`). The only static file Vercel itself serves is `robots.txt`. The source code and the documents are never published.

**3. The serverless function** (dashed teal boundary): `api/index.js`, in Vercel's Singapore region (`sin1`), with up to 30 seconds a request. It runs the same Express 5 code as on the PC. Vercel starts as many copies as needed. Each copy runs the same start-up checks as the PC server first: if a setting is wrong, every request gets 503 and the reason is written to the function logs. Every request then passes four red checks, in order:

| Check | What it does |
|---|---|
| Security headers | Helmet sets the browser rules: Content-Security-Policy, HSTS, no MIME sniffing, no framing by other sites |
| Session | The sign-in session lasts 30 minutes from the last request and is stored in the database (`session` table), not in the browser |
| CSRF check | Every request that changes data must carry the session's CSRF token |
| Role checks | The user's role, one of 7, decides which routes they may use; staff see only the properties assigned to them |

Requests for pages go up to **Frontend pages** (HTML, CSS and JavaScript, packed with the function and sent by Express). Requests to `/api/...` go on to the **logic layer**: one tile per area, with its files in `backend/routes/`:

| Area | Files |
|---|---|
| Sign-in and MFA | `auth.js`, `mfa.js` |
| Registrations | `registrations.js` |
| Properties | `properties.js`, `photos.js` |
| Leasing | `leasing.js`, `contracts.js` |
| Billing | `finance.js` (bills, payments, deposits) |
| Maintenance | `operations.js`, `complaints.js` |
| Notices | `notices.js`, `dashboard.js` |
| Administration | `admin.js` (users, settings, audit) |

Every change writes an entry to the **audit log**, and the app creates **notices** for the users. A new user gets a temporary password by email through **Gmail SMTP** (port 465, TLS).

**4. Platform parts (left column inside Vercel):**

- **Vercel Cron:** calls `/api/cron/daily` once a day at 00:05 Manila time, with a secret (without it, the address answers 401). The **daily job** ends leases that have expired, creates reminder notices and deletes expired sessions. On the PC the same work runs every hour.
- **Environment variables:** hold the settings and secrets, including `PMS_INSTANCE=cloud`. Nothing comes from `.env`.
- **Function logs:** show errors, the start-up checks and the daily job's results.

**5. Neon, the data layer (bottom right).** The data is in a hosted PostgreSQL database in Singapore, called `property_mgmt`. It is marked `PMS_INSTANCE=cloud` and uses the time zone Asia/Manila, so "today" and due dates are worked out in Manila time.

The function connects as `pms_app` over SSL (certificate checked), through Neon's connection pooler, with 3 connections per function copy. `pms_app` has the same limited rights as on the PC. The database holds:

- **Tables and views:** 32 tables, 7 views, and all the rules and triggers, with the same structure as `haven_full.sql`.
- **Sessions.**
- **Photos and contracts:** the bytes are stored in `file_data` (migration 017) and SHA-256 checked on every read. Uploads are limited to 4 MB online.
- **The audit log.**

Backups use **Neon's own restore history** (point-in-time restore). `scripts/backup.js` covers only the PC.

**6. Source and deployment (bottom left).** The owner develops on the PC and runs all the tests there, on the main and test instances. Then the owner pushes the code to **GitHub**. A push to the `main` branch makes Vercel build a new **deployment** (the function plus the pages) and put it live. The records were copied once from the PC's main database to Neon with `scripts/copy-to-cloud.js`. Since then, the two databases are separate.

**7. Outside connections.** The only outside service the function connects to is Gmail SMTP, for the temporary passwords.

The security controls of section D apply across every part:

- **Authentication:** password, TOTP two-step sign-in and lockout.
- **Authorization:** the role checks.
- **Detection:** the audit log and the function logs.
- **Recovery:** Neon's restore history online; tested backups on the PC.

For setup, settings and limits, see [DEPLOY_VERCEL.md](DEPLOY_VERCEL.md) and section 6.1. Each of the following sections covers the online system first, then the owner's PC, where Haven is developed and tested (the main and test instances). For slides, use the PNG copy, `diagrams/system-architecture.png`.

### 2.1 Network: online

| Address | What | Reachable from |
|---|---|---|
| `https://property-management-system-haven-3ce2.vercel.app` (port 443) | Vercel's edge network, then the Haven function | Anyone on the Internet. Vercel sends plain HTTP to HTTPS, and HSTS tells browsers to use HTTPS only |
| `/api/cron/daily` | Daily job | Only with the `CRON_SECRET`; without it the answer is 401 |
| Source, `.env`, documents | Not published | Vercel serves only `robots.txt` as a static file; `/backend/server.js` and `/.env` answer 404 |
| Neon pooled host, port 5432 | PostgreSQL | Over SSL only, with the `pms_app` password. No IP allow list is set, so the database is protected by the long password, SSL and the limited rights of `pms_app` |

Outbound from the function: `smtp.gmail.com:465` (temporary passwords, TLS) and the Neon database (SSL). The function makes no other outbound connections.

### 2.2 Network: the owner's PC

![Network and ports](diagrams/network.svg)

| Port | Service | Listens on | Reachable from |
|---|---|---|---|
| 3000 | Haven main instance (HTTPS) | all addresses | this PC only: the firewall has no inbound rule for it |
| 3100 | Haven test instance (HTTP) | all addresses | this PC only; runs only while tests run |
| 5432 | PostgreSQL | `127.0.0.1`, `::1` | this PC only (changed from all addresses on 13 December 2026) |
| 5433 | Restore drill server | `localhost` | this PC only; exists only during a drill |

Outbound connections, all over TLS: `smtp.gmail.com:465` (temporary passwords), Google Drive sync (443), Windows Update and the npm registry (443).

## 3. Server specifications

### 3.1 Online platform (Vercel and Neon)

There are no servers to buy or set up: Vercel and Neon run, patch and power them. These are the plans and the limits Haven works within:

| Item | Value |
|---|---|
| Web/application platform | Vercel, Hobby plan, region Singapore (`sin1`, set in `vercel.json`) |
| Runtime | Serverless function `api/index.js`. Node.js uses the version chosen in Vercel → Settings → General: `package.json` has no `engines` field, so Vercel's default applies. Express 5 is the same code as on the PC |
| Time per request | At most 30 seconds (`maxDuration` in `vercel.json`) |
| Request size | Vercel refuses bodies over 4.5 MB, so Haven accepts uploads of at most 4 MB online |
| Scheduled work | Vercel Cron: on the Hobby plan, at most once a day (`5 16 * * *` UTC = 00:05 Manila time) |
| Database | Neon (hosted PostgreSQL 18.7), free plan, region Singapore (`ap-southeast-1`), database `property_mgmt`, time zone Asia/Manila |
| Database storage | 0.5 GB on the free plan; photos and contracts count towards it because they are stored in the database |
| Database compute | Sleeps after 5 minutes without queries and wakes on the next query (the first request after a quiet period takes a few seconds) |
| Connections | Neon's connection pooler; at most 3 connections per function copy |
| HTTPS certificate | Issued and renewed automatically by Vercel |

### 3.2 The owner's PC (measured)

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

### 3.3 Load and sizing

| Item | Measured | Note |
|---|---|---|
| Online database | Records copied from the main database on 15 December 2026: 32 tables, 7 users, 301 audit rows, 3 files (5.5 MB) | Neon console → Monitoring shows the current size against the 0.5 GB limit |
| Online response time | `/api/health` answered in 0.29 to 0.32 seconds (16 December 2026, from the owner's PC) | Slower after Neon has been asleep |
| Database size (PC) | 11 MB (`property_mgmt`) | demonstration data |
| Database connections (PC) | pool of at most 10 from the web server | PostgreSQL allows 100 |
| Full backup (PC) | about 13 MB, 4 seconds | whole database server, compressed |
| Incremental backup (PC) | about 0.5 MB, 1 to 2 seconds | changed blocks only |
| Backup storage for 4 weeks (PC) | about 70 MB | 4 full + 24 incremental + dumps and uploads |
| Photos and contracts (PC) | at most 5 MB per photo, 10 MB per contract | enforced by the server and the database |

### 3.4 For real use by a company (recommended)

The current plans are enough for the demonstration. For real use by staff and tenants, the recommended changes are:

| Item | Recommended | Why |
|---|---|---|
| Vercel | Pro plan | The Hobby plan is for personal, non-commercial use. Pro also keeps logs longer and allows rolling back to any earlier deployment |
| Neon | A paid plan | Longer restore history, more storage, an IP allow list and a database that does not sleep |
| Domain | The company's own domain name, added in Vercel → Domains | A trusted address for tenants; the certificate is still automatic |
| Rate limits | A shared store for the limits (for example, in the database) | Today each function copy counts on its own, so the sign-in limits are looser than on one server (account lockout still applies in full) |
| Files | Object storage (for example, Vercel Blob) once photos and contracts grow | Keeps the database small and lifts the 4 MB limit |
| Node.js version | `"engines": { "node": "24.x" }` in `package.json` | Online and the PC then run the same Node.js version |
| Accounts | Keep two-step sign-in on for the Vercel, Neon, GitHub and Gmail accounts (on for all four as of 16 December 2026) | Anyone who controls these accounts controls Haven |

## 4. Operating system configuration

### 4.1 Online: platform settings instead of an operating system

Vercel and Neon look after the operating system, patches, firewall and disks of their servers. The administrator configures only these settings:

| Where | Setting | Value |
|---|---|---|
| `vercel.json` (in Git) | Region, function, routing, cron | `sin1`; `api/index.js` with the `frontend/` files, 30 s; every path → the function; daily cron |
| Vercel → Settings → Environment Variables | Settings and secrets for **Production** only | As in DEPLOY_VERCEL.md section 2, including `PMS_INSTANCE=cloud`, `NODE_ENV=production`, `DB_SSL=true`, `FILE_STORAGE=database`, `MFA_REQUIRED=true`. Preview deployments get no settings, so they answer 503 |
| Vercel → Settings → Deployment Protection | Vercel Authentication | **Off** for production, so the public and the professor can open the site |
| Vercel → Settings → Git | Production branch | `main` |
| Vercel → Settings → Cron Jobs | `/api/cron/daily` | Enabled |
| Neon → database `property_mgmt` | Instance marker and time zone | `COMMENT ON DATABASE property_mgmt IS 'PMS_INSTANCE=cloud'`; `ALTER DATABASE property_mgmt SET timezone TO 'Asia/Manila'` |
| Neon → roles | `pms_app` password | Long and random; kept only in Vercel's `DB_PASSWORD` |

Haven checks these settings at every start (the start-up guard). If one is missing or wrong, every request gets 503 and the function logs say why (`PMS NOT STARTED`).

### 4.2 Windows services (the owner's PC)

| Service | Name | State | Start | Purpose |
|---|---|---|---|---|
| PostgreSQL 18 | `postgresql-x64-18` | Running | Automatic | Database server |
| Windows Defender Firewall | `MpsSvc` | Running | Automatic | Blocks inbound connections |
| Microsoft Defender Antivirus | `WinDefend` | Running | Automatic | Malware protection |
| Windows Time | `W32Time` | Running | Automatic | Correct time for logs, sessions and two-step codes |
| Windows Update | `wuauserv` | Starts when needed | Manual (trigger) | Windows' normal setting for this service |
| Haven web server | Task Scheduler task | Running | At log on | See section 7.2 |

### 4.3 Firewall and network (the owner's PC)

- The firewall is on for the Domain, Private and Public profiles, and the network is set to **Public** (the strictest profile).
- There is **no inbound allow rule** for Node.js or PostgreSQL, so other devices cannot reach Haven or the database. For a demonstration on other devices, an administrator would add one rule for port 3000 only, on the Private profile.

### 4.4 Hardening applied on 13 December 2026 (the owner's PC)

| Change | Command (administrator PowerShell) | Result |
|---|---|---|
| PostgreSQL accepts connections from this PC only | `ALTER SYSTEM SET listen_addresses = 'localhost';` (in psql as `postgres`), then `Restart-Service postgresql-x64-18` | Listens on `127.0.0.1:5432` and `[::1]:5432` only |
| Built-in Administrator account disabled | `Disable-LocalUser -Name Administrator` | `Administrator: False`; the owner's account `Admin` keeps administrator rights |
| No sleep while plugged in | `powercfg /change standby-timeout-ac 0`, `powercfg /change hibernate-timeout-ac 0`, lid action "do nothing" on AC | The 20:00 backups and hourly checks always run |

A backup was taken before the changes. Each one can be undone (`listen_addresses = '*'`, `Enable-LocalUser`, `powercfg /change standby-timeout-ac 30`).

### 4.5 PostgreSQL configuration (the owner's PC)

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

### 4.6 Folders and permissions (the owner's PC)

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

### 5.1 Online accounts

| Account | Who | Used for |
|---|---|---|
| Vercel account (project owner) | The owner only | Deployments, settings and secrets, logs, cron |
| Neon account (project owner) | The owner only | The database, restore, monitoring; the `neondb_owner` role |
| GitHub repository `property-management-system` | The owner | The source code; a push to `main` deploys the site |
| Gmail sender account | The owner | Sends temporary passwords (app password in Vercel's `EMAIL_APP_PASSWORD`) |

No one else is invited to the Vercel or Neon projects. All four accounts have two-step sign-in turned on (confirmed by the owner on 16 December 2026; Google requires it for the Gmail app password).

### 5.2 Windows accounts (the owner's PC)

| Account | Type | State | Used for |
|---|---|---|---|
| `Admin` | Administrator (Microsoft account) | Enabled | The owner: administration, scheduled tasks (run with Limited rights) |
| `Administrator` | Built-in administrator | **Disabled** (section 4.4) | Not used |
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

### 5.3 Database logins

| Login | Where | Rights | Used by | Password kept in |
|---|---|---|---|---|
| `neondb_owner` | Neon | Owner of the online database | The owner, for setup, migrations, copies and restores only | Neon console; never in Vercel or in a file |
| `pms_app` | Neon | Same limited rights as on the PC (below) | The Haven function | Vercel's `DB_PASSWORD` (Production) |
| `postgres` | PC | Superuser | The administrator, for setup, migrations and restores only | The administrator's memory; never in a file |
| `pms_app` | PC | Read and add rows; change rows where the business rules allow; delete rows in 4 tables only; no structure changes | The PC web server and the tests | `.env` / `.env.test` |
| `pms_backup` | PC | `REPLICATION` only: can take backups, cannot read or change tables | `scripts/backup.js` | The owner's `%APPDATA%\postgresql\pgpass.conf` |

The online and PC `pms_app` logins have different passwords.

**Creating a database login** (in psql as `postgres`). The password is typed at the prompt, never on the command line:

```sql
CREATE ROLE report_reader LOGIN;
\password report_reader
GRANT CONNECT ON DATABASE property_mgmt TO report_reader;
GRANT SELECT ON v_rent_bill_balances, v_unit_occupancy TO report_reader;
```

The exact rights of `pms_app` on every table are listed in the data dictionary of Document B.

### 5.4 Application users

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

The online site has its own users, separate from the PC. They were copied from the main database on 15 December 2026; since then, accounts are managed on the site itself. Emails sent by the site contain its address (`APP_URL`).

## 6. Deployment procedure

### 6.1 Online: first deployment

The full steps, with every setting, are in [DEPLOY_VERCEL.md](DEPLOY_VERCEL.md). In short:

| Step | Action |
|---|---|
| 1 | Create the Neon database `property_mgmt` (Singapore), load `database/haven_full.sql` as the owner, set the `pms_app` password, mark it `PMS_INSTANCE=cloud` and set the time zone to Asia/Manila |
| 2 | Import the GitHub repository into Vercel (framework "Other", no build settings) and add the environment variables for Production |
| 3 | Deploy from `main`; open `/api/health` and expect `{"status":"ok","db":"ok","instance":"cloud"}` |
| 4 | Create the first accounts (`create-initial-accounts.js`), or copy the records from the PC with `scripts/copy-to-cloud.js` (done on 15 December 2026) |
| 5 | Turn off Vercel Authentication for production, and run the cron job once by hand |

### 6.2 Online: deploying a change

Changes follow the change management policy (Document D): **Request → Review → Approval → Testing → Deployment → Documentation**.

| Step | Action |
|---|---|
| Request and review | The change is written down and its plan approved before any code is written |
| Testing | On the owner's PC: migrations on `property_mgmt_test`, then the full test run `node tests/run-all.js <password> --mfa` |
| Backup | Note the time (for Neon's restore history) and take a dump of the online database (section 9.1) |
| Database change | If the change has a migration, apply it to Neon first, as `neondb_owner`: `psql "<owner connection string>" -v ON_ERROR_STOP=1 --single-transaction -f database/migrations/0NN_....sql`. Migrations only add, so the running version keeps working |
| Deployment | Merge the branch into `main` on GitHub. Vercel builds and puts the new version live; the old one stays available for rollback |
| Check | `/api/health`; sign in on the site and try the changed function; read the function logs for errors |
| Documentation | `docs/DEVELOPMENT_LOG.md` and the Git commit record what changed and why |

### 6.3 The owner's PC: new installation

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
| 9 | Register the "Haven web server" and "Haven health check" tasks (section 7.3), start the server and run `node scripts/health-check.js --report`. Every line must be OK. |

### 6.4 The owner's PC: deploying a change

Changes follow the change management policy (Document D): **Request → Review → Approval → Testing → Deployment → Documentation**.

| Step | Action |
|---|---|
| Request and review | The change is written down and its plan approved before any code is written |
| Testing | The change is made on the development copy and applied first to the **test** instance: migrations on `property_mgmt_test`, then the full test run `node tests/run-all.js <password> --mfa` (all unit and smoke tests, over 1,100 checks) |
| Backup | `node scripts/backup.js incremental --dump` |
| Deployment | `Stop-ScheduledTask -TaskName 'Haven web server'`; `git pull`; `npm ci`; apply any new migration to `property_mgmt` (`psql ... --single-transaction -f database/migrations/0NN_....sql`); `Start-ScheduledTask -TaskName 'Haven web server'` |
| Check | `node scripts/health-check.js --report`; sign in and try the changed function |
| Documentation | `docs/DEVELOPMENT_LOG.md` and the Git commit record what changed and why |

### 6.5 Rolling back

- **Online code:** Vercel → Deployments → the previous production deployment → **Instant Rollback** (on the Hobby plan, only to the one before). Or revert the commit on `main`, and Vercel deploys the reverted code.
- **Online database:** run the matching file in `database/rollback/` on Neon as `neondb_owner`, or restore (section 10.2, procedure C).
- **PC code:** stop the task, `git checkout <previous commit>`, `npm ci`, start the task.
- **PC database:** run the matching file in `database/rollback/` (for migrations 008 to 017), or restore the dump taken before the change (section 10.3).

## 7. Service management

### 7.1 Online

There is no service to start or stop: Vercel starts function copies when requests arrive, and Neon wakes the database on the first query.

| Action | How |
|---|---|
| Status | Open `/api/health`; Vercel → Deployments (the production deployment is "Ready"); Neon console → the project (compute active or idle) |
| Take the site off the public Internet | Vercel → Settings → Deployment Protection → turn on Vercel Authentication (only the owner can open it) |
| Restart | Vercel → Deployments → the production deployment → **Redeploy**. Changed environment variables apply only after a redeploy |
| Run the daily job now | Vercel → Settings → Cron Jobs → `/api/cron/daily` → **Run** |
| Stop the daily job | Same page → **Disable** |

### 7.2 The owner's PC: commands

| Action | PostgreSQL (administrator PowerShell) | Haven web server (normal PowerShell) |
|---|---|---|
| Status | `Get-Service postgresql-x64-18` | `Get-ScheduledTask 'Haven web server'` (State: Running) |
| Start | `Start-Service postgresql-x64-18` | `Start-ScheduledTask -TaskName 'Haven web server'` |
| Stop | `Stop-Service postgresql-x64-18` (stop Haven first) | `Stop-ScheduledTask -TaskName 'Haven web server'` |
| Restart | `Restart-Service postgresql-x64-18` | Stop, then start |
| Start automatically | Service start type Automatic | Task trigger "at log on" of `Admin` |

The web server runs in its own window, titled "Haven web server (main) - do not close". Closing the window stops Haven (the log records "stop requested (the window was closed)"); start the task again to bring it back.

### 7.3 The owner's PC: scheduled tasks

| Task | When | Runs | Time limit |
|---|---|---|---|
| Haven web server | At log on | `node scripts\run-server.js` | none; Task Scheduler retries 3 times, 5 minutes apart, if it fails |
| Haven health check | Every hour | `node scripts\health-check.js` | 5 minutes |
| Haven daily incremental backup | Monday to Saturday, 20:00 | `node scripts\backup.js incremental` | 1 hour |
| Haven weekly full backup | Sunday, 20:00 | `node scripts\backup.js full` | 1 hour |

All four run as `Admin` with Limited rights and the working folder `C:\Users\Admin\property-management-system`.

### 7.4 The keeper (the owner's PC)

`scripts/run-server.js` starts the web server and watches it:

- If the server stops unexpectedly, the keeper starts it again after 2 seconds. If it keeps failing within a minute of starting, the wait doubles each time (up to 60 seconds); after 5 failed starts in a row it gives up and writes why, so a broken setting is not retried forever.
- When the keeper is stopped (task stopped, Ctrl+C or window closed), the web server stops with it.
- Its rules are covered by the automated test `tests/unit-ops.js` (30 checks).

## 8. Log management

### 8.1 Online

| Log | Where | What it records | Kept | Reviewed |
|---|---|---|---|---|
| Audit log | Table `audit_logs` in Neon (Administrator → Audit log on the site) | The same events as on the PC (section 8.2) | Permanently; cannot be changed or deleted (database trigger) | Weekly, and during any incident |
| Function logs | Vercel → project → Logs | Every request (path, status, time), errors, the start-up checks (`PMS NOT STARTED`), the daily job's results | A short time only on the Hobby plan; copy anything needed for an incident at once | Daily, filtered to errors |
| Build logs | Vercel → Deployments → a deployment | The build of each deployment | As long as the deployment is kept | When a deployment fails |
| Neon monitoring | Neon console → Monitoring | Storage used, connections, compute activity | Per Neon's plan | Weekly |

Haven's own lines in the function logs never contain passwords, secrets or session ids, the same as on the PC.

### 8.2 The owner's PC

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

### 9.1 Online

| Backup | When | What it contains | How |
|---|---|---|---|
| Neon restore history | All the time (automatic) | Every change to the database, so it can be restored to a point in time within the restore window of the free plan | Neon console → the project → Backup & Restore |
| Dump of the online database | Every Sunday, and before every online deployment or migration | All tables, including users, photos and contracts (`file_data`) and the audit log | The owner, in PowerShell with PostgreSQL's `bin` folder: `pg_dump "<owner connection string>" -Fc -f "G:\My Drive\PMS-Backups\cloud\property_mgmt_cloud_YYYY-MM-DD.dump"` |
| Code | Every push | The whole application | GitHub (and the owner's PC) |
| Settings | After any change | The environment variables | A copy in the owner's password manager, never in Git |

- **Location:** dumps go to the same Google Drive folder as the PC backups, so they are also kept off the owner's PC.
- **Retention:** 4 weekly dumps, like the PC backups.
- **Why both:** Neon's free restore window is short and belongs to the same account as the database. The weekly dump is a copy that does not depend on Neon.
- **Status:** the first online dump was taken by the owner and restore-tested on 16 December 2026. The dump (6.5 MB, SHA-256 `487aa689…0e303d`) was restored into a separate PostgreSQL 18.6 server. All 32 tables (513 rows), 7 views, 190 constraints, 23 triggers, 21 functions and 112 `pms_app` grants matched a fresh build of `haven_full.sql`, except for two definitions written in an equivalent notation (as in the PC drill). The 2 photos and 1 contract matched their SHA-256 fingerprints, the protection triggers still refused changes, and all 27 ID counters continued correctly. The restore took 1.3 seconds. Evidence in section 14.1.

**Restoring an online dump into ordinary PostgreSQL** (for example, on the PC). Neon adds two things that only exist at Neon: a column setting (`pg_attver`) on every column, and default rights for its internal roles (`cloud_admin`, `neon_superuser`). Ordinary PostgreSQL refuses both, so `pg_restore` alone stops at the first table. Convert the dump to SQL, drop those lines only, and load the rest into a new, empty database. In PowerShell, in a working folder:

```powershell
$d = "G:\My Drive\PMS-Backups\cloud\property_mgmt_cloud_YYYY-MM-DD.dump"
& "C:\Program Files\PostgreSQL\18\bin\pg_restore.exe" --no-owner -f "$PWD\restore-raw.sql" $d
$keep = [IO.File]::ReadAllLines("$PWD\restore-raw.sql") | Where-Object { $_ -notmatch 'ALTER COLUMN .* SET \(pg_attver=\d+\);

### 9.2 The owner's PC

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
| RPO online (data that may be lost) | Seconds, within Neon's restore window; otherwise at most 1 week (weekly dump) | Not yet measured |
| RTO online, bad deployment | 5 minutes (Instant Rollback) | Not yet measured |
| RTO online, data deleted or damaged | 30 minutes (Neon restore) | Not yet measured |
| RTO online, Vercel or Neon lost | 1 working day (redeploy on another account or on the PC from GitHub and the newest dump) | Restoring the dump into a separate PostgreSQL server: 1.3 seconds (16 December 2026); the full redeploy is not yet measured |
| RPO on the PC (data that may be lost) | At most 24 hours (daily backup) | 0 minutes in the drill |
| RTO on the PC, database deleted or damaged | 15 minutes | 1.2 seconds to restore and verify |
| RTO on the PC, database server lost | 1 hour on this PC; 1 working day on a new PC (including installation) | 31.4 seconds to restore and verify |
| RTO on the PC, web server stopped | 5 minutes | about 2 seconds (keeper restart) |

### 10.2 Online procedures

**A. Site answers 503** (`/api/health` gives 503, or every page fails)

1. Vercel → Logs: read the `PMS NOT STARTED` lines. They name the missing or wrong setting, or say that the database could not be reached.
2. Fix the environment variable, then **Redeploy**. If Neon was only waking up, the next request starts normally.
3. Check `/api/health`.

**B. A deployment went wrong**

1. Vercel → Deployments → the previous production deployment → **Instant Rollback**.
2. If the deployment included a migration, run its rollback file on Neon (section 6.5).
3. Fix the change on the PC, test it again, then deploy again.

**C. Online data deleted or damaged**

1. Find the time just before the damage (the audit log shows who changed what and when).
2. Neon console → Backup & Restore: restore the database to that time. Neon keeps a backup of the state before the restore.
3. If that time is outside the restore window, restore the newest dump into a new, empty Neon database as `neondb_owner` with `pg_restore --exit-on-error` (if it stops on `pg_attver`, use the filtered restore in section 9.1). Then mark it `PMS_INSTANCE=cloud`, set the time zone, set the `pms_app` password, point Vercel's `DB_*` settings at it, and redeploy.
4. Check `/api/health` and sign in.

**D. Vercel or Neon account lost, or the provider is down for a long time**

1. Create a new Neon database, or use the PC's PostgreSQL, and restore the newest dump into it. On the PC, use the filtered restore in section 9.1.
2. Deploy from GitHub to a new Vercel project as in section 6.1, with new secrets, but the same `MFA_ENCRYPTION_KEY` (otherwise users must set up two-step sign-in again).
3. As a stop-gap, the PC main instance can serve the site on the local network.

**E. A secret leaked** (for example, a password shown on screen)

| Secret | Action |
|---|---|
| `pms_app` password | `ALTER ROLE pms_app PASSWORD '<new>'` on Neon as the owner, update `DB_PASSWORD`, redeploy |
| `neondb_owner` password | Reset it in the Neon console |
| `SESSION_SECRET` | New value, redeploy; everyone is signed out |
| `CRON_SECRET` | New value, redeploy |
| Gmail app password | Revoke it in the Google account, create a new one, update `EMAIL_APP_PASSWORD`, redeploy |

Record the incident as in Document D.

### 10.3 The owner's PC procedures

**F. Web server down** (health check: `web=FAIL`)

1. `Get-ScheduledTask 'Haven web server'`. If it is not running: `Start-ScheduledTask -TaskName 'Haven web server'`.
2. Read the newest `[err]` and `[keeper]` lines in `logs\app-<today>.log`. If the keeper "gave up", fix the cause it shows (for example, the database is down or a setting in `.env` is wrong), then start the task.
3. Run `node scripts/health-check.js --report`.

**G. PostgreSQL stopped** (health check: `pg=FAIL`, `db=FAIL`)

1. `Start-Service postgresql-x64-18` (administrator PowerShell).
2. If it does not start, read the newest file in `C:\Program Files\PostgreSQL\18\data\log\` and the Windows System log. Check that C: is not full.
3. Haven reconnects by itself; confirm with the health check.

**H. Database deleted or damaged** (database `property_mgmt` only)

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

**I. Database server or disk lost** (whole data folder)

1. On a working PC, install PostgreSQL 18 and stop its service.
2. For the newest week folder, check every backup: `pg_verifybackup -n <backup>\cluster` (each must pass).
3. Unpack each backup's `cluster\base.tar.gz` into its own folder, then combine them, oldest first: `pg_combinebackup <full> <incr 1> ... <incr n> -o <new data folder>`. Unpack the newest backup's `pg_wal.tar.gz` into `<new data folder>\pg_wal`.
4. Point the service at the new folder (or put it in place of `data\`), give `NetworkService` full control of it, and start the service.
5. Copy `uploads\` from the newest backup, restore the project from Git, `.env` from the owner's safe copy, then start Haven and run the health check.

`scripts/restore-drill.js` carries out steps 2 to 4 automatically on a separate port and checks every table and row. Its passed report is the evidence that this procedure works.

**J. Uploaded files lost**

Every backup copies new and changed files to its `uploads\` folder, checked against their SHA-256 checksums. Copy them back into `uploads\`, newest backup last. Haven checks each file's checksum again when it is downloaded.

**K. A deployment went wrong**

Roll back as in section 6.5: the previous code from Git, and either the rollback script or the dump taken just before the change.

**L. Security incident** (compromised account, ransomware, unauthorized access)

Follow the incident response plan in Document D: contain first (deactivate the account or disconnect the PC), then recover from a backup taken before the incident.

## 11. Monitoring procedure

### 11.1 Online

| Check | How | Expected |
|---|---|---|
| Site and database | `Invoke-RestMethod https://property-management-system-haven-3ce2.vercel.app/api/health` | `status ok`, `db ok`, `instance cloud` |
| Errors | Vercel → Logs, filtered to errors (status 500 and over) | None, or explained |
| Daily job | Vercel → Settings → Cron Jobs: last run; the log line with leases expired and notices created | Ran today |
| Deployment | Vercel → Deployments | The production deployment is "Ready" and is the latest `main` |
| Database storage | Neon console → Monitoring | Well under 0.5 GB |
| Security events | The audit log on the site: `LOGIN_FAILED`, `LOGIN_BLOCKED_LOCKED`, `ACCESS_DENIED` | No unexplained bursts (report one as a possible incident, Document D) |

**Daily routine (online):** check `/api/health`, then read the errors in the function logs. A failed check is handled with procedure A or B in section 10.2.

### 11.2 The owner's PC: the health check

![What runs when](diagrams/operations.svg)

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

### 11.3 The owner's PC: daily routine

1. `node scripts/health-check.js --report`. Every line should be OK.
2. For each WARN or FAIL, act as in this table:

| Result | Action |
|---|---|
| Web server or database FAIL | Recovery procedure F or G (section 10.3) |
| Disk WARN or FAIL | Delete old files from Downloads and temporary folders; check the size of `uploads\` and of `data\log\` |
| Last backup WARN or FAIL | Read the last lines of `backup.log`; run the backup by hand; check that the PC was on at 20:00 and that Google Drive is signed in |
| Certificate WARN | `node scripts/make-cert.js --force`, trust the new CA, restart the task |
| App log WARN | Read the `[err]` lines and restarts in the app log and find the cause |

3. The audit log (Administrator → Audit log) shows failed sign-ins (`LOGIN_FAILED`), lockouts (`LOGIN_BLOCKED_LOCKED`) and denied access (`ACCESS_DENIED`). A burst of these is reported as a possible incident (Document D).

## 12. Software and security updates

### 12.1 Online

| Software | How it is updated | When |
|---|---|---|
| Servers, operating system, firewall | Vercel and Neon | Automatic |
| PostgreSQL on Neon | Minor versions by Neon | Automatic |
| HTTPS certificate | Vercel | Automatic |
| Node.js version | Vercel → Settings → General → Node.js Version; run the full tests on the PC with the same version first | When Vercel's default changes, or every 6 months |
| Haven and its npm packages | `npm audit` and `npm outdated` on the PC, update, run the full tests, then deploy as in section 6.2 | Monthly |

### 12.2 The owner's PC

| Software | How it is updated | When |
|---|---|---|
| Windows 10 | Settings → Windows Update; restart outside working hours and before 20:00 | Monthly, after the second Tuesday (Microsoft's release day); urgent security updates at once |
| Microsoft Defender | Signatures update automatically | Daily (automatic) |
| PostgreSQL 18 | Minor versions (18.x) with the EDB installer: back up, stop Haven, run the installer, start, run the health check and the full tests | Each quarterly release (PostgreSQL publishes minor releases every three months) |
| Node.js | Install the newest LTS version; run the full tests on the test instance before using it for the main instance | Every 6 months, or at once for a security release |
| npm packages | `npm audit` (known vulnerabilities) and `npm outdated`; update on the development copy, run the full tests, deploy as in section 6.4 | Monthly |
| HTTPS certificate | `node scripts/make-cert.js --force` | Before it expires (825 days; the health check warns 30 days ahead) |

**Status on 13 December 2026:** `npm audit` found **0 vulnerabilities**. `npm outdated` lists three small updates (`dotenv` 18.0.7 → 18.0.10, `express-rate-limit` 8.7.1 → 8.7.6, `helmet` 8.3.0 → 8.3.1, with `helmet` 9 as a new major version). They are scheduled through the change procedure, not applied directly to the running server.

## 13. Maintenance calendar

| When | Online (Vercel and Neon) | The owner's PC |
|---|---|---|
| Every day | Check `/api/health`; read the errors in the function logs | Read the health report; act on WARN and FAIL (section 11.3) |
| Every Monday | Check that the daily job ran every day; review the audit log; check Neon storage | Check that `backup.log` has 7 OK lines for the past week; review the audit log for failed sign-ins and denied access; check Windows Update |
| Every Sunday | Take the weekly dump of the online database (section 9.1); delete dumps older than 4 weeks | (automatic full backup at 20:00) |
| Every month | Review who can open the Vercel, Neon and GitHub accounts and that they use two-step sign-in; review the site's user accounts | Run the restore drill (`node scripts/restore-drill.js`); `npm audit` and `npm outdated`; review user accounts; remove PostgreSQL log files older than 3 months |
| Every 3 months | Restore the newest online dump into a scratch database, and check it | Apply the PostgreSQL minor release; check the free space trend in `monitor-*.log` |
| Every 6 months | Check the Node.js version on Vercel; review this document | Node.js LTS update; review this document |
| As needed | Rotate a secret after any leak (section 10.2, procedure E) | Certificate renewal (health check warns 30 days ahead) |

## 14. Evidence

### 14.1 Online (16 December 2026)

Run by Claude from the owner's PC on 16 December 2026 at 01:16 Manila time. These are read-only requests to the public site.

**Health and timing**

```
GET /api/health
{"status":"ok","db":"ok","instance":"cloud"}
HTTP 200 in 0.29 s (second request: 0.32 s)
```

**Security headers on the home page** (the CSP line is shortened)

```
HTTP/1.1 200 OK
Server: Vercel
X-Vercel-Id: sin1::sin1::...                (served from the Singapore region)
Strict-Transport-Security: max-age=31536000; includeSubDomains
Content-Security-Policy: default-src 'self';base-uri 'self';...;frame-ancestors 'self';...
X-Content-Type-Options: nosniff
X-Frame-Options: SAMEORIGIN
```

**Protected and hidden paths**

```
/api/cron/daily without the secret   401
/.env                                404
/backend/server.js                   404
/robots.txt                          200   (the only static file)
```

**Online dump and test restore (16 December 2026)**

The owner took the dump; Claude restored it into a temporary PostgreSQL 18.6 server in a scratch folder (the PC and Neon databases were not touched), checked it, and then deleted the server and all copies.

```
property_mgmt_cloud_2026-12-16.dump   6,521,240 bytes   32 TABLE DATA entries
SHA-256 487aa689357ef13674336b057790361a48ef9f826c5c09c73aa96cb23d0e303d
Dumped from database version 18.7 (Neon), by pg_dump 18.6

pg_restore straight into PostgreSQL 18.6:  stopped, unrecognized parameter "pg_attver"
filtered restore (section 9.1):            296 pg_attver lines and 2 Neon default-rights lines removed, loaded, exit 0, 1.3 s

structure vs a fresh haven_full.sql build: 807 items compared (columns, constraints, triggers,
  functions, indexes, views, pms_app grants); same except 2 definitions in equivalent notation
rows: 513 in 32 tables (users 7, audit_logs 342, the last entry 01:32 on 16 December)
files: photos 2/2, contracts 1/1 match SHA-256 and size
triggers: audit_logs is append-only; deposit records cannot be edited; photo file details cannot be changed
sequences: 27 checked, 0 behind the data
```

**Deployment and copy (15 December 2026,** from `docs/DEVELOPMENT_LOG.md`**):** the Neon database was loaded from `haven_full.sql` without errors and marked `PMS_INSTANCE=cloud`. The PC records were copied with `copy-to-cloud.js`: every table matched, both stored files had the right SHA-256, and no trigger was left off. After the redeploy, the data and photo endpoints answered 401 without sign-in, and sign-in without a CSRF token was refused (403).

### 14.2 The owner's PC (13 December 2026)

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
 -and $_ -notmatch '^ALTER DEFAULT PRIVILEGES FOR ROLE cloud_admin ' }
[IO.File]::WriteAllLines("$PWD\restore.sql", [string[]]$keep)
& "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -d <new empty database> -1 -v ON_ERROR_STOP=1 -f restore.sql
Remove-Item restore-raw.sql, restore.sql
```

The `pms_app` role must already exist, as it does on the PC. The two SQL files contain personal data, so they are deleted at the end. Restoring into a new Neon database should not need the filter, but that has not been tested.

### 9.2 The owner's PC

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
| RPO online (data that may be lost) | Seconds, within Neon's restore window; otherwise at most 1 week (weekly dump) | Not yet measured |
| RTO online, bad deployment | 5 minutes (Instant Rollback) | Not yet measured |
| RTO online, data deleted or damaged | 30 minutes (Neon restore) | Not yet measured |
| RTO online, Vercel or Neon lost | 1 working day (redeploy on another account or on the PC from GitHub and the newest dump) | Not yet measured |
| RPO on the PC (data that may be lost) | At most 24 hours (daily backup) | 0 minutes in the drill |
| RTO on the PC, database deleted or damaged | 15 minutes | 1.2 seconds to restore and verify |
| RTO on the PC, database server lost | 1 hour on this PC; 1 working day on a new PC (including installation) | 31.4 seconds to restore and verify |
| RTO on the PC, web server stopped | 5 minutes | about 2 seconds (keeper restart) |

### 10.2 Online procedures

**A. Site answers 503** (`/api/health` gives 503, or every page fails)

1. Vercel → Logs: read the `PMS NOT STARTED` lines. They name the missing or wrong setting, or say that the database could not be reached.
2. Fix the environment variable, then **Redeploy**. If Neon was only waking up, the next request starts normally.
3. Check `/api/health`.

**B. A deployment went wrong**

1. Vercel → Deployments → the previous production deployment → **Instant Rollback**.
2. If the deployment included a migration, run its rollback file on Neon (section 6.5).
3. Fix the change on the PC, test it again, then deploy again.

**C. Online data deleted or damaged**

1. Find the time just before the damage (the audit log shows who changed what and when).
2. Neon console → Backup & Restore: restore the database to that time. Neon keeps a backup of the state before the restore.
3. If that time is outside the restore window, restore the newest dump into a new, empty Neon database as `neondb_owner` with `pg_restore --exit-on-error`. Then mark it `PMS_INSTANCE=cloud`, set the time zone, set the `pms_app` password, point Vercel's `DB_*` settings at it, and redeploy.
4. Check `/api/health` and sign in.

**D. Vercel or Neon account lost, or the provider is down for a long time**

1. Create a new Neon database, or use the PC's PostgreSQL, and restore the newest dump into it.
2. Deploy from GitHub to a new Vercel project as in section 6.1, with new secrets, but the same `MFA_ENCRYPTION_KEY` (otherwise users must set up two-step sign-in again).
3. As a stop-gap, the PC main instance can serve the site on the local network.

**E. A secret leaked** (for example, a password shown on screen)

| Secret | Action |
|---|---|
| `pms_app` password | `ALTER ROLE pms_app PASSWORD '<new>'` on Neon as the owner, update `DB_PASSWORD`, redeploy |
| `neondb_owner` password | Reset it in the Neon console |
| `SESSION_SECRET` | New value, redeploy; everyone is signed out |
| `CRON_SECRET` | New value, redeploy |
| Gmail app password | Revoke it in the Google account, create a new one, update `EMAIL_APP_PASSWORD`, redeploy |

Record the incident as in Document D.

### 10.3 The owner's PC procedures

**F. Web server down** (health check: `web=FAIL`)

1. `Get-ScheduledTask 'Haven web server'`. If it is not running: `Start-ScheduledTask -TaskName 'Haven web server'`.
2. Read the newest `[err]` and `[keeper]` lines in `logs\app-<today>.log`. If the keeper "gave up", fix the cause it shows (for example, the database is down or a setting in `.env` is wrong), then start the task.
3. Run `node scripts/health-check.js --report`.

**G. PostgreSQL stopped** (health check: `pg=FAIL`, `db=FAIL`)

1. `Start-Service postgresql-x64-18` (administrator PowerShell).
2. If it does not start, read the newest file in `C:\Program Files\PostgreSQL\18\data\log\` and the Windows System log. Check that C: is not full.
3. Haven reconnects by itself; confirm with the health check.

**H. Database deleted or damaged** (database `property_mgmt` only)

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

**I. Database server or disk lost** (whole data folder)

1. On a working PC, install PostgreSQL 18 and stop its service.
2. For the newest week folder, check every backup: `pg_verifybackup -n <backup>\cluster` (each must pass).
3. Unpack each backup's `cluster\base.tar.gz` into its own folder, then combine them, oldest first: `pg_combinebackup <full> <incr 1> ... <incr n> -o <new data folder>`. Unpack the newest backup's `pg_wal.tar.gz` into `<new data folder>\pg_wal`.
4. Point the service at the new folder (or put it in place of `data\`), give `NetworkService` full control of it, and start the service.
5. Copy `uploads\` from the newest backup, restore the project from Git, `.env` from the owner's safe copy, then start Haven and run the health check.

`scripts/restore-drill.js` carries out steps 2 to 4 automatically on a separate port and checks every table and row. Its passed report is the evidence that this procedure works.

**J. Uploaded files lost**

Every backup copies new and changed files to its `uploads\` folder, checked against their SHA-256 checksums. Copy them back into `uploads\`, newest backup last. Haven checks each file's checksum again when it is downloaded.

**K. A deployment went wrong**

Roll back as in section 6.5: the previous code from Git, and either the rollback script or the dump taken just before the change.

**L. Security incident** (compromised account, ransomware, unauthorized access)

Follow the incident response plan in Document D: contain first (deactivate the account or disconnect the PC), then recover from a backup taken before the incident.

## 11. Monitoring procedure

### 11.1 Online

| Check | How | Expected |
|---|---|---|
| Site and database | `Invoke-RestMethod https://property-management-system-haven-3ce2.vercel.app/api/health` | `status ok`, `db ok`, `instance cloud` |
| Errors | Vercel → Logs, filtered to errors (status 500 and over) | None, or explained |
| Daily job | Vercel → Settings → Cron Jobs: last run; the log line with leases expired and notices created | Ran today |
| Deployment | Vercel → Deployments | The production deployment is "Ready" and is the latest `main` |
| Database storage | Neon console → Monitoring | Well under 0.5 GB |
| Security events | The audit log on the site: `LOGIN_FAILED`, `LOGIN_BLOCKED_LOCKED`, `ACCESS_DENIED` | No unexplained bursts (report one as a possible incident, Document D) |

**Daily routine (online):** check `/api/health`, then read the errors in the function logs. A failed check is handled with procedure A or B in section 10.2.

### 11.2 The owner's PC: the health check

![What runs when](diagrams/operations.svg)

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

### 11.3 The owner's PC: daily routine

1. `node scripts/health-check.js --report`. Every line should be OK.
2. For each WARN or FAIL, act as in this table:

| Result | Action |
|---|---|
| Web server or database FAIL | Recovery procedure F or G (section 10.3) |
| Disk WARN or FAIL | Delete old files from Downloads and temporary folders; check the size of `uploads\` and of `data\log\` |
| Last backup WARN or FAIL | Read the last lines of `backup.log`; run the backup by hand; check that the PC was on at 20:00 and that Google Drive is signed in |
| Certificate WARN | `node scripts/make-cert.js --force`, trust the new CA, restart the task |
| App log WARN | Read the `[err]` lines and restarts in the app log and find the cause |

3. The audit log (Administrator → Audit log) shows failed sign-ins (`LOGIN_FAILED`), lockouts (`LOGIN_BLOCKED_LOCKED`) and denied access (`ACCESS_DENIED`). A burst of these is reported as a possible incident (Document D).

## 12. Software and security updates

### 12.1 Online

| Software | How it is updated | When |
|---|---|---|
| Servers, operating system, firewall | Vercel and Neon | Automatic |
| PostgreSQL on Neon | Minor versions by Neon | Automatic |
| HTTPS certificate | Vercel | Automatic |
| Node.js version | Vercel → Settings → General → Node.js Version; run the full tests on the PC with the same version first | When Vercel's default changes, or every 6 months |
| Haven and its npm packages | `npm audit` and `npm outdated` on the PC, update, run the full tests, then deploy as in section 6.2 | Monthly |

### 12.2 The owner's PC

| Software | How it is updated | When |
|---|---|---|
| Windows 10 | Settings → Windows Update; restart outside working hours and before 20:00 | Monthly, after the second Tuesday (Microsoft's release day); urgent security updates at once |
| Microsoft Defender | Signatures update automatically | Daily (automatic) |
| PostgreSQL 18 | Minor versions (18.x) with the EDB installer: back up, stop Haven, run the installer, start, run the health check and the full tests | Each quarterly release (PostgreSQL publishes minor releases every three months) |
| Node.js | Install the newest LTS version; run the full tests on the test instance before using it for the main instance | Every 6 months, or at once for a security release |
| npm packages | `npm audit` (known vulnerabilities) and `npm outdated`; update on the development copy, run the full tests, deploy as in section 6.4 | Monthly |
| HTTPS certificate | `node scripts/make-cert.js --force` | Before it expires (825 days; the health check warns 30 days ahead) |

**Status on 13 December 2026:** `npm audit` found **0 vulnerabilities**. `npm outdated` lists three small updates (`dotenv` 18.0.7 → 18.0.10, `express-rate-limit` 8.7.1 → 8.7.6, `helmet` 8.3.0 → 8.3.1, with `helmet` 9 as a new major version). They are scheduled through the change procedure, not applied directly to the running server.

## 13. Maintenance calendar

| When | Online (Vercel and Neon) | The owner's PC |
|---|---|---|
| Every day | Check `/api/health`; read the errors in the function logs | Read the health report; act on WARN and FAIL (section 11.3) |
| Every Monday | Check that the daily job ran every day; review the audit log; check Neon storage | Check that `backup.log` has 7 OK lines for the past week; review the audit log for failed sign-ins and denied access; check Windows Update |
| Every Sunday | Take the weekly dump of the online database (section 9.1); delete dumps older than 4 weeks | (automatic full backup at 20:00) |
| Every month | Review who can open the Vercel, Neon and GitHub accounts and that they use two-step sign-in; review the site's user accounts | Run the restore drill (`node scripts/restore-drill.js`); `npm audit` and `npm outdated`; review user accounts; remove PostgreSQL log files older than 3 months |
| Every 3 months | Restore the newest online dump into a scratch database, and check it | Apply the PostgreSQL minor release; check the free space trend in `monitor-*.log` |
| Every 6 months | Check the Node.js version on Vercel; review this document | Node.js LTS update; review this document |
| As needed | Rotate a secret after any leak (section 10.2, procedure E) | Certificate renewal (health check warns 30 days ahead) |

## 14. Evidence

### 14.1 Online (16 December 2026)

Run by Claude from the owner's PC on 16 December 2026 at 01:16 Manila time. These are read-only requests to the public site.

**Health and timing**

```
GET /api/health
{"status":"ok","db":"ok","instance":"cloud"}
HTTP 200 in 0.29 s (second request: 0.32 s)
```

**Security headers on the home page** (the CSP line is shortened)

```
HTTP/1.1 200 OK
Server: Vercel
X-Vercel-Id: sin1::sin1::...                (served from the Singapore region)
Strict-Transport-Security: max-age=31536000; includeSubDomains
Content-Security-Policy: default-src 'self';base-uri 'self';...;frame-ancestors 'self';...
X-Content-Type-Options: nosniff
X-Frame-Options: SAMEORIGIN
```

**Protected and hidden paths**

```
/api/cron/daily without the secret   401
/.env                                404
/backend/server.js                   404
/robots.txt                          200   (the only static file)
```

**Deployment and copy (15 December 2026,** from `docs/DEVELOPMENT_LOG.md`**):** the Neon database was loaded from `haven_full.sql` without errors and marked `PMS_INSTANCE=cloud`. The PC records were copied with `copy-to-cloud.js`: every table matched, both stored files had the right SHA-256, and no trigger was left off. After the redeploy, the data and photo endpoints answered 401 without sign-in, and sign-in without a CSRF token was refused (403).

### 14.2 The owner's PC (13 December 2026)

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
