# Haven Database Architecture, Explained Simply

![Haven database architecture](diagrams/db-architecture.svg)

Haven's database is **PostgreSQL**. The same design runs in two places:

- **Online:** at **Neon**, a hosted PostgreSQL service. This is the live site on Vercel that everyone uses.
- **On the owner's PC:** PostgreSQL 18, where Haven is developed and tested.

Both were built from the same SQL file, so the tables, rules and views are identical.

Read the diagram **from top to bottom**, in four parts:

1. **The users** (the three columns at the top)
2. **The checks on the way in** (the light-teal row, inside the dashed PostgreSQL box)
3. **The database and its tables** (the grid of boxes)
4. **File storage and backups** (the green cylinder at the bottom)

---

## 1. The users (top)

Three kinds of people use the data. Each column shows **what they do first**, then **what happens next**.

| Column | Who | Step 1 | Step 2 |
|---|---|---|---|
| **Public users** | Tenants and people applying to register | **Registration and sign-in:** register online, then sign in with a password | **Authenticator code (MFA):** a 6-digit code from a phone app, at every sign-in |
| **Staff users** | Administrator, Property Owner, Property Manager, Leasing Officer, Maintenance Staff | **Role dashboards:** each role sees only its own menus and records | **Haven API (Node.js):** the server sends the request to the database through one limited login, `pms_app` |
| **Accountant** | The person who handles billing | **Reports page:** collections, overdue bills, payments and security deposits | **CSV export and print:** downloads for the chosen period |

The two-way arrow between the **Haven API** and **CSV export** shows that the reports are built from the same database the API uses.

> **Key idea:** nobody talks to the database directly. Every request goes through the Haven website, and the website uses **one login with limited rights** (`pms_app`).

---

## 2. The checks on the way in (light-teal row)

Everything inside the **dashed box** is PostgreSQL. Before a request reaches the tables, three things are checked. The information these checks need is kept **in the database itself**.

| Box | What it checks | Tables it uses |
|---|---|---|
| **Sign-in and sessions** | Is the password right (stored scrambled with bcrypt, never as plain text)? Is the 6-digit code right? Is the person still signed in? | `users`, `mfa_recovery_codes`, `password_history`, `session` |
| **Access control** | Is this role allowed to do this? Is this staff member assigned to this property? PostgreSQL also checks the `pms_app` login's own password and rights. | `roles`, `property_staff`, and the rights in `database/roles.sql` |
| **Notices and audit log** | Writes down **who did what and when**. The log can never be changed or deleted, not even by the website. | `audit_logs`, `notices`, `notice_recipients` |

There is also a safety marker on each database (`PMS_INSTANCE=main`, `test` or `cloud`). The server checks it when it starts, so the test server **can never open the real data** by mistake, and the online site can only open the online database.

---

## 3. The database and its tables (the grid)

The big box is the real database, **`property_mgmt`**: **32 tables in 6 groups, plus 7 views**. The arrows show how the groups are **linked** (foreign keys).

### The six groups of tables (top two rows)

| Box | Tables | What it holds |
|---|---|---|
| **Accounts and security** | 8 | Users, roles, MFA codes, password history, sessions, registrations, settings, audit log |
| **Properties and units** | 5 | Properties, buildings, units, the staff assigned to them, photos |
| **Notices** | 2 | Announcements, and who has read them |
| **Tenants and leasing** | 5 | Tenants, rental applications, leases, lease changes (amendments), signed contracts |
| **Billing and payments** | 5 | Rent and utility bills, payments and how each one is split over bills, security deposits |
| **Maintenance and complaints** | 7 | Repair requests, who is assigned, notes, inspections, complaints and replies, change history |

**How to read the arrows:**
- **Accounts → Tenants and leasing:** every tenant is a user account.
- **Properties and units → Tenants and leasing:** a lease is always for one unit.
- **Tenants and leasing ↔ Billing and payments:** bills, payments and deposits always belong to a lease.
- **Tenants and leasing ↔ Maintenance and complaints:** requests and complaints refer to a unit and a tenant.
- **Accounts ↔ Notices** and **Accounts ↔ Properties:** notices go to users; owners and staff are users linked to properties.

### The bottom row

| Box | What it is |
|---|---|
| **Rules in the database (210 rules)** | Checks that run **before anything is saved**: 114 keys, 73 CHECK rules and 23 triggers. If one fails, the whole change is cancelled. Because the rules live in the database, **they still hold even if the website has a bug.** The dotted arrow shows they guard every save. |
| **Ready-made views (7 views)** | Saved queries that give summaries, for example bill balances, unit occupancy, deposit balances and leases about to expire. |
| **Test database** | `property_mgmt_test`, on the PC only: exactly the same tables, but only test data. The automated tests use it, so they never touch real records. |

**Examples of rules:**

| Rule type | Example in Haven |
|---|---|
| Keys | A lease must point to a real unit and a real tenant; no duplicate rows |
| CHECK rules | Amounts must be above 0; a lease's end date must be after its start date |
| Triggers | The audit log can never be changed; a payment can't pay more than the bill; a deposit can't be refunded twice |
| Exclusion rule | Two active leases on the same unit can't overlap in dates |

Two more things happen inside the database on every request:
- **All or nothing (transactions):** a change with several steps is saved completely, or not at all. *Example:* when a payment is split across three bills, either all three are updated or none are.
- **Indexes:** like the index at the back of a book, they let the database jump straight to the right rows instead of reading the whole table.

