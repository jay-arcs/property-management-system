# Security Review: Haven (Phase 5, Delivery 1)

Date: 2026-12-10. Reviewer: Claude (code reading only; no application code was changed).
Status update (Delivery 2, 2026-12-10): M-1, M-2 and C-1 are fixed and tested (owner-reported: all smoke tests including the new `smoke-permissions`, and browser checks B1 to B3, passed). Low findings are recorded in `FUTURE_REQUIREMENTS.md` FR-6.
Status update (2026-12-13): password history added (migration 014): a new password may not be one of the user's last 5 (current one included); an administrator reset also records the old password. The password policy (12+ characters, complexity, lockout, history, bcrypt storage) is now complete.
Status update (Final T3, 2026-12-12): temporary passwords are emailed to the user and are no longer shown to the Administrator or returned by the API; the account change is kept only if the email was sent.
Status update (Delivery 4, 2026-12-11): `MFA_REQUIRED=true`; all seven roles sign in with password and code; `run-all --mfa` all 17 tests passed (owner-reported). Tests use real codes; there is no MFA bypass.
Scope: the code at commit `8389a3f`: every file in `backend/` (server, middleware, 12 route files, services, validators), `database/roles.sql`, `.gitignore`, the configuration names in `.env` (values not read, except lengths and non-secret flags), and the HTML/JS rendering rules of the front end.

Severity:
- **High:** can be exploited without much effort and exposes or changes data that the role must never reach.
- **Medium:** a real weakness, but it needs a signed-in user or a specific setting.
- **Low:** hardening or defence in depth. Low findings are recorded in `FUTURE_REQUIREMENTS.md`, not fixed in Phase 5 (owner decision).

## 1. Summary

| ID | Severity | Finding | Fix in Phase 5? |
|---|---|---|---|
| M-1 | Medium | A manager or leasing officer can draft a lease for **any** tenant in the system by sending a tenant id directly | Fixed (Delivery 2) |
| M-2 | Medium | The "change your temporary password first" rule is checked only in the browser (server setting is off) | Fixed (Delivery 2) |
| L-1 | Low | Changing your own password does not sign out your other sessions | Record |
| L-2 | Low | Login rate limit is raised to 200 in `.env` (for the tests) | Record (config) |
| L-3 | Low | "Account locked" (423) and the registration "already exists" message reveal that an email has an account | Record |
| L-4 | Low | Lease and amendment answers give tenants internal staff ids and the amendment reason | Record |
| L-5 | Low | Voiding a bill checks for payments outside a transaction (very small race) | Record |
| L-6 | Low | Every anonymous visit to the sign-in page stores a session row | Record |
| L-7 | Low | Audit writes are best-effort: a failed write is only printed to the console | Record |
| L-8 | Low | The same accountant can record and reverse a payment (no second person) | Record |
| C-1 | Cleanup | `/api/admin/ping`, `backend/server.old.js`, unreachable complaints block in `operations.js` | Removed (Delivery 2) |
| D-1 | Deployment | No HTTPS; cookie `secure` only when `NODE_ENV=production` | Fixed 2026-12-13: local HTTPS, main instance refuses to start without it, cookie `Secure` whenever HTTPS is on |

No High findings. No SQL injection, cross-site scripting, path traversal or CSRF gap was found.

## 2. Medium findings (fix proposed; waiting for approval)

### M-1. Lease drafting accepts a tenant from another property
- **Where:** `backend/routes/leasing.js`, `POST /api/leases` (lines 567-611), the branch without `application_id`.
- **What happens:** the unit is checked (`loadVisibleUnit`: only units on the staff member's properties), but the tenant is only checked to exist: `SELECT 1 FROM tenants WHERE tenant_id = $1`. The screen offers only tenants from `/api/tenants` (scoped to the staff member's properties), but a direct API call can send any `tenant_id`.
- **Impact:**
  - Cross-property ID tampering: a manager or leasing officer of property A can attach a tenant of property B to one of their own units.
  - The new draft lease then shows that tenant's full name in the staff member's lease list, so tenant names of other properties can be discovered one id at a time.
  - The tenant sees a lease they never applied for.
  - Draft leases cannot be cancelled yet (planned P5), so the unit stays held.
- **Fix as built (Delivery 2, stricter than first proposed, owner decision):** when no application is given, the tenant must already have an application or a lease (any status) on a unit of the **same property** as the target unit (`tenantAtProperty` in `leasing.js`). A record on another property of the same staff member is not enough. Unknown and unrelated tenant ids get the same 404 ("Tenant not found. The tenant must already have an application or a lease at this property.") and an `ACCESS_DENIED` audit row with the tenant, unit and property. Drafting from an approved application is unchanged.
- **Test:** `smoke-permissions`: a manager assigned to two test properties and a leasing officer assigned to one try tenants from the other property and an unknown id (404, no lease created, audit rows present); a tenant with an application at the same property is accepted.

