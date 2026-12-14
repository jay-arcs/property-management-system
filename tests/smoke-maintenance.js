const { client, check, summary, iso, has, readAll, takeTempPassword } = require('./helpers');

(async () => {
  const tenant1 = client(), tenant2 = client(), manager = client(), maint = client(), leasing = client(), acct = client(), admin = client();
  await Promise.all([
    tenant1.login('tenant1@demo.test'), tenant2.login('tenant2@demo.test'), manager.login('manager@demo.test'), maint.login('maint@demo.test'),
    leasing.login('leasing@demo.test'), acct.login('accountant@demo.test'), admin.login('admin@demo.test'),
  ]);
  const uniq = Date.now() % 1000000;
  const REASON = 'Different fix chosen after a visit ' + uniq;

  // ---------- setup: a fresh unit with an Active lease for Tina, and a second maintenance staff member ----------
  let r = await manager.call('GET', '/api/tenants?search=Tina');
  const tinaId = r.data.data[0].tenant_id;
  r = await manager.call('POST', '/api/buildings/1/units', { unit_number: 'M' + uniq, unit_type: '1BR', rental_rate: '5000' });
  const U = r.data.data.unit_id;
  r = await leasing.call('POST', '/api/leases', { tenant_id: tinaId, unit_id: U, start_date: iso(-10), end_date: iso(300), monthly_rent: '5000' });
  const L = r.data.data.lease_id;
  await leasing.call('POST', `/api/leases/${L}/submit`);
  r = await manager.call('POST', `/api/leases/${L}/approve`);
  check('setup: active lease created', r.status === 200, r.status + JSON.stringify(r.data));
  const maintId = (await maint.call('GET', '/api/auth/me')).data.user.id;
  r = await admin.call('POST', '/api/admin/users', { email: `maint2.${uniq}@demo.test`, full_name: 'Second Maint ' + uniq, role: 'Maintenance Staff' });
  const maint2Id = r.data.data && r.data.data.user_id;
  check('setup: second maintenance staff account created', r.status === 201 && !!maint2Id, r.status + JSON.stringify(r.data));
  check('setup: its temporary password was emailed', !!takeTempPassword(`maint2.${uniq}@demo.test`));

  console.log('Creating requests');
  r = await tenant1.call('POST', '/api/maintenance', { unit_id: U, category: 'Plumbing', description: 'Leak' });
  check('request without a title rejected (400)', r.status === 400, r.status);
  r = await tenant1.call('POST', '/api/maintenance', { unit_id: U, category: 'Plumbing', title: 'ab', description: 'Leak' });
  check('title shorter than 3 characters rejected (400)', r.status === 400, r.status);
  r = await tenant2.call('POST', '/api/maintenance', { unit_id: U, category: 'Plumbing', title: 'Leak under sink', description: 'Leak' });
  check('tenant cannot report on a unit they do not lease (403)', r.status === 403, r.status);
  r = await tenant1.call('POST', '/api/maintenance', { unit_id: U, category: 'Plumbing', title: 'Kitchen sink leak ' + uniq, priority: 'Urgent', reported_urgency: 'High', description: 'Water under the sink' });
  check('tenant submits request with a title (201)', r.status === 201 && r.data.data.status === 'Pending', r.status + JSON.stringify(r.data));
  const R = r.data.data && r.data.data.request_id;
  r = await tenant1.call('GET', `/api/maintenance/${R}`);
  check('tenant cannot set the real priority: it starts as Normal, urgency is kept', r.status === 200 && r.data.data.priority === 'Normal' && r.data.data.reported_urgency === 'High' && r.data.data.title === 'Kitchen sink leak ' + uniq, JSON.stringify(r.data));
  check('new request has a "Submitted" history entry visible to the tenant', r.data.data.history.length === 1 && r.data.data.history[0].event_type === 'Submitted');
  r = await manager.call('GET', '/api/notices?limit=50');
  check('manager was notified of the new request', r.status === 200 && r.data.data.some((n) => n.title === 'New maintenance request'), r.status);
  r = await manager.call('POST', '/api/maintenance', { unit_id: U, category: 'Electrical', title: 'Hallway light out ' + uniq, priority: 'High', description: 'Light does not turn on' });
  check('manager creates a request with a chosen priority (201)', r.status === 201, r.status + JSON.stringify(r.data));
  const RM = r.data.data && r.data.data.request_id;

  console.log('List and search');
  r = await manager.call('GET', `/api/maintenance?search=${encodeURIComponent('Kitchen sink leak ' + uniq)}`);
  const row = r.data.data && r.data.data.find((x) => Number(x.request_id) === Number(R));
  check('manager list shows title, requester name and building', r.status === 200 && !!row && row.submitted_by_name === 'Tina Tenant' && !!row.building && row.title === 'Kitchen sink leak ' + uniq, JSON.stringify(row));
  r = await manager.call('GET', '/api/maintenance?search=no-such-request-' + uniq);
  check('search with no match returns nothing', r.status === 200 && r.data.total === 0, r.status);
  r = await tenant2.call('GET', `/api/maintenance?search=${uniq}`);
  check("other tenant's search does not find the request", r.status === 200 && !has(r.data.data, 'request_id', R), r.status);
  // CHANGED in Phase 5: every page is read (readAll); this list is not sorted newest first.
  r = await readAll(tenant1, '/api/maintenance');
  check('tenant list marks own Pending request as editable', r.status === 200 && r.data.data.some((x) => Number(x.request_id) === Number(R) && x.can_edit === true), r.status);

  console.log('Tenant editing (Pending only)');
  r = await tenant1.call('PUT', `/api/maintenance/${R}`, { title: 'Kitchen sink leak ' + uniq, category: 'Plumbing', description: 'Water under the sink', reported_urgency: 'High' });
  check('saving without any change is refused (400)', r.status === 400, r.status);
  r = await tenant1.call('PUT', `/api/maintenance/${R}`, { title: 'Kitchen sink leak ' + uniq, category: 'Plumbing', description: 'Water under the sink', priority: 'Urgent' });
  check('tenant cannot change the priority (403)', r.status === 403, r.status);
  r = await tenant2.call('PUT', `/api/maintenance/${R}`, { title: 'Hacked title', category: 'Plumbing', description: 'x' });
  check("tenant cannot edit another tenant's request (404)", r.status === 404, r.status);
  r = await maint.call('PUT', `/api/maintenance/${R}`, { title: 'Staff edit', category: 'Plumbing', description: 'x' });
  check('maintenance staff cannot edit details (403)', r.status === 403, r.status);
  r = await acct.call('PUT', `/api/maintenance/${R}`, { title: 'Accountant edit', category: 'Plumbing', description: 'x' });
  check('accountant cannot edit (403)', r.status === 403, r.status);
  r = await leasing.call('GET', '/api/maintenance');
  check('leasing officer still cannot see maintenance (403)', r.status === 403, r.status);
  r = await admin.call('GET', '/api/maintenance');
  check('administrator still cannot see maintenance (403)', r.status === 403, r.status);
  r = await tenant1.call('PUT', `/api/maintenance/${R}`, { title: 'Kitchen sink leak, worse now ' + uniq, category: 'Plumbing', description: 'Water under the sink, now dripping fast', reported_urgency: 'Urgent' });
  check('tenant edits own Pending request (200)', r.status === 200 && r.data.changed.includes('title') && r.data.changed.includes('reported_urgency'), r.status + JSON.stringify(r.data));
  r = await tenant1.call('GET', `/api/maintenance/${R}`);
  check('the edit is saved, priority is still Normal', r.data.data.title.startsWith('Kitchen sink leak, worse now') && r.data.data.priority === 'Normal' && r.data.data.reported_urgency === 'Urgent', JSON.stringify(r.data));
  const th = r.data.data.history;
  check('tenant history shows the edit but no reason and no old/new values', th.some((x) => x.event_type === 'Details edited') && th.every((x) => x.reason === undefined && x.changes === undefined), JSON.stringify(th));
  r = await manager.call('GET', `/api/maintenance/${R}`);
  const mh = r.data.data.history.find((x) => x.event_type === 'Details edited');
  check('manager history shows who changed what (old and new values)', !!mh && mh.actor_name === 'Tina Tenant' && !!mh.changes && !!mh.changes.title, JSON.stringify(mh));

  console.log('Manager editing before work starts');
  r = await manager.call('PUT', `/api/maintenance/${R}`, { title: 'Kitchen sink leak, worse now ' + uniq, category: 'Plumbing', description: 'Water under the sink, now dripping fast', priority: 'High' });
  check('manager sets the real priority without a reason (200)', r.status === 200 && r.data.changed.includes('priority'), r.status + JSON.stringify(r.data));
  r = await manager.call('GET', `/api/maintenance/${R}`);
  check('priority change is in the history', r.data.data.priority === 'High' && r.data.data.history.some((x) => x.event_type === 'Priority changed'), JSON.stringify(r.data.data.history));
  r = await manager.call('PUT', `/api/maintenance/${R}`, { title: 'Kitchen sink leak: pipe under sink ' + uniq, category: 'Plumbing', description: 'Water under the sink, now dripping fast', priority: 'High' });
  check('manager edits the title while Pending without a reason (200)', r.status === 200, r.status + JSON.stringify(r.data));

  console.log('Maintenance staff of the property');
  const PID = (await manager.call('GET', `/api/maintenance/${R}`)).data.data.property_id;
  r = await admin.call('POST', '/api/admin/property-staff', { user_id: maintId, property_id: PID });
  check('admin assigns maintenance staff to the property (201 or already 200)', r.status === 201 || r.status === 200, r.status + JSON.stringify(r.data));
  r = await manager.call('GET', '/api/maintenance/staff');
  check('staff list without a property is refused (400)', r.status === 400, r.status);
  r = await maint.call('GET', `/api/maintenance/staff?propertyId=${PID}`);
  check('maintenance staff cannot read the staff list (403)', r.status === 403, r.status);
  r = await manager.call('GET', `/api/maintenance/staff?propertyId=${PID}`);
  check('staff list shows the property\'s maintenance staff only', r.status === 200 && has(r.data.data, 'user_id', maintId) && !has(r.data.data, 'user_id', maint2Id), JSON.stringify(r.data));
  r = await manager.call('POST', `/api/maintenance/${R}/assign`, { staff_user_id: maint2Id });
  check('assigning maintenance staff not assigned to the property is refused (400)', r.status === 400, r.status + JSON.stringify(r.data));
  r = await admin.call('POST', '/api/admin/property-staff', { user_id: maint2Id, property_id: PID });
  check('admin assigns the second maintenance staff member to the property (201)', r.status === 201, r.status + JSON.stringify(r.data));
  r = await manager.call('GET', `/api/maintenance/staff?propertyId=${PID}`);
  check('the staff list now includes the second staff member', r.status === 200 && has(r.data.data, 'user_id', maint2Id), JSON.stringify(r.data));

  console.log('Assignment');
  r = await manager.call('POST', `/api/maintenance/${R}/assign`, { staff_user_id: maintId, notes: 'Bring spare washers' });
  check('manager assigns the request (200), status Assigned', r.status === 200 && r.data.status === 'Assigned', r.status + JSON.stringify(r.data));
  r = await manager.call('POST', `/api/maintenance/${R}/assign`, { staff_user_id: maintId });
  check('assigning to the same person again is refused (409)', r.status === 409, r.status);
  r = await tenant1.call('PUT', `/api/maintenance/${R}`, { title: 'Another change ' + uniq, category: 'Plumbing', description: 'x' });
  check('tenant can no longer edit after assignment (409)', r.status === 409, r.status);
  r = await tenant1.call('GET', `/api/maintenance/${R}`);
  check('tenant detail now says it cannot be edited', r.data.data.can_edit === false, JSON.stringify(r.data.data.can_edit));
  r = await manager.call('PUT', `/api/maintenance/${R}`, { title: 'Kitchen sink leak: pipe under sink ' + uniq, category: 'Plumbing', description: 'Water under the sink, now dripping fast. Tenant is away until Friday.', priority: 'High' });
  check('manager edits details while Assigned without a reason (200)', r.status === 200, r.status + JSON.stringify(r.data));

  console.log('Work in progress');
  r = await maint.call('POST', `/api/maintenance/${R}/status`, { status: 'In Progress' });
  check('assigned staff starts work (200)', r.status === 200, r.status);
  r = await manager.call('PUT', `/api/maintenance/${R}`, { title: 'Kitchen sink leak: replace pipe ' + uniq, category: 'Plumbing', description: 'Water under the sink, now dripping fast. Tenant is away until Friday.', priority: 'High' });
  check('manager changing the title after work started needs a reason (400)', r.status === 400, r.status + JSON.stringify(r.data));
  r = await manager.call('PUT', `/api/maintenance/${R}`, { title: 'Kitchen sink leak: replace pipe ' + uniq, category: 'Plumbing', description: 'Water under the sink, now dripping fast. Tenant is away until Friday.', priority: 'High', reason: REASON });
  check('with a reason the change is accepted (200)', r.status === 200, r.status + JSON.stringify(r.data));
  r = await manager.call('PUT', `/api/maintenance/${R}`, { title: 'Kitchen sink leak: replace pipe ' + uniq, category: 'Plumbing', description: 'Water under the sink, now dripping fast. Tenant is away until Friday.', priority: 'Urgent' });
  check('changing only the priority after work started needs no reason (200)', r.status === 200, r.status + JSON.stringify(r.data));
  r = await manager.call('GET', `/api/maintenance/${R}`);
  check('manager history shows the reason', r.data.data.history.some((x) => x.reason === REASON), JSON.stringify(r.data.data.history));
  r = await tenant1.call('GET', `/api/maintenance/${R}`);
  check('tenant never sees the reason text', !JSON.stringify(r.data).includes(REASON), 'reason leaked to the tenant');
  check('tenant history has no internal notes field', r.data.data.notes === undefined);
  r = await manager.call('POST', `/api/maintenance/${R}/assign`, { staff_user_id: maint2Id });
  check('reassigning an In Progress job keeps it In Progress (200)', r.status === 200 && r.data.status === 'In Progress', r.status + JSON.stringify(r.data));
  r = await maint.call('GET', `/api/maintenance/${R}`);
  check('the previous staff member no longer sees the job (404)', r.status === 404, r.status);
  r = await manager.call('POST', `/api/maintenance/${R}/assign`, { staff_user_id: maintId });
  check('the job is handed back to the first staff member (200)', r.status === 200 && r.data.status === 'In Progress', r.status + JSON.stringify(r.data));
  r = await manager.call('GET', `/api/maintenance/${R}`);
  check('both reassignments are in the history', r.data.data.history.filter((x) => x.event_type === 'Reassigned').length === 2, JSON.stringify(r.data.data.history));

  console.log('Cancelling an assigned request');
  r = await tenant1.call('POST', '/api/maintenance', { unit_id: U, category: 'Pest', title: 'Ants in the kitchen ' + uniq, description: 'Ants everywhere' });
  const R2 = r.data.data.request_id;
  await manager.call('POST', `/api/maintenance/${R2}/assign`, { staff_user_id: maintId });
  r = await manager.call('POST', `/api/maintenance/${R2}/status`, { status: 'Cancelled' });
  check('manager cancelling an assigned request without a reason is refused (400)', r.status === 400, r.status);
  r = await manager.call('POST', `/api/maintenance/${R2}/status`, { status: 'Cancelled', note: 'Tenant solved it themselves' });
  check('with a reason the cancellation works (200)', r.status === 200, r.status);
  r = await manager.call('PUT', `/api/maintenance/${R2}`, { title: 'Ants again ' + uniq, category: 'Pest', description: 'x' });
  check('a cancelled request cannot be edited (409)', r.status === 409, r.status);

  console.log('Completed requests are locked');
  r = await maint.call('POST', `/api/maintenance/${R}/status`, { status: 'Completed', note: 'Pipe replaced' });
  check('staff completes the job (200)', r.status === 200, r.status);
  r = await manager.call('PUT', `/api/maintenance/${R}`, { title: 'Late change ' + uniq, category: 'Plumbing', description: 'x', reason: 'trying' });
  check('a completed request cannot be edited by the manager (409)', r.status === 409, r.status);
  r = await tenant1.call('PUT', `/api/maintenance/${R}`, { title: 'Late change ' + uniq, category: 'Plumbing', description: 'x' });
  check('a completed request cannot be edited by the tenant (409)', r.status === 409, r.status);
  r = await manager.call('POST', `/api/maintenance/${R}/assign`, { staff_user_id: maint2Id });
  check('a completed request cannot be reassigned (409)', r.status === 409, r.status);
  r = await admin.call('DELETE', '/api/admin/property-staff', { user_id: maint2Id, property_id: PID });
  check('admin removes the second staff member from the property (200)', r.status === 200, r.status);
  r = await manager.call('POST', `/api/maintenance/${RM}/assign`, { staff_user_id: maint2Id });
  check('after removal they cannot be given new jobs there (400)', r.status === 400, r.status + JSON.stringify(r.data));
  r = await manager.call('GET', `/api/maintenance/${RM}`);
  check('the manager-created request has its own history and stays at priority High', r.status === 200 && r.data.data.priority === 'High' && r.data.data.history.length === 1, JSON.stringify(r.data));

  // cleanup (the lease and unit are closed; the extra staff account is deactivated)
  await manager.call('POST', `/api/maintenance/${RM}/status`, { status: 'Cancelled' });
  await manager.call('POST', `/api/leases/${L}/terminate`, { reason: 'Maintenance test cleanup' });
  await manager.call('POST', `/api/units/${U}/archive`);
  if (maint2Id) await admin.call('POST', `/api/admin/users/${maint2Id}/deactivate`);
  console.log('\nTest data left behind: maintenance requests and their history cannot be deleted. The extra staff account was deactivated.');
  summary();
})().catch((e) => { console.error('Test run crashed:', e.message); process.exit(1); });
