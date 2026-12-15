# Haven online copy on Vercel

The online copy is a third instance, **cloud**, next to main and test. It runs the same code, but its settings, database and secrets are its own. Nothing from `.env`, `certs/` or `uploads/` is used or uploaded.

| | Main / test (this PC) | Cloud (Vercel) |
|---|---|---|
| How it runs | `npm start`, one long-running server | `api/index.js`, short-lived serverless functions (`vercel.json` sends every request there) |
| Settings | `.env` / `.env.test` | Vercel environment variables, with `PMS_INSTANCE=cloud` |
| HTTPS | local certificate in `certs/` | provided by Vercel |
| Database | local PostgreSQL 18 | hosted PostgreSQL (Neon), over SSL (`DB_SSL=true`), comment `PMS_INSTANCE=cloud` |
| Photos and contracts | files in `uploads/` | in the database, column `file_data` (migration 017, `FILE_STORAGE=database`) |
| Upload size | photos 5 MB, contracts 10 MB | **4 MB** for both (Vercel refuses request bodies over 4.5 MB) |
| Lease expiry and reminders | every hour | once a day at 00:05 Manila time (Vercel Cron calls `/api/cron/daily`), which also deletes expired sessions |
| Logs | `logs/` | Vercel → project → Logs |
| Backups | `scripts/backup.js` | Neon's own restore history (`scripts/backup.js` covers only this PC) |

The start-up guard still runs: if a setting is wrong or the database is not marked `PMS_INSTANCE=cloud`, every request gets 503 and the reason appears in the Vercel logs.

## 1. Database (Neon)

1. In Vercel: **Storage → Create → Neon (Postgres)**, free plan, region **Singapore (ap-southeast-1)**. The app runs in Vercel's Singapore region (`sin1`, set in `vercel.json`), so the two are close.
2. In the Neon console: **Databases → New database**, name `property_mgmt`, owner `neondb_owner`.
3. Copy the **direct** connection string of the owner (Connection details, "Pooled connection" switched **off**, database `property_mgmt`). In PowerShell on this PC, from the project folder:
   ```
   & "C:\Program Files\PostgreSQL\18\bin\psql.exe" "<owner connection string>" -v ON_ERROR_STOP=1 --single-transaction -f database/haven_full.sql
   ```
4. Still as the owner, in psql (`psql "<owner connection string>"`):
   ```sql
   ALTER ROLE pms_app PASSWORD '<new long random password>';
   COMMENT ON DATABASE property_mgmt IS 'PMS_INSTANCE=cloud';
   ALTER DATABASE property_mgmt SET timezone TO 'Asia/Manila';
   ```
   The time zone matters: lease expiry, due dates and "today" are worked out by the database.

The app connects as `pms_app` (the same limited rights as on this PC), never as the owner.

## 2. Settings (Vercel → project → Settings → Environment Variables, Production)

Make **new** secrets for the cloud instance; do not copy them from `.env`. Generate each one with:
`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` (for `MFA_ENCRYPTION_KEY`: `randomBytes(32).toString('base64')`).

| Name | Value |
|---|---|
| `PMS_INSTANCE` | `cloud` |
| `NODE_ENV` | `production` |
| `DB_HOST` | the **pooled** host from Neon (it contains `-pooler`) |
| `DB_PORT` | `5432` |
| `DB_NAME` | `property_mgmt` |
| `DB_USER` | `pms_app` |
| `DB_PASSWORD` | the password set in step 1.4 |
| `DB_SSL` | `true` |
| `FILE_STORAGE` | `database` |
| `SESSION_SECRET` | new random value (at least 32 characters) |
| `SESSION_COOKIE` | `haven.sid` |
| `SESSION_MINUTES` | `30` |
| `CRON_SECRET` | new random value (at least 32 characters); Vercel sends it to `/api/cron/daily` |
| `APP_URL` | the site address, for example `https://haven-xxxx.vercel.app` (shown in emails) |
| `MFA_ENCRYPTION_KEY` | new random 32-byte key (base64) |
| `MFA_ISSUER` | `Haven` |
| `MFA_REQUIRED` | `true` |
| `ENFORCE_PASSWORD_CHANGE` | `true` |
| `LOGIN_RATE_MAX` / `MFA_RATE_MAX` | `20` / `30` |
| `EMAIL_USER` / `EMAIL_APP_PASSWORD` / `EMAIL_FROM_NAME` | the Gmail sender, as in `.env` |
| `NODEJS_HELPERS` | `0` (Vercel must not read the request body before Express does) |

