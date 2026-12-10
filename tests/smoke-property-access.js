// Property access (Phase P1): Administrator-only ownership, staff assignments, readiness for applications.
// Start the server first. Example:
//   $env:LOGIN_RATE_MAX='500'; npm start
// Then: node tests/smoke-property-access.js <demo password>
//
// Test data: one new property per run (archived at the end), two units in it, one application (withdrawn at the end)
// and one extra Property Owner account (deactivated at the end). The clean-up block runs even when a check fails or
// the test stops with an error; anything it could not undo is printed as "CLEAN-UP FAILED".
const { client, check, summary, iso, has } = require('./helpers');

(async () => {
  const admin = client(), manager = client(), leasing = client(), acct = client(), owner = client(), maint = client(), tenant = client();
  await Promise.all([
    admin.login('admin@demo.test'), manager.login('manager@demo.test'), leasing.login('leasing@demo.test'), acct.login('accountant@demo.test'),
    owner.login('owner@demo.test'), maint.login('maint@demo.test'), tenant.login('tenant1@demo.test'),
  ]);
  const uniq = Date.now() % 1000000;
  const idOf = async (c) => (await c.call('GET', '/api/auth/me')).data.user.id;
  const [managerId, leasingId, acctId, ownerAId] = await Promise.all([idOf(manager), idOf(leasing), idOf(acct), idOf(owner)]);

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
  const tenantSees = async (unitId) => has((await allRows(tenant, '/api/available-units')).rows, 'unit_id', unitId);
  const auditHas = async (action, id) => {
    const r = await admin.call('GET', `/api/admin/audit-logs?action=${action}&limit=50`);
    return r.status === 200 && r.data.data.some((x) => Number(x.entity_id) === Number(id));
  };
  const summaryRow = async (pid) => {
    const r = await admin.call('GET', '/api/admin/property-access');
    return r.status === 200 ? r.data.data.find((p) => Number(p.property_id) === Number(pid)) : null;
  };

  // Everything the clean-up block must undo.
  let pid = null, appId = null, ownerBId = null;

  try {
    // ======================= 1. Managers cannot decide ownership =======================
    console.log('Ownership is decided by the Administrator only');
    let r = await manager.call('POST', '/api/properties', { name: 'Access test ' + uniq, address_line: '7 Access Rd', city: 'Demo City', property_type: 'Apartment' });
    check('manager cannot add a property (403)', r.status === 403, r.status);
    r = await admin.call('POST', '/api/properties', { name: 'Access test ' + uniq, address_line: '7 Access Rd', city: 'Demo City', property_type: 'Apartment', owner_user_id: managerId });
    check('the owner chosen at creation must be a Property Owner (400)', r.status === 400, r.status);
    r = await admin.call('POST', '/api/properties', { name: 'Access test ' + uniq, address_line: '7 Access Rd', city: 'Demo City', property_type: 'Apartment', manager_user_id: managerId });
    check('administrator adds a property with a manager and no owner (201)', r.status === 201 && r.data.data.owner_user_id === null, r.status + JSON.stringify(r.data));
    pid = r.data.data.property_id;
    r = await manager.call('POST', `/api/properties/${pid}/buildings`, { name: 'Access Building', floors: 2 });
    const bid = r.data.data.building_id;
    const newUnit = async (k) => {
      const u = await manager.call('POST', `/api/buildings/${bid}/units`, { unit_number: `PA${uniq}-${k}`, unit_type: 'Studio', rental_rate: '6000' });
      if (u.status !== 201) throw new Error('Could not create a test unit: ' + u.status + JSON.stringify(u.data));
      return u.data.data.unit_id;
    };
    const U1 = await newUnit(1), U2 = await newUnit(2);

    const edit = { name: 'Access test ' + uniq, address_line: '7 Access Rd', city: 'Demo City', property_type: 'Apartment', description: 'Edited' };
    r = await manager.call('PUT', `/api/properties/${pid}`, { ...edit, owner_user_id: ownerAId });
    check('manager cannot set the owner by editing (403)', r.status === 403, r.status);
    check('the refused owner change is audited as denied', await auditHas('ACCESS_DENIED', pid));

    console.log('Administrator sets, changes and clears the owner');
    r = await manager.call('PUT', `/api/admin/properties/${pid}/owner`, { owner_user_id: ownerAId });
    check('manager cannot use the owner route (403)', r.status === 403, r.status);
    r = await owner.call('PUT', `/api/admin/properties/${pid}/owner`, { owner_user_id: ownerAId });
    check('owner cannot use the owner route (403)', r.status === 403, r.status);
    r = await admin.call('PUT', `/api/admin/properties/${pid}/owner`, { owner_user_id: managerId });
    check('owner must be a Property Owner account (400)', r.status === 400, r.status);
    r = await admin.call('PUT', `/api/admin/properties/${pid}/owner`, {});
    check('owner field is required (400)', r.status === 400, r.status);
    r = await admin.call('PUT', '/api/admin/properties/999999999/owner', { owner_user_id: ownerAId });
    check('unknown property (404)', r.status === 404, r.status);

    r = await owner.call('GET', `/api/properties/${pid}`);
    check('owner A cannot see the property before it is theirs (404)', r.status === 404, r.status);
    r = await admin.call('PUT', `/api/admin/properties/${pid}/owner`, { owner_user_id: ownerAId });
    check('admin sets owner A (200)', r.status === 200 && r.data.changed === true, r.status + JSON.stringify(r.data));
    check('owner change is audited', await auditHas('PROPERTY_OWNER_CHANGED', pid));
    r = await owner.call('GET', `/api/properties/${pid}`);
    check('owner A now sees the property (200)', r.status === 200, r.status);
    r = await owner.call('GET', '/api/notices?limit=10');
    const note = r.status === 200 && r.data.data.find((x) => x.title === 'You were added as a property owner' && x.body.includes('Access test ' + uniq));
    check('owner A gets a notice naming only the property',
      !!note && note.body === `An administrator recorded you as the owner of Access test ${uniq}, Demo City. You can view it under Properties.`, JSON.stringify(note));

    r = await manager.call('PUT', `/api/properties/${pid}`, edit);
    check('manager edits the property without an owner field (200)', r.status === 200, r.status);
    r = await admin.call('GET', `/api/properties/${pid}`);
    check('the edit kept the owner (it used to clear it)', r.status === 200 && Number(r.data.data.owner_user_id) === Number(ownerAId), JSON.stringify(r.data));
    r = await manager.call('PUT', `/api/properties/${pid}`, { ...edit, owner_user_id: ownerAId });
    check('edit that repeats the current owner unchanged is allowed (200, older page versions send it)', r.status === 200, r.status + JSON.stringify(r.data));
    r = await manager.call('PUT', `/api/properties/${pid}`, { ...edit, owner_user_id: null });
    check('manager cannot clear the owner by editing (403)', r.status === 403, r.status);
    r = await admin.call('PUT', `/api/properties/${pid}`, { ...edit, owner_user_id: null });
    check('owner changes go through the Property access page, also for the Administrator (403)', r.status === 403 && /Property access page/.test(r.data.error), r.status + JSON.stringify(r.data));
    r = await admin.call('PUT', `/api/properties/${pid}`, edit);
    check('administrator edits the property details (200)', r.status === 200, r.status);
    r = await admin.call('GET', `/api/properties/${pid}`);
    check('owner is still A after the refused change', r.status === 200 && Number(r.data.data.owner_user_id) === Number(ownerAId), JSON.stringify(r.data));
    r = await manager.call('GET', `/api/properties/${pid}`);
    check('property page shows the owner name only (no email)', r.status === 200 && typeof r.data.data.owner_name === 'string' && !('owner_email' in r.data.data), JSON.stringify(r.data));

    console.log('Owners never see each other\'s properties');
    r = await admin.call('POST', '/api/admin/users', { email: `qa.owner.${uniq}@demo.test`, full_name: 'QA Owner B', role: 'Property Owner' });
    check('admin creates owner B (201)', r.status === 201, r.status);
    ownerBId = r.data.data && r.data.data.user_id;
    r = await admin.call('PUT', `/api/admin/properties/${pid}/owner`, { owner_user_id: ownerBId });
    check('admin moves the property to owner B (200)', r.status === 200 && r.data.changed === true, r.status);
    r = await owner.call('GET', `/api/properties/${pid}`);
    check('owner A can no longer open it (404)', r.status === 404, r.status);
    r = await allRows(owner, '/api/properties');
    check('owner A list does not include it', r.status === 200 && !has(r.rows, 'property_id', pid), r.status);
    r = await owner.call('GET', '/api/notices?limit=10');
    check('owner A is told, without confidential details', r.status === 200 && r.data.data.some((x) => x.title === 'Property ownership changed'
      && x.body === `An administrator removed you as the owner of Access test ${uniq}, Demo City. It no longer appears in your Properties list.`));
    r = await admin.call('PUT', `/api/admin/properties/${pid}/owner`, { owner_user_id: null });
    check('admin clears the owner (200)', r.status === 200 && r.data.changed === true, r.status);
    r = await admin.call('PUT', `/api/admin/properties/${pid}/owner`, { owner_user_id: null });
    check('clearing again changes nothing', r.status === 200 && r.data.changed === false, r.status);

    // ======================= 2. Staff see only assigned properties =======================
    console.log('Staff assignments');
    r = await leasing.call('GET', `/api/properties/${pid}`);
    check('unassigned leasing officer cannot see it (404)', r.status === 404, r.status);
    r = await acct.call('GET', `/api/properties/${pid}`);
    check('unassigned accountant cannot see it (404)', r.status === 404, r.status);
    r = await maint.call('GET', '/api/properties');
    check('maintenance staff have no property list (403)', r.status === 403, r.status);
    r = await tenant.call('GET', `/api/properties/${pid}`);
    check('tenant has no property access (403)', r.status === 403, r.status);

    let row = await summaryRow(pid);
    check('access summary lists the property with its gaps', !!row && row.open_for_applications === true
      && row.issues.includes('No owner') && row.issues.includes('No leasing officer') && row.issues.includes('No accountant'), JSON.stringify(row));
    // Exactly these fields, nothing else (so no tenant, lease, application, money or email data can slip in).
    const ROW_KEYS = 'accountants,city,issues,leasing_officers,managers,name,open_for_applications,owner_name,owner_user_id,owner_valid,property_id,property_type';
    const STAFF_KEYS = 'full_name,is_active,role,user_id';
    const rowKeys = row ? Object.keys(row).sort().join(',') : '';
    const staffKeys = row ? [...new Set([...row.managers, ...row.leasing_officers, ...row.accountants].map((x) => Object.keys(x).sort().join(',')))] : [];
    check('access summary has only property, owner and staff fields', rowKeys === ROW_KEYS && staffKeys.every((k) => k === STAFF_KEYS), rowKeys + ' ' + staffKeys.join('|'));
    r = await manager.call('GET', '/api/admin/property-access');
    check('non-admin cannot read the access summary (403)', r.status === 403, r.status);

    console.log('Readiness for applications');
    check('tenant sees units of a property with an active manager', await tenantSees(U1) && await tenantSees(U2));
    r = await tenant.call('POST', '/api/applications', { unit_id: U1, desired_start_date: iso(14), occupants: 1, remarks: 'Access test ' + uniq });
    check('tenant applies while a manager is assigned (201)', r.status === 201, r.status + JSON.stringify(r.data));
    appId = r.data.data && r.data.data.application_id;
    r = await leasing.call('GET', `/api/applications/${appId}`);
    check('unassigned leasing officer cannot see the application (404)', r.status === 404, r.status);

    r = await admin.call('POST', '/api/admin/property-staff', { user_id: leasingId, property_id: pid });
    check('admin assigns the leasing officer (201)', r.status === 201, r.status);
    r = await admin.call('POST', '/api/admin/property-staff', { user_id: acctId, property_id: pid });
    check('admin assigns the accountant (201)', r.status === 201, r.status);
    r = await leasing.call('GET', `/api/applications/${appId}`);
    check('assigned leasing officer now sees the application (200)', r.status === 200, r.status);
    r = await acct.call('GET', `/api/properties/${pid}`);
    check('assigned accountant now sees the property (200)', r.status === 200, r.status);
    r = await acct.call('GET', `/api/applications/${appId}`);
    check('accountant still has no application access (403)', r.status === 403, r.status);
    r = await admin.call('GET', `/api/applications/${appId}`);
    check('administrator still has no application access (403)', r.status === 403, r.status);

    r = await admin.call('DELETE', '/api/admin/property-staff', { user_id: managerId, property_id: pid });
    check('admin removes the last manager (200)', r.status === 200, r.status);
    check('removal is audited', await auditHas('PROPERTY_STAFF_REMOVED', pid));
    check('its vacant units disappear from available units', !(await tenantSees(U2)));
    r = await tenant.call('POST', '/api/applications', { unit_id: U2, desired_start_date: iso(14), occupants: 1 });
    check('applying is refused at once (409)', r.status === 409 && /not open for applications/.test(r.data.error), r.status + JSON.stringify(r.data));
    r = await tenant.call('GET', `/api/applications/${appId}`);
    check('the existing application is untouched (still Pending, tenant sees it)', r.status === 200 && r.data.data.status === 'Pending', JSON.stringify(r.data));
    r = await leasing.call('GET', `/api/applications/${appId}`);
    check('the assigned leasing officer still sees it', r.status === 200 && r.data.data.status === 'Pending', r.status);
    row = await summaryRow(pid);
    check('summary: not open, "No active manager" warning', !!row && row.open_for_applications === false && row.issues.some((i) => i.startsWith('No active manager')), JSON.stringify(row));
    r = await manager.call('GET', `/api/properties/${pid}`);
    check('the removed manager loses access (404)', r.status === 404, r.status);

    r = await admin.call('POST', '/api/admin/property-staff', { user_id: managerId, property_id: pid });
    check('admin assigns a manager again (201)', r.status === 201, r.status);
    check('units are offered again', await tenantSees(U2));
  } catch (e) {
    check('test ran to the end without an error', false, e.message);
  } finally {
    // ======================= clean-up (always runs) =======================
    console.log('Clean-up');
    const step = async (label, fn) => {
      try { const r = await fn(); if (r && r.status >= 400 && r.status !== 404) console.log(`  CLEAN-UP FAILED: ${label} (${r.status} ${JSON.stringify(r.data)})`); }
      catch (e) { console.log(`  CLEAN-UP FAILED: ${label} (${e.message})`); }
    };
    if (appId) await step('withdraw the test application', () => tenant.call('POST', `/api/applications/${appId}/withdraw`));
    if (pid) {
      await step('remove the manager', () => admin.call('DELETE', '/api/admin/property-staff', { user_id: managerId, property_id: pid }));
      await step('remove the leasing officer', () => admin.call('DELETE', '/api/admin/property-staff', { user_id: leasingId, property_id: pid }));
      await step('remove the accountant', () => admin.call('DELETE', '/api/admin/property-staff', { user_id: acctId, property_id: pid }));
      await step('clear the owner', () => admin.call('PUT', `/api/admin/properties/${pid}/owner`, { owner_user_id: null }));
      await step('archive the test property', () => admin.call('POST', `/api/properties/${pid}/archive`));
    }
    if (ownerBId) await step('deactivate owner B', () => admin.call('POST', `/api/admin/users/${ownerBId}/deactivate`));
    summary();
  }
})().catch((e) => { console.error(e); process.exit(1); });
