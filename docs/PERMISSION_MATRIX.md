# Permission Matrix (Access Control Matrix)

Property Rental and Property Management System ("Haven"). Based on the backend source as of commit `1cee59d`, updated for tenant registration (Phase 2), maintenance editing (Phase 3 step 1), complaint editing (Phase 3 step 2) and application editing and cancellation (Phase 3 step 3), property access (P1 and P1b, 2026-12-10) and the P2 items (restore, held units, inspection reschedule, one-tenant notices, Tenants page, billing search; 2026-12-10) and the Phase 5 security fixes (2026-12-10).
All checks are enforced on the server. The browser hides buttons for convenience only.

Legend: **Y** = allowed. **Own** = only the user's own records. **Assigned** = only properties, requests or inspections assigned to the user. **Own props** = only properties the user owns. Blank = no access (the server answers 403, or 404 when the record would reveal that it exists).

## 1. Matrix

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
| Draft, edit draft, submit lease (without an application: only for a tenant who already has an application or lease at the same property; Phase 5) | | | Assigned | Assigned | | | |
| Approve lease (not the preparer) | | | Assigned | | | | |
| Return a pending lease to draft (not the preparer; reason required; P5) | | | Assigned | | | | |
| Cancel a draft lease (reason required; the preparer or any manager; P5) | | | Assigned | Own drafts | | | |
| Renew an Active lease as a new draft (same tenant and unit; P6) | | | Assigned | Assigned | | | |
| Terminate lease | | | Assigned | | | | |
| Request lease amendment | | | Assigned | Assigned | | | |
| Approve amendment (not the requester) | | | Assigned | | | | |
| Reject amendment (not the requester; reason required; P5) | | | Assigned | | | | |
| Cancel own pending amendment request (reason required; P5) | | | Own requests | Own requests | | | |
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

## 2. Rules that apply to every role
- **Least privilege.** Roles see only what their duties require. The Administrator has no route to tenant, lease, payment or application data.
- **Separation of duties.** The person who prepares a lease or requests an amendment cannot approve it (enforced in code and in the database).
- **Finalized records.** Approved leases are locked; changes go through approved amendments or termination. Payments, allocations and billed amounts are never edited or deleted (reverse or void instead). Contracts and audit logs cannot be changed or deleted.
- **No existence leaks.** A record outside the user's scope returns 404.
- **Audit.** Sign-ins, denied requests and important changes are written to the append-only audit log.

## 3. Mapping to the four required security policies
| Policy | How it is met |
|---|---|
| Tenant privacy | Tenant queries are filtered by the signed-in user. No route lets a tenant list other tenants. |
| Financial security | Payment list and reports are limited to the Accountant (tenants see their own payments only). Managers see overdue balances only. |
| Maintenance access | Maintenance staff queries return only requests currently assigned to them. |
| Lease protection | Database trigger blocks deletion and locks approved leases; amendments go through a database function. |

## 4. Recorded decisions and limitations
- Property Owners see lease details (tenant name, unit, dates, rent, deposit, status) for their own properties only. They cannot see contracts, bills, payments, or personal and authentication data. (Approved.)
- Only the Administrator adds and archives properties and decides ownership (P1b, approved 2026-12-10). The assigned manager runs the property: buildings, units, rent, availability. The Administrator still has no access to tenant, application, lease or financial records.
- Maintenance staff see the requesting tenant's name on assigned jobs. (Accepted.)
- Completed inspection findings are protected by application code, not a database trigger. (Accepted limitation.)

## 5. Tenant registration (Phase 2, implemented)
The Administrator can read and decide on **tenant registration records only**. Approval creates the user account and tenant profile in one transaction. The Administrator still has no access to leases, payments or applications. Public visitors can submit a registration, check its status (reference number and email both required) and resubmit corrections; they receive no account until approved, so pending, corrected-and-waiting and rejected registrations cannot sign in. Applicants must be at least 18 years old (checked on the server and by a database trigger).

## 6. Maintenance and complaints editing (Phase 3, implemented)
- Maintenance: the tenant gives an urgency; only the manager sets the priority. Completed and Cancelled requests are locked. Every change is recorded in the shared history.
- Complaints: staff never edit the original complaint; they assign, respond and resolve. Resolved, Closed and Withdrawn complaints are locked for everyone. Tenants see only history entries marked visible to them, never reasons or old and new values.
- Applications: the unit and the applicant can never be changed. Staff never change the applicant's remarks. Approved applications are locked except for cancellation, which is refused once any lease exists. Rejected, Withdrawn and Cancelled applications are locked for everyone (also enforced by database triggers). The tenant sees the cancellation reason but not which staff member released the unit, and never sees staff reasons or old and new values in the history. The Administrator, Owner, Accountant and Maintenance Staff still have no access to applications.

