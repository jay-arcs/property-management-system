# Haven: Property Rental and Management System

Haven is a web application for running rental properties. Staff manage properties, units, tenants, leases, billing, maintenance, inspections, complaints and notices. Tenants use the same site to see their own lease, bills and notices, and to send requests.

Built with HTML, CSS and vanilla JavaScript (front end), Node.js with Express (back end) and PostgreSQL (database). No front-end framework.

## Main features
- **7 roles** with separate permissions: Administrator, Property Owner, Property Manager, Leasing Officer, Accountant, Maintenance Staff, Tenant.
- **Properties and units:** photos, archive and restore, property access per manager.
- **Tenants and leasing:** online registration, applications, lease drafting and approval, return for changes, renewal, amendments, contracts (PDF upload), termination.
- **Billing:** rent and utility bills, payments, reversals, reports.
- **Operations:** maintenance requests, inspections, complaints, notices to all or one tenant.
- **Security:** passwords hashed with bcrypt, two-factor sign-in (authenticator app) for every account, recovery codes, account lockout, rate limits, CSRF protection, security headers, audit log of important actions.

## Requirements
- Node.js 20 or newer (developed on Node.js 24)
- PostgreSQL 18 (16 or newer should work)
- A Gmail account with an App Password, used only to email temporary passwords to new users

## Setup
1. **Install the packages**
   ```
   npm install
   ```
2. **Create the database** (as the `postgres` user, in psql):
   ```sql
   CREATE DATABASE property_mgmt;
   COMMENT ON DATABASE property_mgmt IS 'PMS_INSTANCE=main';
   ```
   The server refuses to start unless this comment is present.
3. **Build the tables.** As `postgres`, run the combined file once on the new, empty database:
   ```
   psql -U postgres -d property_mgmt -v ON_ERROR_STOP=1 --single-transaction -f database/haven_full.sql
   ```
   It creates every table, rule and the `pms_app` login, in one transaction, and refuses to run on a database that already has tables. If `pms_app` is new, give it a password in psql with `\password pms_app` and put the same password in `.env`.

   `haven_full.sql` is generated from `database/schema.sql`, `database/roles.sql` and `database/migrations/001` to `014` (in that order) by `node database/tools/build-full-sql.js`. Running those files one by one in the same order gives the same result.
4. **Settings.** Copy `.env.example` to `.env` and fill in every value: database login, `SESSION_SECRET`, `MFA_ENCRYPTION_KEY` and the Gmail settings. The file explains how to generate each secret. `.env` is never committed to Git.
5. **HTTPS certificate.** The main instance only runs over HTTPS. Make a local certificate once:
   ```
   node scripts/make-cert.js
   ```
   It writes `certs/localhost.pem`, `certs/localhost-key.pem` and `certs/haven-local-ca.pem` (never committed). A small local certificate authority, limited to `localhost` and `127.0.0.1`, signs the certificate; its private key is deleted straight away. `.env` points to the files with `HTTPS_CERT` and `HTTPS_KEY`.

   To get the padlock instead of a browser warning, trust the local CA for your Windows user (Chrome and Edge use this store):
   ```
   Import-Certificate -FilePath certs\haven-local-ca.pem -CertStoreLocation Cert:\CurrentUser\Root
   ```
   The certificate is valid for 825 days. To replace it, run `node scripts/make-cert.js --force` and trust the new CA.
6. **First accounts.** `node backend/db/create-initial-accounts.js` creates the starting accounts and emails each one a temporary password. Each user then sets a new password and enrolls in two-factor sign-in on their first visit.

## Running
```
npm start
```
Then open https://localhost:3000. Plain `http://` does not work: the server speaks HTTPS only. Session cookies are marked `Secure`, so the browser sends them only over HTTPS. HSTS is sent only with `NODE_ENV=production` (on localhost it would affect every other local site).

## Online copy (Vercel)
An online copy can run on Vercel with a hosted PostgreSQL database, as a separate **cloud** instance with its own settings and secrets. See [docs/3-sysadmin/DEPLOY_VERCEL.md](docs/3-sysadmin/DEPLOY_VERCEL.md).

## Tests
The automated tests run against a separate test copy of the system, never against the real database:
- database `property_mgmt_test`, with the comment `PMS_INSTANCE=test`
- settings file `.env.test` (see `.env.test.example`)
- uploads folder `uploads-test/`
- emails written to `mail-outbox-test/` instead of being sent

