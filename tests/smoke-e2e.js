// Phase 5: end-to-end integration test. One complete story across the roles, through the API:
//   registration -> Administrator approval -> first sign-in with the temporary password (must change it) -> application
//   -> review and approval -> lease from the application -> manager approval -> contract upload and download
//   -> rent bill -> payment -> maintenance request (assigned, worked, completed) -> complaint (assigned, answered,
//   follow-up, resolved) -> notice to the tenant -> dashboards -> audit log.
// Start the server first (registration limits raised), for example:
//   $env:LOGIN_RATE_MAX='500'; $env:REG_SUBMIT_MAX='500'; $env:REG_STATUS_MAX='500'; npm start
// Then: node tests/smoke-e2e.js <demo password>
// Works with MFA_REQUIRED=false and true: with MFA on, the shared client sets up MFA for the new tenant account and
// keeps its secret in tests/.mfa-secrets.json (ignored by Git), like the other tests.
//
// Test data: one new property per run ("E2E test") with one unit; the demo manager, leasing officer and accountant are
// assigned to it. One new tenant account (e2e.<number>@demo.test) is created through registration.
// At the end the lease is terminated, the property archived, the staff assignments removed and the test tenant account
// deactivated. Records that cannot be deleted stay behind, tied to the test property or the test tenant: the
// registration, application, contract, paid rent bill and payment (financial records are never deleted), the
// completed maintenance request, the resolved complaint, history, notices and audit rows.
// Demo records are only read. The clean-up block runs even when a check fails or the test stops with an error;
// anything it could not undo is printed as "CLEAN-UP FAILED".
const { client, check, summary, iso, has, readAll } = require('./helpers');