## 7. Property access (P1 and P1b, implemented)
- Owners see only properties where they are the recorded owner; Owner A never sees Owner B's properties. Managers, leasing officers and accountants see only properties they are assigned to. Maintenance staff see no property list, only the unit and property names on jobs and inspections assigned to them. Assigning maintenance staff to a property gives them no extra access: it only decides which managers can give them jobs and inspections there. Jobs and inspections they already have stay with them if they are removed from the property.
- A property is **open for applications** when it is not archived and has at least one assigned, active Property Manager. Otherwise its units are hidden from tenants and applications are refused (409). Existing applications are never changed. A missing leasing officer or accountant is shown as a warning on the Property access page.
- Changing ownership, assignments and readiness is audited (`PROPERTY_OWNER_CHANGED`, `PROPERTY_STAFF_ASSIGNED`, `PROPERTY_STAFF_REMOVED`; refused owner changes as `ACCESS_DENIED`). Owner notices name only the property and city.

## 8. P2 rules (implemented 2026-12-10)
- **Held unit.** A unit is not offered to tenants, and applications for it are refused (409), while it has a Draft or Pending Approval lease, an Active lease that has not ended, or an Approved application without a started lease. The same rule is used for the available-units list and for submitting an application (checked again inside the locked step).
- **Archiving.** A property or unit cannot be archived (409, with the reasons) while any of its units, including archived ones, has an Active, Draft or Pending Approval lease, or a Pending, Under Review or Approved-without-started-lease application. The property row is locked during the check.
- **Restore.** The Administrator restores a property; the assigned manager restores a unit, only when its property and building are not archived. Restoring never changes the unit's status: a unit that a lease or application still holds stays unavailable. Audited as `PROPERTY_RESTORED` and `UNIT_RESTORED`.
- **Inspection reschedule.** Assigned manager only, reason required, date not in the past. The history keeps the old and new date, the old and new inspector, the reason and the acting user (`record_history`, insert-only). Completed and Cancelled inspections are locked. Audited as `INSPECTION_RESCHEDULED`.
- **One-tenant notice.** Only to a tenant with an Active lease at one of the manager's properties; former tenants are refused (404) and not offered in the screen.
- **Tenants page and tenantId filter.** `tenantId` on `GET /api/leases` and `GET /api/applications` only narrows the normal visibility rule; it never widens it (another tenant's id returns nothing, an unassigned role sees nothing more). The Tenants page is for the Property Manager and Leasing Officer only.
- **Lease without an application (Phase 5, M-1).** The tenant must already have an application or a lease (any status) at the same property as the unit. Other or unknown tenant ids get 404 and an `ACCESS_DENIED` audit row.
- **Temporary passwords (Phase 5, M-2).** The server refuses every API route except Account, sign-out and change-password (403 `PASSWORD_CHANGE_REQUIRED`) until a temporary password is changed. On unless `ENFORCE_PASSWORD_CHANGE=false`.
- **Billing search.** Applied on top of the existing role and property rules; tenants still see only their own bills and payments.
- **Lease return and cancel (P5, migration 012).** Only a Pending Approval lease can go back to Draft, and only a Draft can be cancelled; Cancelled is final (no edit, submit, contract upload or any other change). Enforced in the routes and by the database trigger `lease_workflow`. A cancelled lease does not hold the unit, and its application can become a lease again or be cancelled. The tenant sees the Cancelled status but not the staff reason or the internal "Returned for changes" entries. Audited as `LEASE_RETURNED` and `LEASE_DRAFT_CANCELLED`.
- **Amendment reject and cancel (P5, migration 012).** Only a pending amendment can be decided, and only once (approved, rejected or cancelled; database check `chk_amend_decision` and trigger `protect_lease_amendments`, which also blocks deletes and edits of the requested change). `apply_lease_amendment` refuses rejected and cancelled amendments. The tenant sees the status but not the decision reason. Audited as `LEASE_AMENDMENT_REJECTED` and `LEASE_AMENDMENT_CANCELLED`.
- **Lease renewal (P6, migration 013).** Only an Active lease can be renewed, and it can have only one open renewal (a cancelled renewal does not count; database index `ux_lease_one_open_renewal`). The renewal keeps the tenant and unit and must start after the current lease ends (route check and trigger `check_lease_renewal`; the link cannot be changed). It is then an ordinary draft: edit, submit, approval by a manager who did not prepare it, return and cancel. An amendment that would move the current lease's end date to or past the renewal's start is refused (409). A lease with an Active renewal gets no more expiry notices. Audited as `LEASE_RENEWAL_DRAFTED`.
- **Lease history.** Lease events (drafted, edited, submitted, returned, approved, terminated, cancelled, amendment requested and decided) are written to `record_history`. Tenants see only the entries marked for them, without reasons or old and new values.