---

## 4. File storage and backups (green cylinder)

This is the only part that differs between the PC and the online site:

| | On the owner's PC | Online (Neon) |
|---|---|---|
| **Photos and contracts** | Files in the `uploads` folder | Stored inside the database (column `file_data`), because the online site has no folder of its own to keep files in |
| **Backups** | Every night to Google Drive: a full backup on Sunday, only the changes on the other nights; 4 weeks kept | Neon's **restore history** (it can go back to any moment within its window), plus a **weekly dump** saved to Google Drive |

The same on both:
- **Fingerprints:** the database keeps each file's **SHA-256 checksum**, so a changed file is detected when it is read.
- **Change log first (WAL):** every change is written to the write-ahead log *before* it is saved. If the server crashes, PostgreSQL replays this log, so no saved change is lost.

**Restore tested:** a real restore of the PC database was done, and it took **31 seconds**. This proves the backups actually work. The online dump will be restore-tested the same way.

---

## 5. One example from start to finish (good for the presentation)

**"A tenant opens their bills page."**

1. **Users:** the tenant signs in with their password and the 6-digit code (public users column).
2. **Sign-in and sessions:** the password and code are checked, and the session is saved in the `session` table.
3. **Access control:** the role is *Tenant*, so only their own lease's bills may be read. The website asks the database through `pms_app`, with the tenant's ID sent separately as `$1` (safe from SQL injection).
4. **The grid:** the rows come from **Billing and payments**, using the view for bill balances. An index finds them quickly.

**"An accountant records a security deposit."** This follows the same path, plus:
- **Access control:** only the Accountant role may record money, and only for properties they are assigned to.
- **Rules in the database:** a trigger checks that the amount is above 0 and is not more than the lease's deposit.
- **Notices and audit log:** the action is written to the audit log.
- **Reports page:** the deposit now shows in the accountant's report and CSV export.
- **Backups:** the change goes to the WAL first. Online it is in Neon's restore history at once; on the PC it goes into that night's backup.

---

## 6. Short script for presenting (about 1 minute)

> "This is the database architecture of Haven. We use PostgreSQL: online at Neon for the live site, and PostgreSQL 18 on our PC for development and testing, with exactly the same design. Read it from top to bottom.
>
> At the top are our three kinds of users. Public users, the tenants, register and sign in with a password and an authenticator code. Staff users work in dashboards for their role. The accountant uses the reports page and can export it. Nobody talks to the database directly: everything goes through our server, using one login with limited rights.
>
> Inside PostgreSQL, the dashed box, every request first passes three checks: sign-in and sessions, access control by role and property, and the audit log, which records who did what and can never be changed.
>
> The data itself is in the database `property_mgmt`: 32 tables in six groups, accounts, properties, leasing, billing, maintenance and notices, linked to each other. Before anything is saved, 210 rules in the database are checked, for example two leases on the same unit can't overlap. These rules work even if the website has a bug. We also have seven ready-made views for reports, and a separate test database on the PC.
>
> At the bottom, every change goes to a write-ahead log first. Online, photos and contracts are stored inside the database, and Neon keeps a restore history, plus our weekly dump. On the PC they are files, backed up to Google Drive every night. We tested a full restore, and it took 31 seconds."

---

## 7. If your professor asks about the textbook DBMS components

| Textbook component | Where it is in this diagram |
|---|---|
| Authorization Control | Sign-in and sessions, and Access control (teal row); PostgreSQL's login and table rights |
| Data Dictionary Manager | PostgreSQL's system catalog (the description of all 32 tables), plus the database marker |
| DDL Compiler | The database administrator (`postgres` login) running `CREATE` / `ALTER TABLE` in the migrations |
| Query Processor, DML Compiler, Query Optimizer | The Haven API's parameterised SQL, planned by PostgreSQL using the indexes |
| Transaction Manager, Scheduler | All-or-nothing transactions and row locks, for example when recording a payment |
| Integrity Checker | Rules in the database (keys, CHECK rules, triggers, exclusion rule) |
| Buffer Manager, Recovery Manager | Data cached in memory, the WAL, and the backups (green cylinder) |
| Data Files + Data Dictionary | The `property_mgmt` box and its 32 tables |

---

## 8. Words to know

| Term | Meaning |
|---|---|
| DBMS | The software that manages the database (here, PostgreSQL). |
| Neon | A company that runs PostgreSQL for you in the cloud; Haven's online database is there. |
| Point-in-time restore | Putting a database back exactly as it was at a chosen moment. |
| MFA | Multi-factor authentication: a password plus a 6-digit code from a phone app. |
| Session | A record that you are signed in, so you don't have to sign in on every page. |
| Foreign key | A link from one table to another, for example a bill points to its lease. |
| View | A saved query that works like a ready-made table of results. |
| Index | Like a book's index: it finds rows fast without reading the whole table. |
| Trigger | A rule that runs automatically when a row is added, changed or deleted. |
| Transaction | A group of steps that succeed together or fail together. |
| WAL | Write-ahead log: a record of each change, written before the change is saved, used to recover after a crash. |
| SQL injection | An attack that sneaks SQL commands into a form field. Haven blocks it by sending values separately. |
| Least privilege | Each login gets only the rights it needs. |
