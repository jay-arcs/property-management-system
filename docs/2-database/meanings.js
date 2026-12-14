// Human-written meanings for the generated data dictionary, and the table groups used by the ERDs.
// Columns shared by many tables (created_at, ...) are in COMMON; a table entry overrides them.
const COMMON = {
  created_at: 'When the row was created (set by the database)',
  updated_at: 'When the row was last changed',
  archived_at: 'When the record was archived (hidden from normal use, never deleted); empty = in use',
  created_by: 'User who created the record',
};

const GROUPS = [
  { id: 'accounts', title: 'Accounts and security', tables: ['roles', 'users', 'session', 'mfa_recovery_codes', 'password_history', 'tenant_registrations', 'audit_logs', 'system_settings'] },
  { id: 'properties', title: 'Properties and units', tables: ['properties', 'property_staff', 'buildings', 'units', 'property_photos'] },
  { id: 'leasing', title: 'Tenants and leasing', tables: ['tenants', 'rental_applications', 'leases', 'lease_amendments', 'contracts'] },
  { id: 'billing', title: 'Billing and payments', tables: ['rent_bills', 'utility_bills', 'payments', 'payment_allocations', 'deposit_transactions'] },
  { id: 'operations', title: 'Maintenance, inspections and complaints', tables: ['maintenance_requests', 'maintenance_assignments', 'maintenance_notes', 'inspections', 'complaints', 'complaint_responses', 'record_history'] },
  { id: 'notices', title: 'Notices', tables: ['notices', 'notice_recipients'] },
];

