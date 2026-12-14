---
title: Haven Property Rental and Management System
subtitle: Web Systems Documentation
subject: Web Systems
---

# Haven: Web Systems Documentation

## 1. System overview

Haven is a web system for renting out and managing properties. A property company uses it to keep its properties, buildings and units, to take in tenants, to prepare and approve leases, to bill rent and utilities, to record payments, and to handle maintenance requests, inspections and complaints. Tenants use the same website to apply for a unit, see their lease and bills, and report problems.

This document describes the website: what it does, how its screens look and work, how it is built (frontend, backend and database link), its API, how it is protected against common web attacks, and how it was tested. Documents B (Database), C (System Administration) and D (Information Security) cover the database design, the server and the security plan in more detail.

### 1.1 Users and roles

Every account has exactly one of seven roles. A person sees only the menus, records and actions their role allows; the server checks this again on every request (section 5.3).

| Role | Main work in Haven |
|---|---|
| Administrator | Creates and manages accounts, approves tenant registrations, creates properties and decides who works on each one, reads the audit log, changes settings. Does not see tenants' leases, bills or payments. |
| Property Owner | Sees their own properties, the occupancy and the rent collected. Read-only. |
| Property Manager | Runs the properties assigned to them: buildings, units, photos, applications, leases (approves them), tenants, maintenance, inspections, complaints and notices. |
| Leasing Officer | Reviews applications, prepares leases and contracts, answers complaints, on their assigned properties. |
| Accountant | Bills rent and utilities, records and reverses payments, runs the finance reports, on their assigned properties. |
| Maintenance Staff | Works on the maintenance jobs and inspections assigned to them. |
| Tenant | Registers, applies for units, sees their lease, bills and payments, reports maintenance problems and files complaints. |

### 1.2 Modules

| Module | What it does | Main roles |
|---|---|---|
| Sign-in and account | Password sign-in, two-step verification (authenticator app), recovery codes, password change, session timeout | All |
| Tenant registration | Public form; the administrator approves, rejects or asks for corrections; status check with reference number | Public, Administrator |
| User administration | Create, edit, deactivate, unlock, reset password, reset two-step verification | Administrator |
| Property access | Which staff work on which property, and who owns it | Administrator |
| Properties | Properties, buildings and units, archive and restore, photos | Administrator, Manager |
| Available units and applications | Tenants browse vacant units and apply; staff review and decide | Tenant, Manager, Leasing Officer |
| Leases | Draft, submit, approve (four-eyes rule), terminate, renew, amendments, contract files, history | Manager, Leasing Officer, Tenant, Owner, Accountant |
| Tenants | Tenant profiles on the staff member's properties | Manager, Leasing Officer |
| Billing and payments | Rent and utility bills, monthly rent generation, payments allocated to bills, voids and reversals | Accountant, Tenant, Manager |
| Reports | Collections, overdue bills, payments (with CSV download) | Accountant |
| Maintenance | Requests, assignment, status steps, work notes | Tenant, Manager, Maintenance Staff |
| Inspections | Scheduling, results (locked when done), rescheduling with history | Manager, Maintenance Staff |
| Complaints | Filing, follow-ups, assignment, replies, resolution | Tenant, Manager, Leasing Officer |
| Notices | In-app notices (bell with unread count); managers send notices to tenants | All |
| Dashboard | A different overview for each role, with a "Needs your attention" list | All |
| Audit log and settings | Read-only record of sign-ins, changes and denied requests; system settings | Administrator |

### 1.3 What Haven watches for

Haven does not only store data; it points out what needs action. Each dashboard opens with **Needs your attention**. An item appears only when its count is above zero, and it links to the list already filtered (for example, the overdue bills).

| Role | Needs your attention |
|---|---|
| Administrator | Locked accounts; more than 5 failed sign-ins in the last 24 hours; denied requests in the last 24 hours |
| Property Manager | Urgent open maintenance; overdue rent and utility bills; leases waiting for approval; maintenance waiting for assignment; leases expiring soon; applications to review or waiting for a lease; open complaints |
| Leasing Officer | New applications; approved applications waiting for a lease; leases expiring soon; applications under review; draft leases to finish |
| Accountant | Overdue rent and utility bills |
| Property Owner | Overdue rent; leases expiring soon |
| Maintenance Staff | Urgent jobs; assigned jobs not started; inspections in the next 7 days; unread notices |
| Tenant | Overdue rent; rent due soon; unpaid utility bills; unread notices; applications in progress |

A background job also runs every hour. It marks active leases whose end date has passed as **Expired** (written to the audit log) and creates the reminder notices.

### 1.4 Technology

| Part | Technology | Version |
|---|---|---|
| Frontend | HTML5, CSS3, plain JavaScript (ES modules), no framework | – |
| Backend | Node.js with Express | Node 24.21, Express 5 |
| Database | PostgreSQL, through the `pg` driver | PostgreSQL 18.6 |
| Sessions | `express-session` with `connect-pg-simple` (sessions stored in PostgreSQL) | – |
| Security libraries | `helmet` (headers), `express-rate-limit`, `bcryptjs` (passwords), `multer` (uploads), `qrcode` (two-step set-up) | – |
| Mail | `nodemailer` (temporary passwords only) | – |
| Transport | HTTPS with a local certificate authority (`certs/`) | TLS |

The whole application has 11 runtime packages; `npm audit` reported 0 known vulnerabilities on 13 December 2026 (Document D, risk R-20).

## 2. User interface

The screenshots in this section were taken on the main instance (`https://localhost:3000`) with the demo data. The email addresses of real people are blurred, and blank page margins were cropped so the text stays readable on paper. Two full-window screenshots (sections 2.3 and 2.4) show the complete layout.

### 2.1 Design system

The look of every page comes from one stylesheet, `frontend/css/app.css`, and the rules in `docs/DESIGN_SYSTEM.md`:

