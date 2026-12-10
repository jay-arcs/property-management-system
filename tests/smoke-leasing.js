const { client, check, summary, iso, has } = require('./helpers');

(async () => {
  const tenant1 = client(), tenant2 = client(), manager = client(), leasing = client(), acct = client(), maint = client();
  await Promise.all([
    tenant1.login('tenant1@demo.test'), tenant2.login('tenant2@demo.test'), manager.login('manager@demo.test'),
    leasing.login('leasing@demo.test'), acct.login('accountant@demo.test'), maint.login('maint@demo.test'),
  ]);
  const uniq = Date.now() % 1000000;

  // fresh units so the test is repeatable
  let r = await manager.call('POST', '/api/buildings/1/units', { unit_number: 'T' + uniq, unit_type: '1BR', rental_rate: '9000' });
  const U = r.data.data.unit_id;
  r = await manager.call('POST', '/api/buildings/1/units', { unit_number: 'S' + uniq, unit_type: '1BR', rental_rate: '9000' });
  const U2 = r.data.data.unit_id;

  console.log('Browsing and applying');
  // CHANGED in P4: every page is read. Each run adds vacant test units, so after many runs the new unit is past
  // the first 50 rows (the server sends at most 50 per page).
  const offered = [];
  let status = 200;
  for (let page = 1; page < 100; page++) {
    r = await tenant2.call('GET', `/api/available-units?limit=50&page=${page}`);
    if (r.status !== 200) { status = r.status; break; }
    offered.push(...r.data.data);
    if (offered.length >= r.data.total || !r.data.data.length) break;
  }
  check('tenant sees available units incl. new vacant unit', status === 200 && has(offered, 'unit_id', U), `${status}, ${offered.length} units read`);
  r = await maint.call('GET', '/api/available-units');
  check('maintenance staff cannot browse units (403)', r.status === 403, r.status);
  r = await tenant2.call('POST', '/api/applications', { unit_id: U, desired_start_date: iso(-3), occupants: 1 });
  check('past start date rejected (400)', r.status === 400, r.status);
  r = await tenant2.call('POST', '/api/applications', { unit_id: U, desired_start_date: iso(7), occupants: 1, remarks: 'Test' });
  check('tenant submits application (201)', r.status === 201, r.status + JSON.stringify(r.data));
  const A = r.data.data && r.data.data.application_id;
  r = await tenant2.call('POST', '/api/applications', { unit_id: U, desired_start_date: iso(7) });
  check('duplicate open application rejected (409)', r.status === 409, r.status);

  console.log('Privacy and role checks');
  r = await tenant1.call('GET', `/api/applications/${A}`);
  check("tenant cannot read another tenant's application (404)", r.status === 404, r.status);
  r = await acct.call('GET', `/api/applications/${A}`);
  check('accountant cannot read applications (403)', r.status === 403, r.status);
  r = await tenant2.call('GET', '/api/applications');
  check('tenant sees own application in list', r.status === 200 && has(r.data.data, 'application_id', A), r.status);
  r = await tenant1.call('GET', '/api/applications');
  check("other tenant's list excludes it", r.status === 200 && !has(r.data.data, 'application_id', A), r.status);
  r = await tenant2.call('POST', `/api/applications/${A}/decide`, { decision: 'Approved' });
  check('tenant cannot approve own application (403)', r.status === 403, r.status);
  r = await maint.call('GET', '/api/tenants');
  check('maintenance staff cannot list tenants (403)', r.status === 403, r.status);
  r = await tenant1.call('GET', '/api/tenants');
  check('tenant cannot list tenants (403)', r.status === 403, r.status);
  r = await tenant2.call('GET', '/api/tenants/me');
  check('tenant reads own profile', r.status === 200 && r.data.data.email === 'tenant2@demo.test', r.status);

  console.log('Application workflow');
  r = await leasing.call('POST', `/api/applications/${A}/review`);
  check('leasing officer moves application to review (200)', r.status === 200, r.status);
  r = await leasing.call('POST', `/api/applications/${A}/decide`, { decision: 'Rejected' });
  check('rejection without notes rejected (400)', r.status === 400, r.status);
  r = await leasing.call('POST', `/api/applications/${A}/decide`, { decision: 'Approved', notes: 'Good references' });
  check('leasing officer approves application (200)', r.status === 200, r.status + JSON.stringify(r.data));
  r = await tenant2.call('POST', `/api/applications/${A}/withdraw`);
  check('cannot withdraw an approved application (409)', r.status === 409, r.status);
  r = await tenant1.call('POST', '/api/applications', { unit_id: U, desired_start_date: iso(7) });
  check('unit is held after approval: second applicant blocked (409)', r.status === 409, r.status);
  r = await manager.call('GET', '/api/tenants?search=Tomas');
  check('manager finds the new tenant', r.status === 200 && r.data.total >= 1, r.status);
  r = await manager.call('GET', '/api/tenants?search=Tina');
  const tinaId = r.data.data && r.data.data[0] && r.data.data[0].tenant_id;
  check('manager can look up another tenant on own property', !!tinaId);

  console.log('Lease workflow');
  r = await leasing.call('POST', '/api/leases', { application_id: A, start_date: iso(30), end_date: iso(10) });
  check('end before start rejected (400)', r.status === 400, r.status);
  r = await leasing.call('POST', '/api/leases', { application_id: A, start_date: iso(0), end_date: iso(365), monthly_rent: '9000', deposit: '18000' });
  check('leasing officer drafts lease from application (201)', r.status === 201 && r.data.data.status === 'Draft', r.status + JSON.stringify(r.data));
  const L = r.data.data && r.data.data.lease_id;
  r = await leasing.call('POST', '/api/leases', { application_id: A, start_date: iso(0), end_date: iso(365) });
  check('second lease from same application rejected (409)', r.status === 409, r.status);
  r = await tenant2.call('GET', `/api/leases/${L}`);
  check('tenant reads own lease', r.status === 200, r.status);
  r = await tenant1.call('GET', `/api/leases/${L}`);
  check("tenant cannot read another tenant's lease (404)", r.status === 404, r.status);
  r = await acct.call('GET', `/api/leases/${L}`);
  check('unassigned accountant cannot read lease (404)', r.status === 404, r.status);
  r = await tenant1.call('GET', '/api/leases');
  check("other tenant's lease list excludes it", r.status === 200 && !has(r.data.data, 'lease_id', L), r.status);
  r = await manager.call('POST', `/api/leases/${L}/approve`);
  check('cannot approve a draft (409)', r.status === 409, r.status);
  r = await leasing.call('POST', `/api/leases/${L}/approve`);
  check('leasing officer cannot approve leases (403)', r.status === 403, r.status);
  r = await leasing.call('POST', `/api/leases/${L}/submit`);
  check('lease submitted for approval (200)', r.status === 200, r.status);
  r = await manager.call('POST', `/api/leases/${L}/approve`);
  check('manager approves lease (200)', r.status === 200, r.status + JSON.stringify(r.data));
  r = await manager.call('GET', `/api/leases/${L}`);
  check('lease is Active', r.status === 200 && r.data.data.status === 'Active', JSON.stringify(r.data));
  r = await manager.call('GET', '/api/buildings/1/units');
  const unitRow = r.data.data.find((x) => Number(x.unit_id) === Number(U));
  check('unit now shows Occupied (derived from lease)', unitRow && unitRow.effective_status === 'Occupied', JSON.stringify(unitRow));

  console.log('Lease protection');
  r = await leasing.call('POST', '/api/leases', { tenant_id: tinaId, unit_id: U, start_date: iso(10), end_date: iso(100) });
  check('overlapping lease on same unit rejected (409)', r.status === 409, r.status);
  r = await leasing.call('PUT', `/api/leases/${L}`, { start_date: iso(0), end_date: iso(500) });
  check('approved lease cannot be edited directly (409)', r.status === 409, r.status);
  r = await leasing.call('POST', `/api/leases/${L}/amendments`, { new_monthly_rent: '9500', reason: 'Annual adjustment' });
  check('leasing officer requests amendment (201)', r.status === 201, r.status + JSON.stringify(r.data));
  const AM = r.data.data && r.data.data.amendment_id;
  r = await leasing.call('POST', `/api/amendments/${AM}/approve`);
  check('leasing officer cannot approve amendment (403)', r.status === 403, r.status);
  r = await manager.call('POST', `/api/amendments/${AM}/approve`);
  check('manager approves amendment (200)', r.status === 200, r.status + JSON.stringify(r.data));
  r = await manager.call('GET', `/api/leases/${L}`);
  check('rent updated through amendment only', r.data.data && Number(r.data.data.monthly_rent) === 9500, JSON.stringify(r.data));
  r = await manager.call('POST', `/api/leases/${L}/amendments`, { new_end_date: iso(400), reason: 'Extension' });
  const AM2 = r.data.data && r.data.data.amendment_id;
  r = await manager.call('POST', `/api/amendments/${AM2}/approve`);
  check('requester cannot approve own amendment (409)', r.status === 409, r.status + JSON.stringify(r.data));

  console.log('Termination');
  r = await leasing.call('POST', `/api/leases/${L}/terminate`, { reason: 'Test' });
  check('leasing officer cannot terminate (403)', r.status === 403, r.status);
  r = await manager.call('POST', `/api/leases/${L}/terminate`, {});
  check('termination without reason rejected (400)', r.status === 400, r.status);
  r = await manager.call('POST', `/api/leases/${L}/terminate`, { reason: 'Tenant moved out (test)' });
  check('manager terminates lease (200)', r.status === 200, r.status);
  r = await manager.call('POST', `/api/leases/${L}/terminate`, { reason: 'Again' });
  check('cannot terminate twice (409)', r.status === 409, r.status);
  r = await manager.call('POST', `/api/leases/${L}/amendments`, { new_monthly_rent: '1', reason: 'x' });
  check('cannot amend a terminated lease (409)', r.status === 409, r.status);
  r = await manager.call('GET', '/api/buildings/1/units');
  const after = r.data.data.find((x) => Number(x.unit_id) === Number(U));
  check('unit returns to Vacant after termination', after && after.effective_status === 'Vacant', JSON.stringify(after));

  console.log('Separation of duties');
  r = await manager.call('POST', '/api/leases', { tenant_id: tinaId, unit_id: U2, start_date: iso(0), end_date: iso(365), monthly_rent: '9000' });
  check('manager drafts a lease directly (201)', r.status === 201, r.status + JSON.stringify(r.data));
  const L2 = r.data.data && r.data.data.lease_id;
  r = await manager.call('POST', `/api/leases/${L2}/submit`);
  check('manager submits own lease (200)', r.status === 200, r.status);
  r = await manager.call('POST', `/api/leases/${L2}/approve`);
  check('preparer cannot approve own lease (409)', r.status === 409 && /prepared/i.test(r.data.error), r.status + JSON.stringify(r.data));

  await manager.call('POST', `/api/units/${U}/archive`);
  // CHANGED in P2: U2 still has lease L2 in Pending Approval, so it can no longer be archived (archive is refused while a
  // lease or application holds the unit). There is no way to close L2 until lease cancellation exists (planned in P5), so U2 is set to
  // Under Maintenance instead. It is not offered to applicants either way, because L2 holds it.
  r = await manager.call('POST', `/api/units/${U2}/archive`);
  check('unit with a pending lease cannot be archived (409)', r.status === 409, r.status + JSON.stringify(r.data));
  await manager.call('PUT', `/api/units/${U2}`, { unit_number: 'S' + uniq, unit_type: '1BR', rental_rate: '9000', manual_status: 'Under Maintenance' });
  summary();
})().catch((e) => { console.error('Test run crashed:', e.message); process.exit(1); });
