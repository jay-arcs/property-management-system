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
3. **Build the tables.** As `postgres`, run these files against `property_mgmt` in this order:
   1. `database/schema.sql`
   2. `database/roles.sql` (creates the `pms_app` login; change its password first)
   3. `database/migrations/001_*.sql` to `013_*.sql`, in number order

   Example for one file:
   ```
   psql -U postgres -d property_mgmt -v ON_ERROR_STOP=1 --single-transaction -f database/schema.sql
   ```
4. **Settings.** Copy `.env.example` to `.env` and fill in every value: database login, `SESSION_SECRET`, `MFA_ENCRYPTION_KEY` and the Gmail settings. The file explains how to generate each secret. `.env` is never committed to Git.
5. **First accounts.** `node backend/db/create-initial-accounts.js` creates the starting accounts and emails each one a temporary password. Each user then sets a new password and enrolls in two-factor sign-in on their first visit.

## Running
```
npm start
```
Then open http://localhost:3000.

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

## Project layout
| Folder | Contents |
|---|---|
| `backend/` | Express server: `routes/` (API), `services/`, `middleware/`, `validators/`, `config/`, `db/` |
| `frontend/` | Web pages, CSS, JavaScript (`js/pages/` has one file per screen), images and fonts |
| `database/` | `schema.sql`, `roles.sql`, `migrations/` (changes in order), `rollback/` (undo files for migrations 008 to 013), `tools/` |
| `tests/` | Unit tests, smoke tests and the test runner |
| `docs/` | Project documents |

## Folders that are not in Git
`node_modules/`, `.env`, `.env.test`, `uploads/`, `uploads-test/`, `mail-outbox-test/` and `tests/.mfa-secrets.json` are listed in `.gitignore`. They hold settings, secrets or files that users uploaded.
