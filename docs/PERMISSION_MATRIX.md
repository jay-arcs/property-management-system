# Permission Matrix (Access Control Matrix)

Property Rental and Property Management System ("Haven"). Based on the backend source as of commit `1cee59d`, updated for tenant registration (Phase 2), maintenance editing (Phase 3 step 1), complaint editing (Phase 3 step 2) and application editing and cancellation (Phase 3 step 3).
All checks are enforced on the server. The browser hides buttons for convenience only.

Legend: **Y** = allowed. **Own** = only the user's own records. **Assigned** = only properties, requests or inspections assigned to the user. **Own props** = only properties the user owns. Blank = no access (the server answers 403, or 404 when the record would reveal that it exists).

## 1. Matrix

| Function | Admin | Owner | Manager | Leasing | Accountant | Maintenance | Tenant |
|---|---|---|---|---|---|---|---|
| Create users, change roles, deactivate, unlock, reset password/MFA | Y | | | | | | |
| System settings, audit log | Y | | | | | | |
| Assign staff to properties | Y | | | | | | |
| Review tenant registrations (approve, reject, request corrections) | Y | | | | | | |
| Submit a tenant registration, check its status, resubmit corrections (public, no sign-in; reference number + email required) | Public | Public | Public | Public | Public | Public | Public |
| View properties, buildings, units | Y | Own props | Assigned | Assigned | Assigned | | |
| Create/edit/archive properties, buildings, units | | | Assigned | | | | |
| Browse available units | | | Y | Y | | | Y |
| Submit and withdraw rental application | | | | | | | Own |
| View applications | | | Assigned | Assigned | | | Own |
| Review, approve, reject applications | | | Assigned | Assigned | | | |
| Edit application details | | | Assigned, while Pending or Under Review (reason required; not the remarks) | Assigned, while Pending or Under Review (reason required; not the remarks) | | | Own, while Pending |
| Cancel an approved application / release the unit (reason required; only if no lease exists) | | | Assigned | Assigned | | | Own |
| View tenant list and profiles | | | Assigned | Assigned | | | Own profile (API) |
| View leases | | Own props | Assigned | Assigned | Assigned | | Own |
| Draft, edit draft, submit lease | | | Assigned | Assigned | | | |
| Approve lease (not the preparer) | | | Assigned | | | | |
| Terminate lease | | | Assigned | | | | |
| Request lease amendment | | | Assigned | Assigned | | | |
| Approve amendment (not the requester) | | | Assigned | | | | |
| Upload contract documents | | | Assigned | Assigned | | | |
| View/download contracts | | | Assigned | Assigned | | | Own |
| View rent and utility bills | | | Assigned | | Assigned | | Own |
| Create, generate, void bills | | | | | Assigned | | |
| Record and reverse payments | | | | | Assigned | | |
| View payment list | | | | | Assigned | | Own |
| Payment report, collections report, CSV export | | | | | Assigned | | |
| Overdue report (balances, no payment detail) | | | Assigned | | Assigned | | |
| Report maintenance problem | | | Assigned | | | | Own leased unit |
| View maintenance requests | | | Assigned | | | Assigned jobs | Own |
| Assign request to staff | | | Assigned | | | | |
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
| Schedule and cancel inspection | | | Assigned | | | | |
| Record inspection findings | | | Assigned | | | Own (as inspector) | |
| Send notices | | | Assigned | | | | |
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
- Property Managers create properties without administrator approval. (Accepted.)
- Maintenance staff see the requesting tenant's name on assigned jobs. (Accepted.)
- Completed inspection findings are protected by application code, not a database trigger. (Accepted limitation.)

## 5. Tenant registration (Phase 2, implemented)
The Administrator can read and decide on **tenant registration records only**. Approval creates the user account and tenant profile in one transaction. The Administrator still has no access to leases, payments or applications. Public visitors can submit a registration, check its status (reference number and email both required) and resubmit corrections; they receive no account until approved, so pending, corrected-and-waiting and rejected registrations cannot sign in. Applicants must be at least 18 years old (checked on the server and by a database trigger).

## 6. Maintenance and complaints editing (Phase 3, implemented)
- Maintenance: the tenant gives an urgency; only the manager sets the priority. Completed and Cancelled requests are locked. Every change is recorded in the shared history.
- Complaints: staff never edit the original complaint; they assign, respond and resolve. Resolved, Closed and Withdrawn complaints are locked for everyone. Tenants see only history entries marked visible to them, never reasons or old and new values.
- Applications: the unit and the applicant can never be changed. Staff never change the applicant's remarks. Approved applications are locked except for cancellation, which is refused once any lease exists. Rejected, Withdrawn and Cancelled applications are locked for everyone (also enforced by database triggers). The tenant sees the cancellation reason but not which staff member released the unit, and never sees staff reasons or old and new values in the history. The Administrator, Owner, Accountant and Maintenance Staff still have no access to applications.