Start the test server (port 3100), with the rate limits raised for the test run:
```
$env:MFA_RATE_MAX="500"; $env:LOGIN_RATE_MAX="500"; $env:REG_SUBMIT_MAX="100"; $env:REG_STATUS_MAX="100"; npm run start:test
```
Then, in a second window, run the tests:
```
node tests/run-all.js <test password> --mfa
```
Use `--only name1,name2` to run some tests only. The runner stops if the server it reaches is not the test instance.

The test instance uses plain HTTP unless HTTPS is turned on for it. To run the tests over HTTPS, start the test server with the certificate and point the tests at it:
```
$env:HTTPS_CERT="./certs/localhost.pem"; $env:HTTPS_KEY="./certs/localhost-key.pem"; npm run start:test     (plus the raised limits above)
$env:BASE="https://localhost:3100"; $env:NODE_EXTRA_CA_CERTS="$PWD\certs\haven-local-ca.pem"; node tests/run-all.js <test password> --mfa
```

## Backup and restore
Backups follow a weekly full plus daily incremental cycle and are written to `G:\My Drive\PMS-Backups\scheduled` (`BACKUP_DIR` in `.env`), which Google Drive also keeps off this PC.

| | Weekly full (Sunday 20:00) | Daily incremental (Monday to Saturday 20:00) |
|---|---|---|
| Database server | `pg_basebackup`, whole server, compressed | `pg_basebackup --incremental`: only blocks changed since the previous backup |
| `property_mgmt` alone | `pg_dump` file (restores on any PostgreSQL server) | (only with `--dump`) |
| Uploaded files | all of `uploads/` | only new or changed files |

Each backup is checked straight away (`pg_verifybackup`, SHA-256 of every file in `manifest.json`) and logged in `scheduled\backup.log`. The last 4 weeks are kept; older week folders made by the script are deleted automatically. `.env` and `MFA_ENCRYPTION_KEY` are not in these backups: keep a separate copy of the key, because without it no one can sign in with MFA after a restore.

**One-time setup** (as `postgres`): `psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f database/tools/backup_setup.sql` creates the `pms_backup` login (backup rights only) and turns on `summarize_wal`. Set its password with `\password pms_backup` and save it in `%APPDATA%\postgresql\pgpass.conf` as `localhost:5432:*:pms_backup:<password>`, so scheduled runs need no prompt.

**Run by hand:** `node scripts/backup.js full` or `node scripts/backup.js incremental`. An incremental without a full backup from the last 7 days becomes a full one.

**Restore drill:** stop `npm start`, then `node scripts/restore-drill.js`. It takes a fresh backup, simulates a lost server (restores everything onto an empty folder, `C:\PMS-Drill`, and starts a second PostgreSQL server on port 5433), verifies every table and upload against the live data, simulates a deleted database (drops `property_mgmt` on the drill server and restores it from the dump), verifies again, then removes the drill server and folder. It writes a report to `docs/testing/restore-drill-<time>.md` with the measured RTO and RPO. The live server and databases are only read.

**Real restore** (after an actual failure): the same steps as the drill, onto the real data folder or a new server: `pg_combinebackup` of the newest week's full and incremental backups (or `pg_restore` of a `property_mgmt.dump` into an empty database), then copy the uploads back (full copy first, then each incremental in order) and put back `.env` with the original `MFA_ENCRYPTION_KEY`.

## Project layout
| Folder | Contents |
|---|---|
| `backend/` | Express server: `routes/` (API), `services/`, `middleware/`, `validators/`, `config/`, `db/` |
| `frontend/` | Web pages, CSS, JavaScript (`js/pages/` has one file per screen), images and fonts |
| `database/` | `haven_full.sql` (the whole database in one file), `schema.sql`, `roles.sql`, `migrations/` (changes in order), `rollback/` (undo files for migrations 008 to 014), `tools/` |
| `tests/` | Unit tests, smoke tests and the test runner |
| `scripts/` | `make-cert.js` (local HTTPS certificate), `backup.js`, `restore-drill.js` and `backup-common.js` (backups and the restore drill) |
| `docs/` | Project documents |

## Folders that are not in Git
`node_modules/`, `.env`, `.env.test`, `uploads/`, `uploads-test/`, `mail-outbox-test/`, `certs/` and `tests/.mfa-secrets.json` are listed in `.gitignore`. They hold settings, secrets or files that users uploaded.
