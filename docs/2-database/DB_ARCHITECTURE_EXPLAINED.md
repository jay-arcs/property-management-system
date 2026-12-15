# Haven Database Architecture, Explained Simply

![Haven database architecture](diagrams/db-architecture.svg)

Haven's database is **PostgreSQL 18**. Read the diagram **from top to bottom**:

1. **Who connects** (the four boxes at the top)
2. **The checks every request passes** (layers 1 to 3 inside the dashed box)
3. **Where the data is kept** (layer 4, and the backups at the bottom)

---

## 1. Who connects (top row)

Four programs talk to the database. Each one has **its own login** with only the rights it needs.

| Box | Who | Login | What it may do |
|---|---|---|---|
| Haven website | The 7 roles, using the browser | `pms_app` | Read, add and update data. It **cannot** create or remove tables. |
| Database administrator | You (the owner) | `postgres` | Everything. Used only for setup and changes to the tables. |
| Backup scripts | Run by themselves every night at 20:00 | `pms_backup` | Take backups only. It cannot even read the tables. |
| Automated tests | Programs that check the system works | `pms_app` | Same as the website, but only on the separate **test** database. |

> **Key idea:** this is the *least privilege* rule. Every login gets only the rights it needs, so a mistake or an attack through the website can't destroy the tables.

---

## 2. Inside the database server (the dashed box)

Every request passes through these layers, in order.

### Layer 1: Security check (who is allowed in)
- **Password check:** every login needs its own password. PostgreSQL stores it scrambled (SCRAM-SHA-256), never as plain text.
- **Permissions:** PostgreSQL checks what the login may do on each table (`GRANT` / `REVOKE` in `database/roles.sql`).
- **Right database:** each database has a marker (`PMS_INSTANCE=main` or `test`). The test server checks it at start-up, so it can never open the real data by mistake.

### Layer 2: Running the request
- **Read the SQL safely:** the website sends values separately from the SQL (`$1`, `$2`). Because of this, **SQL injection is not possible**.
- **Find the data fast:** indexes work like the index at the back of a book. The database jumps straight to the right rows instead of reading the whole table.
- **All or nothing (transactions):** a change with several steps is saved completely, or not at all. *Example:* when a payment is recorded and split across bills, either everything is saved or nothing is.

### Layer 3: Rule check before saving
The database checks its own rules before it saves anything, **so the rules still hold even if the website has a bug**.

| Rule type | What it does | Example in Haven |
|---|---|---|
| **114 keys** | No duplicate rows, and every link points to a record that exists | A lease must point to a real unit and a real tenant |
| **73 CHECK rules** | Values must make sense | Amounts above 0; end date after start date |
| **23 triggers** | Small programs that run automatically when data changes | The audit log can never be changed or deleted; a payment can't pay more than the bill |
| **1 exclusion rule** | Blocks overlapping records | Two leases on the same unit can't overlap in dates |

If any rule fails, the whole change is cancelled.

### Layer 4: Where the data is kept
- **property_mgmt:** the real data, **32 tables and 7 views** in 6 groups (accounts, properties, leasing, billing, operations, notices).
- **property_mgmt_test:** the same tables, used only by the automated tests, so tests never touch real records.
- **Change log (WAL, write-ahead log):** every change is written here *first*. If the computer crashes, PostgreSQL replays this log, so no saved change is lost.

---

## 3. Backups (bottom box)
- A **full** backup every Sunday, and on the other nights only **what changed** (incremental), so the nightly backups stay small.
- Kept in a Google Drive folder, so a copy lives off the computer. 4 weeks are kept.
- A real **restore test** was done, which proves the backups actually work.

---

## 4. One example from start to finish (good for the presentation)

**"A tenant opens their bills page."**

1. **Who connects:** the tenant clicks *My Bills*. The Haven website connects as `pms_app`.
2. **Layer 1:** PostgreSQL checks the password and confirms that `pms_app` may read the bills tables.
3. **Layer 2:** the query arrives with the tenant's ID as `$1` (safe from SQL injection). An index finds the rows quickly.
4. **Layer 4:** the rows are read from `property_mgmt` and sent back. The tenant sees only their own bills.

**"An accountant records a payment."** This follows the same path, plus:
- **Layer 2:** the payment and its split across bills run in **one transaction**.
- **Layer 3:** the rules check that the amount is above 0 and that it doesn't overpay the bill.
- **Layer 4:** the change is written to the WAL first, so it survives even a power cut.

---

## 5. Short script for presenting (about 1 minute)

> "This is the database architecture of Haven. We use PostgreSQL 18. Read it from top to bottom.
>
> At the top are the four programs that connect: our website, the database administrator, the backup scripts and the automated tests. Each one has its own login with only the rights it needs. For example, the website can read and update data, but it can't delete tables.
>
> Every request then passes three layers. First, a **security check**: the password and the permissions. Second, **running the request**: values are sent separately, so SQL injection is impossible; indexes make searches fast; and transactions make every change all-or-nothing. Third, a **rule check before saving**: 73 CHECK rules, 23 triggers and an exclusion rule. For example, two leases on the same unit can't overlap, and the audit log can never be edited. These rules work even if the website has a bug.
>
> Finally, the data is stored in 32 tables. Every change goes to a write-ahead log first, so a crash loses nothing. We take a full backup every week and smaller backups every night, and we have tested that a restore works."

---

## 6. If your professor asks about the textbook DBMS components

| Textbook component | Where it is in this diagram |
|---|---|
| Authorization Control | Layer 1 (password check, permissions) |
| Data Dictionary Manager | PostgreSQL's system catalog, plus the database marker in layer 1 |
| DDL Compiler | Database administrator → `CREATE` / `ALTER TABLE` |
| Query Processor, DML Compiler, Query Optimizer | Layer 2 (read the SQL, find the data fast) |
| Transaction Manager, Scheduler | Layer 2 (all or nothing, plus row locks) |
| Integrity Checker | Layer 3 |
| Buffer Manager, Recovery Manager | Layer 4 (data files cached in memory, WAL) and the backups |
| Data Files + Data Dictionary | Layer 4 (`property_mgmt`) |

---

## 7. Words to know

| Term | Meaning |
|---|---|
| DBMS | The software that manages the database (here, PostgreSQL). |
| Index | Like a book's index: it finds rows fast without reading the whole table. |
| Trigger | A rule that runs automatically when a row is added, changed or deleted. |
| Transaction | A group of steps that succeed together or fail together. |
| WAL | Write-ahead log: a record of each change, written before the change is saved, used to recover after a crash. |
| SQL injection | An attack that sneaks SQL commands into a form field. Haven blocks it by sending values separately. |
| Least privilege | Each login gets only the rights it needs. |