const TABLES = {
  roles: { purpose: 'The seven fixed user roles. Read-only for the application.', cols: {
    role_id: 'Role number (1 Administrator ... 7 Accountant)', name: 'Role name, unique', description: 'What the role may do' } },
  users: { purpose: 'Every person who can sign in: staff of all six staff roles and tenants.', cols: {
    user_id: 'User number', email: 'Sign-in email; unique without regard to upper/lower case', password_hash: 'bcrypt hash of the password (cost 12); the password itself is never stored',
    full_name: 'Name shown in the application', phone: 'Contact number', role_id: 'The one role of this user', is_active: 'FALSE = deactivated; cannot sign in, sessions ended',
    failed_login_count: 'Wrong passwords in a row; 5 locks the account', locked_until: 'Sign-in refused until this time (lockout)',
    must_change_password: 'TRUE while the user still has a temporary password', password_changed_at: 'When the user last chose a password',
    created_by: 'Administrator who created the account (empty for registrations and the first accounts)',
    mfa_enabled: 'TRUE once the user has enrolled an authenticator app', mfa_secret_enc: 'Authenticator secret, encrypted with AES-256-GCM (key outside the database)',
    mfa_enrolled_at: 'When MFA was set up', mfa_last_step: 'Last accepted 30-second code step; stops a code being used twice',
    mfa_failed_count: 'Wrong MFA codes in a row', mfa_locked_until: 'MFA attempts refused until this time' } },
  session: { purpose: 'Server-side sign-in sessions (one row per browser session). The browser only holds a random session id in an HttpOnly cookie.', cols: {
    sid: 'Random session id (the cookie value)', sess: 'Session data: user id, role, CSRF token, MFA state', expire: 'When the session ends (30 minutes after the last request)' } },
  mfa_recovery_codes: { purpose: 'One-time recovery codes for signing in without the authenticator app.', cols: {
    code_id: 'Code number', user_id: 'Owner of the code', code_hash: 'scrypt hash of the code (with salt); the code itself is shown once and never stored', used_at: 'When the code was used; empty = still valid' } },
  password_history: { purpose: 'Earlier password hashes, so a user cannot reuse any of their last 5 passwords (migration 014). Add-only for the application.', cols: {
    history_id: 'Row number', user_id: 'Whose earlier password', password_hash: 'The earlier bcrypt hash (must start with $2)', created_at: 'When that password stopped being used' } },
  tenant_registrations: { purpose: 'Public self-registration of prospective tenants, reviewed by an Administrator. Never deleted; Approved and Rejected are final.', cols: {
    registration_id: 'Registration number', reference_no: 'Reference given to the applicant to check the status; unique', email: 'Applicant email (one open registration per email)',
    full_name: 'Applicant name', phone: 'Applicant phone', birth_date: 'Birth date; the applicant must be 18 or older', address_prev: 'Previous address',
    emergency_contact_name: 'Emergency contact name', emergency_contact_phone: 'Emergency contact phone',
    status: 'Pending Approval, Needs Correction, Approved or Rejected', reviewed_by: 'Administrator who reviewed it', reviewed_at: 'When it was reviewed',
    review_notes: 'Reason or instructions for the applicant', user_id: 'Account created on approval (only when Approved)', submitted_at: 'When it was submitted' } },
  audit_logs: { purpose: 'Append-only record of security and business events (sign-ins, failures, role changes, approvals, payments ...). Cannot be changed or deleted.', cols: {
    audit_id: 'Event number', occurred_at: 'When it happened', actor_user_id: 'Who did it (empty for anonymous events such as a failed sign-in)',
    action: 'Event code, for example LOGIN_FAILED, LEASE_APPROVED, PASSWORD_REUSE_REFUSED', entity_type: 'Kind of record affected', entity_id: 'Number of the record affected',
    outcome: 'SUCCESS, FAILURE or DENIED', ip_address: 'Client IP address', details: 'Extra facts as JSON; never passwords, codes or tokens' } },
  system_settings: { purpose: 'Small set of settings an Administrator can change.', cols: {
    key: 'Setting name, for example lease_expiry_warning_days', value: 'Setting value' } },
  properties: { purpose: 'A rental property (a building complex or a single building).', cols: {
    property_id: 'Property number', name: 'Property name (unique together with the address)', address_line: 'Street address', city: 'City',
    property_type: 'Apartment, Condominium, Commercial or Mixed-Use', description: 'Free description', owner_user_id: 'The Property Owner account' } },
  property_staff: { purpose: 'Which staff members work on which property. Managers, leasing officers, accountants and maintenance staff only see their assigned properties.', cols: {
    user_id: 'Staff member', property_id: 'Property', assigned_at: 'When the assignment was made' } },
  buildings: { purpose: 'Buildings inside a property.', cols: {
    building_id: 'Building number', property_id: 'Property it belongs to', name: 'Building name, unique within the property', floors: 'Number of floors' } },
  units: { purpose: 'A rentable unit. Its shown status (Occupied, Vacant ...) is calculated from leases in the view v_unit_occupancy.', cols: {
    unit_id: 'Unit number (internal)', building_id: 'Building it is in', unit_number: 'Unit label, unique within the building', unit_type: 'Studio, 1BR, 2BR, 3BR, Commercial or Other',
    floor_area_sqm: 'Floor area in square metres', rental_rate: 'Asking monthly rent', manual_status: 'Status set by staff: Available, Reserved or Under Maintenance' } },
  property_photos: { purpose: 'Photo gallery of a property. Files are stored outside the web folder; photos are hidden, never deleted.', cols: {
    photo_id: 'Photo number', property_id: 'Property shown', stored_filename: 'Random file name chosen by the server; unique', original_filename: 'Name of the uploaded file',
    mime_type: 'image/jpeg, image/png or image/webp (checked from the file content)', size_bytes: 'File size, at most 5 MB', sha256: 'SHA-256 checksum of the file',
    caption: 'Caption', sort_order: 'Display order', is_cover: 'TRUE for the one cover photo of the property', uploaded_by: 'Who uploaded it', uploaded_at: 'When it was uploaded',
    removed_at: 'When it was hidden', removed_by: 'Who hid it',
    file_data: 'The image itself when files are kept in the database (cloud instance, FILE_STORAGE=database); empty when the file is on disk' } },
  tenants: { purpose: 'Tenant profile; exactly one per tenant user account.', cols: {
    tenant_id: 'Tenant number', user_id: 'The tenant\'s user account (unique)', birth_date: 'Birth date', address_prev: 'Previous address',
    emergency_contact_name: 'Emergency contact name', emergency_contact_phone: 'Emergency contact phone' } },
  rental_applications: { purpose: 'A request by a tenant to rent a unit; decided by a Leasing Officer. Never deleted.', cols: {
    application_id: 'Application number', applicant_user_id: 'Tenant user who applied', unit_id: 'Unit applied for', desired_start_date: 'Wanted move-in date',
    occupants: 'Number of occupants', remarks: 'Applicant remarks', status: 'Pending, Under Review, Approved, Rejected, Withdrawn or Cancelled',
    decided_by: 'Staff member who decided', decided_at: 'When it was decided', decision_notes: 'Decision notes', submitted_at: 'When it was submitted',
    cancelled_at: 'When an approved application was cancelled', cancelled_by: 'Who cancelled it', cancellation_reason: 'Why', cancellation_source: 'Tenant or Staff' } },
  leases: { purpose: 'The rental agreement between a tenant and a unit, from draft to approval to its end. Never deleted; locked once approved.', cols: {
    lease_id: 'Lease number', tenant_id: 'Tenant', unit_id: 'Unit', application_id: 'Approved application it came from (if any)',
    start_date: 'First day', end_date: 'Last day (after the start)', monthly_rent: 'Monthly rent', deposit: 'Security deposit', rent_due_day: 'Day of the month rent is due (1-28)',
    status: 'Draft, Pending Approval, Active, Expired, Terminated or Cancelled', prepared_by: 'Who prepared the draft', approved_by: 'Manager who approved it (not the preparer)',
    approved_at: 'When it was approved', terminated_at: 'When it was terminated early', termination_reason: 'Why it was terminated',
    cancelled_at: 'When a draft was cancelled', cancelled_by: 'Who cancelled the draft', cancellation_reason: 'Why the draft was cancelled',
    renewal_of: 'The lease this one renews (same tenant and unit, starts after it ends)' } },
  lease_amendments: { purpose: 'A requested change to an active lease (new end date and/or rent). Approved, rejected or cancelled once; never deleted.', cols: {
    amendment_id: 'Amendment number', lease_id: 'Lease to change', new_end_date: 'Requested new end date', new_monthly_rent: 'Requested new rent', reason: 'Why the change is needed',
    requested_by: 'Who requested it', approved_by: 'Who approved it (not the requester)', approved_at: 'When it was approved and applied',
    rejected_at: 'When it was rejected', rejected_by: 'Who rejected it (not the requester)', cancelled_at: 'When the requester cancelled it', cancelled_by: 'The requester',
    decision_reason: 'Reason for a rejection or cancellation' } },
  contracts: { purpose: 'Signed contract files of a lease, with version numbers. Permanent: cannot be changed or deleted.', cols: {
    contract_id: 'Contract file number', lease_id: 'Lease', title: 'Document title', stored_filename: 'Random file name chosen by the server; unique', original_filename: 'Name of the uploaded file',
    mime_type: 'application/pdf, image/png or image/jpeg (checked from the file content)', size_bytes: 'File size, at most 10 MB', sha256: 'SHA-256 checksum of the file',
    version_no: 'Version of this document for the lease', signed_at: 'Date signed', uploaded_by: 'Who uploaded it', uploaded_at: 'When it was uploaded',
    file_data: 'The file itself when files are kept in the database (cloud instance, FILE_STORAGE=database); empty when the file is on disk' } },
  rent_bills: { purpose: 'Monthly rent bill of a lease. Voided, never deleted; locked once a payment is applied.', cols: {
    rent_bill_id: 'Bill number', lease_id: 'Lease billed', period_start: 'First day of the period (one bill per lease and period)', period_end: 'Last day of the period',
    due_date: 'Due date', amount: 'Amount due', voided_at: 'When the bill was voided', created_by: 'Accountant who created it' } },
  utility_bills: { purpose: 'Utility bill of a lease (electricity, water ...). Same rules as rent bills.', cols: {
    utility_bill_id: 'Bill number', lease_id: 'Lease billed', utility_type: 'Electricity, Water, Internet, Gas or Other', period_start: 'First day of the period',
    period_end: 'Last day of the period', due_date: 'Due date', amount: 'Amount due', voided_at: 'When the bill was voided', created_by: 'Accountant who created it' } },
  payments: { purpose: 'Money received for a lease. Permanent: a mistake is corrected by reversing the payment, never by editing or deleting it.', cols: {
    payment_id: 'Payment number', lease_id: 'Lease paid for', amount: 'Amount received', method: 'Cash, Bank Transfer, Check or Other',
    reference_no: 'Bank or check reference; unique per method', paid_on: 'Date paid (not in the future)', recorded_by: 'Accountant who recorded it', recorded_at: 'When it was recorded',
    reversed_at: 'When it was reversed', reversal_reason: 'Why it was reversed' } },
  payment_allocations: { purpose: 'How a payment is split over bills. Each row pays one rent bill or one utility bill. Permanent.', cols: {
    allocation_id: 'Allocation number', payment_id: 'Payment', rent_bill_id: 'Rent bill paid (or empty)', utility_bill_id: 'Utility bill paid (or empty)', amount: 'Part of the payment applied' } },
  deposit_transactions: { purpose: 'Security deposit records of a lease: received, refunded, kept or carried over to the renewal. Never more received than the lease deposit, never more returned than is held. Permanent: a mistake is reversed, never edited or deleted (migration 016).', cols: {
    txn_id: 'Record number', lease_id: 'Lease whose deposit it is', kind: 'Received, Refunded, Kept or Carried over', amount: 'Amount', method: 'Cash, Bank Transfer, Check or Other (only for Received and Refunded)',
    reference_no: 'Bank or receipt reference', txn_date: 'Date (not in the future)', reason: 'Why part of the deposit was kept (required for Kept), or a note', to_lease_id: 'Renewal the deposit was carried over to (only for Carried over)',
    recorded_by: 'Accountant who recorded it', recorded_at: 'When it was recorded', reversed_at: 'When it was reversed', reversal_reason: 'Why it was reversed' } },
  maintenance_requests: { purpose: 'A repair request for a unit. Never deleted.', cols: {
    request_id: 'Request number', unit_id: 'Unit', submitted_by: 'Who reported it', category: 'Plumbing, Electrical, Appliance, Structural, Pest or Other',
    priority: 'Priority set by staff: Low, Normal, High or Urgent', description: 'Description of the problem', status: 'Pending, Assigned, In Progress, Completed or Cancelled',
    completed_at: 'When it was completed (only when Completed)', title: 'Short title', reported_urgency: 'Urgency given by the person reporting' } },
  maintenance_assignments: { purpose: 'Which maintenance staff member works on a request; one current assignment per request, earlier ones kept.', cols: {
    assignment_id: 'Assignment number', request_id: 'Request', staff_user_id: 'Maintenance staff member', assigned_by: 'Who assigned', assigned_at: 'When', notes: 'Instructions', is_current: 'TRUE for the current assignment' } },
  maintenance_notes: { purpose: 'Progress notes on a maintenance request. Permanent.', cols: {
    note_id: 'Note number', request_id: 'Request', author_id: 'Who wrote it', body: 'Note text (1-2000 characters)' } },
  inspections: { purpose: 'A scheduled inspection of a unit.', cols: {
    inspection_id: 'Inspection number', unit_id: 'Unit', inspector_id: 'Staff member who inspects', scheduled_for: 'Date', status: 'Scheduled, Completed or Cancelled',
    findings: 'What was found', notes: 'Notes' } },
  complaints: { purpose: 'A complaint by a tenant. Never deleted.', cols: {
    complaint_id: 'Complaint number', tenant_id: 'Tenant who complained', unit_id: 'Unit concerned (optional)', category: 'Noise, Neighbor, Facilities, Billing, Staff or Other',
    description: 'Description', status: 'Open, Under Review, Resolved, Closed or Withdrawn', assigned_to: 'Staff member handling it', resolution: 'How it was resolved (required when Resolved or Closed)',
    resolved_at: 'When it was resolved', title: 'Short title', withdrawn_at: 'When the tenant withdrew it', withdrawal_reason: 'Why it was withdrawn' } },
  complaint_responses: { purpose: 'Messages on a complaint between tenant and staff. Permanent.', cols: {
    response_id: 'Response number', complaint_id: 'Complaint', author_id: 'Who wrote it', body: 'Message text (1-2000 characters)' } },
  record_history: { purpose: 'Permanent activity history of maintenance requests, complaints, applications, leases, amendments and inspections (who did what, when, why).', cols: {
    history_id: 'History entry number', maintenance_request_id: 'Maintenance request concerned', complaint_id: 'Complaint concerned', application_id: 'Application concerned',
    lease_id: 'Lease concerned', amendment_id: 'Amendment concerned', inspection_id: 'Inspection concerned', actor_user_id: 'Who did it', event_type: 'Kind of event',
    summary: 'Plain sentence, safe to show to the tenant', changes: 'Old and new values (staff only)', reason: 'Reason given (staff only)',
    tenant_visible: 'TRUE if the tenant may see this entry (set by the server)' } },
  notices: { purpose: 'A notice sent to one or more users (rent due, lease expiry, maintenance, inspection, general).', cols: {
    notice_id: 'Notice number', notice_type: 'Rent Due, Lease Expiry, Maintenance, Inspection or General', title: 'Title', body: 'Text',
    created_by: 'Who sent it (empty for automatic reminders)', dedupe_key: 'Key that stops the same automatic reminder being sent twice' } },
  notice_recipients: { purpose: 'Who received a notice and whether they have read it.', cols: {
    notice_id: 'Notice', user_id: 'Recipient', read_at: 'When it was read; empty = unread' } },
};

module.exports = { COMMON, GROUPS, TABLES };