(async () => {
  const admin = client(), manager = client(), leasing = client(), acct = client(), maint = client(), pub = client(), tenant = client();
  await Promise.all([admin.login('admin@demo.test'), manager.login('manager@demo.test'), leasing.login('leasing@demo.test'),
    acct.login('accountant@demo.test'), maint.login('maint@demo.test')]);
  await pub.initCsrf();
  const uniq = Date.now() % 1000000;
  const idOf = async (c) => (await c.call('GET', '/api/auth/me')).data.user;
  const [mgrUser, leasingUser, acctUser, maintUser] = await Promise.all([idOf(manager), idOf(leasing), idOf(acct), idOf(maint)]);
  const email = `e2e.${uniq}@demo.test`;
  const auditHas = async (action, id) => {
    const r = await admin.call('GET', `/api/admin/audit-logs?action=${action}&limit=50`);
    return r.status === 200 && r.data.data.some((a) => String(a.entity_id) === String(id));
  };

  // Everything the clean-up block must undo, and the state it is in.
  let pid = null, tenantUserId = null, appId = null, appStatus = null, leaseId = null, leaseStatus = null,
      billId = null, billPaid = false, reqId = null, reqOpen = false, compId = null, compOpen = false;

  try {
    // ======================= set-up =======================
    console.log('Set-up: a test property with the demo staff and one unit');
    let r = await admin.call('POST', '/api/properties', { name: 'E2E test ' + uniq, address_line: `${uniq} Story Lane`, city: 'Demo City', property_type: 'Apartment', manager_user_id: mgrUser.id });
    if (r.status !== 201) throw new Error('Could not create the test property: ' + r.status + JSON.stringify(r.data));
    pid = r.data.data.property_id;
    for (const [u, label] of [[leasingUser, 'leasing officer'], [acctUser, 'accountant']]) {
      r = await admin.call('POST', '/api/admin/property-staff', { user_id: u.id, property_id: pid });
      if (r.status !== 201) throw new Error(`Could not assign the ${label}: ${r.status}`);
    }
    r = await manager.call('POST', `/api/properties/${pid}/buildings`, { name: 'Story Block', floors: 2 });
    if (r.status !== 201) throw new Error('Could not create the building: ' + r.status);
    r = await manager.call('POST', `/api/buildings/${r.data.data.building_id}/units`, { unit_number: 'E' + uniq, unit_type: '1BR', rental_rate: '5500' });
    if (r.status !== 201) throw new Error('Could not create the unit: ' + r.status + JSON.stringify(r.data));
    const U = r.data.data.unit_id;

    // ======================= 1. registration =======================
    console.log('1. Registration and approval');
    r = await pub.call('POST', '/api/registrations', { email, full_name: 'E2E Tenant ' + uniq, phone: '+63 912 000 1111', birth_date: '1994-06-15',
      address_prev: '1 Previous St', emergency_contact_name: 'E2E Contact', emergency_contact_phone: '0917 111 2222' });
    check('visitor submits a registration (201) and gets a reference number', r.status === 201 && /^REG-/.test(r.data.data.reference_no), r.status + JSON.stringify(r.data));
    const ref = r.data.data.reference_no;
    r = await pub.call('POST', '/api/registrations/status', { reference_no: ref, email });
    check('status lookup with reference and email: Pending Approval', r.status === 200 && r.data.data.status === 'Pending Approval', JSON.stringify(r.data));
    r = await admin.call('GET', `/api/admin/registrations?search=${encodeURIComponent(email)}`);
    const regId = r.data.data && r.data.data[0] && r.data.data[0].registration_id;
    check('Administrator finds the registration', r.status === 200 && !!regId, r.status);
    r = await admin.call('POST', `/api/admin/registrations/${regId}/approve`, { notes: 'E2E approval' });
    check('Administrator approves (200) and receives a temporary password', r.status === 200 && typeof r.data.temporaryPassword === 'string', r.status);
    const temp = r.data.temporaryPassword;
    tenantUserId = r.data.data && r.data.data.user_id;
    r = await pub.call('POST', '/api/registrations/status', { reference_no: ref, email });
    check('status lookup now says Approved', r.status === 200 && r.data.data.status === 'Approved');

    // ======================= 2. first sign-in =======================
    console.log('2. First sign-in with the temporary password');
    const first = await tenant.login(email, temp);
    check('the new tenant signs in and must change the password', first.user && first.user.role === 'Tenant' && first.mustChangePassword === true, JSON.stringify(first).slice(0, 120));
    r = await tenant.call('GET', '/api/dashboard');
    check('before the change, ordinary pages are refused (403 PASSWORD_CHANGE_REQUIRED)', r.status === 403 && r.data.code === 'PASSWORD_CHANGE_REQUIRED', r.status + JSON.stringify(r.data));
    const newPw = 'E2eTenant#' + uniq + 'q';
    r = await tenant.call('POST', '/api/auth/change-password', { currentPassword: temp, newPassword: newPw });
    check('the tenant chooses a new password (200)', r.status === 200, r.status + JSON.stringify(r.data));
    r = await tenant.call('GET', '/api/dashboard');
    check('the tenant dashboard opens, with no lease yet', r.status === 200 && r.data.role === 'Tenant' && r.data.lease === null, r.status);
    r = await tenant.call('GET', '/api/tenants/me');
    check('the tenant profile came from the registration', r.status === 200 && r.data.data.birth_date === '1994-06-15', JSON.stringify(r.data).slice(0, 150));
    const tenantId = r.data.data && r.data.data.tenant_id;

    // ======================= 3. application =======================
    console.log('3. Application, review and approval');
    check('the new unit is offered to the tenant', has((await readAll(tenant, '/api/available-units')).data.data, 'unit_id', U));
    r = await tenant.call('POST', '/api/applications', { unit_id: U, desired_start_date: iso(7), occupants: 2, remarks: 'E2E application' });
    check('the tenant applies (201)', r.status === 201, r.status + JSON.stringify(r.data));
    appId = r.data.data && r.data.data.application_id; appStatus = 'Pending';
    check('the tenant dashboard counts the open application', (await tenant.call('GET', '/api/dashboard')).data.open_applications === 1);
    check('the manager sees it in the list', has((await readAll(manager, `/api/applications?tenantId=${tenantId}`)).data.data, 'application_id', appId));
    r = await leasing.call('POST', `/api/applications/${appId}/review`);
    check('the leasing officer starts the review (200)', r.status === 200, r.status);
    appStatus = 'Under Review';
    r = await manager.call('POST', `/api/applications/${appId}/decide`, { decision: 'Approved', notes: 'E2E approved' });
    check('the manager approves the application (200)', r.status === 200, r.status + JSON.stringify(r.data));
    if (r.status === 200) appStatus = 'Approved';
    r = await tenant.call('GET', `/api/applications/${appId}`);
    check('the tenant sees Approved', r.status === 200 && r.data.data.status === 'Approved');
    check('the tenant history shows no reasons or old and new values', r.status === 200 && r.data.data.history.length >= 3
      && r.data.data.history.every((x) => !('reason' in x) && !('changes' in x) && !('actor_name' in x)), JSON.stringify(r.data.data && r.data.data.history).slice(0, 200));
    check('the unit is no longer offered (held for the applicant)', !has((await readAll(tenant, '/api/available-units')).data.data, 'unit_id', U));

    // ======================= 4. lease =======================
    console.log('4. Lease from the application');
    r = await leasing.call('POST', '/api/leases', { application_id: appId, start_date: iso(0), end_date: iso(365) });
    check('the leasing officer drafts the lease from the application (201)', r.status === 201, r.status + JSON.stringify(r.data));
    leaseId = r.data.data && r.data.data.lease_id; leaseStatus = 'Draft';
    r = await leasing.call('POST', `/api/leases/${leaseId}/submit`);
    check('the lease is submitted for approval (200)', r.status === 200, r.status);
    if (r.status === 200) leaseStatus = 'Pending Approval';
    r = await leasing.call('POST', `/api/leases/${leaseId}/approve`);
    check('the leasing officer cannot approve (403)', r.status === 403, r.status);
    r = await manager.call('POST', `/api/leases/${leaseId}/approve`);
    check('the manager approves the lease (200)', r.status === 200, r.status + JSON.stringify(r.data));
    if (r.status === 200) leaseStatus = 'Active';
    r = await tenant.call('GET', `/api/leases/${leaseId}`);
    check('the tenant sees the Active lease at the unit rent', r.status === 200 && r.data.data.status === 'Active' && Number(r.data.data.monthly_rent) === 5500, JSON.stringify(r.data).slice(0, 150));
    r = await tenant.call('GET', '/api/dashboard');
    check('the tenant dashboard shows the lease', r.status === 200 && r.data.lease && Number(r.data.lease.lease_id) === Number(leaseId));

    // ======================= 5. contract =======================
    console.log('5. Contract upload and download');
    const pdf = Buffer.from(`%PDF-1.4\n% E2E ${uniq}\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`);
    r = await leasing.upload(`/api/leases/${leaseId}/contracts`, { title: 'Lease Agreement', signed_at: iso(0) }, { name: 'e2e-lease.pdf', type: 'application/pdf', data: pdf });
    check('the leasing officer uploads the signed contract (201)', r.status === 201, r.status + JSON.stringify(r.data));
    r = await tenant.call('GET', `/api/leases/${leaseId}/contracts`);
    const contractId = r.data.data && r.data.data[0] && r.data.data[0].contract_id;
    check('the tenant sees the contract', r.status === 200 && !!contractId, r.status);
    r = await tenant.raw('GET', `/api/contracts/${contractId}/download`);
    check('the tenant downloads exactly the uploaded file', r.status === 200 && Buffer.compare(r.body, pdf) === 0, r.status);

    // ======================= 6. billing and payment =======================
    console.log('6. Rent bill and payment');
    r = await acct.call('POST', '/api/rent-bills', { lease_id: leaseId, period_start: iso(0), period_end: iso(29), due_date: iso(5) });
    check('the accountant creates the first rent bill (201)', r.status === 201, r.status + JSON.stringify(r.data));
    billId = r.data.data && r.data.data.bill_id;
    r = await tenant.call('GET', `/api/rent-bills/${billId}`);
    check('the tenant sees the bill as Unpaid for 5,500', r.status === 200 && r.data.data.status === 'Unpaid' && Number(r.data.data.amount) === 5500, JSON.stringify(r.data).slice(0, 150));
    check('the tenant dashboard shows 5,500 outstanding', Number((await tenant.call('GET', '/api/dashboard')).data.rent.outstanding) === 5500);
    r = await acct.call('POST', '/api/payments', { lease_id: leaseId, amount: '5500', method: 'Bank Transfer', reference_no: 'E2E-' + uniq, paid_on: iso(0),
      allocations: [{ rent_bill_id: billId, amount: '5500' }] });
    check('the accountant records the full payment (201)', r.status === 201, r.status + JSON.stringify(r.data));
    const paymentId = r.data.data && r.data.data.payment_id;
    billPaid = r.status === 201;
    r = await tenant.call('GET', `/api/rent-bills/${billId}`);
    check('the bill is now Paid', r.status === 200 && r.data.data.status === 'Paid' && Number(r.data.data.outstanding) === 0, JSON.stringify(r.data).slice(0, 150));
    r = await tenant.call('GET', `/api/payments/${paymentId}`);
    check('the tenant sees the payment, without who recorded it', r.status === 200 && r.data.data.recorded_by_name === undefined && r.data.data.allocations.length === 1);
    r = await readAll(acct, `/api/reports/payments?from=${iso(-1)}&to=${iso(1)}`);
    check('the payments report includes it', r.status === 200 && has(r.data.data, 'payment_id', paymentId), r.status);

    // ======================= 7. maintenance =======================
    console.log('7. Maintenance request from report to completion');
    r = await tenant.call('POST', '/api/maintenance', { unit_id: U, category: 'Plumbing', title: 'E2E dripping tap ' + uniq, reported_urgency: 'High', description: 'The kitchen tap drips.' });
    check('the tenant reports a problem (201)', r.status === 201, r.status + JSON.stringify(r.data));
    reqId = r.data.data && r.data.data.request_id; reqOpen = r.status === 201;
    r = await manager.call('POST', `/api/maintenance/${reqId}/assign`, { staff_user_id: maintUser.id, notes: 'E2E assignment' });
    check('the manager assigns it to maintenance staff (200)', r.status === 200, r.status + JSON.stringify(r.data));
    r = await maint.call('POST', `/api/maintenance/${reqId}/status`, { status: 'In Progress' });
    check('maintenance staff start the work (200)', r.status === 200, r.status);
    r = await maint.call('POST', `/api/maintenance/${reqId}/status`, { status: 'Completed', note: 'Washer replaced.' });
    check('maintenance staff complete it (200)', r.status === 200, r.status);
    if (r.status === 200) reqOpen = false;
    r = await tenant.call('GET', `/api/maintenance/${reqId}`);
    check('the tenant sees Completed, without internal work notes', r.status === 200 && r.data.data.status === 'Completed' && r.data.data.notes === undefined);
    check('the tenant history shows no reasons or old and new values', r.status === 200 && r.data.data.history.every((x) => !('reason' in x) && !('changes' in x)));

    // ======================= 8. complaint =======================
    console.log('8. Complaint from filing to resolution');
    r = await tenant.call('POST', '/api/complaints', { category: 'Noise', title: 'E2E late music ' + uniq, description: 'Music after midnight.' });
    check('the tenant files a complaint (201; the only leased unit is used)', r.status === 201, r.status + JSON.stringify(r.data));
    compId = r.data.data && r.data.data.complaint_id; compOpen = r.status === 201;
    r = await manager.call('GET', `/api/complaints/${compId}/assignees`);
    check('the assignee list offers the leasing officer', r.status === 200 && has(r.data.data, 'user_id', leasingUser.id));
    r = await manager.call('POST', `/api/complaints/${compId}/assign`, { user_id: leasingUser.id });
    check('the manager assigns it to the leasing officer (200)', r.status === 200, r.status);
    r = await leasing.call('POST', `/api/complaints/${compId}/respond`, { body: 'We will speak to the neighbour.' });
    check('the leasing officer responds (201)', r.status === 201, r.status);
    r = await tenant.call('POST', `/api/complaints/${compId}/follow-up`, { body: 'Thank you, it is quieter.' });
    check('the tenant sends a follow-up (201)', r.status === 201, r.status);
    r = await leasing.call('POST', `/api/complaints/${compId}/resolve`, { status: 'Resolved', resolution: 'Neighbour agreed to keep it down.' });
    check('the assigned leasing officer resolves it (200)', r.status === 200, r.status);
    if (r.status === 200) compOpen = false;
    r = await tenant.call('GET', `/api/complaints/${compId}`);
    check('the tenant sees Resolved with both messages', r.status === 200 && r.data.data.status === 'Resolved' && r.data.data.responses.length === 2);

    // ======================= 9. notices =======================
    console.log('9. Notices');
    const unreadBefore = (await tenant.call('GET', '/api/notices/unread-count')).data.unread;
    r = await manager.call('POST', '/api/notices', { tenant_id: tenantId, notice_type: 'General', title: 'E2E welcome ' + uniq, body: 'Welcome to your new home.' });
    check('the manager sends a notice to the new tenant (201, 1 recipient)', r.status === 201 && r.data.data.recipients === 1, r.status + JSON.stringify(r.data));
    const noticeId = r.data.data && r.data.data.notice_id;
    check('the unread count goes up by one', (await tenant.call('GET', '/api/notices/unread-count')).data.unread === unreadBefore + 1);
    const inbox = (await readAll(tenant, '/api/notices')).data.data;
    check('the tenant inbox has the notice and the automatic ones (maintenance completed, complaint resolved)',
      has(inbox, 'notice_id', noticeId) && inbox.some((n) => n.title === 'Maintenance request completed') && inbox.some((n) => n.title === 'Your complaint was resolved'));
    r = await tenant.call('POST', `/api/notices/${noticeId}/read`);
    check('the tenant marks it read (200), and the count goes down again', r.status === 200 && (await tenant.call('GET', '/api/notices/unread-count')).data.unread === unreadBefore);

    // ======================= 10. dashboards and audit =======================
    console.log('10. Dashboards and the audit trail');
    r = await tenant.call('GET', '/api/dashboard');
    check('tenant dashboard: lease, nothing owed, nothing open', r.status === 200 && !!r.data.lease && Number(r.data.rent.outstanding) === 0
      && r.data.open_maintenance_requests === 0 && r.data.open_complaints === 0 && r.data.open_applications === 0, JSON.stringify(r.data).slice(0, 250));
    r = await manager.call('GET', '/api/dashboard');
    check('manager dashboard answers with portfolio and lease counts', r.status === 200 && r.data.portfolio.properties >= 1 && r.data.leases.Active >= 1, r.status);
    r = await acct.call('GET', '/api/dashboard');
    check('accountant dashboard counts this month\'s payments', r.status === 200 && r.data.this_month.payments_recorded >= 1, r.status);
    r = await admin.call('GET', `/api/leases/${leaseId}`);
    check('the Administrator still cannot open the lease (403, separation of duties)', r.status === 403, r.status);
    check('audit: registration approval recorded', await auditHas('REGISTRATION_APPROVED', regId));
    check('audit: lease approval recorded', await auditHas('LEASE_APPROVED', leaseId));
    check('audit: payment recorded', await auditHas('PAYMENT_RECORDED', paymentId));
    check('audit: maintenance completion recorded', await auditHas('MAINTENANCE_STATUS_COMPLETED', reqId));
  } catch (e) {
    check('test ran to the end without an error', false, e.message);
  } finally {
    // ======================= clean-up (always runs) =======================
    console.log('Clean-up');
    const step = async (label, fn) => {
      try { const r = await fn(); if (r && r.status >= 400 && r.status !== 404 && r.status !== 409) console.log(`  CLEAN-UP FAILED: ${label} (${r.status} ${JSON.stringify(r.data)})`); return r; }
      catch (e) { console.log(`  CLEAN-UP FAILED: ${label} (${e.message})`); return null; }
    };
    if (compId && compOpen) await step('withdraw the test complaint', () => tenant.call('POST', `/api/complaints/${compId}/withdraw`, { reason: 'E2E clean-up' }));
    if (reqId && reqOpen) await step('cancel the test maintenance request', () => manager.call('POST', `/api/maintenance/${reqId}/status`, { status: 'Cancelled', note: 'E2E clean-up' }));
    if (billId && !billPaid) await step('void the unpaid test bill', () => acct.call('POST', `/api/rent-bills/${billId}/void`, { reason: 'E2E clean-up' }));
    if (leaseId && leaseStatus === 'Active') await step('terminate the test lease', () => manager.call('POST', `/api/leases/${leaseId}/terminate`, { reason: 'E2E clean-up' }));
    if (leaseId && ['Draft', 'Pending Approval'].includes(leaseStatus)) console.log(`  NOTE: test lease ${leaseId} stayed "${leaseStatus}" (drafts cannot be cancelled before P5); the property may stay active.`);
    if (appId && !leaseId && ['Pending', 'Under Review'].includes(appStatus)) await step('withdraw the test application', () => tenant.call('POST', `/api/applications/${appId}/withdraw`));
    if (appId && !leaseId && appStatus === 'Approved') await step('cancel the approved test application', () => tenant.call('POST', `/api/applications/${appId}/cancel`, { reason: 'E2E clean-up' }));
    if (pid) {
      // Archive while the manager is still assigned, then remove the staff.
      const arch = await step('archive the test property', () => admin.call('POST', `/api/properties/${pid}/archive`));
      if (arch && arch.status === 409 && !/already archived/i.test(JSON.stringify(arch.data))) console.log(`  CLEAN-UP FAILED: archive the test property (${JSON.stringify(arch.data)})`);
      await step('remove the accountant', () => admin.call('DELETE', '/api/admin/property-staff', { user_id: acctUser.id, property_id: pid }));
      await step('remove the leasing officer', () => admin.call('DELETE', '/api/admin/property-staff', { user_id: leasingUser.id, property_id: pid }));
      await step('remove the manager', () => admin.call('DELETE', '/api/admin/property-staff', { user_id: mgrUser.id, property_id: pid }));
    }
    if (tenantUserId) await step('deactivate the test tenant account', () => admin.call('POST', `/api/admin/users/${tenantUserId}/deactivate`));
    summary();
  }
})().catch((e) => { console.error(e); process.exit(1); });