### M-2. Temporary passwords are not enforced by the server
- **Where:** `backend/middleware/passwordChange.js` runs only when `ENFORCE_PASSWORD_CHANGE === 'true'`; the current `.env` has `false`. The browser (`app.js`) sends the user to Account until they change the password, but the API itself answers every request.
- **Impact:**
  - The Administrator sees each temporary password (Create user, Reset password, Registration approval).
  - With enforcement off, anyone who knows that temporary password can use the tenant's or staff member's account fully through direct API calls, without ever choosing a new password. This weakens the Administrator's separation of duties.
  - When MFA is required (Delivery 4), the user must set up MFA first, which reduces but does not remove this.
- **Fix as built (Delivery 2):**
  1. You set `ENFORCE_PASSWORD_CHANGE=true` in `.env`, and I set it in `.env.example`.
  2. The middleware treats a missing value as "on" (only `false` turns it off), the same pattern as `MFA_REQUIRED`.
  3. Tests that create users and then sign in with the temporary password change it first (I update those tests).
- **Already prepared:** the Account page already handles this mode (no MFA calls while the temporary password is in use), and `smoke-mfa` already has a check for it that is skipped today.
- **Check before turning it on:** demo accounts that still have `must_change_password = true` would be limited to the Account page until their password is changed (query in section 6).

## 3. Low findings (recorded in FUTURE_REQUIREMENTS.md FR-6)

- **L-1. Other sessions survive a password change.** `routes/auth.js` `POST /change-password` updates the hash but does not remove the user's other rows in `session`. The administrator actions (reset password, deactivate, role change, MFA reset) already do this. Suggested fix: delete the user's other sessions after a successful change.
- **L-2. Login rate limit raised.** `.env` has `LOGIN_RATE_MAX=200` (needed only while running all smoke tests). The default in code is 20. Per-account lockout after 5 wrong passwords still applies. Suggested: set it back to 20 for the demo and for any deployment; raise it only in the test window.
- **L-3. Account existence can be learned.**
  - `POST /api/auth/login` answers 423 "Account temporarily locked" for a locked existing account (unknown emails get 401).
  - `POST /api/registrations` answers 409 "An account or an open registration already exists for that email."
  - Both are rate-limited.
  - Also, 5 wrong passwords lock any account for 15 minutes, so a stranger can lock an account on purpose.
  - Suggested: a generic message for the locked case; accept the registration trade-off (it helps real users), or say it more generally.
- **L-4. Internal fields in tenant answers.**
  - `GET /api/leases/:id` returns `prepared_by` and `approved_by` (user ids).
  - `GET /api/leases/:id/amendments` returns `requested_by`, `approved_by` and the amendment `reason` to tenants.
  - The screens do not show the ids.
  - Suggested: remove staff ids from tenant answers, and decide whether tenants should see amendment reasons.
- **L-5. Void race.** `routes/finance.js` `voidHandler` checks "no payments on this bill" and then voids, in two separate statements. A payment recorded at exactly the same moment could be allocated to a bill that is voided a moment later. Suggested: lock the bill row in one transaction (the same pattern as other routes).
- **L-6. Session rows for anonymous visitors.**
  - `GET /api/auth/csrf` stores a CSRF token in the session, so each new visitor to the sign-in page creates a `session` row.
  - Rows expire with the session time, but many requests could grow the table.
  - Suggested: a rate limit on that endpoint, or tokens that need no stored session.
- **L-7. Audit is best-effort.** `services/audit.js` catches a failed insert and only prints it, so an action can succeed without an audit row (for example while the database is briefly unavailable). Suggested: write the audit row inside the same transaction for financial and account actions.
- **L-8. No second person for payment reversal.** One accountant can record a payment and later reverse it (reason required and audited). Lease approval already needs a different person; payments do not. Suggested: business decision (for example, reversals by another accountant).

## 4. Cleanup (removed in Delivery 2; checked as unused first)

| Item | Check done | Proposed |
|---|---|---|
| `GET /api/admin/ping` in `backend/server.js` (lines 58-59) | Not called by the front end or any test; only mentioned in the docs. Administrator-only, returns `{ok:true}` | Remove the route and its comment |
| `backend/server.old.js` | Not required or started anywhere (`package.json` starts `backend/server.js`); an old 19-line server without security settings | Delete the file (you remove it from Git with your commit) |
| Complaints block in `backend/routes/operations.js` (lines 399-544) | `routes/complaints.js` is mounted first and answers all 7 of the same paths, so the old handlers are never reached; the block's helpers are not used by maintenance or inspections | Remove the block; keep the `LEASING` constant only if still used |