The Neon integration also adds `DATABASE_URL`, `PGHOST` and similar variables. Haven does not use them.

## 3. Deploy

1. Push the code to GitHub.
2. Vercel → **Add New → Project** → import `property-management-system`. Framework preset: **Other**. Leave the build settings empty (`vercel.json` has everything). Deploy.
3. Production deploys come from the `main` branch. Preview deployments of other branches have no settings and answer 503. That is expected.
4. Open `https://<site>/api/health`. It should answer `{"status":"ok","db":"ok","instance":"cloud"}`. If you get 503, open Logs and read the `PMS NOT STARTED` lines.

## 4. First accounts

Run the usual script from this PC against the cloud database. In a new PowerShell window, set the same values as in step 2 (only for that window), then run it:
```
$env:PMS_INSTANCE='cloud'; $env:NODE_ENV='production'; $env:DB_HOST='<pooled host>'; $env:DB_NAME='property_mgmt'
$env:DB_USER='pms_app'; $env:DB_PASSWORD='<pms_app password>'; $env:DB_SSL='true'; $env:FILE_STORAGE='database'
$env:SESSION_SECRET='<same as Vercel>'; $env:SESSION_COOKIE='haven.sid'; $env:CRON_SECRET='<same as Vercel>'; $env:APP_URL='https://<site>'
$env:EMAIL_USER='<gmail>'; $env:EMAIL_APP_PASSWORD='<app password>'
node backend/db/create-initial-accounts.js
```
Close the window afterwards. Each person gets an email with a temporary password and the cloud address, then sets a new password and enrolls in two-factor sign-in.

## 4b. Or: copy the records from this PC (instead of section 4)

The professor uses the online address, so the cloud database can get the same records as the main instance:
users with their passwords and authenticator setup, properties, leases, bills, payments, deposits, history, and
photos and contracts (loaded into the database from `uploads/`, each checked by SHA-256). Sessions are not copied.

1. Back up the main database first, as usual (`G:\My Drive\PMS-Backups`). The script only reads it, but keep the habit.
2. In a new PowerShell window in the project folder, give the Neon **owner** connection string (database `property_mgmt`, **pooling off**):
   ```
   $env:NEON_OWNER_URL = '<Neon owner connection string>'
   node scripts/copy-to-cloud.js
   ```
   This is a check only. It compares the two databases (marks, tables, columns), checks every file and lists the rows. Nothing is changed.
3. If the check shows no problem, copy:
   ```
   node scripts/copy-to-cloud.js --copy
   ```
   Every row of the cloud database is replaced in one transaction. On any error, nothing in the cloud changes. The script refuses if the cloud database already has users, so work done online cannot be wiped by accident (`--copy --overwrite` forces it).
4. In Vercel, set **`MFA_ENCRYPTION_KEY`** to the value in `.env`, then **Redeploy**. The copied authenticator secrets were encrypted with that key; with a different key, no copied user can finish signing in.
5. Close the PowerShell window (it holds the owner password).

After the copy the two databases are separate again: changes made online do not appear on this PC, and the other way round. Running the copy again later replaces the online records (with `--overwrite`).

## 5. Check the daily job

Vercel → project → Settings → **Cron Jobs** → `/api/cron/daily` → **Run**. The log shows the leases expired and notices created. Without the secret, the address answers 401.

## Known limits of the online copy

- **Uploads of at most 4 MB.** The upload forms still say 5 MB and 10 MB, because those are the local limits. On the cloud, a larger file gets "too large" with the real limit.
- **Rate limits are per function copy.** Vercel may run several copies at once, so the sign-in and MFA limits are looser than on one server. Account lockout (in the database) still applies in full.
- **First request after a quiet period is slow** (a few seconds): Neon's free database sleeps after 5 minutes and wakes on the first query. If that first start fails, the next request tries again.
- **Database size:** Neon's free plan holds 0.5 GB, and photos and contracts count towards it.
- **Free (Hobby) plan cron runs once a day**, and Vercel may start it at any time within that hour.
