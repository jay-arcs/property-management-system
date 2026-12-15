---
title: Haven Property Rental and Management System
subtitle: Information Security Documentation
subject: Information Assurance and Security
---

# Haven: Information Security Documentation

## 1. Introduction

This document is the Information Security Plan of Haven, a web system for renting out and managing properties. It identifies what must be protected, assesses the risks, decides how each risk is treated, and sets out the policies and plans that keep the system and its data safe: access control, incident response, disaster recovery and audit logging.

Haven is live on the Internet: the site runs on Vercel and its database at Neon (hosted PostgreSQL). The owner's PC runs the main and test instances, where every change is developed and tested first. Both are covered here.

The controls described are the ones actually built into Haven. Where a control is not yet in place, the document says so and records it as an accepted risk or an action.

### 1.1 Scope

- **System:** the Haven web application; online, the Vercel project and the Neon database; on the owner's PC, the main and test instances and their PostgreSQL databases; the uploaded files, the logs and the backups; the accounts that control them (Vercel, Neon, GitHub, Gmail, Google Drive).
- **Data:** the personal data of tenants, applicants and staff; leases and contracts; bills and payments; accounts and secrets.
- **People:** the seven user roles and the staff who run the system.

### 1.2 Roles and responsibilities

| Role | Security responsibilities |
|---|---|
| Management (company owner) | Approves the policies and the accepted risks; provides resources |
| System Administrator | Runs the online platform (Vercel, Neon) and the PC, accounts, backups, monitoring and updates; first responder to incidents; uses the Haven Administrator role |
| Data Protection Officer (DPO) | Required by the Data Privacy Act of 2012 for a company that handles personal data. Oversees privacy, handles requests from tenants about their data, and notifies the National Privacy Commission (NPC) of breaches |
| Developer | Builds and tests changes; follows the change management policy |
| Property Manager, Leasing Officer, Accountant, Maintenance Staff, Property Owner | Use only the access their role gives; protect their passwords and two-step sign-in; report suspected incidents |
| Tenants | Keep their own account safe; report anything suspicious |

In a small company one person may hold several roles (for example, the System Administrator may also be the DPO), but the four-eyes rules in Haven (section 6.2) still apply.

### 1.3 Legal and other requirements

- **Republic Act No. 10173, the Data Privacy Act of 2012**, and the rules of the National Privacy Commission: personal data must be collected for a stated purpose, kept accurate, protected, kept no longer than needed, and breaches must be reported.
- The tenant birth date collected by Haven is used to work out age, which the Act treats as **sensitive personal information**, so it needs extra care.
- The final project rules: the asset inventory, risk assessment, risk register, treatment plan, access control matrix, ten policies, incident response plan, disaster recovery plan and audit logging plan.
- The four security policies of the Haven requirements: tenant privacy, financial security, maintenance access and lease protection (section 11).

## 2. Security architecture

![Haven security architecture](diagrams/security-architecture.svg)

Haven protects six groups of assets with three core controls:

- **Authentication:** who you are.
- **Authorization:** what you may do.
- **Audit logs:** what you did.

Risk management ties them together: the assets are listed (section 3), their risks assessed (section 4) and treated (section 5), and the policies (section 7) set the rules. The controls fall into three groups:

- **Prevent:** stop an attack or a mistake from happening.
- **Detect:** notice when something goes wrong.
- **Recover:** get back to normal with little or no data lost.

## 3. Asset inventory

Value: **High** means losing, leaking or changing the asset would seriously harm tenants or the company; **Medium** means a noticeable but limited harm; **Low** means little harm.