- **Tokens, not raw values.** Colours, spacing, font sizes, corner radii and shadows are CSS variables in `:root` (for example `--navy-900` #0B1F3A and `--teal-700` #0B7A6C). A raw colour anywhere else is treated as a bug.
- **One local font.** Plus Jakarta Sans is served from `frontend/assets/fonts/`; the content security policy blocks fonts and images from other sites.
- **Readable and easy to touch.** Every text and background pair has a contrast of at least 4.5 : 1 (all 39 pairs in use were checked). Buttons, inputs, menu links and tabs are at least 44 px high.
- **Shared components.** Page header with breadcrumbs, filter bar, data table with sticky header, pager, status badges, number cards, charts, dialogs, toasts, empty states and an error card are built once in `frontend/js/ui.js` and used by every page.
- **Accessibility.** Visible keyboard focus, labels on every field, errors linked to their field (`aria-describedby`), screen-reader announcements, reduced motion and forced-colours (high contrast) support.

### 2.2 Public pages

Three pages need no sign-in: the landing page, the sign-in page and the tenant registration page.

**Landing page**

![Landing page (index.html): what Haven is, with Sign in and Register as a tenant](img/public-landing.png)

**Sign-in page**

![Sign-in page (app.html before sign-in). After the password, the authenticator code is asked for.](img/public-signin.png)

**Tenant registration**

![Tenant registration (register.html): required fields are marked with *, each field has a short hint](img/public-register.png)

### 2.3 Layout and menus by role

After sign-in every page has the same frame: the **sidebar** on the left (menu grouped under Overview, Properties and leasing, Operations, Finance and Administration), the **top bar** (menu button, notices bell with unread count, user menu with Account and Sign out) and the page itself in the middle, at most 1280 px wide.

**Full window: Administrator dashboard**

![Administrator dashboard, full window: sidebar, top bar, Needs your attention, accounts, security in the last 24 hours, users by role, recent activity](img/admin-dashboard.png)

The menu shows only the pages a role may open. A group is hidden when the role has nothing in it.

| Role | Menu items |
|---|---|
| Administrator | Dashboard, Notices · Properties · Users, Property access, Audit log, Settings, Registrations |
| Property Owner | Dashboard, Notices · Properties, Leases |
| Property Manager | Dashboard, Notices · Properties, Available units, Applications, Leases, Tenants · Maintenance, Complaints, Inspections · Billing |
| Leasing Officer | Dashboard, Notices · Properties, Available units, Applications, Leases, Tenants · Complaints |
| Accountant | Dashboard, Notices · Properties, Leases · Billing, Reports |
| Maintenance Staff | Dashboard, Notices · Maintenance, Inspections |
| Tenant | Dashboard, Notices · Available units, Applications, Leases · Maintenance, Complaints · Billing |

Hiding a menu item is only for convenience. Typing the address of a page that is not allowed shows "Access denied: Your role does not have permission to open this page.", and the server refuses the data anyway (section 5.3).

### 2.4 Dashboards

Each role has its own dashboard (`GET /api/dashboard` returns only that role's figures). All of them start with a greeting, quick-action buttons and **Needs your attention**.

**Full window: Tenant dashboard**

![Tenant dashboard, full window: unit, rent and lease end, balances, own requests and notices](img/tenant-dashboard.png)

**Property Manager dashboard**

![Property Manager dashboard: occupancy with a donut chart, leases and applications, operations, overdue balances](img/manager-dashboard.png)

**Property Owner dashboard**

![Property Owner dashboard: portfolio, occupancy and rent collection of the owner's properties only](img/owner-dashboard.png)

### 2.5 Tables, search and filters

Lists use the same pattern everywhere: a filter bar (search box, drop-down filters, **Apply** and **Reset**), the number of results, a table with a sticky header, and a pager when the list is long. The filters are kept in the page address (for example `#/maintenance?status=Pending`), so Back and Refresh keep them. The server applies the same filters and never returns more than 50 rows per page. There is no global search box; each list has its own search, as agreed with the instructor.

**Users (Administrator)**

![Users list with search, role and status filters; each row shows the role, status and two-step verification. Emails are blurred.](img/admin-users.png)

**Audit log (Administrator)**

![Audit log: filters for action, outcome and dates; 20 events per page; every sign-in, change and denied request](img/admin-audit-log.png)

**Maintenance (Property Manager)**

![Maintenance list: search, unit, status and priority filters and "Open requests only"](img/manager-maintenance-filter.png)

**Maintenance jobs (Maintenance Staff)**

![The same page for Maintenance Staff shows only the jobs assigned to them](img/maintenance-jobs.png)

**Applications (Leasing Officer)**

![Applications on the leasing officer's properties, with search and status filter](img/leasing-applications.png)

**Available units (Tenant)**

![Available units: vacant units open for applications, with an Apply button](img/tenant-available-units.png)

### 2.6 Forms and client-side validation

Forms are built by one helper (`buildForm` in `ui.js`). Required fields are marked with a red star and "(required)" for screen readers. When the user submits, the form is checked in the browser first: each problem is shown under its field, the field gets a red border and `aria-invalid`, a summary box lists all problems, and the cursor moves to the first wrong field. Nothing is sent until the form is valid. The server checks everything again (section 5.6), and its messages are shown in the same summary box.

**Create user, submitted empty**

![Create user dialog submitted with empty required fields: summary box and a message under each field](img/admin-create-user-validation.png)

### 2.7 Detail pages

A record opens on its own page with a back button and breadcrumbs, the key facts at the top, the actions the role may use, and the history below.

**Property**

![Property detail (Property Manager): facts, cover photo, photos, buildings and units with rent and status](img/manager-property.png)

**Lease**

![Lease detail: an approved lease is locked; changes go through amendments; contract files and history](img/manager-lease.png)

### 2.8 Billing and reports

**Billing (Accountant)**

![Billing: rent bills, utility bills and payments in tabs, with filters; record a payment, create bills, generate monthly rent](img/accountant-billing.png)

**Reports (Accountant)**

![Reports: collections summary, overdue bills and payments for a date range, with CSV download](img/accountant-reports.png)

### 2.9 Responsive design

The same pages work on a phone, a tablet and a computer. The layout changes at three widths:

| Screen width | What changes |
|---|---|
| 900 px and wider | Sidebar always visible (it can be narrowed to icons with the menu button); tables show all their columns |
| below 900 px | The sidebar becomes a slide-in menu: the menu button opens it, and × or a tap on the dimmed page closes it. The user's name is hidden from the top bar. The sign-in and registration pages use one column without the photo |
| below 720 px | **Tables turn into cards:** each row becomes a card, and each value shows its column name in front of it. Number cards and quick links rearrange, quick-action buttons fill the width, and the property facts use one column |
| below 600 px | Filter fields and their Apply and Reset buttons use the full width; dialogs fill the screen and their buttons stack |

![Tenant dashboard on a phone (iPhone 12 Pro size)](img/phone-tenant-dashboard.png) ![Phone menu opened from the menu button](img/phone-menu-open.png)

There is also a print style: the sidebar and buttons are hidden, so a lease summary or a report prints cleanly.

## 3. Website architecture

### 3.1 Three tiers

![Website architecture: browser, web server, database and outside services](diagrams/website-architecture.svg)

- **Tier 1, browser.** Three HTML pages. `index.html` and `register.html` are public. `app.html` is the signed-in application: a single-page app that changes screens without reloading, using the part of the address after `#` (for example `#/leases/12`).
- **Tier 2, web server.** One Node.js process runs Express. It serves the static files from `frontend/` and answers the JSON API under `/api`. The only way to the data is through this API.
- **Tier 3, data.** PostgreSQL 18 on the same PC, listening on `localhost` only. The application signs in as `pms_app`, a login with no right to delete rows. Uploaded photos and contracts are kept in `uploads/`, outside `frontend/`, so they can never be opened by a direct link.

### 3.2 How one request is handled

![Request flow: the steps every API request passes, and where it can be refused](diagrams/request-flow.svg)

The order of the steps is set in `backend/server.js`. Security checks come first and the database last, so a refused request never reaches the data.

### 3.3 Project folders

| Folder | Contents |
|---|---|
| `frontend/` | `index.html`, `register.html`, `app.html`; `css/` (app.css, landing.css); `js/` (app shell, router, API client, UI helpers); `js/pages/` (14 page modules); `assets/` (font, logo, images) |
| `backend/` | `server.js`; `config/` (settings and instance guard, HTTPS); `middleware/` (authentication, authorization, CSRF, password-change gate, errors); `routes/` (13 API files); `services/` (record access, audit, mail, notices, two-step verification, jobs); `validators/`; `db/pool.js` |
| `database/` | Schema, migrations and tools (Document B) |
| `scripts/` | Keeper, health check, backup, restore drill, certificate maker (Document C) |
| `tests/` | Unit tests and API smoke tests (section 8) |
| `docs/` | Documents A to D and their build tools |

### 3.4 Two instances

The same code runs as two separate instances, so tests never touch the real data:

| | Main | Test |
|---|---|---|
| Address | `https://localhost:3000` | `http://localhost:3100` (or HTTPS on 3100 for the HTTPS test run) |
| Settings file | `.env` | `.env.test` |
| Database | `property_mgmt` | `property_mgmt_test` |
| Session cookie | `haven.sid` | `pms_test.sid` |

At start-up, `config/instance.js` reads a marker stored in the database (`PMS_INSTANCE`). If the settings file, port, cookie name and database do not belong together, the server refuses to start.

## 4. Frontend

### 4.1 Pages and the single-page app

`app.html` loads one module, `js/app.js`. It registers the routes of the 14 page modules. Each route has a path, a title, the roles that may open it and its menu entry, for example:

```js
{ path: '/billing', title: 'Billing', roles: ['Tenant', 'Accountant', 'Property Manager'],
  nav: { label: 'Billing', icon: 'receipt', group: 'finance' }, render: renderBilling }
```

When the address changes, `router.js` finds the route, `canAccess()` checks the role, and the page's `render()` draws it. On start the app asks `GET /api/auth/me`. Without a session it shows the sign-in page, and afterwards it returns to the page the user wanted.

### 4.2 Talking to the server

All requests go through `js/api.js`:

- it sends and receives JSON with `fetch`, always with the session cookie (`credentials: 'same-origin'`);
- for every request that changes data it adds the `x-csrf-token` header. The token is fetched once from `/api/auth/csrf`, and a refused token is fetched again once;
- a server error becomes an `ApiError` with the status, the message and the list of details, which the page shows next to the form;
- a 401 (session ended) sends the user back to sign-in with "Your session has expired";
- `getAll()` loads long lists page by page, and stops if the list changes while it is loading.

### 4.3 Building the page safely

Pages are built with a small helper, `h(tag, attributes, ...children)`, which creates elements with `document.createElement` and adds all text with `createTextNode`. No file in `frontend/js` uses `innerHTML`, `insertAdjacentHTML` or `eval`. Text typed by a user, such as a complaint title, is therefore always shown as text, never run as code. Together with the content security policy (`script-src 'self'`), this is the main defence against cross-site scripting (section 7).

### 4.4 Forms, dialogs and feedback

- `buildForm()` and `formDialog()` create labelled fields, hints, the client-side checks (required, type, length, minimum and maximum, file type) and the error display shown in section 2.6.
- `confirmDialog()` asks before actions that cannot be undone, such as voiding a bill or terminating a lease. Dangerous actions use a red button.
- `toast()` confirms a finished action, and `announce()` tells screen readers.
- While a request runs, its button is disabled and shows a spinner (`aria-busy`), so a double click cannot send it twice.

### 4.5 Dashboards, tables and charts

- Number cards, the donut chart (occupancy) and the bar charts (collections) are drawn with SVG by `js/charts.js`. No chart library is used.
- `dataTable()`, `filterBar()`, `resultsCount()` and `pager()` make the lists in section 2.5. Filter values live in the address, and the server does the filtering and paging.
- Empty lists show a friendly empty state that says why the list is empty and what to do.

### 4.6 Styles

`frontend/css/app.css` (tokens, layout, components, breakpoints, print) and `landing.css` (the public landing page). There is no inline style and no style from another site. The breakpoints are in section 2.9.

## 5. Backend

### 5.1 Start-up checks

`backend/server.js` refuses to start when something is wrong, instead of running half-configured. It checks:
- the required settings are present (database login, session secret);
- the instance guard (section 3.4) passes;
- the HTTPS certificate is valid when HTTPS is on;
- the database can be reached and is the right one;
- the two-step encryption key and the mail settings are present.

Only then does it build the Express app in a fixed order: `helmet` → JSON body (max 100 kb) → session → health check → CSRF → password-change gate → the 13 route files → static files → "not found" → error handler.

### 5.2 Authentication

| Step | How it works | Where |
|---|---|---|
| Password | Email and password are checked with bcrypt (cost 12). The answer is the same "Invalid email or password" for a wrong password, an unknown email and an inactive account, and an unknown email still takes the time of a bcrypt check, so attackers cannot find out which emails exist. | `routes/auth.js` |
| Lockout | After 5 wrong passwords in a row the account is locked for 15 minutes (answer 423). Sign-in is also limited to 20 tries per 15 minutes per address. | `routes/auth.js` |
| Two-step verification | Every role must use an authenticator app (TOTP). After the password, the session is only half signed in until a 6-digit code or a one-time recovery code is given. The secret is stored encrypted (AES-256-GCM). | `routes/mfa.js`, `services/mfa*.js` |
| New session | The session id is replaced at sign-in and again when the code is accepted (protects against session fixation). | `routes/auth.js`, `routes/mfa.js` |
| Temporary passwords | New accounts and resets get a random temporary password by email. Until it is changed, the password-change gate lets the user call only `me`, `logout`, `change-password` and `csrf`. | `middleware/passwordChange.js` |
| Password rules | 12 to 128 characters, with upper case, lower case, a number and a symbol; none of the last 5 passwords may be reused. | `validators/password.js`, `services/passwordHistory.js` |

### 5.3 Authorization

Access is checked at three levels, on the server, for every request:

1. **Route level, by role.** `requireRole('Property Manager', 'Leasing Officer')` in front of the handler. A user without a session gets 401. A signed-in user with another role gets 403, and the attempt is written to the audit log as `ACCESS_DENIED`. All `/admin` routes are guarded once with `router.use('/admin', requireRole('Administrator'))`. Section 6 lists, for every endpoint, who may call it.
2. **Record level, by assignment.** `services/access.js` adds a condition to every query: a Property Manager, Leasing Officer or Accountant sees only properties they are assigned to, an owner only their own, a tenant only their own leases, bills and requests, and maintenance staff only their jobs. A record outside this scope answers 404, as if it did not exist, so its existence is not revealed.
3. **Rule level, by state.** Business rules are checked in the handler and again in the database (Document B): for example, a lease cannot be approved by the person who prepared it, a completed inspection cannot be changed, and a payment cannot be more than the bill. A broken rule answers 409 with a clear message.

### 5.4 Sessions

| Setting | Value | Why |
|---|---|---|
| Store | PostgreSQL table `session` (`connect-pg-simple`) | Sessions survive a restart; a deactivated user's sessions can be ended |
| Cookie | `haven.sid`, `HttpOnly`, `Secure`, `SameSite=Lax` | Scripts cannot read it; sent over HTTPS only; not sent by other sites' forms |
| Lifetime | 30 minutes, renewed on every request (`rolling`) | An unattended browser signs out by itself |
| Empty sessions | not saved (`saveUninitialized: false`) | No cookie before it is needed |
| Sign-out | The session is destroyed on the server | The old cookie is worthless |

### 5.5 CRUD operations

Every module offers create, read and update through the API (section 6). Delete works differently, on purpose, because property and money records must stay auditable:

- Properties and units are **archived** (hidden, and restorable).
- Photos are **removed** from view, while the file and the record are kept.
- Bills are **voided** and payments are **reversed**, each with a reason.
- Leases are **cancelled** or **terminated**.

The database login `pms_app` has no `DELETE` right on the business tables. The only real delete is removing a staff member from a property (`DELETE /api/admin/property-staff`), which is an assignment, not a record.

### 5.6 Server-side validation

Every handler checks its input with `validate(body, rules)` from `validators/common.js` before touching the database:

```js
const { values: v, errors } = validate(req.body, {
  name:          { type: 'text', max: 150, required: true, label: 'Name' },
  property_type: { type: 'enum', values: ['Apartment', 'Condominium', 'Commercial', 'Mixed-Use'], required: true },
  monthly_rent:  { type: 'money', label: 'Monthly rent' },     // up to 10 digits, 2 decimals
  start_date:    { type: 'date', required: true },              // real calendar date, YYYY-MM-DD
});
if (errors.length) return res.status(400).json({ error: 'Validation failed.', details: errors });
```

The rule types are text (trimmed, maximum length), enum (fixed list), money, whole number (range), date and id. Ids in the address must be positive whole numbers (`router.param` or `toId()`), and list paging is limited to 50 rows. Cross-field rules are checked after that, for example that the end date is after the start date, or that payment allocations add up exactly to the payment. The database repeats the most important rules with constraints and triggers, so even a mistake in the code cannot store bad data.

### 5.7 Database connectivity

- `backend/db/pool.js` opens a pool of up to 10 connections with the `pms_app` login, using the settings in `.env`.
- Every query uses placeholders (`$1`, `$2`, …), and the values are sent separately from the SQL text.
- Changes that touch several tables run in one transaction (`BEGIN` … `COMMIT`, or `ROLLBACK` on any error). Rows that are being changed are locked with `SELECT … FOR UPDATE`, so two users cannot approve or pay the same thing at the same moment.
- `GET /api/health` runs `SELECT 1`. The hourly health check (Document C) uses it to see that the web server and the database are both up.

### 5.8 Error handling

`middleware/errors.js` is the last step of every request:

- it writes the method, the address, the error code and the message to the server log;
- it turns database errors into safe answers: duplicate (23505) and linked record (23503) give 409; overlapping lease (23P01) gives 409; a check failure or bad value gives 400; and a rule broken in a trigger gives 409 with the trigger's own wording;
- anything else gives 500 "Something went wrong on the server." The details and stack trace stay in the log and never reach the browser;
- unknown API addresses get a JSON 404, and other unknown addresses a plain "Page not found."

### 5.9 Logging

| Log | What is recorded | Where |
|---|---|---|
| Audit log | Every sign-in (success, failure, lockout), sign-out, change of data, payment, approval, denied request, account action and setting change, with who, when, what, which record, the outcome (SUCCESS, FAILURE, DENIED) and the IP address. The table is append-only. | table `audit_logs`, written by `services/audit.js`; read in **Audit log** |
| Application log | Everything the server prints (start, errors, jobs), with `[out]` and `[err]` tags, one file per day, kept 30 days | `logs/app-YYYY-MM-DD.log`, written by the keeper |
| Monitoring log | Hourly result of the health check | `logs/monitor-YYYY-MM.log` |

Passwords, codes, tokens and secrets are never logged. Document D, section 10, maps every required audit event to its action name.

## 6. API documentation

### 6.1 Conventions

| Item | Rule |
|---|---|
| Base address | `https://localhost:3000/api` (main instance) |
| Format | JSON in, JSON out (`Content-Type: application/json`), except file uploads (`multipart/form-data`), file downloads and the CSV report |
| Authentication | The session cookie `haven.sid`, set at sign-in. There are no API keys. |
| CSRF | Every `POST`, `PUT` and `DELETE` must send the header `x-csrf-token` with the token from `GET /api/auth/csrf` or from the sign-in answer |
| One record | `{ "data": { ... } }` |
| A list | `{ "data": [ ... ], "page": 1, "limit": 10, "total": 37 }`. Use `?page=` and `?limit=` (maximum 50), plus the filters of the list |
| An action | `{ "ok": true }` |
| An error | `{ "error": "message" }`, and for validation `{ "error": "Validation failed.", "details": [ "Name is required." ] }` |
| Dates and money | Dates as `YYYY-MM-DD`. Money as a string with two decimals (`"12000.00"`), in pesos |

### 6.2 Status codes

| Code | Meaning in Haven |
|---|---|
| 200 / 201 | Done / created |
| 400 | Input is not valid (see `details`), or a bad id |
| 401 | Not signed in, or the session has ended; also a wrong email or password |
| 403 | Signed in, but this role may not do this; missing or wrong CSRF token; temporary password not yet changed |
| 404 | Not found, or outside the records this user may see |
| 409 | Not allowed in the record's current state (for example, an archived unit or an already-approved lease) |
| 413 | Uploaded file or request body too large |
| 423 | Account locked after too many failed sign-ins |
| 429 | Too many requests (rate limit) |
| 500 / 502 / 503 | Server error / the mail could not be sent / database down (health check) |

### 6.3 Summary

The tables in sections 6.5 to 6.12 are generated from the route files by `docs/tools/build-web-doc.js`, so they always match the code. The "Who may call" column is read from the `requireRole(...)` written in front of each route. The record-level check of section 5.3 comes on top of it.

<!-- BEGIN GENERATED: api-summary -->
| Area | Endpoints | Anyone | Sign-in step | Any signed-in user | Named roles only |
|---|---:|---:|---:|---:|---:|
| Sign-in, session and two-step verification | 15 | 5 | 4 | 6 | – |
| Tenant registration | 9 | 4 | – | – | 5 |
| Administration | 16 | – | – | – | 16 |
| Dashboard and notices | 6 | – | – | 4 | 2 |
| Properties, buildings, units and photos | 21 | – | – | – | 21 |
| Tenants, applications, leases and contracts | 31 | – | – | – | 31 |
| Billing, payments and reports | 20 | – | – | – | 20 |
| Maintenance, inspections and complaints | 24 | – | – | – | 24 |
| **Total** | **142** | **9** | **4** | **10** | **119** |

By method: 55 GET, 73 POST, 13 PUT, 1 DELETE.
<!-- END GENERATED: api-summary -->

### 6.4 Worked examples

The examples show the request, then the answer. The CSRF header is left out after the first example, but every `POST`, `PUT` and `DELETE` needs it.

**1. Signing in (password, then authenticator code)**

```http
GET /api/auth/csrf
→ 200 { "csrfToken": "3f9c…" }

POST /api/auth/login
x-csrf-token: 3f9c…
{ "email": "manager@example.com", "password": "••••••••••••" }
→ 200 { "mfaRequired": true, "stage": "verify", "csrfToken": "a71e…" }
→ 401 { "error": "Invalid email or password." }
→ 423 { "error": "Account temporarily locked. Try again later." }

POST /api/auth/mfa/verify
{ "code": "492817" }
→ 200 { "user": { "id": 3, "email": "manager@example.com", "name": "Jay Manager", "role": "Property Manager" },
        "mustChangePassword": false, "csrfToken": "c0d2…" }
```

The session id changes at both steps, and the new CSRF token must be used from then on.

**2. Creating a user (Administrator)**

```http
POST /api/admin/users
{ "full_name": "Ana Reyes", "email": "ana@example.com", "phone": "0917 555 0101", "role": "Accountant" }
→ 201 { "data": { "user_id": 9, "email": "ana@example.com", "role": "Accountant" }, "emailSent": true }
→ 400 { "error": "Validation failed.", "details": [ "Full name is required.", "Email is not valid." ] }
→ 409 { "error": "That record already exists." }                       (email already used)
→ 502 { "error": "The account was not created because the email with the temporary password could not be sent. …" }
```

The account is created only when the email with the temporary password has been sent. The action is audited as `USER_CREATED`.

**3. Properties: list, create, change, archive**

```http
GET /api/properties?search=sunrise&type=Apartment&page=1&limit=10
→ 200 { "data": [ { "property_id": 1, "name": "Sunrise Residences", "city": "San Pedro, Laguna",
                    "property_type": "Apartment", "buildings": 1, "units": 4, "occupied_units": 1, … } ],
        "page": 1, "limit": 10, "total": 1 }

POST /api/properties                                    (Administrator)
{ "name": "Harbor View", "address_line": "45 Rizal Avenue", "city": "Batangas City",
  "property_type": "Condominium", "description": "", "owner_user_id": 6, "manager_user_id": 3 }
→ 201 { "data": { "property_id": 3, "name": "Harbor View", … } }

PUT /api/properties/3                                   (Administrator, or the assigned Property Manager)
{ "name": "Harbor View Residences", "address_line": "45 Rizal Avenue", "city": "Batangas City",
  "property_type": "Condominium", "description": "Near the port" }
→ 200 { "data": { "property_id": 3, "name": "Harbor View Residences", … } }
→ 403 { "error": "You do not have permission to do that." }            (a manager not assigned to it)
→ 409 { "error": "Archived properties cannot be edited." }

POST /api/properties/3/archive                          (Administrator)
→ 200 { "ok": true }
→ 409 { "error": "This property cannot be archived: 1 active lease. …" }
```

**4. A lease from draft to active**

```http
POST /api/leases                                        (Leasing Officer or Property Manager)
{ "application_id": 14, "start_date": "2027-01-01", "end_date": "2027-12-31",
  "monthly_rent": "12000.00", "deposit": "24000.00", "rent_due_day": 5 }
→ 201 { "data": { "lease_id": 21, "status": "Draft", … } }

POST /api/leases/21/submit        → 200 { "ok": true }                  (status: Pending Approval)

POST /api/leases/21/approve                             (Property Manager, not the person who prepared it)
→ 200 { "ok": true }                                                    (status: Active)
→ 409 { "error": "A lease cannot be approved by the person who prepared it." }
```

**5. Recording a payment (Accountant)**

```http
POST /api/payments
{ "lease_id": 21, "amount": "13500.00", "method": "Bank Transfer", "reference_no": "BDO-55821",
  "paid_on": "2027-01-05",
  "allocations": [ { "rent_bill_id": 40, "amount": "12000.00" },
                   { "utility_bill_id": 12, "amount": "1500.00" } ] }
→ 201 { "data": { "payment_id": 77 } }
→ 400 { "error": "Validation failed.", "details": [ "Allocations must add up exactly to the payment amount." ] }
→ 409 { "error": "Payments can only be recorded for approved leases." }
```

The payment and its allocations are saved in one transaction. A database trigger refuses any allocation that would pay a bill more than it owes.

<!-- BEGIN GENERATED: api-reference -->
### 6.5 Sign-in, session and two-step verification

| Method | Endpoint | Purpose | Who may call | Source |
|---|---|---|---|---|
| GET | `/health` | Web server and database are up (used by the health check) | Anyone (not signed in) | server.js:65 |
| GET | `/auth/csrf` | Get the CSRF token for this session | Anyone (not signed in) | auth.js:21 |
| POST | `/auth/login` | Check email and password; then MFA is required (rate limited) | Anyone (not signed in) | auth.js:23 |
| POST | `/auth/logout` | Sign out and destroy the session | Anyone (not signed in) | auth.js:86 |
| GET | `/auth/me` | Who is signed in, and must they change their password | Any signed-in user | auth.js:98 |
| POST | `/auth/change-password` | Change own password (policy and history checked) | Any signed-in user | auth.js:100 |
| GET | `/auth/mfa/setup` | QR code to set up the authenticator app | Signing in (password accepted) | mfa.js:73 |
| POST | `/auth/mfa/enroll` | Confirm the first code; turn MFA on; show recovery codes (rate limited) | Signing in (password accepted) | mfa.js:82 |
| POST | `/auth/mfa/verify` | Finish sign-in with a 6-digit code (rate limited) | Signing in (password accepted) | mfa.js:93 |
| POST | `/auth/mfa/recovery` | Finish sign-in with a one-time recovery code (rate limited) | Signing in (password accepted) | mfa.js:102 |
| POST | `/auth/mfa/cancel` | Abandon a sign-in that is waiting for MFA | Anyone (not signed in) | mfa.js:114 |
| GET | `/auth/mfa/status` | Own MFA status and recovery codes left | Any signed-in user | mfa.js:118 |
| POST | `/auth/mfa/recovery-codes/regenerate` | Replace own recovery codes (rate limited) | Any signed-in user | mfa.js:142 |
| POST | `/auth/mfa/replace/start` | Start moving MFA to a new phone (rate limited) | Any signed-in user | mfa.js:152 |
| POST | `/auth/mfa/replace/confirm` | Confirm the new phone with a code (rate limited) | Any signed-in user | mfa.js:160 |

### 6.6 Tenant registration

| Method | Endpoint | Purpose | Who may call | Source |
|---|---|---|---|---|
| GET | `/registrations/requirements` | Rules shown on the registration form | Anyone (not signed in) | registrations.js:80 |
| POST | `/registrations` | Send a tenant registration (rate limited) | Anyone (not signed in) | registrations.js:87 |
| POST | `/registrations/status` | Check status with reference number and email (rate limited) | Anyone (not signed in) | registrations.js:121 |
| POST | `/registrations/resubmit` | Send corrected details when asked (rate limited) | Anyone (not signed in) | registrations.js:144 |
| GET | `/admin/registrations` | List registrations, with filters | Admin | registrations.js:176 |
| GET | `/admin/registrations/:id` | One registration | Admin | registrations.js:198 |
| POST | `/admin/registrations/:id/approve` | Approve; create the tenant account and email a temporary password | Admin | registrations.js:211 |
| POST | `/admin/registrations/:id/reject` | Reject with a reason | Admin | registrations.js:265 |
| POST | `/admin/registrations/:id/request-correction` | Ask the person to correct details | Admin | registrations.js:266 |

### 6.7 Administration

| Method | Endpoint | Purpose | Who may call | Source |
|---|---|---|---|---|
| GET | `/admin/users` | List users, with search, role and status filters | Admin | admin.js:56 |
| POST | `/admin/users` | Create a user; temporary password is emailed | Admin | admin.js:80 |
| PUT | `/admin/users/:id` | Edit name, phone or role | Admin | admin.js:111 |
| POST | `/admin/users/:id/deactivate` | Deactivate an account (sessions end) | Admin | admin.js:153 |
| POST | `/admin/users/:id/activate` | Activate an account again | Admin | admin.js:154 |
| POST | `/admin/users/:id/unlock` | Unlock after too many failed sign-ins | Admin | admin.js:156 |
| POST | `/admin/users/:id/reset-password` | Email a new temporary password | Admin | admin.js:166 |
| POST | `/admin/users/:id/mfa-reset` | Reset MFA for a user who lost their phone (with safeguards) | Admin | admin.js:197 |
| GET | `/admin/property-staff` | Staff assigned to each property | Admin | admin.js:222 |
| POST | `/admin/property-staff` | Assign a staff member to a property | Admin | admin.js:238 |
| DELETE | `/admin/property-staff` | Remove a staff member from a property | Admin | admin.js:251 |
| GET | `/admin/property-access` | Owner and staff per property, and what is missing | Admin | admin.js:272 |
| PUT | `/admin/properties/:id/owner` | Set, change or clear a property owner | Admin | admin.js:311 |
| GET | `/admin/settings` | Read system settings | Admin | admin.js:343 |
| PUT | `/admin/settings` | Change system settings | Admin | admin.js:346 |
| GET | `/admin/audit-logs` | Read the audit log, with filters and pages | Admin | admin.js:358 |

### 6.8 Dashboard and notices

| Method | Endpoint | Purpose | Who may call | Source |
|---|---|---|---|---|
| GET | `/dashboard` | Dashboard figures for the signed-in role | Any signed-in user | dashboard.js:137 |
| GET | `/notices` | Own notices (inbox) | Any signed-in user | notices.js:15 |
| GET | `/notices/unread-count` | Number of unread notices (bell badge) | Any signed-in user | notices.js:28 |
| GET | `/notices/sent` | Notices this manager has sent | Manager | notices.js:35 |
| POST | `/notices/:id/read` | Mark a notice as read | Any signed-in user | notices.js:46 |
| POST | `/notices` | Send a notice to tenants of a property | Manager | notices.js:56 |

### 6.9 Properties, buildings, units and photos

| Method | Endpoint | Purpose | Who may call | Source |
|---|---|---|---|---|
| POST | `/properties/:id/photos` | Upload a property photo (JPEG, PNG or WebP, max 5 MB) (file upload) | Manager | photos.js:66 |
| GET | `/properties/:id/photos` | List the photos of a property | Admin, Owner, Manager, Leasing, Accountant | photos.js:107 |
| GET | `/property-photos/:id` | The image file itself | Admin, Owner, Manager, Leasing, Accountant | photos.js:119 |
| PUT | `/property-photos/:id` | Change caption, cover or order | Manager | photos.js:142 |
| POST | `/property-photos/:id/remove` | Hide a photo (file and record kept) | Manager | photos.js:195 |
| GET | `/properties` | List visible properties, with filters | Admin, Owner, Manager, Leasing, Accountant | properties.js:92 |
| GET | `/properties/:id` | One property | Admin, Owner, Manager, Leasing, Accountant | properties.js:122 |
| POST | `/properties` | Create a property | Admin | properties.js:132 |
| PUT | `/properties/:id` | Edit a property | Admin, Manager | properties.js:164 |
| POST | `/properties/:id/archive` | Archive a property (kept, hidden) | Admin | properties.js:180 |
| POST | `/properties/:id/restore` | Restore an archived property | Admin | properties.js:195 |
| GET | `/properties/:id/buildings` | Buildings of a property | Admin, Owner, Manager, Leasing, Accountant | properties.js:213 |
| POST | `/properties/:id/buildings` | Add a building | Manager | properties.js:224 |
| PUT | `/buildings/:id` | Edit a building | Manager | properties.js:237 |
| GET | `/buildings/:id/units` | Units of a building | Admin, Owner, Manager, Leasing, Accountant | properties.js:260 |
| POST | `/buildings/:id/units` | Add a unit | Manager | properties.js:271 |
| PUT | `/units/:id` | Edit a unit | Manager | properties.js:288 |
| POST | `/units/:id/archive` | Archive a unit | Manager | properties.js:305 |
| POST | `/units/:id/restore` | Restore an archived unit | Manager | properties.js:323 |
| GET | `/properties/:id/archived-units` | Archived units of a property | Admin, Owner, Manager, Leasing, Accountant | properties.js:338 |
| GET | `/units` | Search units across visible properties | Admin, Owner, Manager, Leasing, Accountant | properties.js:350 |

### 6.10 Tenants, applications, leases and contracts

| Method | Endpoint | Purpose | Who may call | Source |
|---|---|---|---|---|
| POST | `/leases/:id/contracts` | Upload a contract file (PDF, PNG or JPEG, max 10 MB) (file upload) | Manager, Leasing | contracts.js:46 |
| GET | `/leases/:id/contracts` | List contract versions of a lease | Manager, Leasing, Tenant | contracts.js:82 |
| GET | `/contracts/:id/download` | Download a contract file | Manager, Leasing, Tenant | contracts.js:94 |
| GET | `/available-units` | Vacant units open for applications | Manager, Leasing, Tenant | leasing.js:50 |
| GET | `/tenants/me` | Own tenant profile | Tenant | leasing.js:82 |
| PUT | `/tenants/me` | Edit own tenant profile | Tenant | leasing.js:90 |
| GET | `/tenants` | List tenants on own properties | Manager, Leasing | leasing.js:113 |
| GET | `/tenants/:id` | One tenant | Manager, Leasing | leasing.js:132 |
| POST | `/applications` | Apply for a unit | Tenant | leasing.js:220 |
| GET | `/applications` | List applications, with filters | Manager, Leasing, Tenant | leasing.js:260 |
| GET | `/applications/:id` | One application | Manager, Leasing, Tenant | leasing.js:287 |
| PUT | `/applications/:id` | Edit an open application | Manager, Leasing, Tenant | leasing.js:295 |
| POST | `/applications/:id/withdraw` | Tenant withdraws own application | Tenant | leasing.js:365 |
| POST | `/applications/:id/review` | Mark as under review | Manager, Leasing | leasing.js:385 |
| POST | `/applications/:id/decide` | Approve or reject (reserves the unit when approved) | Manager, Leasing | leasing.js:401 |
| POST | `/applications/:id/cancel` | Cancel an application | Manager, Leasing, Tenant | leasing.js:434 |
| GET | `/leases` | List leases, with filters and pages | Owner, Manager, Leasing, Accountant, Tenant | leasing.js:529 |
| GET | `/leases/:id` | One lease with its history | Owner, Manager, Leasing, Accountant, Tenant | leasing.js:560 |
| POST | `/leases` | Create a draft lease | Manager, Leasing | leasing.js:577 |
| PUT | `/leases/:id` | Edit a draft lease | Manager, Leasing | leasing.js:630 |
| POST | `/leases/:id/submit` | Send a draft for approval | Manager, Leasing | leasing.js:653 |
| POST | `/leases/:id/approve` | Approve a lease (another person than the one who prepared it) | Manager | leasing.js:669 |
| POST | `/leases/:id/terminate` | End an active lease early | Manager | leasing.js:689 |
| POST | `/leases/:id/return` | Send a pending lease back to draft | Manager | leasing.js:710 |
| POST | `/leases/:id/cancel` | Cancel a draft lease (record kept) | Manager, Leasing | leasing.js:730 |
| POST | `/leases/:id/renew` | Start a renewal as a new draft | Manager, Leasing | leasing.js:760 |
| GET | `/leases/:id/amendments` | Amendments of a lease | Owner, Manager, Leasing, Accountant, Tenant | leasing.js:801 |
| POST | `/leases/:id/amendments` | Request a change of rent or end date | Manager, Leasing | leasing.js:817 |
| POST | `/amendments/:id/approve` | Approve an amendment (applies it) | Manager | leasing.js:846 |
| POST | `/amendments/:id/reject` | Reject an amendment | Manager | leasing.js:887 |
| POST | `/amendments/:id/cancel` | Cancel own amendment request | Manager, Leasing | leasing.js:888 |

### 6.11 Billing, payments and reports

| Method | Endpoint | Purpose | Who may call | Source |
|---|---|---|---|---|
| GET | `/rent-bills` | List rent bills, with filters | Manager, Accountant, Tenant | finance.js:138 |
| GET | `/utility-bills` | List utility bills, with filters | Manager, Accountant, Tenant | finance.js:139 |
| POST | `/rent-bills/generate` | Create this month's rent bills for all active leases (safe to repeat) | Accountant | finance.js:142 |
| POST | `/rent-bills` | Create one rent bill | Accountant | finance.js:165 |
| GET | `/rent-bills/:id` | One rent bill with payments | Manager, Accountant, Tenant | finance.js:195 |
| POST | `/rent-bills/:id/void` | Void a rent bill with a reason | Accountant | finance.js:196 |
| POST | `/utility-bills` | Create a utility bill | Accountant | finance.js:198 |
| GET | `/utility-bills/:id` | One utility bill with payments | Manager, Accountant, Tenant | finance.js:228 |
| POST | `/utility-bills/:id/void` | Void a utility bill with a reason | Accountant | finance.js:229 |
| POST | `/payments` | Record a payment and allocate it to bills | Accountant | finance.js:242 |
| GET | `/payments` | List payments | Accountant, Tenant | finance.js:299 |
| GET | `/payments/:id` | One payment and where it was allocated | Accountant, Tenant | finance.js:322 |
| POST | `/payments/:id/reverse` | Reverse a payment with a reason | Accountant | finance.js:333 |
| GET | `/deposits` | List security deposits with what was received, returned and held | Manager, Accountant, Tenant | finance.js:366 |
| GET | `/deposits/:id` | One lease's security deposit and its records | Manager, Accountant, Tenant | finance.js:390 |
| POST | `/deposits/:id/transactions` | Record a deposit received, refunded, kept or carried over to the renewal | Accountant | finance.js:405 |
| POST | `/deposit-transactions/:id/reverse` | Reverse a deposit record with a reason | Accountant | finance.js:441 |
| GET | `/reports/payments` | Payments and deposits report (also as CSV) | Accountant | finance.js:464 |
| GET | `/reports/collections` | Billed against collected, by month | Accountant | finance.js:511 |
| GET | `/reports/overdue` | Overdue bills | Manager, Accountant | finance.js:566 |

### 6.12 Maintenance, inspections and complaints

| Method | Endpoint | Purpose | Who may call | Source |
|---|---|---|---|---|
| POST | `/complaints` | File a complaint | Tenant | complaints.js:92 |
| GET | `/complaints` | List complaints, with filters | Manager, Leasing, Tenant | complaints.js:124 |
| GET | `/complaints/:id` | One complaint with its thread | Manager, Leasing, Tenant | complaints.js:148 |
| PUT | `/complaints/:id` | Edit an open complaint | Tenant | complaints.js:164 |
| POST | `/complaints/:id/follow-up` | Add a follow-up message | Tenant | complaints.js:203 |
| POST | `/complaints/:id/withdraw` | Withdraw a complaint | Tenant | complaints.js:226 |
| GET | `/complaints/:id/assignees` | Staff who can handle the complaint | Manager | complaints.js:249 |
| POST | `/complaints/:id/assign` | Assign the complaint | Manager | complaints.js:260 |
| POST | `/complaints/:id/respond` | Reply to the tenant | Manager, Leasing | complaints.js:295 |
| POST | `/complaints/:id/resolve` | Mark as resolved | Manager, Leasing | complaints.js:318 |
| POST | `/maintenance` | Report a maintenance problem | Manager, Tenant | operations.js:112 |
| GET | `/maintenance/staff` | Maintenance staff who can be assigned | Manager | operations.js:157 |
| GET | `/maintenance` | List requests, with filters | Manager, Maintenance, Tenant | operations.js:173 |
| GET | `/maintenance/:id` | One request with its history | Manager, Maintenance, Tenant | operations.js:210 |
| PUT | `/maintenance/:id` | Edit the details of a request | Manager, Tenant | operations.js:225 |
| POST | `/maintenance/:id/assign` | Assign to a maintenance staff member | Manager | operations.js:305 |
| POST | `/maintenance/:id/status` | Move to the next status | Manager, Maintenance, Tenant | operations.js:353 |
| POST | `/maintenance/:id/notes` | Add a work note | Manager, Maintenance | operations.js:392 |
| POST | `/inspections` | Schedule an inspection | Manager | operations.js:449 |
| GET | `/inspections` | List inspections | Manager, Maintenance | operations.js:481 |
| GET | `/inspections/:id` | One inspection | Manager, Maintenance | operations.js:499 |
| POST | `/inspections/:id/complete` | Record the result (then locked) | Manager, Maintenance | operations.js:508 |
| POST | `/inspections/:id/cancel` | Cancel an inspection | Manager | operations.js:529 |
| PUT | `/inspections/:id` | Reschedule or change the inspector (history kept) | Manager | operations.js:548 |
<!-- END GENERATED: api-reference -->

## 7. Application security

The final project lists seven web security topics. The table shows how Haven handles each one, where in the code, and how it was checked. Document D gives the full risk assessment.

| Threat | How Haven prevents it | Where | Evidence |
|---|---|---|---|
| SQL injection | Every value from the request reaches PostgreSQL as a `$n` parameter, never inside the SQL text. The only text joined into SQL is fixed pieces written in the code (role filters, column lists, sort orders). Ids must be positive whole numbers, and the database login cannot delete or change the schema. | all route files, `common.js`, `pool.js` | Code search: no request value is inserted into SQL text (section 7.1). Smoke tests send wrong ids and values and get 400 or 404. |
| Cross-site scripting (XSS) | The frontend never uses `innerHTML`; all text goes through `textContent` or text nodes (section 4.3). The content security policy allows scripts only from Haven itself (`script-src 'self'; script-src-attr 'none'`). Uploads are served with `nosniff`. | `ui.js`, helmet in `server.js` | Code search: no `innerHTML` or `eval` in `frontend/js`. Live header check (section 7.1). |
| Cross-site request forgery (CSRF) | A random 32-byte token per session must be sent in the `x-csrf-token` header for every change. It is compared in constant time. The cookie is also `SameSite=Lax`. | `auth.js` (middleware) | Tests: smoke-properties, smoke-permissions and smoke-registration (no token → 403). Live check (section 7.1). |
| Broken access control | Role check on every route, record check on every query, rule checks in the handler and the database (section 5.3). Denials are audited. | `requireRole`, `access.js` | smoke-permissions and smoke-property-access try every role against forbidden routes and other people's records |
| Session attacks | `HttpOnly`, `Secure`, `SameSite=Lax` cookie; a new session id at sign-in and after the code; 30-minute timeout; sessions destroyed on sign-out and on deactivation; HTTPS only. | `server.js`, `auth.js`, `mfa.js` | Live cookie check (section 7.1). unit-https. smoke-mfa (half-signed-in sessions cannot use the API). |
| Weak authentication | 12-character password policy with history; bcrypt; lockout after 5 failures; rate limits; two-step verification for every role; one generic error message; temporary passwords that must be changed. | `auth.js`, `mfa.js`, `password.js` | smoke-mfa, smoke-password-history, smoke-admin |
| Insecure file uploads | Only the assigned staff may upload. Size limits: photos 5 MB, contracts 10 MB, one file per request. The real type is read from the first bytes of the file (JPEG, PNG or WebP for photos; also PDF for contracts), not from the name. Files get a new safe name, location data is removed from JPEG photos, files are kept outside `frontend/`, and they are sent back only through the API with `nosniff`. | `photos.js`, `contracts.js`, `imageMeta.js` | smoke-photos (a text file named `.jpg` is refused; over 5 MB → 413), smoke-contracts (over 10 MB → 413), unit-image-meta |

Other protections: rate limits on sign-in, two-step codes and the public registration forms; a JSON body limit of 100 kb; errors without technical details; security headers on every answer; and the database listening on `localhost` only.

### 7.1 Live checks

These read-only checks were run against the main instance on 14 December 2026. They do not sign in and do not change any data.

```text
$ curl -sk -D - -o /dev/null https://localhost:3000/
HTTP/1.1 200 OK
Content-Security-Policy: default-src 'self';base-uri 'self';font-src 'self' https: data:;form-action 'self';
  frame-ancestors 'self';img-src 'self' data:;object-src 'none';script-src 'self';script-src-attr 'none';
  style-src 'self' https: 'unsafe-inline';upgrade-insecure-requests
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-origin
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
X-Frame-Options: SAMEORIGIN
(no X-Powered-By header: the server does not say it runs Express)

$ curl -sk -X POST -H "Content-Type: application/json" -d '{}' https://localhost:3000/api/properties
{"error":"Invalid or missing CSRF token. Refresh the page and try again."}        HTTP 403

$ curl -sk https://localhost:3000/api/properties
{"error":"Not authenticated. Please log in."}                                      HTTP 401

$ curl -sk -D - -o /dev/null https://localhost:3000/api/auth/csrf
Set-Cookie: haven.sid=(value hidden); Path=/; Expires=…; HttpOnly; Secure; SameSite=Lax

$ curl -s http://localhost:3000/
(no answer: plain HTTP is not served on the main instance)
```

Code searches, on the same day:

```text
$ grep -rnE "innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function" frontend/js
(no results)

$ grep -nE "\$\{(req\.|v\.|body|query)" backend/routes/*.js backend/services/*.js
(only fixed SQL pieces built by the server, such as ${v.sql} from the record-access filter
 with its own $n parameters, and notice texts, which are not SQL)
```

## 8. Testing

### 8.1 Automated tests

The tests run against the **test instance** (`property_mgmt_test`), never against the main data. `node tests/run-all.js <demo password> [--mfa]` runs them all and prints a summary.

| Kind | Tests | What they check |
|---|---|---|
| Unit tests (no server) | unit-mfa, unit-mfa-flow, unit-instance, unit-image-meta, unit-https, unit-ops | Two-step codes and recovery codes, the instance guard, removal of photo location data, HTTPS loading, keeper and health-check rules |
| API smoke tests (real server and database) | smoke-admin, -applications, -complaints, -contracts, -finance, -leasing, -maintenance, -filters, -ops, -tenants-archive, -lease-return-cancel, -lease-renewal, -permissions, -photos, -properties, -property-access, -registration, -password-history, -e2e | Every module through the real API: allowed and refused roles, validation messages, state rules, CSRF, uploads, filters that only narrow results, and a full story from registration to payment |
| Optional | smoke-mfa (with `--mfa`) | The whole two-step flow: enrolment, codes, recovery codes, lockout, replacing the phone |

### 8.2 Results

| Date | Run | Result (reported by the owner) |
|---|---|---|
| 13 Dec 2026 | Full run over HTTPS on the test instance | All 24 tests passed, 1,158 checks |
| 13 Dec 2026 | smoke-password-history (added after that run) | Passed |
| 13 Dec 2026 | unit-ops (added after that run) | 30 of 30 passed |
| 13 Dec 2026 | Restore drill (Document C) | Passed; the restored database was identical to the live one |

Each change was also checked by hand in the browser with a written checklist (see `docs/DEVELOPMENT_LOG.md`), on a computer screen and at phone size.

### 8.3 Manual checks of the requirements

| Requirement | Checked by |
|---|---|
| Responsive design | Pages checked at full width and at phone size (browser device mode); section 2.9 |
| Client-side validation | Submitting each form empty and with wrong values; section 2.6 |
| Dashboards per role | Signing in as each of the seven roles; section 2.4 |
| Search and filters | Each list's filters, Reset, and Back and Refresh with filters kept; section 2.5 |
| Role menus | The menu of each role in the screenshots compared with the route roles in the code; section 2.3 |

## 9. Notes and limitations

- **No global search box.** As agreed with the instructor, each list has its own search and filters instead of one search box in the top bar.
- **Local server.** Haven runs on one Windows PC at `localhost`, with a certificate from a local certificate authority. Putting it on the internet would need a real certificate, a reverse proxy and the hosting steps in Document D (action ACT-5).
- **Old cookie name in the two-step sign-in code.** Sign-out clears the real session cookie (`haven.sid`, or `pms_test.sid` on the test instance; fixed on 14 December 2026). When a half-finished sign-in is cancelled or has expired, `routes/mfa.js` destroys the session on the server (the real protection) but asks the browser to clear `pms.sid`, an old name. This is harmless; that file is frozen until the two-step code is reviewed again.
- **Screenshots.** Taken with the demo data on 14 December 2026. Email addresses of real people are blurred, and blank margins are cropped.