After removal, the regular smoke tests (`smoke-complaints`, `smoke-ops`, `smoke-admin`) must still pass.

## 5. What was checked and found sound

- **Sessions:**
  - new session id at sign-in and at MFA completion (`regenerate`);
  - cookie `httpOnly`, `sameSite=lax`, 30-minute rolling timeout;
  - logout destroys the session;
  - administrator actions end the target's sessions.
- **CSRF:** every non-GET `/api/` request needs the session's token (constant-time comparison).
- **Passwords:** bcrypt cost 12; policy of 12+ characters with upper, lower, number and symbol; a dummy hash for unknown emails (equal timing); lockout after 5 failures; temporary passwords from `crypto.randomInt` (`services/tempPassword.js`), sent only by email (`services/mailer.js`), never returned by the API.
- **MFA:**
  - secrets are encrypted with a per-user AAD;
  - each code can be used only once (`lastStep`, plus a database check for parallel use);
  - lockout, 5-minute pending window, separate rate limit;
  - recovery codes are hashed, checked in constant time and used once;
  - MFA reset needs password and code, is never allowed on your own account, and never together with a password reset by the same administrator;
  - the user is notified.
- **Authorization:**
  - every route has `requireRole` or `requireAuth`;
  - every record route loads the record through a visibility rule (`propertyFilter`, `leaseVisibility`, tenant = own records, maintenance staff = assigned jobs);
  - records out of scope answer 404 (no existence leak);
  - status changes lock the row and check again.
- **Administrator separation:** no admin route reads tenant, lease or financial data; Property access returns names only.
- **SQL:** all user values are bound parameters. Dynamic parts (column lists, `$n` numbers, the visibility SQL) are built only from code constants. No `req.*` value is placed into SQL text.
- **Front end:** no `innerHTML`; `h()` sets text only; no inline scripts or `on…=` handlers in the HTML. Helmet's default Content Security Policy, `X-Content-Type-Options`, frame and referrer headers are on.
- **Uploads:**
  - limits of 10 MB and 1 file;
  - the file type comes from its first bytes (PDF, PNG, JPEG only), not its name;
  - random stored names outside the public folder; SHA-256 checked on download;
  - downloads are attachments with `nosniff` and `no-store`, and the path stays inside the upload folder.
- **CSV export:** cells starting with `= + - @` are escaped (formula injection).
- **Errors:** database errors are mapped to safe messages; no stack traces are sent; trigger messages are our own text.
- **Registration:** the status lookup needs both the reference number (8 random characters from a 31-character alphabet) and the email; submit and status are rate-limited; minimum age is checked by the database clock.
- **Secrets in Git:** `.env`, `uploads/`, `backups/` and `tests/.mfa-secrets.json` are ignored; no key, dump or secret file is tracked. `.env` has a 96-character session secret and a 32-byte MFA key.
- **Database role:** `database/roles.sql` gives `pms_app` no DELETE except on `session` and `notice_recipients`, and no UPDATE on `audit_logs` or `roles`.

## 6. Checks only the owner can run (credentials or network)
1. **Dependencies:** `npm audit --omit=dev` in the project folder (sends the dependency list to the npm registry). Paste the summary.
2. **Live database privileges** (as `pms_app` or `postgres`), to confirm the live grants match `roles.sql`:
   `SELECT table_name, string_agg(privilege_type, ', ' ORDER BY privilege_type) FROM information_schema.role_table_grants WHERE grantee = 'pms_app' GROUP BY table_name ORDER BY table_name;`
3. **Before M-2 is turned on:** which active accounts still use a temporary password:
   `SELECT u.email, r.name AS role, u.mfa_enabled FROM users u JOIN roles r ON r.role_id = u.role_id WHERE u.is_active AND u.must_change_password ORDER BY r.name, u.email;`
4. **listen_addresses** (only after confirming the app and PostgreSQL run on the same machine): `SHOW listen_addresses;` and `SHOW hba_file;`.

## 7. Deployment notes (D-1, required before any public use)
- Serve only over HTTPS (reverse proxy or hosting platform), with `NODE_ENV=production` so the session cookie gets `secure` and `trust proxy` is set.
- Set `MFA_REQUIRED=true` and `ENFORCE_PASSWORD_CHANGE=true`, keep `LOGIN_RATE_MAX` at about 20, and keep `MFA_RATE_MAX` at 30.
- PostgreSQL listens on `localhost` only (or a private network), with `pg_hba.conf` limited to the app host.
- Keep `.env`, the MFA encryption key, and backups out of Git and stored separately.
- Email setup links instead of temporary passwords (`FUTURE_REQUIREMENTS.md` FR-1, FR-2).