| No. | Asset | Type | Where | Owner | Confidentiality | Integrity | Availability |
|---|---|---|---|---|---|---|---|
| A-01 | Database `property_mgmt` (32 tables) on the PC | Database | PostgreSQL 18 on the owner's PC (development copy of the records) | System Administrator | High | High | Medium |
| A-02 | Test database `property_mgmt_test` | Database | Same server | Developer | Low (test data only) | Low | Low |
| A-03 | Owner's PC (Windows 10 Pro): development and test server | Server | Office | System Administrator | High | High | Medium |
| A-04 | Haven web application (code, Node.js, packages) | Application | Vercel (live), the owner's PC and the GitHub repository | Developer | Medium | High | High |
| A-05 | User accounts (7 roles), passwords, two-step sign-in secrets | User accounts | `users` table | System Administrator | High | High | Medium |
| A-06 | Personal data of tenants and applicants (name, email, phone, birth date, previous address, emergency contact) | Sensitive information | `users`, `tenants`, `tenant_registrations` | Data Protection Officer | High | High | Medium |
| A-07 | Financial records (bills, payments, allocations, reports) | Sensitive information | `rent_bills`, `utility_bills`, `payments` | Accountant | High | High | Medium |
| A-08 | Leases, amendments and signed contracts | Sensitive information | `leases`, `contracts`; files in `uploads\contracts` (PC) or `contracts.file_data` (online) | Property Manager | High | High | Medium |
| A-09 | Property photos | Information | `uploads\properties` (PC) or `property_photos.file_data` (online) | Property Manager | Low | Medium | Low |
| A-10 | Secrets: database password, session secret, MFA encryption key, Gmail app password, cron secret | Sensitive information | `.env` on the PC; Vercel environment variables online | System Administrator | High | High | High |
| A-11 | HTTPS certificate and key of the PC (online, the certificate is Vercel's) | Sensitive information | `certs\` | System Administrator | High | High | Medium |
| A-12 | Audit log and record history | Information | `audit_logs`, `record_history` (in each database) | System Administrator | Medium | High | Medium |
| A-13 | Application and monitoring logs | Information | `logs\` | System Administrator | Medium | Medium | Low |
| A-14 | Backups (full, incremental, dumps, uploads; weekly dumps of the online database) | Backups | `G:\My Drive\PMS-Backups` (Google Drive) | System Administrator | High | High | High |
| A-15 | Network: Wi-Fi router, Windows Firewall, Internet connection | Network infrastructure | Office | System Administrator | Medium | Medium | Medium |
| A-16 | Email account used to send temporary passwords | External service | Gmail | System Administrator | High | Medium | Low |
| A-17 | Online database `property_mgmt` (32 tables): the live records | Database | Neon (hosted PostgreSQL), Singapore | System Administrator | High | High | High |
| A-18 | Vercel project: the live site, its deployments, environment variables and logs | Cloud service | Vercel, Singapore region | System Administrator | High | High | High |
| A-19 | Platform accounts: Vercel, Neon, GitHub | User accounts | The providers | System Administrator | High | High | High |
| A-20 | Neon restore history | Backups | Neon | System Administrator | High | High | High |

## 4. Risk assessment

### 4.1 Method

Each important asset is assessed with the chain required by the project rules: **Threat → Vulnerability → Likelihood → Impact → Risk**.

| Rating | Likelihood | Impact |
|---|---|---|
| 1 Low | Unlikely in a year | Little harm; fixed quickly |
| 2 Medium | Could happen in a year | Harm to some users or records; days to fix |
| 3 High | Likely to happen, or has happened to similar systems | Serious harm: personal data leaked, money lost, system down for long |

**Risk = likelihood × impact:** 1 to 2 is **Low**, 3 to 4 is **Medium**, 6 to 9 is **High**. Each risk is rated twice: **inherent** (before Haven's controls) and **residual** (with the controls in place today).

### 4.2 Risk register

<!-- BEGIN GENERATED: risk-register -->
| ID | Threat | Vulnerability | Asset | Likelihood | Impact | Risk |
|---|---|---|---|---|---|---|
| R-01 | Unauthorized access to a staff account | Weak, reused or phished password | User accounts | High | High | **High (9)** |
| R-02 | SQL injection | User input placed into SQL text | Database | Medium | High | **High (6)** |
| R-03 | Cross-site scripting (XSS) | User text shown as HTML | Application, sessions | Medium | High | **High (6)** |
| R-04 | Cross-site request forgery (CSRF) | Browser sends the cookie on requests from other sites | Application | Medium | Medium | **Medium (4)** |
| R-05 | A user sees or changes records outside their role (for example another tenant's data) | Missing check on a route or record | Personal and financial data | High | High | **High (9)** |
| R-06 | Session hijacking or fixation | Session id stolen or planted | Sessions | Medium | High | **High (6)** |
| R-07 | Malicious file upload | Uploaded file run or served as something else | Server, file storage | Medium | High | **High (6)** |
| R-08 | Insider fraud: a payment is changed, deleted or reversed to hide money | Staff with access to payments | Financial records | Medium | High | **High (6)** |
| R-09 | An approved lease is changed or deleted | Staff with access to leases | Leases and contracts | Medium | High | **High (6)** |
| R-10 | Audit log changed or lost | Someone hides their actions | Audit log | Medium | High | **High (6)** |
| R-11 | Owner's PC lost or stolen | Data readable from the disk | PC: development data, .env secrets | Medium | High | **High (6)** |
| R-12 | Ransomware | Malware encrypts files, including synced backups | Server, backups | Medium | High | **High (6)** |
| R-13 | Database server failure or corruption | Disk fault, crash, bad change | Database | Medium | High | **High (6)** |
| R-14 | Backups stop working without anyone noticing | Scheduled job fails silently | Backups | Medium | High | **High (6)** |
| R-15 | Backup copies read by an outsider | Backups are not encrypted | Backups | Medium | High | **High (6)** |
| R-16 | Secrets leaked (database password, session secret, MFA key) | File committed to Git or copied | Settings (.env) | Medium | High | **High (6)** |
| R-17 | Temporary passwords intercepted | Email account or mailbox read by someone else | User accounts | Medium | Medium | **Medium (4)** |
| R-18 | Checking which emails have accounts (enumeration) | Locked and already-registered answers differ | User accounts | Medium | Low | **Low (2)** |
| R-19 | Server down (crash, power cut, sleep) | Single server, no UPS | Availability | High | Medium | **High (6)** |
| R-20 | Known vulnerability in software that is not updated | Old Windows, PostgreSQL, Node.js or packages | Server, application | Medium | High | **High (6)** |
| R-21 | Records deleted by mistake | Staff error | Business records | High | Medium | **High (6)** |
| R-22 | Password guessing or request flooding | Unlimited requests | Availability, accounts | Medium | Medium | **Medium (4)** |
| R-23 | Direct network access to the database | Database port open on the network | Database | Medium | High | **High (6)** |
| R-24 | Personal data breach or misuse (Data Privacy Act of 2012) | Data collected without need, or kept too long | Personal data of tenants and staff | Medium | High | **High (6)** |
| R-25 | Takeover of a platform account (Vercel, Neon, GitHub) | Whoever controls these accounts controls the site, its secrets and its data | Online system, code, secrets | Medium | High | **High (6)** |
| R-26 | Direct access to the online database | The Neon address can be reached from the Internet; no IP allow list on the free plan | Online database (Neon) | Medium | High | **High (6)** |
| R-27 | Hosting provider outage, or the free plan is suspended or changed | One provider each for the site and the database; free plans with limits | Availability of the live site | Medium | Medium | **Medium (4)** |
| R-28 | Online data lost or damaged beyond the restore window | Neon's free restore window is short and belongs to the same account | Online database (Neon) | Medium | High | **High (6)** |
<!-- END GENERATED: risk-register -->

### 4.3 Heat maps

![Risk heat maps](diagrams/heatmaps.svg)

<!-- BEGIN GENERATED: risk-summary -->
| | High | Medium | Low |
|---|---|---|---|
| Before controls | 23 | 4 | 1 |
| With controls | 1 | 12 | 15 |

Treatment: 22 mitigated, 4 accepted, 1 avoided, 1 transferred.
<!-- END GENERATED: risk-summary -->

## 5. Risk treatment plan

### 5.1 Treatment options

| Option | Meaning | Used in Haven for |
|---|---|---|
| **Avoid** | Remove the risky activity | Deleting business records: Haven has no delete for them at all (R-21) |
| **Mitigate** | Add controls that make the risk less likely or less harmful | Most risks |
| **Transfer** | Move the financial or operational impact to another party | Hosting the live site and its database with Vercel and Neon (R-19); off-site backup storage with Google (part of R-12, R-14) |
| **Accept** | Keep the risk because it is low or the fix costs more than it saves, and write it down | R-08, R-15, R-18, R-27 |

### 5.2 Treatment per risk

<!-- BEGIN GENERATED: risk-treatment -->
| ID | Treatment | Controls in Haven | Residual risk | Owner |
|---|---|---|---|---|
| R-01 | Mitigate | Two-step sign-in (TOTP) required for every role; 12+ character passwords with complexity; last 5 passwords refused; lockout for 15 minutes after 5 failures; sign-in rate limit; bcrypt hashes | **Medium (3)** | System Administrator |
| R-02 | Mitigate | Parameterised queries only ($1, $2 ...); pms_app cannot change the structure or delete business records; database constraints and triggers | **Low (2)** | Developer |
| R-03 | Mitigate | Pages build elements with textContent, never innerHTML; Content-Security-Policy allows only the site's own scripts; session cookie is HttpOnly | **Low (2)** | Developer |
| R-04 | Mitigate | Every changing request needs a secret per-session token in the X-CSRF-Token header; cookie SameSite=Lax | **Low (2)** | Developer |
| R-05 | Mitigate | Role check on every route; every query filtered by the user's own records or assigned properties; 404 for records outside scope; automated permission tests for all roles | **Medium (3)** | Developer |
| R-06 | Mitigate | HTTPS only (online: Vercel certificate and HSTS); cookie Secure, HttpOnly, SameSite; new session id at sign-in; sessions end after 30 minutes idle and at sign-out; deactivation ends sessions | **Low (2)** | Developer |
| R-07 | Mitigate | Size limits (5 MB photos, 10 MB contracts on the PC; 4 MB online); file type checked from the file content, not the name; server-chosen file names; files kept outside the web folder (online: inside the database); nosniff; SHA-256 checked on every read | **Low (2)** | Developer |
| R-08 | Accept | Payments cannot be edited or deleted (database trigger); a reversal needs a reason and is audited; allocations are permanent. Accepted: the same accountant may record and reverse a payment (finding L-8); the weekly audit review checks reversals | **Medium (4)** | Accountant (owner of the process) |
| R-09 | Mitigate | Approved leases locked by a database trigger; changes only through an amendment approved by a second person; leases and contracts never deleted | **Low (2)** | Property Manager |
| R-10 | Mitigate | Append-only table (trigger blocks change and delete; no UPDATE or DELETE right); included in every backup. Accepted: a failed audit write is only printed to the app log (finding L-7) | **Low (2)** | System Administrator |
| R-11 | Mitigate | Windows sign-in required; built-in Administrator disabled; backups kept off the PC. Action: turn on BitLocker drive encryption (not on yet) | **High (6)** | System Administrator |
| R-12 | Mitigate | Microsoft Defender running; Windows updated monthly; backups in Google Drive, which keeps earlier file versions; the live database is at Neon, not on the PC. Action: a monthly offline copy of the newest full backup on a USB drive | **Medium (4)** | System Administrator |
| R-13 | Mitigate | PC: weekly full and daily incremental backups; data checksums on; restore tested (whole server in 31.4 s, one database in 1.2 s). Online: Neon's point-in-time restore history plus a weekly dump | **Low (2)** | System Administrator |
| R-14 | Mitigate | PC: every run writes OK or FAILED to backup.log; the hourly health check warns after 26 hours and fails after 50 hours; monthly restore drill. Online: Neon's restore history needs no job; the weekly dump is on the maintenance calendar | **Low (2)** | System Administrator |
| R-15 | Accept | Backups stay in a private Google Drive folder of the owner's account (protected by its password; 2-step verification on that account is required by the Backup Policy). Accepted for the project; action: encrypt backups before real use | **Medium (4)** | System Administrator |
| R-16 | Mitigate | .env is in .gitignore and readable only by the owner's account; online secrets only in Vercel environment variables (Production), never in Git, and preview deployments get none; secrets never printed in logs; separate secrets per instance; MFA secrets encrypted with AES-256-GCM | **Medium (3)** | Developer |
| R-17 | Mitigate | Temporary password must be changed before anything else; two-step sign-in still required; Gmail app password stored only in .env and in Vercel's environment variables | **Low (2)** | System Administrator |
| R-18 | Accept | Rate limit on sign-in; lockout. Accepted: an email alone gives no access (finding L-3) | **Low (2)** | System Administrator |
| R-19 | Transfer | The live site runs on Vercel and Neon, which run and power the servers (hosting transferred to providers); a new copy of the function starts on the next request. The PC is used only for development and tests (keeper restart, hourly health check) | **Low (2)** | System Administrator |
| R-20 | Mitigate | Monthly Windows Update and npm audit (0 vulnerabilities on 13 Dec 2026); quarterly PostgreSQL minor releases; online servers, operating system and PostgreSQL patched by Vercel and Neon; changes tested on the test instance first | **Low (2)** | System Administrator |
| R-21 | Avoid | No delete for business records at all: archive, void, reverse, cancel or deactivate instead (enforced by triggers and missing DELETE rights); daily backups | **Low (1)** | System Administrator |
| R-22 | Mitigate | Sign-in limited to 20 tries per 15 minutes per address, two-step codes to 30; account lockout in the database; request size limit 100 KB; Vercel's platform protection. The site is on the Internet, and each function copy counts the limits on its own, so they are looser online (lockout still applies in full) | **Medium (4)** | Developer |
| R-23 | Mitigate | PC: PostgreSQL listens on localhost only; firewall on with no inbound rule; SCRAM-SHA-256 passwords; three logins with least privilege. The online database is R-26 | **Low (2)** | System Administrator |
| R-24 | Mitigate | Only data needed for renting is collected; tenants see only their own data; access logged; breach procedure with NPC notification within 72 hours (section 8); retention periods (policy 6) | **Medium (3)** | Data Protection Officer |
| R-25 | Mitigate | Only the owner has access; no one else is invited to the projects; a push to main is the only way to deploy; 2-step verification is on for the Vercel, Neon and GitHub accounts (confirmed 16 Dec 2026), and on the Gmail account (Google requires it for app passwords) | **Medium (3)** | System Administrator |
| R-26 | Mitigate | SSL required, with the certificate checked; long random pms_app password kept only in Vercel; pms_app has least privilege (no structure changes, no deletes of business records); the owner password is only in the Neon console; database marker checked at start-up | **Medium (3)** | System Administrator |
| R-27 | Accept | Code in GitHub; weekly dump of the online database; the PC main instance can serve as a stop-gap; redeploy procedure documented (Document C, section 10.2). Accepted for the project; paid plans before real use (ACT-7) | **Medium (4)** | Management |
| R-28 | Mitigate | Weekly pg_dump to Google Drive, kept 4 weeks, and before every online migration; restore procedure documented; business records cannot be deleted by the site. first dump taken and test-restored on 16 Dec 2026 (passed, 1.3 s); repeated every 3 months | **Medium (3)** | System Administrator |
<!-- END GENERATED: risk-treatment -->

### 5.3 Accepted risks

Management accepts these risks for the project, with the reasons:

| Risk | Why it is accepted | Review |
|---|---|---|
| R-08 Same accountant may record and reverse a payment | A one-person accounts team cannot split the duty; every reversal needs a reason and is audited, and the audit log is reviewed weekly | When a second accountant is hired |
| R-15 Backups are not encrypted | Kept in a private Google Drive folder (this includes the weekly dumps of the online database); encryption is required before real use | Before go-live |
| R-18 An email address can be checked for an account | Knowing that an email has an account gives no access; sign-in is rate-limited and protected by two-step sign-in | Yearly |
| R-27 One hosting provider each, on free plans | Enough for the project; the code is in GitHub, the database is dumped weekly, and the PC can serve as a stop-gap | Before real use (ACT-7) |

Other low findings from the code security review (December 2026) are also accepted:

- **L-1:** changing your own password does not sign out your other sessions.
- **L-4:** some lease answers include staff user numbers.
- **L-5:** a very small timing gap when voiding a bill.
- **L-6:** a session row for each anonymous visit to the sign-in page.
- **L-7:** a failed audit write is only printed to the app log.

### 5.4 Action plan

| No. | Action | Reduces | Owner | Due |
|---|---|---|---|---|
| ACT-1 | Turn on BitLocker drive encryption on the owner's PC and keep the recovery key off the PC | R-11 (High → Medium) | System Administrator | Before go-live |
| ACT-2 | Encrypt backups (for example with a password-protected archive or a key held off the PC) | R-15 | System Administrator | Before go-live |
| ACT-3 | Keep a monthly offline copy of the newest full backup on a USB drive stored away from the PC | R-12 | System Administrator | Monthly |
| ACT-4 | Turn on 2-step verification on the Google account that holds the backups | R-14, R-15 | System Administrator | At once |
| ACT-5 | Move the live site to hosted servers with a public certificate and provider backups | R-19 | Management | **Done** 15 December 2026 (Vercel and Neon) |
| ACT-6 | Turn on 2-step verification on the Vercel, Neon and GitHub accounts | R-25 (High → Medium) | System Administrator | **Done** (confirmed 16 December 2026) |
| ACT-7 | Before real use: Vercel Pro (Hobby is for non-commercial use), a paid Neon plan (longer restore history, IP allow list) and the company's own domain | R-27, R-28, R-26 | Management | Before go-live |
| ACT-8 | Take the first weekly dump of the online database and test-restore it into a scratch database | R-28 | System Administrator | **Done** 16 December 2026 (restore passed, 1.3 s); repeat every 3 months |

## 6. Access control matrix

### 6.1 Summary

**Y** = allowed for all records the role can see. **Own** = only the user's own records. **Assigned** = only the properties, jobs or inspections assigned to the user. **Own props** = only properties the user owns. Blank = no access; the server refuses (403) or answers "not found" (404) so it does not reveal that a record exists. The full matrix is in Appendix A.

| Function | Admin | Owner | Manager | Leasing | Accountant | Maintenance | Tenant |
|---|---|---|---|---|---|---|---|
| Manage user accounts, roles, settings | Y | | | | | | |
| View audit log | Y | | | | | | |
| Approve tenant registrations | Y | | | | | | |
| Add and archive properties; set owner; assign staff | Y | | | | | | |
| View properties and units | Y | Own props | Assigned | Assigned | Assigned | | |
| Edit buildings and units, rent, availability | | | Assigned | | | | |
| Submit rental application | | | | | | | Own |
| Review and approve applications | | | Assigned | Assigned | | | |
| Draft and submit leases | | | Assigned | Assigned | | | |
| Approve leases and amendments (not the preparer) | | | Assigned | | | | |
| View leases | | Own props | Assigned | Assigned | Assigned | | Own |
| Create and void bills | | | | | Assigned | | |
| Record and reverse payments | | | | | Assigned | | |
| Payment and collection reports | | | | | Assigned | | |
| View bills and payments | | | Assigned (bills only) | | Assigned | | Own |
| Report maintenance problem | | | Assigned | | | | Own unit |
| Work on maintenance jobs | | | | | | Assigned jobs | |
| File complaint / respond to complaint | | | Respond | Respond | | | File, own |
| Schedule inspections / record findings | | | Assigned | | | Own (as inspector) | |
| Send notices / read own notices | Read | Read | Send, read | Read | Read | Read | Read |
| Delete records | | | | | | | |

**Delete records** is empty for every role on purpose: business records are archived, voided, reversed, cancelled or deactivated instead, so their history is never lost (R-21).

### 6.2 Rules behind the matrix

- **Least privilege:** each role sees only what its duties need. The Administrator manages accounts but has no access to tenant, lease, application or payment records.
- **Separation of duties (four eyes):** the person who prepares a lease or requests an amendment cannot approve it. This is checked by the server and by the database.
- **Need to know:** staff see only the properties they are assigned to; maintenance staff see only their assigned jobs; tenants see only their own records.
- **Enforced on the server:** the browser only hides buttons for convenience. Every request is checked again on the server, and automated tests try every role against every protected function.

## 7. Security policies

Each policy applies to everyone who uses or runs Haven. It is approved by management, owned by the role named in it, and reviewed every year or after a serious incident. **Effective date:** 14 December 2026. **Next review:** December 2027.

### 7.1 Acceptable Use Policy

**Purpose:** to make sure Haven and its data are used only for the company's rental business.

**Rules:**

1. Haven may be used only for work duties (staff) or for the user's own tenancy (tenants).
2. Each person uses only their own account. Sharing passwords, two-step sign-in devices or recovery codes is not allowed.
3. Data from Haven may not be copied, exported, photographed or sent outside the company, except as the user's duties require (for example, an accountant's report to management).
4. Users must not try to reach data or functions outside their role, test the system's security, or slow it down on purpose.
5. Screens must be locked when unattended, and users must sign out on shared computers.
6. Suspected misuse, lost devices or strange system behaviour must be reported at once to the System Administrator.

**How Haven enforces it:** role checks on every request; the audit log records sign-ins, denied access and changes; sessions end after 30 minutes idle.

**Owner:** System Administrator. **Breaking the policy:** account suspension and disciplinary action; illegal acts are reported to the authorities.

### 7.2 Account Management Policy

**Purpose:** to control who has an account, with what role, for how long.

| Topic | Rule | In Haven |
|---|---|---|
| Account creation | Only the Administrator creates staff accounts, on a written request from management or the property manager | Users → Create user (`USER_CREATED`) |
| Tenant accounts | Created only when the Administrator approves a registration; applicants must be at least 18 | Registrations (`REGISTRATION_APPROVED`); age checked by the database |
| Account approval | Each new staff account and each role change needs management approval; the request is kept | Audit log records who made the change |
| Password requirements | As in the Password Policy (7.4) | Checked by the server |
| Account lockout | 5 wrong passwords lock the account for 15 minutes; the Administrator may unlock it after confirming the user's identity | `LOGIN_BLOCKED_LOCKED`, `USER_UNLOCKED` |
| Account deactivation | Accounts are deactivated, never deleted, so their history stays | Users → Deactivate (`USER_DEACTIVATED`); sessions end at once |
| Employee termination | On the last working day, the Administrator deactivates the account, removes property assignments, and checks the audit log for the person's last actions | `USER_DEACTIVATED`, `PROPERTY_STAFF_REMOVED` |
| Role change (transfer) | The old access is removed before the new is given | `ROLE_CHANGED` |
| Review | Monthly: list all active accounts on the live site; deactivate unused ones; confirm each role. Also check who can open the Vercel, Neon and GitHub accounts | Section 13 of Document C |

**Owner:** System Administrator.

### 7.3 Access Control Policy

**Purpose:** to give each user only the permissions needed for their responsibilities (**least privilege**).

**Rules:**

1. Access is given by role (role-based access control) as in the access control matrix (section 6). No one gets access "just in case".
2. Staff access to properties is given per property, by the Administrator, and removed when no longer needed.
3. Approvals need a second person: lease approval, amendment approval and rejection.
4. Records outside a user's scope are hidden, not just blocked.
5. Database logins follow the same rule: the web server's login `pms_app` (on the PC and at Neon, with different passwords) cannot change the structure or delete business records; the backup login can only take backups; the superuser `postgres` (PC) and the owner `neondb_owner` (Neon) are used only by the administrator for setup and recovery.
6. Server and platform access: only the System Administrator signs in to the owner's PC and to the Vercel, Neon and GitHub accounts, each with 2-step verification (on since before 16 December 2026, ACT-6). The built-in Windows Administrator account is disabled.
7. Access is reviewed monthly (accounts) and whenever a person changes duties.

**Owner:** System Administrator.

### 7.4 Password Policy

**Purpose:** to make passwords hard to guess or steal, and useless on their own.

| Requirement | Rule | In Haven |
|---|---|---|
| Minimum length | 12 characters (maximum 128) | Checked by the server |
| Complexity | Upper-case letter, lower-case letter, number and symbol | Checked by the server |
| Failed-login protection | At most 20 sign-in attempts per 15 minutes from one address | Rate limit |
| Account lockout | 5 wrong passwords in a row lock the account for 15 minutes | `users.locked_until` |
| Password history | The new password may not be the current one or any of the last 5 | `password_history` table (`PASSWORD_REUSE_REFUSED`) |
| Secure storage | Only bcrypt hashes (cost 12) are stored; passwords are never logged, emailed back or shown | `users.password_hash` |
| Two-step sign-in | Required for all seven roles (authenticator app, 6-digit code); one-time recovery codes for a lost phone | `MFA_REQUIRED=true` |
| First sign-in | Temporary passwords must be changed before anything else can be done | Server refuses other requests until changed |
| Changes | Change at once if a password may be known to someone else; no forced periodic change (it leads to weaker passwords) | Account → Change password |
| Never | Write passwords down where others can see them, reuse them on other sites, or send them by chat or email | User duty |

**Owner:** System Administrator.

### 7.5 Backup Policy

**Purpose:** to make sure data can always be restored after loss or damage.

| Topic | Rule |
|---|---|
| Backup schedule | Online: Neon's restore history (continuous) and a **dump every Sunday** and before every online migration. PC: **full backup every Sunday** and **incremental backup every Monday to Saturday**, at 20:00, plus a backup before every change |
| What is backed up | Online: the whole online database, including photos and contracts (`file_data`) and the audit log. PC: the whole database server, a separate copy of `property_mgmt`, and all uploaded photos and contracts |
| Backup location | `G:\My Drive\PMS-Backups` (Google Drive), so every backup also exists off the PC; online dumps in its `cloud` folder. Neon's restore history stays with Neon. Monthly, the newest full backup is also copied to an offline USB drive (ACT-3) |
| Backup retention | 4 weeks of backups (PC backups and online dumps). Older PC weeks are removed automatically, only after a successful backup; old online dumps are removed by the administrator. Neon's restore history: the window of the plan |
| Backup encryption | Required before real use (ACT-2). Until then, backups are kept only in a private Google Drive folder of an account with 2-step verification (ACT-4); this is an accepted risk (R-15) |
| Integrity | Each backup has SHA-256 checksums of every file and is verified with `pg_verifybackup` |
| Monitoring | PC: every run writes OK or FAILED to `backup.log`; the hourly health check warns if no backup succeeded in 26 hours. Online: the weekly dump is on the maintenance calendar (Document C, section 13) |
| Restore testing | PC: a restore drill (Backup → Delete → Restore → Verify) every month, and after any change to the backup scripts; the drill of 13 December 2026 passed (Document B, section 9.3). Online: the newest dump is restored into a scratch database every 3 months; the first test on 16 December 2026 passed (Document B, section 9.4) |
| Access | Only the System Administrator. The PC backup login `pms_backup` can take backups but cannot read tables; online dumps are taken with the Neon owner login by the administrator |

**Owner:** System Administrator. Details: Document C, section 9, and Document B, section 9.4.

### 7.6 Data Retention Policy

**Purpose:** to keep records as long as the business and the law need them, and no longer (Data Privacy Act: personal data must not be kept longer than necessary).

| Record | Kept for | After that |
|---|---|---|
| Financial records (bills, payments, receipts, reports) | At least as long as required for tax and accounting records; the exact period is confirmed with the company's accountant | Archived, then anonymized |
| Leases, amendments and signed contracts | The lease term plus the period confirmed with the accountant and legal adviser for possible claims | Archived, then anonymized |
| Tenant personal data | While the tenant has a lease, then as long as the lease records above | Anonymized together with the lease records |
| Applications and registrations that were rejected, withdrawn or cancelled | 1 year after the decision | Anonymized |
| Maintenance requests, complaints, inspections | 3 years after they are closed | Anonymized |
| Audit log and record history | 5 years | Removed by the administrator, after a backup |
| Sessions | Until they end (30 minutes idle, or sign-out) | Removed automatically |
| App logs / monitoring logs (PC) | 30 days / 12 months | Removed automatically |
| Vercel function logs (online) | As kept by the Vercel plan (a short time on Hobby) | Removed by Vercel; anything needed for an incident is copied at once |
| Backups | 4 weeks (offline monthly copy: 12 months); online dumps 4 weeks | Removed automatically / USB copy overwritten / old dumps deleted by the administrator |

**Note:** Haven never deletes business records during normal use, to protect their history. Anonymizing or removing records at the end of a retention period is done once a year by the System Administrator with the DPO, as a reviewed change (7.9), after a backup. A tenant may ask the DPO to see or correct their personal data at any time.

**Owner:** Data Protection Officer.

### 7.7 Audit Logging Policy

**Purpose:** to record important events so that actions can be traced to a person and misuse can be detected.

**Rules:**

1. Haven records at least these events: login, logout, failed login, password changes, account creation, account deactivation (accounts are never deleted), data modification, financial transactions and permission changes. The full list is in the audit logging plan (section 10).
2. Each entry records who, what, which record, when, from which IP address, and whether it succeeded, failed or was denied.
3. The audit log can only be added to. Nobody, including the web server, can change or delete an entry.
4. Logs never contain passwords, secrets or two-step codes.
5. The System Administrator reviews the log weekly and during any incident.
6. Entries are kept for 5 years (policy 7.6) and are included in every backup.

**Owner:** System Administrator.

### 7.8 Incident Response Policy

**Purpose:** to deal with security incidents quickly and in an orderly way, and to learn from them.

**Rules:**

1. Anyone who suspects an incident reports it at once to the System Administrator (and the DPO if personal data may be involved). Reporting early is never punished.
2. Every incident follows the same process: **Detect → Report → Contain → Investigate → Recover → Document → Prevent recurrence**.
3. Evidence (logs, affected records) is preserved before anything is changed.
4. A personal data breach that is likely to cause serious harm is reported by the DPO to the National Privacy Commission and to the affected people within 72 hours of discovery, as required by the NPC's breach management rules.
5. Every incident is written up, and its lessons lead to a change in controls or policy.

The detailed plan, with the six required scenarios, is in section 8. **Owner:** System Administrator, with the DPO.

### 7.9 Change Management Policy

**Purpose:** no one changes the production system on their own; every change is planned, checked, tested and recorded.

**Process:** **Request → Review → Approval → Testing → Deployment → Documentation**.

| Step | In Haven |
|---|---|
| Request | The change is written down: what and why |
| Review | A plan lists the files, database changes, risks and tests |
| Approval | The system owner approves the plan before any code is written |
| Testing | The change is applied first to the separate test instance on the PC (`property_mgmt_test`); the full automated test run must pass; the owner checks it in the browser |
| Deployment | A backup is taken; then any migration is applied to the online database and the change is merged into `main`, which Vercel deploys (Document C, section 6.2); the PC main instance is updated too (section 6.4); a failed change is rolled back (section 6.5) |
| Documentation | The development log and the Git commit record the change, the test result and who approved it |

**Emergency changes** (for example, to stop an attack) may be made first, but must be documented and reviewed within one working day. **Owner:** System Administrator.

### 7.10 Disaster Recovery Policy

**Purpose:** to restore Haven after a disaster within agreed times.

| Topic | Rule |
|---|---|
| Critical systems | 1 online database (Neon), 2 the live site (Vercel), 3 photos and contracts, 4 backups and monitoring, 5 email; the PC instances are needed for development, not for users |
| Recovery priority | In that order: data first, then access to it |
| Backup source | Online: Neon's restore history, then the newest weekly dump on Google Drive. PC: newest backup chain on Google Drive; offline USB copy if Google Drive is not usable |
| Responsible personnel | System Administrator leads; management decides on replacement hardware; DPO handles any privacy impact |
| Recovery procedure | Document C, section 10, and the plan in section 9 below |
| Recovery testing | Monthly restore drill; the full plan walked through once a year |
| RTO | Online: bad deployment 5 minutes; database restore 30 minutes; provider lost 1 working day. PC: database 15 minutes; whole server 1 hour; on a new PC 1 working day |
| RPO | Online: seconds within Neon's restore window, otherwise at most 1 week (weekly dump). PC: at most 24 hours (daily backup) |

**Owner:** System Administrator.

## 8. Incident response plan

### 8.1 Team and contacts

| Role | Person | Duties in an incident |
|---|---|---|
| Incident lead | System Administrator | Runs the response, decides on containment, keeps the incident record |
| Privacy | Data Protection Officer | Judges the impact on personal data; notifies the NPC and affected people when required |
| Decision | Management | Approves major steps (shutting the system down, paying for help, public statements) |
| Business | Property Manager, Accountant | Check their records; talk to tenants if needed |

Contact details for these people are kept on a printed sheet held by the System Administrator and in the System Administrator's phone, not only inside Haven.

### 8.2 Severity

| Level | Example | Response time |
|---|---|---|
| High | Personal or financial data leaked; ransomware; server down during work hours | Start at once |
| Medium | One account compromised and contained; repeated attack attempts | Same day |
| Low | A single failed attack; a policy mistake without harm | Next working day |

### 8.3 Process

| Step | What is done |
|---|---|
| Detect | `/api/health` or the PC health check failing, errors in the Vercel function logs, audit log review, a user report, a Defender alert |
| Report | To the System Administrator (and the DPO if personal data may be involved); the incident record is opened with the time |
| Contain | Stop the harm: deactivate accounts; take the live site off the Internet (Vercel Authentication on); stop the PC web server task or disconnect the PC from the network |
| Investigate | Read the audit log, the Vercel function logs, Neon monitoring, and on the PC the app log, PostgreSQL log and Windows logs; find what happened, when, which records and which people |
| Recover | Restore from a clean backup if needed (Neon restore or dump online); reset passwords, secrets and two-step sign-in; bring the system back and confirm with `/api/health` or the health check |
| Document | Incident record: timeline, cause, data affected, actions, notifications |
| Prevent recurrence | Fix the cause; update controls, the risk register and policies; train users |

### 8.4 Scenarios

**A. Account is compromised** (a password and code used by someone else)

- **Detect:** a user reports actions they did not do; unusual sign-ins in the audit log (`LOGIN` at odd hours or from new IP addresses, many `LOGIN_FAILED` or `MFA_VERIFY_FAILED`).
- **Contain:** Administrator → Users → Deactivate (sessions end at once). If it is the Administrator's own account, take the live site off the Internet first (Vercel Authentication on).
- **Investigate:** filter the audit log by the account; list every change it made, with `record_history` for the affected records.
- **Recover:** reset the password and two-step sign-in (Reset password, Reset MFA); reverse or correct wrong changes through the normal functions (payments are reversed, not edited); activate the account after the user has a new password and authenticator.
- **Prevent:** find how the password was obtained (phishing, reuse); remind users of the Password Policy.

**B. Database is breached** (data read or copied by someone not allowed)

- **Detect:** data found outside the company; strange connections in Neon monitoring or the PostgreSQL log; `.env`, a Vercel environment variable or a Neon password exposed.
- **Contain:** take the live site off the Internet (Vercel Authentication on); change the `pms_app` password on Neon at once; on the PC, stop the web server task and disconnect the PC from the network; keep the evidence (copy the Vercel logs and the PC logs before restarting anything).
- **Investigate:** how they got in (a leaked secret, a platform account, a stolen PC, an application flaw); which tables and which people's data.
- **Recover:** change every database password (online `pms_app` and `neondb_owner`; PC `pms_app`, `pms_backup`, `postgres`), the session secrets (all users must sign in again), the cron secret and the Gmail app password, then redeploy (Document C, section 10.2, procedure E); fix the flaw; restore from a clean backup if data was changed.
- **Notify:** if personal data was taken, the DPO informs the NPC and the affected tenants within 72 hours.

**C. Server goes down**

- **Detect:** `/api/health` answers 503 or not at all, the PC health check shows `web=FAIL` or `db=FAIL`, or users cannot connect.
- **Contain and recover:** online, follow Document C, section 10.2, procedures A (site answers 503) or B (a deployment went wrong); if Vercel or Neon is down for long, procedure D. On the PC, procedures F (web server) or G (PostgreSQL) in section 10.3. If the PC itself has failed, go to the disaster recovery plan (section 9).
- **Prevent:** fix the cause found in the app log or PostgreSQL log (for example, a full disk).

**D. Ransomware is detected**

- **Detect:** files renamed or unreadable on the PC, a ransom note, a Defender alert. The live site and its database are not on the PC, so they keep running; check that the online dumps on Google Drive are not affected.
- **Contain:** disconnect the PC from the network at once (unplug, Wi-Fi off) and stop Google Drive sync so encrypted files do not replace the good backups. Do not pay.
- **Investigate:** find the date the infection started; pick the newest backup from before that date (Google Drive keeps earlier file versions; the monthly USB copy is offline).
- **Recover:** wipe and reinstall the PC (or use a new one), then restore as in the disaster recovery plan; change all passwords.
- **Notify:** if personal data may have been taken, the DPO reports to the NPC within 72 hours.

**E. Data is accidentally deleted or changed**

- **Detect:** a user reports missing or wrong records.
- **Contain:** most deletion is impossible in Haven (business records cannot be deleted; payments and approved leases cannot be edited). Find the change in `record_history` and the audit log.
- **Recover:** correct it through the normal function (reverse a payment, void a bill, amend a lease); for real data loss online, restore with Neon's point-in-time restore or the newest dump (Document C, section 10.2, procedure C); on the PC, from the newest backup (section 10.3, procedure H); on a separate copy first if only some records are needed.
- **Prevent:** improve the screen or the training that led to the mistake.

**F. Unauthorized access is discovered** (someone used functions or data outside their role)

- **Detect:** `ACCESS_DENIED` entries in the audit log; a user reports seeing data that is not theirs.
- **Contain:** deactivate the account if misuse is deliberate; if the system showed data it should not have, take the live site off the Internet (Vercel Authentication on) until fixed.
- **Investigate:** which records were seen or changed; whether a role or property assignment was wrong, or the software has a flaw.
- **Recover:** correct the role or assignment; fix and test the flaw through the change process (emergency change if needed).
- **Notify:** the DPO decides whether the NPC and the affected people must be told.

## 9. Disaster recovery plan

### 9.1 Critical systems and priority

| Priority | System | Needed for | RTO | RPO |
|---|---|---|---|---|
| 1 | Online database `property_mgmt` (Neon) | All live records, including photos and contracts | 30 minutes (Neon restore); 1 working day if Neon is lost | Seconds within the restore window; otherwise 1 week |
| 2 | Live site (Vercel) | Access to the records | 5 minutes (Instant Rollback or redeploy) | none (no data) |
| 3 | PC database and uploaded files | Development and tests | 15 minutes (database); 1 hour (whole server) | 24 hours |
| 4 | Backups, monitoring | Protection after recovery | 1 working day | none |
| 5 | Email (temporary passwords) | New accounts only | 1 working day | none |

### 9.2 Backup sources

| Source | Contents | Use |
|---|---|---|
| Neon restore history | The online database at any point within the window | First choice online |
| Google Drive, `PMS-Backups\cloud\` | Weekly dumps of the online database | Online, outside the restore window or if Neon is lost |
| Vercel deployments | Earlier versions of the live site | Rolling back a bad deployment |
| Google Drive, `PMS-Backups\scheduled\week-<date>\` | Full + incremental backups of the PC database server, dumps of `property_mgmt`, uploads | First choice on the PC |
| Monthly offline USB copy (ACT-3) | Newest full backup at the time | If Google Drive copies are damaged (ransomware) or unavailable |
| Git repository | Application code, SQL scripts, documentation | Rebuilding the application |
| Owner's safe copy of `.env` (kept offline) and of the Vercel environment variables (password manager) | Secrets | Rebuilding the settings |

### 9.3 Disasters and recovery

| Disaster | Recovery |
|---|---|
| Online database damaged or deleted | Neon's point-in-time restore, or the newest dump into a new database (Document C, section 10.2, procedure C). Neon restore not yet measured; dump restore 1.3 seconds |
| Bad deployment of the live site | Instant Rollback to the previous deployment (procedure B) |
| Vercel or Neon lost, or the account taken over | Redeploy from GitHub to a new project and restore the newest dump into a new database, with new secrets (procedure D); if an account was taken over, also incident scenario B |
| PC database damaged or deleted | Restore `property_mgmt` from the newest dump (section 10.3, procedure H). Measured: 1.2 seconds |
| PC database server or disk failure | Combine the newest backup chain into a new data folder and start PostgreSQL (procedure I). Measured: 31.4 seconds |
| PC lost, stolen or destroyed (fire, flood) | The live site keeps running. New PC: install Windows, PostgreSQL 18 and Node.js; restore the code from Git and `.env` from the offline copy; restore the database and uploads from Google Drive (procedures I and J); set up the scheduled tasks; run the health check. Target: 1 working day. If the PC was stolen, also follow incident scenario B |
| Ransomware | Incident scenario D, then as "PC lost", using a backup from before the infection |
| Google Drive unavailable | Haven keeps running; backups continue locally only if the folder is changed; the USB copy covers a restore |

### 9.4 Testing

- **Monthly:** `node scripts/restore-drill.js` restores the newest backups on a separate server and checks every table and row against the live database. The 13 December 2026 drill **passed** (Document B, section 9.3).
- **Every 3 months:** the newest dump of the online database is restored into a scratch database and checked. The first test on 16 December 2026 passed: every table, row, rule and file fingerprint matched, in 1.3 seconds (Document B, section 9.4).
- **Yearly:** the team walks through the "PC lost" and "Vercel or Neon lost" cases on paper and checks that the offline `.env` copy and the USB backup can be read.
- After each test, the RTO and RPO measured are compared with the targets above, and the plan is updated.

## 10. Audit logging plan

### 10.1 Required events

| Required event | Recorded by Haven as |
|---|---|
| Login | `LOGIN` (with the sign-in method in the details) |
| Logout | `LOGOUT` |
| Failed login | `LOGIN_FAILED`, `LOGIN_BLOCKED_LOCKED`, `MFA_VERIFY_FAILED`, `MFA_LOCKED` |
| Password changes | `PASSWORD_CHANGED`, `PASSWORD_CHANGE_FAILED`, `PASSWORD_REUSE_REFUSED`, `PASSWORD_RESET_BY_ADMIN` |
| Account creation | `USER_CREATED`, `REGISTRATION_APPROVED` |
| Account deletion | Accounts are never deleted: `USER_DEACTIVATED`, `USER_ACTIVATED` |
| Data modification | For example `PROPERTY_UPDATED`, `UNIT_UPDATED`, `LEASE_APPROVED`, `LEASE_AMENDED`, `LEASE_TERMINATED`, `MAINTENANCE_UPDATED`, `COMPLAINT_UPDATED`, `TENANT_PROFILE_UPDATED`; and the record history of each request, complaint, application, lease, amendment and inspection |
| Financial transactions | `PAYMENT_RECORDED`, `PAYMENT_REVERSED`, `RENT_BILL_CREATED`, `RENT_BILLS_GENERATED`, `UTILITY_BILL_CREATED`, `RENT_BILL_VOIDED`, `UTILITY_BILL_VOIDED`, `DEPOSIT_RECEIVED`, `DEPOSIT_REFUNDED`, `DEPOSIT_KEPT`, `DEPOSIT_CARRIED_OVER`, `DEPOSIT_REVERSED`, `REPORT_EXPORTED` |
| Permission changes | `ROLE_CHANGED`, `PROPERTY_STAFF_ASSIGNED`, `PROPERTY_STAFF_REMOVED`, `PROPERTY_OWNER_CHANGED`, `MFA_RESET_BY_ADMIN`, `SETTING_CHANGED` |
| Security events (extra) | `ACCESS_DENIED`, `CONTRACT_DOWNLOADED`, `CONTRACT_INTEGRITY_FAILURE`, `PHOTO_INTEGRITY_FAILURE`, `MFA_RECOVERY_CODE_USED` |

Every required event is covered.

### 10.2 What each entry contains

| Field | Meaning |
|---|---|
| `occurred_at` | Date and time, set by the database |
| `actor_user_id` | Who did it (empty for anonymous attempts) |
| `action` | The event name above |
| `entity_type`, `entity_id` | Which record |
| `outcome` | `SUCCESS`, `FAILURE` or `DENIED` |
| `ip_address` | Where the request came from |
| `details` | Extra facts (never passwords, secrets or codes) |

### 10.3 Protection, storage and review

| Topic | Plan |
|---|---|
| Storage | Table `audit_logs` in each `property_mgmt` (the live one at Neon, and the PC's), plus `record_history` for record changes |
| Protection | A database trigger blocks any change or deletion; the web server's login has no UPDATE or DELETE right on the table; only the Administrator role can view it |
| Retention | 5 years (policy 7.6); in every backup |
| Weekly review | The System Administrator checks: failed and blocked sign-ins, `ACCESS_DENIED`, payment reversals, role and permission changes, integrity failures |
| Warning signs | More than 10 failed sign-ins for one account in a day; sign-ins at unusual hours; several `ACCESS_DENIED` from one user; reversals without a clear reason. Each is handled as a possible incident (section 8) |
| Other logs | Online: Vercel function and build logs, Neon monitoring. PC: app log, monitoring log, PostgreSQL log, backup log and Windows logs (Document C, section 8) |
| Known limitation | If the database cannot be reached, an audit entry cannot be written; the failure is printed to the app log (the function logs online) instead (L-7, accepted) |

## 11. Required security policies of the Haven system

| Requirement | How Haven meets it |
|---|---|
| **Tenant privacy:** tenants cannot see other tenants' information | Every tenant query is filtered by the signed-in tenant; no route lists other tenants; records outside scope answer "not found"; tested by the automated permission tests |
| **Financial security:** only accounting personnel can access payment reports | Payment lists, payment reports and exports are limited to the Accountant for assigned properties; tenants see only their own payments; managers see overdue balances only |
| **Maintenance access:** maintenance staff can access only assigned requests | Maintenance staff queries return only requests currently assigned to them |
| **Lease protection:** signed or approved leases cannot be casually deleted or modified | Database triggers block deleting leases and lock approved leases; changes only through an amendment approved by a second person; contracts can never be changed or deleted |

## Appendix A. Full access control matrix

Legend as in section 6.1. "Public" = available without signing in.

<!-- BEGIN GENERATED: full-matrix -->
| Function | Admin | Owner | Manager | Leasing | Accountant | Maintenance | Tenant |
|---|---|---|---|---|---|---|---|
| Create users, change roles, deactivate, unlock, reset password/MFA | Y | | | | | | |
| System settings, audit log | Y | | | | | | |
| Assign staff to properties (managers, leasing officers, accountants, maintenance staff) | Y | | | | | | |
| Property access overview (owners, staff, readiness; no tenant or financial data) | Y | | | | | | |
| Set, change or clear a property's owner | Y | | | | | | |
| Add a property (optionally choose its owner and a first manager) | Y | | | | | | |
| Archive and restore a property (archive refused while anything holds a unit, see section 8) | Y | | | | | | |
| Review tenant registrations (approve, reject, request corrections) | Y | | | | | | |
| Submit a tenant registration, check its status, resubmit corrections (public, no sign-in; reference number + email required) | Public | Public | Public | Public | Public | Public | Public |
| View properties, buildings, units | Y | Own props | Assigned | Assigned | Assigned | | |
| Edit property details (name, address, type, description; never the owner) | Y | | Assigned | | | | |
| Add and edit buildings and units (rent, availability), archive and restore units | | | Assigned | | | | |
| Browse available units (only properties open for applications) | | | Assigned | Assigned | | | Y |
| Submit and withdraw rental application (only units in properties open for applications) | | | | | | | Own |
| View applications | | | Assigned | Assigned | | | Own |
| Review, approve, reject applications | | | Assigned | Assigned | | | |
| Edit application details | | | Assigned, while Pending or Under Review (reason required; not the remarks) | Assigned, while Pending or Under Review (reason required; not the remarks) | | | Own, while Pending |
| Cancel an approved application / release the unit (reason required; only if no lease exists) | | | Assigned | Assigned | | | Own |
| View tenant list and profiles (Tenants page: profile, leases and applications) | | | Assigned | Assigned | | | Own profile (API) |
| View leases | | Own props | Assigned | Assigned | Assigned | | Own |
| Draft, edit draft, submit lease (without an application: only for a tenant who already has an application or lease at the same property) | | | Assigned | Assigned | | | |
| Approve lease (not the preparer) | | | Assigned | | | | |
| Return a pending lease to draft (not the preparer; reason required) | | | Assigned | | | | |
| Cancel a draft lease (reason required; the preparer or any manager) | | | Assigned | Own drafts | | | |
| Renew an Active lease as a new draft (same tenant and unit) | | | Assigned | Assigned | | | |
| Terminate lease | | | Assigned | | | | |
| Request lease amendment | | | Assigned | Assigned | | | |
| Approve amendment (not the requester) | | | Assigned | | | | |
| Reject amendment (not the requester; reason required) | | | Assigned | | | | |
| Cancel own pending amendment request (reason required) | | | Own requests | Own requests | | | |
| Upload contract documents | | | Assigned | Assigned | | | |
| View/download contracts | | | Assigned | Assigned | | | Own |
| View rent and utility bills | | | Assigned | | Assigned | | Own |
| Create, generate, void bills | | | | | Assigned | | |
| Record and reverse payments | | | | | Assigned | | |
| View payment list | | | | | Assigned | | Own |
| Search bills by tenant name, unit number or property name | | | Assigned | | Assigned | | |
| Search payments by tenant name, unit number or property name | | | | | Assigned | | |
| Payment report, collections report, CSV export | | | | | Assigned | | |
| Overdue report (balances, no payment detail) | | | Assigned | | Assigned | | |
| Report maintenance problem | | | Assigned | | | | Own leased unit |
| View maintenance requests | | | Assigned | | | Assigned jobs | Own |
| Assign request to staff (only maintenance staff assigned to the request's property) | | | Assigned | | | | |
| Start work and complete job | | | | | | Assigned jobs | |
| Add internal work note | | | Assigned | | | Assigned jobs | |
| Edit request details | | | Assigned (reason needed once In Progress) | | | | Own, while Pending |
| Cancel request | | | Assigned (reason needed once assigned) | | | | Own, while Pending |
| File complaint (title required) | | | | | | | Own leased unit |
| Edit own complaint | | | | | | | Own, only while Open with no response |
| Send follow-up message | | | | | | | Own, after a staff response, not twice in a row |
| Withdraw complaint (reason required) | | | | | | | Own, while Open or Under Review |
| View complaints | | | Assigned | Assigned | | | Own |
| Respond to complaint | | | Assigned | Assigned | | | |
| Assign complaint | | | Assigned | | | | |
| Resolve complaint | | | Assigned | Only if assigned to them | | | |
| Schedule and cancel inspection (inspector: a manager or maintenance staff member assigned to the property) | | | Assigned | | | | |
| Reschedule inspection (date and/or inspector, reason required, only while Scheduled) | | | Assigned | | | | |
| Record inspection findings | | | Assigned | | | Own (as inspector) | |
| Send notices (to all active tenants of a property, or to one tenant with an Active lease) | | | Assigned | | | | |
| Own notices inbox | Y | Y | Y | Y | Y | Y | Y |
| Own dashboard | Y | Y | Y | Y | Y | Y | Y |
| Change own password, manage own MFA | Y | Y | Y | Y | Y | Y | Y |
<!-- END GENERATED: full-matrix -->
