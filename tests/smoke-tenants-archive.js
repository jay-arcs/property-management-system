// Tenants page, archive and restore, held units, inspection reschedule, one-tenant notices, billing search (plan P2).
const { client, check, summary, iso, has } = require('./helpers');

(async () => {
  const admin = client(), manager = client(), leasing = client(), acct = client(), maint = client(), tenant1 = client(), tenant2 = client();
  await Promise.all([
    admin.login('admin@demo.test'), manager.login('manager@demo.test'), leasing.login('leasing@demo.test'), acct.login('accountant@demo.test'),
    maint.login('maint@demo.test'), tenant1.login('tenant1@demo.test'), tenant2.login('tenant2@demo.test'),
  ]);
  const uniq = Date.now() % 1000000;
  const idOf = async (c) => (await c.call('GET', '/api/auth/me')).data.user;
  const [mgrUser, leasingUser, acctUser, maintUser] = await Promise.all([idOf(manager), idOf(leasing), idOf(acct), idOf(maint)]);
  const t1 = (await tenant1.call('GET', '/api/tenants/me')).data;
  if (!t1 || !t1.data) { console.error('tenant1@demo.test has no tenant profile; this test needs one.'); process.exit(1); }
  const tinaTid = t1.data.tenant_id, tinaUid = t1.data.user_id;

  // Reads every page of a list (the server sends at most 50 rows per page).
  const allRows = async (c, path) => {
    const rows = [];
    for (let page = 1; page < 100; page++) {
      const r = await c.call('GET', `${path}${path.includes('?') ? '&' : '?'}limit=50&page=${page}`);
      if (r.status !== 200) return { status: r.status, rows };
      rows.push(...r.data.data);
      if (rows.length >= r.data.total || !r.data.data.length) break;
    }
    return { status: 200, rows };
  };
  const offered = async (unitId) => has((await allRows(tenant2, '/api/available-units')).rows, 'unit_id', unitId);

  // Everything the clean-up block must undo.
  let pid = null, leaseId = null, leaseActive = false, appId = null, inspId = null, inspId2 = null, billId = null, noticeId = null, maintAssigned = false;
  const archivedByTest = new Set();

  try {
    // ======================= set-up =======================
    console.log('Set-up: a test property with its own staff and units');
    let r = await admin.call('POST', '/api/properties', { name: 'P2 test ' + uniq, address_line: '2 Phase Rd', city: 'Demo City', property_type: 'Apartment', manager_user_id: mgrUser.id });
    if (r.status !== 201) throw new Error('Could not create the test property: ' + r.status + JSON.stringify(r.data));
    pid = r.data.data.property_id;
    const pname = 'P2 test ' + uniq;
    r = await admin.call('POST', '/api/admin/property-staff', { user_id: leasingUser.id, property_id: pid });
    if (r.status !== 201) throw new Error('Could not assign the leasing officer: ' + r.status);
    r = await manager.call('POST', `/api/properties/${pid}/buildings`, { name: 'P2 Building', floors: 2 });
    const bid = r.data.data.building_id;
    const newUnit = async (k) => {
      const u = await manager.call('POST', `/api/buildings/${bid}/units`, { unit_number: `P2${uniq}-${k}`, unit_type: 'Studio', rental_rate: '6000' });
      if (u.status !== 201) throw new Error('Could not create a test unit: ' + u.status + JSON.stringify(u.data));
      return u.data.data.unit_id;
    };
    const UA = await newUnit('A'), UB = await newUnit('B'), UC = await newUnit('C');
    check('new vacant units are offered to applicants', (await offered(UA)) && (await offered(UB)), '');

    // ======================= 1. held units =======================
    console.log('Held units: a draft, pending or active lease holds the unit');
    // CHANGED in Phase 5 (M-1): a lease without an application can only be drafted for a tenant who already has an
    // application or a lease at the same property, so tenant1 applies for unit B first.
    r = await tenant1.call('POST', '/api/applications', { unit_id: UB, desired_start_date: iso(10), occupants: 1 });
    check('tenant1 applies for unit B (201)', r.status === 201, r.status + JSON.stringify(r.data));
    appId = r.data.data && r.data.data.application_id;
    r = await leasing.call('POST', '/api/leases', { tenant_id: tinaTid, unit_id: UA, start_date: iso(0), end_date: iso(365), monthly_rent: '6000' });
    check('leasing officer drafts a lease on unit A (201)', r.status === 201, r.status + JSON.stringify(r.data));
    leaseId = r.data.data && r.data.data.lease_id;
    check('unit A with a DRAFT lease is not offered', !(await offered(UA)));
    r = await tenant2.call('POST', '/api/applications', { unit_id: UA, desired_start_date: iso(7), occupants: 1 });
    check('application for a unit with a draft lease is refused (409)', r.status === 409, r.status + JSON.stringify(r.data));
    r = await leasing.call('POST', `/api/leases/${leaseId}/submit`);
    check('lease submitted for approval (200)', r.status === 200, r.status);
    check('unit A with a PENDING lease is not offered', !(await offered(UA)));
    r = await tenant2.call('POST', '/api/applications', { unit_id: UA, desired_start_date: iso(7), occupants: 1 });
    check('application for a unit with a pending lease is refused (409)', r.status === 409, r.status);
    r = await manager.call('POST', `/api/leases/${leaseId}/approve`);
    check('manager approves the lease (200)', r.status === 200, r.status + JSON.stringify(r.data));
    leaseActive = r.status === 200;
    check('unit A with an ACTIVE lease is not offered', !(await offered(UA)));
    r = await tenant2.call('POST', '/api/applications', { unit_id: UA, desired_start_date: iso(7), occupants: 1 });
    check('application for a unit with an active lease is refused (409)', r.status === 409, r.status);

    // ======================= 2. tenantId filters =======================
    console.log('tenantId filters only narrow what the user may already see');
    // CHANGED in P3: every page is read (allRows). Lists are sorted by end date and hold 50 rows per page, and the
    // other smoke tests add a lease for tenant1 on every run, so the test lease (ending in a year) can be on page 2.
    let all = await allRows(manager, `/api/leases?tenantId=${tinaTid}`);
    check('manager: leases of tenant1 include the test lease, and only tenant1 leases',
      all.status === 200 && has(all.rows, 'lease_id', leaseId) && all.rows.every((l) => Number(l.tenant_id) === Number(tinaTid)), all.status + ' rows ' + all.rows.length);
    all = await allRows(leasing, `/api/applications?tenantId=${tinaTid}`);
    check('leasing officer: applications of tenant1 include the test application, and only tenant1 ones',
      all.status === 200 && has(all.rows, 'application_id', appId) && all.rows.every((a) => Number(a.applicant_user_id) === Number(tinaUid)), all.status + ' rows ' + all.rows.length);
    all = await allRows(acct, `/api/leases?tenantId=${tinaTid}`);
    check('unassigned accountant: the filter does not reveal the test lease', all.status === 200 && !has(all.rows, 'lease_id', leaseId), all.status);
    r = await acct.call('GET', `/api/applications?tenantId=${tinaTid}`);
    check('accountant cannot list applications at all (403)', r.status === 403, r.status);
    all = await allRows(tenant2, `/api/leases?tenantId=${tinaTid}`);
    check('tenant2 asking for tenant1 leases sees none of them', all.status === 200 && !all.rows.some((l) => Number(l.tenant_id) === Number(tinaTid)), all.status);
    all = await allRows(tenant2, `/api/applications?tenantId=${tinaTid}`);
    check('tenant2 asking for tenant1 applications sees none of them', all.status === 200 && !all.rows.some((a) => Number(a.applicant_user_id) === Number(tinaUid)), all.status);
    r = await manager.call('GET', '/api/leases?tenantId=abc');
    check('invalid tenantId is refused (400)', r.status === 400, r.status);
    r = await manager.call('GET', `/api/tenants/${tinaTid}`);
    check('manager opens the tenant profile (200)', r.status === 200, r.status);
    r = await acct.call('GET', '/api/tenants');
    check('accountant cannot use the Tenants list (403)', r.status === 403, r.status);

    // ======================= 3. archive blockers =======================
    console.log('Archiving is refused while a lease or application holds a unit');
    r = await manager.call('POST', `/api/units/${UA}/archive`);
    check('unit with an active lease cannot be archived (409)', r.status === 409, r.status);
    r = await manager.call('POST', `/api/units/${UB}/archive`);
    check('unit with a pending application cannot be archived (409)', r.status === 409 && /application/i.test(r.data.error), r.status + JSON.stringify(r.data));
    r = await admin.call('POST', `/api/properties/${pid}/archive`);
    check('property with a lease and an application cannot be archived (409)', r.status === 409, r.status + JSON.stringify(r.data));
    r = await manager.call('POST', `/api/units/${UC}/archive`);
    check('empty unit C can be archived (200)', r.status === 200, r.status);
    if (r.status === 200) archivedByTest.add(UC);
    r = await manager.call('POST', `/api/units/${UC}/archive`);
    check('archiving it again is refused (409)', r.status === 409, r.status);

    // ======================= 4. unit restore =======================
    console.log('Unit restore');
    r = await manager.call('GET', `/api/properties/${pid}/archived-units`);
    check('archived units list shows unit C', r.status === 200 && has(r.data.data, 'unit_id', UC), r.status);
    r = await leasing.call('POST', `/api/units/${UC}/restore`);
    check('leasing officer cannot restore a unit (403)', r.status === 403, r.status);
    r = await manager.call('POST', `/api/units/${UC}/restore`);
    check('manager restores unit C (200)', r.status === 200, r.status + JSON.stringify(r.data));
    if (r.status === 200) archivedByTest.delete(UC);
    r = await manager.call('POST', `/api/units/${UC}/restore`);
    check('restoring a unit that is not archived is refused (409)', r.status === 409, r.status);
    check('restored vacant unit C is offered again', await offered(UC));

    // ======================= 5. inspection reschedule =======================
    console.log('Inspection reschedule');
    r = await manager.call('POST', '/api/inspections', { unit_id: UA, inspector_id: maintUser.id, scheduled_for: iso(3) });
    check('maintenance staff not assigned to the property cannot inspect (400)', r.status === 400, r.status + JSON.stringify(r.data));
    r = await admin.call('POST', '/api/admin/property-staff', { user_id: maintUser.id, property_id: pid });
    check('admin assigns maintenance staff to the property (201)', r.status === 201, r.status + JSON.stringify(r.data));
    maintAssigned = r.status === 201;
    r = await manager.call('GET', `/api/admin/property-access`);
    check('manager cannot read the property access summary (403)', r.status === 403, r.status);
    r = await admin.call('GET', '/api/admin/property-access');
    const pRow = r.status === 200 ? r.data.data.find((p) => Number(p.property_id) === Number(pid)) : null;
    check('property access shows the maintenance staff', !!pRow && has(pRow.maintenance, 'user_id', maintUser.id) && !pRow.issues.includes('No maintenance staff'), JSON.stringify(pRow));
    r = await manager.call('POST', '/api/inspections', { unit_id: UA, inspector_id: maintUser.id, scheduled_for: iso(3) });
    check('manager schedules an inspection (201)', r.status === 201, r.status + JSON.stringify(r.data));
    inspId = r.data.data && r.data.data.inspection_id;
    r = await manager.call('PUT', `/api/inspections/${inspId}`, { scheduled_for: iso(5), inspector_id: mgrUser.id });
    check('reschedule without a reason is refused (400)', r.status === 400, r.status);
    r = await manager.call('PUT', `/api/inspections/${inspId}`, { scheduled_for: iso(-1), inspector_id: mgrUser.id, reason: 'Test' });
    check('reschedule to a past date is refused (400)', r.status === 400, r.status);
    r = await manager.call('PUT', `/api/inspections/${inspId}`, { scheduled_for: iso(3), inspector_id: maintUser.id, reason: 'Test' });
    check('reschedule with nothing changed is refused (409)', r.status === 409, r.status);
    r = await maint.call('PUT', `/api/inspections/${inspId}`, { scheduled_for: iso(5), inspector_id: maintUser.id, reason: 'Test' });
    check('maintenance staff cannot reschedule (403)', r.status === 403, r.status);
    r = await leasing.call('PUT', `/api/inspections/${inspId}`, { scheduled_for: iso(5), inspector_id: maintUser.id, reason: 'Test' });
    check('leasing officer cannot reschedule (403)', r.status === 403, r.status);
    r = await manager.call('PUT', `/api/inspections/${inspId}`, { scheduled_for: iso(5), inspector_id: mgrUser.id, reason: 'P2 test: inspector on leave' });
    check('manager reschedules date and inspector (200)', r.status === 200 && r.data.date_changed && r.data.inspector_changed, r.status + JSON.stringify(r.data));
    r = await manager.call('GET', `/api/inspections/${inspId}`);
    const hist = r.status === 200 ? (r.data.data.history || []) : [];
    const resch = hist.find((x) => x.event_type === 'Rescheduled');
    check('history keeps old and new date', !!resch && resch.changes.scheduled_for && resch.changes.scheduled_for.from === iso(3) && resch.changes.scheduled_for.to === iso(5), JSON.stringify(resch));
    check('history keeps old and new inspector', !!resch && resch.changes.inspector && resch.changes.inspector.from === maintUser.name && resch.changes.inspector.to === mgrUser.name, JSON.stringify(resch));
    check('history keeps the reason and the acting user', !!resch && resch.reason === 'P2 test: inspector on leave' && resch.actor_name === mgrUser.name, JSON.stringify(resch));
    check('detail shows the new date and inspector', r.status === 200 && r.data.data.scheduled_for === iso(5) && Number(r.data.data.inspector_id) === Number(mgrUser.id), JSON.stringify(r.data && r.data.data));
    r = await manager.call('POST', '/api/inspections', { unit_id: UA, inspector_id: maintUser.id, scheduled_for: iso(7) });
    check('a second inspection with the maintenance staff (201)', r.status === 201, r.status + JSON.stringify(r.data));
    inspId2 = r.data.data && r.data.data.inspection_id;
    r = await admin.call('DELETE', '/api/admin/property-staff', { user_id: maintUser.id, property_id: pid });
    check('admin removes the maintenance staff from the property (200)', r.status === 200, r.status);
    maintAssigned = r.status !== 200;
    r = await manager.call('PUT', `/api/inspections/${inspId}`, { scheduled_for: iso(5), inspector_id: maintUser.id, reason: 'Test' });
    check('a removed staff member cannot be chosen as the new inspector (400)', r.status === 400, r.status + JSON.stringify(r.data));
    r = await manager.call('PUT', `/api/inspections/${inspId2}`, { scheduled_for: iso(8), inspector_id: maintUser.id, reason: 'P2 test: date only' });
    check('an inspection they already have keeps them when only the date changes (200)', r.status === 200 && r.data.date_changed && !r.data.inspector_changed, r.status + JSON.stringify(r.data));
    r = await manager.call('POST', `/api/inspections/${inspId2}/cancel`, { reason: 'P2 test clean-up' });
    check('the second inspection is cancelled (200)', r.status === 200, r.status);
    r = await manager.call('POST', `/api/inspections/${inspId}/cancel`, { reason: 'P2 test clean-up' });
    check('manager cancels the inspection (200)', r.status === 200, r.status);
    r = await manager.call('PUT', `/api/inspections/${inspId}`, { scheduled_for: iso(6), inspector_id: maintUser.id, reason: 'Test' });
    check('a cancelled inspection is locked (409)', r.status === 409, r.status);

    // ======================= 6. one-tenant notices =======================
    console.log('Notice to one tenant needs a current active lease');
    r = await manager.call('POST', '/api/notices', { notice_type: 'General', title: 'P2 test notice', body: 'Test notice from the P2 smoke test.', tenant_id: tinaTid });
    check('notice to a tenant with an active lease (201, 1 recipient)', r.status === 201 && r.data.data.recipients === 1, r.status + JSON.stringify(r.data));
    noticeId = r.data.data && r.data.data.notice_id;
    // A tenant the manager can see, but with no active lease at the manager's properties (a former tenant or applicant).
    const visible = (await allRows(manager, '/api/tenants')).rows;
    const activeT = new Set((await allRows(manager, '/api/leases?status=Active')).rows.map((l) => Number(l.tenant_id)));
    const former = visible.find((t) => !activeT.has(Number(t.tenant_id)));
    if (former) {
      r = await manager.call('POST', '/api/notices', { notice_type: 'General', title: 'P2 test notice', body: 'Should not be sent.', tenant_id: former.tenant_id });
      check('notice to a tenant without an active lease is refused (404)', r.status === 404, r.status + JSON.stringify(r.data));
    } else console.log('  SKIP  notice to a former tenant (every visible tenant has an active lease right now)');

    // ======================= 7. billing search =======================
    console.log('Billing search keeps the role and property rules');
    r = await admin.call('POST', '/api/admin/property-staff', { user_id: acctUser.id, property_id: pid });
    check('admin assigns the accountant to the test property (201)', r.status === 201, r.status);
    r = await acct.call('POST', '/api/rent-bills', { lease_id: leaseId, period_start: iso(0), period_end: iso(29), due_date: iso(5) });
    check('accountant creates a rent bill on the test lease (201)', r.status === 201, r.status + JSON.stringify(r.data));
    billId = r.data.data && r.data.data.bill_id;
    r = await acct.call('GET', `/api/rent-bills?search=${encodeURIComponent(pname)}&limit=50`);
    check('accountant: search by property name finds the test bill, and only that property',
      r.status === 200 && has(r.data.data, 'bill_id', billId) && r.data.data.every((b) => b.property === pname), r.status);
    r = await acct.call('GET', `/api/rent-bills?search=${encodeURIComponent('P2' + uniq + '-A')}&limit=50`);
    check('accountant: search by unit number finds the test bill', r.status === 200 && has(r.data.data, 'bill_id', billId), r.status);
    r = await acct.call('GET', `/api/rent-bills?search=no-such-thing-${uniq}`);
    check('search with no match returns nothing', r.status === 200 && r.data.total === 0, r.status);
    r = await manager.call('GET', `/api/rent-bills?search=${encodeURIComponent(pname)}&limit=50`);
    check('assigned manager: search finds the test bill', r.status === 200 && has(r.data.data, 'bill_id', billId), r.status);
    r = await tenant2.call('GET', `/api/rent-bills?search=${encodeURIComponent(pname)}&limit=50`);
    check('tenant2: searching another tenant\'s property shows nothing', r.status === 200 && r.data.total === 0, r.status);
    r = await acct.call('GET', `/api/payments?search=${encodeURIComponent(pname)}&limit=50`);
    check('payments search works and stays on the property', r.status === 200 && r.data.data.every((p) => p.property === pname), r.status);
    r = await acct.call('POST', `/api/rent-bills/${billId}/void`, { reason: 'P2 test clean-up' });
    check('accountant voids the test bill (200)', r.status === 200, r.status);
    if (r.status === 200) billId = null;

    // ======================= 8. property restore =======================
    console.log('Property archive and restore');
    r = await tenant1.call('POST', `/api/applications/${appId}/withdraw`);
    check('tenant1 withdraws the application (200)', r.status === 200, r.status);
    if (r.status === 200) appId = null;
    r = await manager.call('POST', `/api/leases/${leaseId}/terminate`, { reason: 'P2 test clean-up' });
    check('manager terminates the lease (200)', r.status === 200, r.status);
    if (r.status === 200) leaseActive = false;
    r = await manager.call('POST', `/api/units/${UC}/archive`);
    if (r.status === 200) archivedByTest.add(UC);
    r = await admin.call('POST', `/api/properties/${pid}/archive`);
    check('property with no holding records can be archived (200)', r.status === 200, r.status + JSON.stringify(r.data));
    check('units of an archived property are not offered', !(await offered(UA)));
    r = await manager.call('POST', `/api/units/${UC}/restore`);
    check('unit restore is refused while the property is archived (409)', r.status === 409, r.status + JSON.stringify(r.data));
    r = await manager.call('POST', `/api/properties/${pid}/restore`);
    check('manager cannot restore a property (403)', r.status === 403, r.status);
    r = await admin.call('POST', `/api/properties/${pid}/restore`);
    check('administrator restores the property (200)', r.status === 200, r.status + JSON.stringify(r.data));
    r = await admin.call('POST', `/api/properties/${pid}/restore`);
    check('restoring a property that is not archived is refused (409)', r.status === 409, r.status);
    check('after restore, the free unit A is offered again', await offered(UA));
    check('after restore, unit C stays archived (not offered)', !(await offered(UC)));
  } catch (e) {
    check('test ran to the end without an error', false, e.message);
  } finally {
    // ======================= clean-up (always runs) =======================
    console.log('Clean-up');
    const step = async (label, fn) => {
      try { const r = await fn(); if (r && r.status >= 400 && r.status !== 404 && r.status !== 409) console.log(`  CLEAN-UP FAILED: ${label} (${r.status} ${JSON.stringify(r.data)})`); return r; }
      catch (e) { console.log(`  CLEAN-UP FAILED: ${label} (${e.message})`); return null; }
    };
    if (noticeId) await step('mark the test notice read for tenant1', () => tenant1.call('POST', `/api/notices/${noticeId}/read`));
    if (billId) await step('void the test bill', () => acct.call('POST', `/api/rent-bills/${billId}/void`, { reason: 'P2 test clean-up' }));
    if (inspId) await step('cancel the test inspection', () => manager.call('POST', `/api/inspections/${inspId}/cancel`, { reason: 'P2 test clean-up' }));
    if (inspId2) await step('cancel the second test inspection', () => manager.call('POST', `/api/inspections/${inspId2}/cancel`, { reason: 'P2 test clean-up' }));
    if (appId) await step('withdraw the test application', () => tenant1.call('POST', `/api/applications/${appId}/withdraw`));
    if (leaseId && leaseActive) await step('terminate the test lease', () => manager.call('POST', `/api/leases/${leaseId}/terminate`, { reason: 'P2 test clean-up' }));
    if (pid) {
      // Archive the property while the manager is still assigned, then remove the staff.
      const arch = await step('archive the test property', () => admin.call('POST', `/api/properties/${pid}/archive`));
      if (arch && arch.status === 409 && !/already archived/i.test(JSON.stringify(arch.data))) console.log(`  CLEAN-UP FAILED: archive the test property (${JSON.stringify(arch.data)})`);
      await step('remove the accountant', () => admin.call('DELETE', '/api/admin/property-staff', { user_id: acctUser.id, property_id: pid }));
      await step('remove the leasing officer', () => admin.call('DELETE', '/api/admin/property-staff', { user_id: leasingUser.id, property_id: pid }));
      if (maintAssigned) await step('remove the maintenance staff', () => admin.call('DELETE', '/api/admin/property-staff', { user_id: maintUser.id, property_id: pid }));
      await step('remove the manager', () => admin.call('DELETE', '/api/admin/property-staff', { user_id: mgrUser.id, property_id: pid }));
    }
    if (leaseId && leaseActive) console.log('  NOTE: the test lease could not be terminated; it stays on the archived-attempt test property.');
    summary();
  }
})().catch((e) => { console.error(e); process.exit(1); });
