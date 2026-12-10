// Phase 5: permission test. Direct API calls (no screens): role checks, requests without a session or CSRF token,
// cross-user ID tampering between tenants, cross-property ID tampering between staff, and the M-1 rule
// (a lease without an application only for a tenant who has an application or lease at the SAME property).
// Start the server first, for example:
//   $env:LOGIN_RATE_MAX='500'; npm start
// Then: node tests/smoke-permissions.js <demo password>
//
// Test data: two new properties per run, "Permission test X" and "Permission test Y". The Administrator creates them
// with the demo manager on both (a manager with several properties); the demo leasing officer and accountant are
// assigned to X only. Inside them: tenant1 applies at X, tenant2 applies at Y; one lease for tenant1 at X
// (terminated at the end), one rent bill (voided), one maintenance request (cancelled), one complaint (withdrawn)
// and one inspection (cancelled). At the end both properties are archived and the staff assignments removed.
// Records that cannot be deleted stay behind, tied to the test properties: history, audit rows, notices.
// Demo properties, leases, bills and accounts are only read. Nothing is deleted.
// The clean-up block runs even when a check fails or the test stops with an error; anything it could not undo is
// printed as "CLEAN-UP FAILED".
const { client, check, summary, iso, has } = require('./helpers');

(async () => {
  const admin = client(), manager = client(), leasing = client(), acct = client(), maint = client(), owner = client(),
        tenant1 = client(), tenant2 = client(), anon = client();
  await Promise.all([
    admin.login('admin@demo.test'), manager.login('manager@demo.test'), leasing.login('leasing@demo.test'),
    acct.login('accountant@demo.test'), maint.login('maint@demo.test'), owner.login('owner@demo.test'),
    tenant1.login('tenant1@demo.test'), tenant2.login('tenant2@demo.test'),
  ]);
  const uniq = Date.now() % 1000000;
  const idOf = async (c) => (await c.call('GET', '/api/auth/me')).data.user;
  const [mgrUser, leasingUser, acctUser] = await Promise.all([idOf(manager), idOf(leasing), idOf(acct)]);
  const t1 = (await tenant1.call('GET', '/api/tenants/me')).data, t2 = (await tenant2.call('GET', '/api/tenants/me')).data;
  if (!t1 || !t1.data || !t2 || !t2.data) { console.error('tenant1 and tenant2 need tenant profiles for this test.'); process.exit(1); }
  const t1Tid = t1.data.tenant_id, t2Tid = t2.data.tenant_id;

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

  // Everything the clean-up block must undo.
  let pidX = null, pidY = null, appT1 = null, appT2 = null, leaseId = null, leaseActive = false, billId = null,
      reqId = null, compId = null, inspId = null;

  try {
    // ======================= set-up =======================
    console.log('Set-up: two test properties; the manager has both, the leasing officer and accountant only X');
    const newProperty = async (tag) => {
      const r = await admin.call('POST', '/api/properties', { name: `Permission test ${tag} ${uniq}`, address_line: `${tag} Permission Rd ${uniq}`, city: 'Demo City', property_type: 'Apartment', manager_user_id: mgrUser.id });
      if (r.status !== 201) throw new Error(`Could not create test property ${tag}: ${r.status} ${JSON.stringify(r.data)}`);
      return r.data.data.property_id;
    };
    pidX = await newProperty('X');
    pidY = await newProperty('Y');
    for (const [u, label] of [[leasingUser, 'leasing officer'], [acctUser, 'accountant']]) {
      const r = await admin.call('POST', '/api/admin/property-staff', { user_id: u.id, property_id: pidX });
      if (r.status !== 201) throw new Error(`Could not assign the ${label} to X: ${r.status}`);
    }
    const newUnit = async (pid, k) => {
      let r = await manager.call('POST', `/api/properties/${pid}/buildings`, { name: `Block ${k}`, floors: 1 });
      if (r.status !== 201) throw new Error('Could not create a test building: ' + r.status);
      r = await manager.call('POST', `/api/buildings/${r.data.data.building_id}/units`, { unit_number: `PT${uniq}-${k}`, unit_type: 'Studio', rental_rate: '5500' });
      if (r.status !== 201) throw new Error('Could not create a test unit: ' + r.status + JSON.stringify(r.data));
      return r.data.data.unit_id;
    };
    const XA = await newUnit(pidX, 'XA'), XB = await newUnit(pidX, 'XB'), YA = await newUnit(pidY, 'YA'), YB = await newUnit(pidY, 'YB');
    let r = await tenant1.call('POST', '/api/applications', { unit_id: XA, desired_start_date: iso(10), occupants: 1 });
    if (r.status !== 201) throw new Error('tenant1 could not apply at X: ' + r.status + JSON.stringify(r.data));
    appT1 = r.data.data.application_id;
    r = await tenant2.call('POST', '/api/applications', { unit_id: YA, desired_start_date: iso(10), occupants: 1 });
    if (r.status !== 201) throw new Error('tenant2 could not apply at Y: ' + r.status + JSON.stringify(r.data));
    appT2 = r.data.data.application_id;
    check('set-up complete: tenant1 has an application at X only, tenant2 at Y only', !!appT1 && !!appT2);

    // ======================= 1. no session, no CSRF token =======================
    console.log('Direct API calls without a session or without a CSRF token');
    check('no session: GET /api/leases is refused (401)', (await anon.call('GET', '/api/leases')).status === 401);
    check('no session: GET /api/admin/users is refused (401)', (await anon.call('GET', '/api/admin/users')).status === 401);
    check('no session: POST /api/applications is refused (403, no CSRF token)', (await anon.call('POST', '/api/applications', { unit_id: XB, desired_start_date: iso(10) })).status === 403);
    r = await tenant1.call('POST', '/api/complaints', { category: 'Noise', title: 'No token', description: 'x' }, { noCsrf: true });
    check('signed in but without the CSRF token: a write is refused (403)', r.status === 403, r.status);

    // ======================= 2. role checks =======================
    console.log('Role checks on direct API calls');
    const roleCases = [
      [tenant1, 'tenant', 'GET', '/api/admin/users'], [tenant1, 'tenant', 'GET', '/api/tenants'],
      [tenant1, 'tenant', 'POST', '/api/leases', { tenant_id: t1Tid, unit_id: XB, start_date: iso(0), end_date: iso(365) }],
      [tenant1, 'tenant', 'POST', '/api/notices', { notice_type: 'General', title: 'x', body: 'x', property_id: pidX }],
      [maint, 'maintenance staff', 'GET', '/api/leases'], [maint, 'maintenance staff', 'GET', '/api/rent-bills'],
      [owner, 'owner', 'POST', '/api/properties', { name: 'x', address_line: 'x', city: 'x', property_type: 'Apartment' }],
      [owner, 'owner', 'GET', '/api/applications'],
      [acct, 'accountant', 'POST', '/api/leases', { tenant_id: t1Tid, unit_id: XB, start_date: iso(0), end_date: iso(365) }],
      [acct, 'accountant', 'GET', '/api/applications'],
      [leasing, 'leasing officer', 'POST', '/api/leases/1/approve'], [leasing, 'leasing officer', 'GET', '/api/admin/audit-logs'],
      [manager, 'manager', 'POST', '/api/rent-bills', { lease_id: 1, period_start: iso(0), period_end: iso(29), due_date: iso(5) }],
      [manager, 'manager', 'POST', '/api/properties', { name: 'x', address_line: 'x', city: 'x', property_type: 'Apartment' }],
      [admin, 'administrator', 'GET', '/api/leases'], [admin, 'administrator', 'GET', '/api/rent-bills'],
      [admin, 'administrator', 'GET', '/api/tenants'], [admin, 'administrator', 'GET', '/api/maintenance'],
    ];
    for (const [c, who, method, path, body] of roleCases) {
      const x = await c.call(method, path, body);
      check(`${who}: ${method} ${path} is refused (403)`, x.status === 403, x.status);
    }

    // ======================= 3. M-1: lease drafting across properties =======================
    console.log('M-1: a lease without an application only for a tenant at the same property');
    const draft = (c, tenantId, unitId) => c.call('POST', '/api/leases', { tenant_id: tenantId, unit_id: unitId, start_date: iso(0), end_date: iso(365), monthly_rent: '5500' });
    r = await draft(manager, t2Tid, XB);
    check('manager of X and Y: tenant2 (records only at Y) on a unit at X is refused (404)', r.status === 404, r.status + JSON.stringify(r.data));
    r = await draft(manager, t1Tid, YB);
    check('manager of X and Y: tenant1 (records only at X) on a unit at Y is refused (404)', r.status === 404, r.status + JSON.stringify(r.data));
    r = await draft(leasing, t2Tid, XB);
    check('leasing officer of X: tenant2 on a unit at X is refused (404)', r.status === 404, r.status);
    r = await draft(leasing, t1Tid, YB);
    check('leasing officer of X: a unit at Y (not assigned) is refused (404)', r.status === 404, r.status);
    r = await draft(manager, 999999999, XB);
    check('an unknown tenant id gets the same answer (404)', r.status === 404, r.status);
    let rows = (await allRows(manager, `/api/leases?tenantId=${t2Tid}`)).rows;
    check('no lease was created for tenant2 at X', !rows.some((l) => Number(l.unit_id) === Number(XB)));
    rows = (await allRows(manager, `/api/leases?tenantId=${t1Tid}`)).rows;
    check('no lease was created for tenant1 at Y', !rows.some((l) => Number(l.unit_id) === Number(YB)));
    const denied = async (actorId) => (await admin.call('GET', `/api/admin/audit-logs?action=ACCESS_DENIED&actorId=${actorId}&limit=50`)).data.data;
    const mgrRows = await denied(mgrUser.id);
    check('audit log: the manager\'s refused draft is recorded (ACCESS_DENIED, tenant2, property X)',
      mgrRows.some((a) => a.entity_type === 'tenant' && String(a.entity_id) === String(t2Tid) && a.details && String(a.details.property_id) === String(pidX)));
    check('audit log: the refused draft with an unknown tenant id is recorded too',
      mgrRows.some((a) => a.entity_type === 'tenant' && String(a.entity_id) === '999999999'));
    check('audit log: the leasing officer\'s refused draft is recorded',
      (await denied(leasingUser.id)).some((a) => a.entity_type === 'tenant' && String(a.entity_id) === String(t2Tid)));
    r = await draft(leasing, t1Tid, XB);
    check('allowed: leasing officer drafts for tenant1, who has an application at X (201)', r.status === 201, r.status + JSON.stringify(r.data));
    leaseId = r.data.data && r.data.data.lease_id;
    if (!leaseId) throw new Error('The allowed lease could not be drafted; the rest of the test needs it.');
    await leasing.call('POST', `/api/leases/${leaseId}/submit`);
    r = await manager.call('POST', `/api/leases/${leaseId}/approve`);
    check('the allowed lease is approved by the manager (200)', r.status === 200, r.status + JSON.stringify(r.data));
    leaseActive = r.status === 200;

    // ======================= 4. tenant to tenant ID tampering =======================
    console.log('Cross-user ID tampering: tenant2 tries tenant1\'s records');
    r = await acct.call('POST', '/api/rent-bills', { lease_id: leaseId, period_start: iso(0), period_end: iso(29), due_date: iso(5) });
    check('set-up: the accountant of X bills the test lease (201)', r.status === 201, r.status + JSON.stringify(r.data));
    billId = r.data.data && r.data.data.bill_id;
    r = await tenant1.call('POST', '/api/maintenance', { unit_id: XB, category: 'Other', title: 'Permission test ' + uniq, description: 'Permission test' });
    check('set-up: tenant1 reports a problem at X (201)', r.status === 201, r.status + JSON.stringify(r.data));
    reqId = r.data.data && r.data.data.request_id;
    r = await tenant1.call('POST', '/api/complaints', { unit_id: XB, category: 'Noise', title: 'Permission test ' + uniq, description: 'Permission test' });
    check('set-up: tenant1 files a complaint at X (201)', r.status === 201, r.status + JSON.stringify(r.data));
    compId = r.data.data && r.data.data.complaint_id;

    const tamper = [
      ['GET', `/api/applications/${appT1}`], ['PUT', `/api/applications/${appT1}`, { desired_start_date: iso(20), occupants: 2 }],
      ['POST', `/api/applications/${appT1}/withdraw`], ['POST', `/api/applications/${appT1}/cancel`, { reason: 'tamper' }],
      ['GET', `/api/leases/${leaseId}`], ['GET', `/api/leases/${leaseId}/contracts`], ['GET', `/api/leases/${leaseId}/amendments`],
      ['GET', `/api/rent-bills/${billId}`],
      ['GET', `/api/maintenance/${reqId}`], ['PUT', `/api/maintenance/${reqId}`, { title: 'Tampered', category: 'Other', description: 'x' }],
      ['POST', `/api/maintenance/${reqId}/status`, { status: 'Cancelled' }],
      ['GET', `/api/complaints/${compId}`], ['PUT', `/api/complaints/${compId}`, { title: 'Tampered', category: 'Noise', description: 'x' }],
      ['POST', `/api/complaints/${compId}/follow-up`, { body: 'x' }], ['POST', `/api/complaints/${compId}/withdraw`, { reason: 'tamper' }],
    ];
    for (const [method, path, body] of tamper) {
      const x = await tenant2.call(method, path, body);
      check(`tenant2: ${method} ${path.replace(/\d+/g, ':id')} on tenant1's record is refused (404)`, x.status === 404, x.status);
    }
    check('tenant1 still opens their own bill (200)', (await tenant1.call('GET', `/api/rent-bills/${billId}`)).status === 200);
    r = await tenant1.call('GET', `/api/applications/${appT1}`);
    check('tenant1\'s application is unchanged after the attempts', r.status === 200 && r.data.data.status === 'Pending' && Number(r.data.data.occupants) === 1, JSON.stringify(r.data).slice(0, 150));
    r = await tenant1.call('GET', `/api/maintenance/${reqId}`);
    check('tenant1\'s request is unchanged after the attempts', r.status === 200 && r.data.data.status === 'Pending' && r.data.data.title === 'Permission test ' + uniq);
    const note = (await tenant1.call('GET', '/api/notices?limit=1')).data;
    if (note && note.data && note.data[0]) {
      r = await tenant2.call('POST', `/api/notices/${note.data[0].notice_id}/read`);
      check('tenant2 cannot mark tenant1\'s notice as read (404)', r.status === 404, r.status);
    } else console.log('  SKIP  notice tampering (tenant1 has no notices)');

    // ======================= 5. staff across properties =======================
    console.log('Cross-property ID tampering: staff try records of a property they are not assigned to');
    for (const [method, path, body] of [['GET', `/api/applications/${appT2}`], ['POST', `/api/applications/${appT2}/review`],
      ['POST', `/api/applications/${appT2}/decide`, { decision: 'Rejected', notes: 'tamper' }]]) {
      const x = await leasing.call(method, path, body);
      check(`leasing officer of X: ${method} ${path.replace(/\d+/g, ':id')} at Y is refused (404)`, x.status === 404, x.status);
    }
    r = await tenant2.call('GET', `/api/applications/${appT2}`);
    check('tenant2\'s application at Y is still Pending', r.status === 200 && r.data.data.status === 'Pending');
    check('accountant of X cannot open property Y (404)', (await acct.call('GET', `/api/properties/${pidY}`)).status === 404);
    check('owner (not the owner of X) cannot open property X (404)', (await owner.call('GET', `/api/properties/${pidX}`)).status === 404);
    r = await manager.call('POST', '/api/inspections', { unit_id: XA, inspector_id: mgrUser.id, scheduled_for: iso(14) });
    check('set-up: the manager schedules an inspection at X for themself (201)', r.status === 201, r.status + JSON.stringify(r.data));
    inspId = r.data.data && r.data.data.inspection_id;
    check('maintenance staff (not the inspector) cannot open it (404)', (await maint.call('GET', `/api/inspections/${inspId}`)).status === 404);
    check('maintenance staff cannot complete it (404)', (await maint.call('POST', `/api/inspections/${inspId}/complete`, { findings: 'tamper' })).status === 404);
    check('maintenance staff (not assigned) cannot open tenant1\'s request (404)', (await maint.call('GET', `/api/maintenance/${reqId}`)).status === 404);
  } catch (e) {
    check('test ran to the end without an error', false, e.message);
  } finally {
    // ======================= clean-up (always runs) =======================
    console.log('Clean-up');
    const step = async (label, fn) => {
      try { const r = await fn(); if (r && r.status >= 400 && r.status !== 404 && r.status !== 409) console.log(`  CLEAN-UP FAILED: ${label} (${r.status} ${JSON.stringify(r.data)})`); return r; }
      catch (e) { console.log(`  CLEAN-UP FAILED: ${label} (${e.message})`); return null; }
    };
    if (inspId) await step('cancel the test inspection', () => manager.call('POST', `/api/inspections/${inspId}/cancel`, { reason: 'Permission test clean-up' }));
    if (compId) await step('withdraw the test complaint', () => tenant1.call('POST', `/api/complaints/${compId}/withdraw`, { reason: 'Permission test clean-up' }));
    if (reqId) await step('cancel the test maintenance request', () => tenant1.call('POST', `/api/maintenance/${reqId}/status`, { status: 'Cancelled' }));
    if (billId) await step('void the test bill', () => acct.call('POST', `/api/rent-bills/${billId}/void`, { reason: 'Permission test clean-up' }));
    if (leaseId && leaseActive) await step('terminate the test lease', () => manager.call('POST', `/api/leases/${leaseId}/terminate`, { reason: 'Permission test clean-up' }));
    if (appT1) await step('withdraw tenant1\'s test application', () => tenant1.call('POST', `/api/applications/${appT1}/withdraw`));
    if (appT2) await step('withdraw tenant2\'s test application', () => tenant2.call('POST', `/api/applications/${appT2}/withdraw`));
    for (const [pid, tag] of [[pidX, 'X'], [pidY, 'Y']]) {
      if (!pid) continue;
      // Archive while the manager is still assigned, then remove the staff.
      const arch = await step(`archive test property ${tag}`, () => admin.call('POST', `/api/properties/${pid}/archive`));
      if (arch && arch.status === 409 && !/already archived/i.test(JSON.stringify(arch.data))) console.log(`  CLEAN-UP FAILED: archive test property ${tag} (${JSON.stringify(arch.data)})`);
      if (pid === pidX) {
        await step('remove the accountant from X', () => admin.call('DELETE', '/api/admin/property-staff', { user_id: acctUser.id, property_id: pid }));
        await step('remove the leasing officer from X', () => admin.call('DELETE', '/api/admin/property-staff', { user_id: leasingUser.id, property_id: pid }));
      }
      await step(`remove the manager from ${tag}`, () => admin.call('DELETE', '/api/admin/property-staff', { user_id: mgrUser.id, property_id: pid }));
    }
    if (leaseId && !leaseActive) console.log('  NOTE: the test lease stayed a draft (drafts cannot be cancelled before P5), so property X may stay active.');
    summary();
  }
})().catch((e) => { console.error(e); process.exit(1); });
