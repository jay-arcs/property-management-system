// Plan P6: lease renewal as a normal draft (migration 013).
const { client, check, summary, iso } = require('./helpers');

(async () => {
  const admin = client(), manager = client(), leasing = client(), acct = client(), tenant1 = client();
  await Promise.all([
    admin.login('admin@demo.test'), manager.login('manager@demo.test'), leasing.login('leasing@demo.test'),
    acct.login('accountant@demo.test'), tenant1.login('tenant1@demo.test'),
  ]);
  const uniq = Date.now() % 1000000;
  const idOf = async (c) => (await c.call('GET', '/api/auth/me')).data.user;
  const [mgrUser, leasingUser] = await Promise.all([idOf(manager), idOf(leasing)]);
  const reason = (s) => ({ reason: s });
  const terms = (start, end, extra = {}) => ({ start_date: iso(start), end_date: iso(end), ...extra });

  // Everything the clean-up block must undo.
  let pid = null, appId = null, cur = null, curActive = false, ren = null, renActive = false, renDraft = false;

  try {
    console.log('Set-up: a test property, staff, a unit and an active lease');
    let r = await admin.call('POST', '/api/properties', { name: 'P6 test ' + uniq, address_line: '6 Phase Rd', city: 'Demo City', property_type: 'Apartment', manager_user_id: mgrUser.id });
    if (r.status !== 201) throw new Error('Could not create the test property: ' + r.status + JSON.stringify(r.data));
    pid = r.data.data.property_id;
    r = await admin.call('POST', '/api/admin/property-staff', { user_id: leasingUser.id, property_id: pid });
    if (r.status !== 201) throw new Error('Could not assign the leasing officer: ' + r.status);
    r = await manager.call('POST', `/api/properties/${pid}/buildings`, { name: 'P6 Building', floors: 1 });
    const bid = r.data.data.building_id;
    r = await manager.call('POST', `/api/buildings/${bid}/units`, { unit_number: `P6${uniq}`, unit_type: 'Studio', rental_rate: '8000' });
    if (r.status !== 201) throw new Error('Could not create a test unit: ' + r.status + JSON.stringify(r.data));
    const U = r.data.data.unit_id;
    r = await tenant1.call('POST', '/api/applications', { unit_id: U, desired_start_date: iso(1), occupants: 1 });
    if (r.status !== 201) throw new Error('Could not apply: ' + r.status + JSON.stringify(r.data));
    appId = r.data.data.application_id;
    await leasing.call('POST', `/api/applications/${appId}/review`);
    r = await leasing.call('POST', `/api/applications/${appId}/decide`, { decision: 'Approved', notes: 'P6 test' });
    if (r.status !== 200) throw new Error('Could not approve the application: ' + r.status + JSON.stringify(r.data));
    r = await leasing.call('POST', '/api/leases', { application_id: appId, ...terms(-30, 60, { monthly_rent: '8000', deposit: '16000', rent_due_day: 7 }) });
    if (r.status !== 201) throw new Error('Could not draft the lease: ' + r.status + JSON.stringify(r.data));
    cur = r.data.data.lease_id;

    console.log('Who and what can be renewed');
    r = await leasing.call('POST', `/api/leases/${cur}/renew`, terms(61, 425));
    check('a draft cannot be renewed (409)', r.status === 409, r.status + JSON.stringify(r.data));
    await leasing.call('POST', `/api/leases/${cur}/submit`);
    r = await manager.call('POST', `/api/leases/${cur}/approve`);
    if (r.status !== 200) throw new Error('Could not approve the lease: ' + r.status + JSON.stringify(r.data));
    curActive = true;
    r = await leasing.call('GET', `/api/leases/${cur}`);
    check('staff see Renew on an active lease', r.data.data && r.data.data.can_renew === true, JSON.stringify(r.data.data && r.data.data.can_renew));
    r = await tenant1.call('GET', `/api/leases/${cur}`);
    check('the tenant does not get Renew', r.data.data && r.data.data.can_renew === false, JSON.stringify(r.data.data && r.data.data.can_renew));
    r = await tenant1.call('POST', `/api/leases/${cur}/renew`, terms(61, 425));
    check('tenant cannot renew (403)', r.status === 403, r.status);
    r = await acct.call('POST', `/api/leases/${cur}/renew`, terms(61, 425));
    check('accountant cannot renew (403)', r.status === 403, r.status);
    r = await leasing.call('POST', `/api/leases/${cur}/renew`, terms(60, 425));
    check('a renewal starting on the last day of the current lease is refused (400)', r.status === 400, r.status + JSON.stringify(r.data));
    r = await leasing.call('POST', `/api/leases/${cur}/renew`, terms(61, 61));
    check('end date must be after the start date (400)', r.status === 400, r.status);

    console.log('Renewal draft');
    r = await leasing.call('POST', `/api/leases/${cur}/renew`, terms(61, 425));
    check('leasing officer creates a renewal draft (201)', r.status === 201 && r.data.data.status === 'Draft', r.status + JSON.stringify(r.data));
    const R1 = r.data.data && r.data.data.lease_id;
    ren = R1; renDraft = true;
    r = await leasing.call('GET', `/api/leases/${R1}`);
    const d = r.data.data || {};
    const c0 = (await leasing.call('GET', `/api/leases/${cur}`)).data.data || {};
    check('renewal keeps tenant, unit, rent, deposit and due day', d.tenant_id === c0.tenant_id && d.unit_id === c0.unit_id && Number(d.monthly_rent) === 8000
      && Number(d.deposit) === 16000 && Number(d.rent_due_day) === 7, JSON.stringify(d));
    check('renewal links back to the current lease', Number(d.renewal_of) === Number(cur) && d.renewal_of_end === iso(60), JSON.stringify({ of: d.renewal_of, end: d.renewal_of_end }));
    check('renewal history says "Drafted as a renewal"', (d.history || []).some((x) => x.event_type === 'Drafted as a renewal'));
    check('current lease shows the open renewal and no Renew', Number(c0.renewal_lease_id) === Number(R1) && c0.renewal_status === 'Draft' && c0.can_renew === false, JSON.stringify(c0));
    check('current lease history says "Renewal drafted"', (c0.history || []).some((x) => x.event_type === 'Renewal drafted'));
    r = await manager.call('POST', `/api/leases/${cur}/renew`, terms(61, 425));
    check('a second open renewal is refused (409)', r.status === 409, r.status + JSON.stringify(r.data));
    r = await leasing.call('PUT', `/api/leases/${R1}`, terms(30, 425));
    check('the renewal draft cannot be moved to start before the current lease ends (400)', r.status === 400, r.status + JSON.stringify(r.data));
    r = await leasing.call('PUT', `/api/leases/${R1}`, terms(61, 425, { monthly_rent: '8500' }));
    check('the renewal draft is edited like any draft (200)', r.status === 200, r.status + JSON.stringify(r.data));
    r = await leasing.call('POST', `/api/leases/${cur}/amendments`, { new_end_date: iso(70), reason: 'Overlap test' });
    check('an amendment reaching the renewal start is refused (409)', r.status === 409, r.status + JSON.stringify(r.data));

    console.log('Cancel and renew again');
    r = await leasing.call('POST', `/api/leases/${R1}/cancel`, reason('New rent agreed'));
    check('preparer cancels the renewal draft (200)', r.status === 200, r.status);
    renDraft = false; ren = null;
    r = await leasing.call('GET', `/api/leases/${cur}`);
    check('after cancelling, the lease can be renewed again', r.data.data && r.data.data.can_renew === true && !r.data.data.renewal_lease_id, JSON.stringify(r.data.data && r.data.data.can_renew));
    r = await leasing.call('POST', `/api/leases/${cur}/renew`, terms(61, 425, { monthly_rent: '8600' }));
    check('a new renewal draft is created (201)', r.status === 201, r.status + JSON.stringify(r.data));
    const R2 = r.data.data && r.data.data.lease_id;
    ren = R2; renDraft = true;

    console.log('Approval');
    r = await leasing.call('POST', `/api/leases/${R2}/submit`);
    check('renewal submitted (200)', r.status === 200, r.status);
    renDraft = false;
    r = await leasing.call('POST', `/api/leases/${R2}/approve`);
    check('leasing officer cannot approve (403)', r.status === 403, r.status);
    r = await manager.call('POST', `/api/leases/${R2}/approve`);
    check('manager approves the renewal (200)', r.status === 200, r.status + JSON.stringify(r.data));
    renActive = r.status === 200;
    r = await leasing.call('GET', `/api/leases/${cur}`);
    check('current lease stays Active and shows the Active renewal', r.data.data && r.data.data.status === 'Active' && r.data.data.renewal_status === 'Active', JSON.stringify(r.data.data && r.data.data.renewal_status));
    r = await leasing.call('GET', `/api/leases/${R2}`);
    check('renewal is Active with the agreed rent', r.data.data && r.data.data.status === 'Active' && Number(r.data.data.monthly_rent) === 8600, JSON.stringify(r.data.data && r.data.data.status));
    r = await leasing.call('POST', `/api/leases/${R2}/renew`, terms(500, 800));
    check('the renewal can itself be renewed later (201)', r.status === 201, r.status + JSON.stringify(r.data));
    const R3 = r.data.data && r.data.data.lease_id;
    if (R3) await leasing.call('POST', `/api/leases/${R3}/cancel`, reason('P6 test'));
    r = await manager.call('GET', '/api/buildings/' + bid + '/units');
    const row = r.data.data && r.data.data.find((x) => Number(x.unit_id) === Number(U));
    check('unit shows Occupied (only the current lease covers today)', row && row.effective_status === 'Occupied', JSON.stringify(row));
  } catch (e) {
    check('test ran to the end without an error', false, e.message);
  } finally {
    console.log('Clean-up');
    const step = async (label, fn) => {
      try { const r = await fn(); if (r && r.status >= 400 && r.status !== 404 && r.status !== 409) console.log(`  CLEAN-UP FAILED: ${label} (${r.status} ${JSON.stringify(r.data)})`); return r; }
      catch (e) { console.log(`  CLEAN-UP FAILED: ${label} (${e.message})`); return null; }
    };
    if (ren && renActive) await step('terminate the renewal', () => manager.call('POST', `/api/leases/${ren}/terminate`, reason('P6 test clean-up')));
    else if (ren && renDraft) await step('cancel the renewal draft', () => leasing.call('POST', `/api/leases/${ren}/cancel`, reason('P6 test clean-up')));
    else if (ren) await step('return the pending renewal', () => manager.call('POST', `/api/leases/${ren}/return`, reason('P6 test clean-up')))
      .then(() => step('cancel the renewal draft', () => leasing.call('POST', `/api/leases/${ren}/cancel`, reason('P6 test clean-up'))));
    if (cur && curActive) await step('terminate the test lease', () => manager.call('POST', `/api/leases/${cur}/terminate`, reason('P6 test clean-up')));
    else if (cur) await step('cancel the test lease', () => leasing.call('POST', `/api/leases/${cur}/cancel`, reason('P6 test clean-up')));
    if (appId && !curActive) await step('release the test application', () => leasing.call('POST', `/api/applications/${appId}/cancel`, reason('P6 test clean-up')));
    if (pid) {
      await step('archive the test property', () => admin.call('POST', `/api/properties/${pid}/archive`));
      await step('remove the leasing officer', () => admin.call('DELETE', '/api/admin/property-staff', { user_id: leasingUser.id, property_id: pid }));
      await step('remove the manager', () => admin.call('DELETE', '/api/admin/property-staff', { user_id: mgrUser.id, property_id: pid }));
    }
    summary();
  }
})().catch((e) => { console.error(e); process.exit(1); });
