# Future Requirements (not implemented yet)

Status: **planned, postponed by the project owner**. Nothing in this file exists in the application today. The current system keeps its existing authentication and the temporary-password mechanism.

**Owner decision, 2026-12-13:** FR-1 to FR-3, the FR-5 items that are still open, FR-6 and plan P6b (floors on units, owner-created properties) are **dropped** for this project. L-2 was done by the owner (`LOGIN_RATE_MAX` back to 20). HTTPS is **kept** because the final project rules require it: local HTTPS was added on 2026-12-13 (see DEVELOPMENT_LOG).

## FR-1. Email notifications for tenant registration (dropped 2026-12-13)

Planned workflow:
1. Applicant submits a registration. The applicant receives an email with the registration reference number.
2. Administrator reviews the registration.
3. On approval, the applicant receives an email that the registration was approved, with a secure link to set a password.
4. On rejection or a correction request, the applicant receives an email with the administrator's message.

Rules:
- Emails never contain a password.
- Emails contain the minimum needed: reference number, status, and (for approval) the setup link.
- Sending must not block or fail the approval: if an email cannot be sent, the registration still completes and the failure is logged, with a "resend" action for the administrator.

## FR-2. One-time password setup link (replaces the temporary password) (dropped 2026-12-13)

Recommended design:
1. On approval, create the account with a random unusable password hash and `must_change_password = TRUE`.
2. Generate a random token (at least 32 bytes from `crypto.randomBytes`). Store only its SHA-256 hash in a new table (for example `account_setup_tokens`: `token_hash`, `user_id`, `purpose`, `expires_at`, `used_at`, `created_at`). The readable token exists only in the email.
3. The link opens a "Set your password" page. The token is sent in a POST body, not kept in the address bar or in logs.
4. The server accepts the token once, only before it expires (suggested 48 hours), applies the password policy (12+ characters, upper, lower, number, symbol), stores the bcrypt hash, marks the token used, ends other sessions and writes an audit event.
5. Rate-limit the endpoint, return the same generic error for unknown, used and expired tokens, and send `Referrer-Policy: no-referrer` and `Cache-Control: no-store`.
6. A new link invalidates earlier unused links (administrator "Resend setup link", and a public "My link expired" request for approved registrations).
7. The existing MFA rules stay unchanged: enrolment happens at first sign-in when `MFA_REQUIRED=true`.

The same mechanism can later serve password reset for existing users, replacing the "administrator reads a temporary password to the user" step.

## FR-3. Sending email (dropped 2026-12-13)

Options, in order of recommendation for a real deployment:
1. A transactional email service or the organization's mail server over SMTP (SPF/DKIM configured on the sending domain).
2. A dedicated Gmail account with an **App Password** (needs 2-step verification) or Google OAuth2, via a Node mail library. Suitable for a demonstration only, because of Gmail sending limits and credential handling.

Requirements for any option:
- Credentials only in `.env` (never in Git), listed in `.env.example` with placeholders.
- An outbox table (`email_outbox`: recipient, template, status, attempts, last_error, timestamps) so failed messages can be retried and audited.
- Plain-text and simple HTML templates; no tracking.
- Audit events: email queued, sent, failed.
- Risk register entries: email account compromise, link interception, phishing look-alikes.

## FR-4. Not planned now
- Migrating the existing demo accounts to Gmail addresses.
- Email address verification before a registration is accepted (the administrator review currently serves as the check).

## FR-5. Found during Phase 4 (2026-12-10)
Items marked done were built; every other FR-5 item was dropped on 2026-12-13.
Phase 4 was front-end polish only, so these were recorded, not built. Each needs a plan approved first.

### Gaps found in testing
- **Complaint assignment notification:** done 2026-12-13. The assignee gets "Complaint assigned to you"; on a reassignment the previous assignee gets "Complaint reassigned"; nobody is told about their own action; the tenant gets no notice.
- **Complaints on dashboards:** the Leasing Officer dashboard has no complaint counts, so "complaints assigned to you" never appears under "Needs your attention" (`backend/routes/dashboard.js`). The Property Manager dashboard counts all open complaints, not only those assigned to the manager.
- **Advance payments (tenant credit):** a payment must be fully applied to existing unpaid bills (server rule and database trigger), so money beyond the open bills cannot be recorded. Needs backend and database changes.

### Missing filters (the API already supports them; the list page has no control)
Done 2026-12-13: Leases by property (not for tenants), Maintenance by unit (Property Manager only; Maintenance Staff cannot read the unit list), Billing by lease on all three tabs (tenants only when they have two or more leases).

### Filters that need backend work first
- Available units: no search or filters (property or city, unit type, rent range).
- Inspections: search, property and date range (only status today).
- Complaints: category and "assigned to me".
- Applications: property.
- Leases: search by tenant name or unit.

### Other
- **Registration without a handed-over temporary password** (owner suggestion): instead of showing the temporary password on the status page, the recommended version is that the registrant chooses their own password when registering (stored only as a hash), and approval only activates the account. Needs backend, database and register-page changes, and a decision on separation of duties and identity checks. FR-1 and FR-2 (email with a setup link) are the other way to solve this.
- **Reports:** the Overdue bills section lists every overdue bill whatever the period (the screen says so). A period filter needs backend work.
- **Pager text** "Page x of y (n results)" repeats part of the new results line. It can be shortened once every list shows the results line.

## FR-6. Low security findings (Phase 5 security review, 2026-12-10) (dropped 2026-12-13, except L-2: done)
Recorded, not fixed (owner decision: only High and Medium findings are fixed in Phase 5). Details, files and suggested fixes: `SECURITY_REVIEW.md` section 3.
- **L-1:** changing your own password does not sign out your other sessions.
- **L-2:** `LOGIN_RATE_MAX` is raised to 200 in `.env` for the tests; set it back to about 20 for the demo and any deployment.
- **L-3:** the "account locked" answer and the registration "already exists" answer show that an email has an account; 5 wrong passwords lock any account for 15 minutes.
- **L-4:** lease and amendment answers give tenants staff user ids and the amendment reason.
- **L-5:** voiding a bill checks for payments outside a transaction (very small race with a payment recorded at the same moment).
- **L-6:** every anonymous visit to the sign-in page stores a session row.
- **L-7:** audit writes are best-effort; a failed write is only printed to the console.
- **L-8:** the same accountant can record and reverse a payment (business decision on a second person).
