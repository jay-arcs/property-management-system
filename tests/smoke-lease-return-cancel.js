// Plan P5: lease return and cancel draft, amendment reject and cancel (migration 012).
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
  const t1 = (await tenant1.call('GET', '/api/tenants/me')).data;
  if (!t1 || !t1.data) { console.error('tenant1@demo.test has no tenant profile; this test needs one.'); process.exit(1); }
  const tinaTid = t1.data.tenant_id;
  const reason = (s) => ({ reason: s });
  const events = (l) => (l && l.history ? l.history.map((x) => x.event_type) : []);

  // Everything the clean-up block must undo.
  let pid = null, appId = null, liveLease = null, liveActive = false, extraLease = null;

  try {
    console.log('Set-up: a test property with its own staff and units');
    let r = await admin.call('POST', '/api/properties', { name: 'P5 test ' + uniq, address_line: '5 Phase Rd', city: 'Demo City', property_type: 'Apartment', manager_user_id: mgrUser.id });
    if (r.status !== 201) throw new Error('Could not create the test property: ' + r.status + JSON.stringify(r.data));
    pid = r.data.data.property_id;
    r = await admin.call('POST', '/api/admin/property-staff', { user_id: leasingUser.id, property_id: pid });
    if (r.status !== 201) throw new Error('Could not assign the leasing officer: ' + r.status);
    r = await manager.call('POST', `/api/properties/${pid}/buildings`, { name: 'P5 Building', floors: 2 });
    const bid = r.data.data.building_id;
    const newUnit = async (k) => {
      const u = await manager.call('POST', `/api/buildings/${bid}/units`, { unit_number: `P5${uniq}-${k}`, unit_type: 'Studio', rental_rate: '7000' });
      if (u.status !== 201) throw new Error('Could not create a test unit: ' + u.status + JSON.stringify(u.data));
      return u.data.data.unit_id;
    };
    const UA = await newUnit('A'), UB = await newUnit('B');

    r = await tenant1.call('POST', '/api/applications', { unit_id: UA, desired_start_date: iso(10), occupants: 1 });
    if (r.status !== 201) throw new Error('Could not apply: ' + r.status + JSON.stringify(r.data));
    appId = r.data.data.application_id;
    await leasing.call('POST', `/api/applications/${appId}/review`);
    r = await leasing.call('POST', `/api/applications/${appId}/decide`, { decision: 'Approved', notes: 'P5 test' });
    if (r.status !== 200) throw new Error('Could not approve the application: ' + r.status + JSON.stringify(r.data));

    // ======================= 1. return for changes =======================
    console.log('Lease: return for changes');
    r = await leasing.call('POST', '/api/leases', { application_id: appId, start_date: iso(10), end_date: iso(375), monthly_rent: '7000' });
    check('leasing officer drafts lease 1 from the application (201)', r.status === 201, r.status + JSON.stringify(r.data));
    const L1 = r.data.data && r.data.data.lease_id;
    liveLease = L1;
    r = await manager.call('POST', `/api/leases/${L1}/return`, reason('Too early'));
    check('a draft cannot be returned (409)', r.status === 409, r.status);
    r = await leasing.call('POST', `/api/leases/${L1}/submit`);
    check('lease 1 submitted (200)', r.status === 200, r.status);
    r = await leasing.call('POST', `/api/leases/${L1}/return`, reason('x'));
    check('leasing officer cannot return a lease (403)', r.status === 403, r.status);
    r = await tenant1.call('POST', `/api/leases/${L1}/return`, reason('x'));
    check('tenant cannot return a lease (403)', r.status === 403, r.status);
    r = await manager.call('POST', `/api/leases/${L1}/return`, {});
    check('return without a reason is refused (400)', r.status === 400, r.status);
    r = await leasing.call('POST', `/api/leases/${L1}/cancel`, reason('x'));
    check('a lease pending approval cannot be cancelled (409)', r.status === 409 && /return it to draft/i.test(r.data.error), r.status + JSON.stringify(r.data));
    r = await manager.call('POST', `/api/leases/${L1}/return`, reason('Deposit should be two months'));
    check('manager returns lease 1 for changes (200)', r.status === 200, r.status + JSON.stringify(r.data));
    r = await leasing.call('GET', `/api/leases/${L1}`);
    check('lease 1 is a draft again', r.data.data && r.data.data.status === 'Draft', JSON.stringify(r.data && r.data.data && r.data.data.status));
    check('the return reason is shown to staff', r.data.data && r.data.data.returned && r.data.data.returned.reason === 'Deposit should be two months', JSON.stringify(r.data.data && r.data.data.returned));
    check('history has Submitted and Returned for changes', ['Drafted', 'Submitted', 'Returned for changes'].every((e) => events(r.data.data).includes(e)), JSON.stringify(events(r.data.data)));
    r = await tenant1.call('GET', `/api/leases/${L1}`);
    check('tenant does not see the internal return entry or reason', r.status === 200 && !events(r.data.data).includes('Returned for changes') && !r.data.data.returned
      && r.data.data.history.every((x) => !('reason' in x)), JSON.stringify(r.data && r.data.data && r.data.data.history));
    r = await leasing.call('PUT', `/api/leases/${L1}`, { start_date: iso(10), end_date: iso(375), monthly_rent: '7000', deposit: '14000' });
    check('preparer edits the returned draft (200)', r.status === 200, r.status + JSON.stringify(r.data));
    r = await leasing.call('POST', `/api/leases/${L1}/submit`);
    check('preparer submits it again (200)', r.status === 200, r.status);
    r = await leasing.call('GET', `/api/leases/${L1}`);
    check('the return note is gone once it is submitted again', r.data.data && !r.data.data.returned, JSON.stringify(r.data.data && r.data.data.returned));
    r = await manager.call('POST', `/api/leases/${L1}/return`, reason('One more change'));
    check('manager returns it a second time (200)', r.status === 200, r.status);

    // ======================= 2. cancel draft =======================
    console.log('Lease: cancel draft');
    r = await tenant1.call('POST', `/api/leases/${L1}/cancel`, reason('x'));
    check('tenant cannot cancel a lease (403)', r.status === 403, r.status);
    r = await acct.call('POST', `/api/leases/${L1}/cancel`, reason('x'));
    check('accountant cannot cancel a lease (403)', r.status === 403, r.status);
    r = await manager.call('POST', `/api/leases/${L1}/cancel`, {});
    check('cancel without a reason is refused (400)', r.status === 400, r.status);
    r = await manager.call('POST', `/api/leases/${L1}/cancel`, reason('Applicant asked for a different start month'));
    check('a property manager cancels a draft someone else prepared (200)', r.status === 200, r.status + JSON.stringify(r.data));
    r = await manager.call('GET', `/api/leases/${L1}`);
    check('lease 1 is Cancelled with its reason', r.data.data && r.data.data.status === 'Cancelled' && r.data.data.cancellation_reason === 'Applicant asked for a different start month', JSON.stringify(r.data.data && r.data.data.status));
    r = await manager.call('POST', `/api/leases/${L1}/cancel`, reason('again'));
    check('cannot cancel twice (409)', r.status === 409, r.status);
    r = await leasing.call('PUT', `/api/leases/${L1}`, { start_date: iso(10), end_date: iso(375) });
    check('a cancelled lease cannot be edited (409)', r.status === 409, r.status);
    r = await leasing.call('POST', `/api/leases/${L1}/submit`);
    check('a cancelled lease cannot be submitted (409)', r.status === 409, r.status);
    r = await leasing.upload(`/api/leases/${L1}/contracts`, { title: 'Lease agreement' }, { data: Buffer.from('%PDF-1.4\n%%EOF\n'), type: 'application/pdf', name: 'p5.pdf' });
    check('no contract can be added to a cancelled lease (409)', r.status === 409, r.status + JSON.stringify(r.data));
    r = await tenant1.call('GET', `/api/leases/${L1}`);
    check('tenant sees Cancelled but not the staff reason', r.status === 200 && r.data.data.status === 'Cancelled' && !('cancellation_reason' in r.data.data), JSON.stringify(r.data));
    r = await leasing.call('GET', '/api/leases?status=Cancelled');
    check('the Cancelled filter works', r.status === 200 && r.data.data.some((x) => Number(x.lease_id) === Number(L1)), r.status);
    liveLease = null;

    console.log('Application can be used again');
    r = await leasing.call('GET', `/api/applications/${appId}`);
    check('application has no live lease and can become a lease again', r.status === 200 && !r.data.data.lease_id && r.data.data.can_create_lease === true, JSON.stringify(r.data && r.data.data && { lease_id: r.data.data.lease_id, can: r.data.data.can_create_lease }));
    check('application history records the cancelled draft', r.data.data && r.data.data.history.some((x) => x.event_type === 'Lease draft cancelled'));
    r = await leasing.call('POST', '/api/leases', { application_id: appId, start_date: iso(10), end_date: iso(375), monthly_rent: '7000' });
    check('a new lease is drafted from the same application (201)', r.status === 201, r.status + JSON.stringify(r.data));
    const L2 = r.data.data && r.data.data.lease_id;
    liveLease = L2;

    console.log('Who may cancel a draft');
    r = await manager.call('POST', '/api/leases', { tenant_id: tinaTid, unit_id: UB, start_date: iso(10), end_date: iso(200), monthly_rent: '7000' });
    check('manager drafts lease 3 (201)', r.status === 201, r.status + JSON.stringify(r.data));
    const L3 = r.data.data && r.data.data.lease_id;
    extraLease = L3;
    r = await leasing.call('POST', `/api/leases/${L3}/cancel`, reason('x'));
    check('a leasing officer cannot cancel a draft someone else prepared (403)', r.status === 403, r.status + JSON.stringify(r.data));
    r = await manager.call('POST', `/api/leases/${L3}/cancel`, reason('Drafted by mistake'));
    check('a manager cancels their own draft (200)', r.status === 200, r.status + JSON.stringify(r.data));
    r = await leasing.call('POST', '/api/leases', { tenant_id: tinaTid, unit_id: UB, start_date: iso(10), end_date: iso(200), monthly_rent: '7000' });
    const L4 = r.data.data && r.data.data.lease_id;
    extraLease = L4;
    r = await leasing.call('POST', `/api/leases/${L4}/cancel`, reason('Drafted by mistake'));
    check('a leasing officer cancels their own draft (200)', r.status === 200, r.status + JSON.stringify(r.data));
    extraLease = null;

    // ======================= 3. amendments =======================
    console.log('Amendments: reject and cancel');
    await leasing.call('POST', `/api/leases/${L2}/submit`);
    r = await manager.call('POST', `/api/leases/${L2}/approve`);
    check('lease 2 approved (200)', r.status === 200, r.status + JSON.stringify(r.data));
    liveActive = r.status === 200;
    r = await leasing.call('POST', `/api/leases/${L2}/amendments`, { new_monthly_rent: '7500', reason: 'Market rate' });
    const AM1 = r.data.data && r.data.data.amendment_id;
    r = await leasing.call('POST', `/api/amendments/${AM1}/reject`, reason('x'));
    check('leasing officer cannot reject an amendment (403)', r.status === 403, r.status);
    r = await manager.call('POST', `/api/amendments/${AM1}/reject`, {});
    check('reject without a reason is refused (400)', r.status === 400, r.status);
    r = await manager.call('POST', `/api/amendments/${AM1}/cancel`, reason('x'));
    check('only the requester can cancel an amendment (403)', r.status === 403, r.status);
    r = await manager.call('POST', `/api/amendments/${AM1}/reject`, reason('Rent stays until renewal'));
    check('manager rejects the amendment (200)', r.status === 200, r.status + JSON.stringify(r.data));
    r = await manager.call('POST', `/api/amendments/${AM1}/approve`);
    check('a rejected amendment cannot be approved (409)', r.status === 409, r.status + JSON.stringify(r.data));
    r = await manager.call('POST', `/api/amendments/${AM1}/reject`, reason('again'));
    check('cannot reject twice (409)', r.status === 409, r.status);
    r = await leasing.call('GET', `/api/leases/${L2}/amendments`);
    const a1 = r.data.data && r.data.data.find((x) => Number(x.amendment_id) === Number(AM1));
    check('amendment shows Rejected with reason and who decided', a1 && a1.status === 'Rejected' && a1.decision_reason === 'Rent stays until renewal' && !!a1.decided_by_name, JSON.stringify(a1));
    r = await tenant1.call('GET', `/api/leases/${L2}/amendments`);
    const t1a = r.data.data && r.data.data.find((x) => Number(x.amendment_id) === Number(AM1));
    check('tenant sees the status but not the decision reason', t1a && t1a.status === 'Rejected' && !('decision_reason' in t1a), JSON.stringify(t1a));

    r = await leasing.call('POST', `/api/leases/${L2}/amendments`, { new_end_date: iso(400), reason: 'Extension' });
    const AM2 = r.data.data && r.data.data.amendment_id;
    r = await leasing.call('POST', `/api/amendments/${AM2}/cancel`, reason('Entered by mistake'));
    check('requester cancels their amendment (200)', r.status === 200, r.status + JSON.stringify(r.data));
    r = await manager.call('POST', `/api/amendments/${AM2}/approve`);
    check('a cancelled amendment cannot be approved (409)', r.status === 409, r.status);

    r = await manager.call('POST', `/api/leases/${L2}/amendments`, { new_monthly_rent: '8000', reason: 'Own request' });
    const AM3 = r.data.data && r.data.data.amendment_id;
    r = await manager.call('POST', `/api/amendments/${AM3}/reject`, reason('x'));
    check('requester cannot reject their own amendment (409)', r.status === 409, r.status);
    r = await manager.call('POST', `/api/amendments/${AM3}/cancel`, reason('Withdrawn'));
    check('manager cancels their own amendment (200)', r.status === 200, r.status);

    r = await manager.call('GET', `/api/leases/${L2}`);
    check('rent did not change', r.data.data && Number(r.data.data.monthly_rent) === 7000, JSON.stringify(r.data.data && r.data.data.monthly_rent));
    check('lease history records the amendment decisions', ['Approved', 'Amendment requested', 'Amendment rejected', 'Amendment cancelled'].every((e) => events(r.data.data).includes(e)), JSON.stringify(events(r.data.data)));
  } catch (e) {
    check('test ran to the end without an error', false, e.message);
  } finally {
    console.log('Clean-up');
    const step = async (label, fn) => {
      try { const r = await fn(); if (r && r.status >= 400 && r.status !== 404 && r.status !== 409) console.log(`  CLEAN-UP FAILED: ${label} (${r.status} ${JSON.stringify(r.data)})`); return r; }
      catch (e) { console.log(`  CLEAN-UP FAILED: ${label} (${e.message})`); return null; }
    };
    if (liveLease && liveActive) await step('terminate the test lease', () => manager.call('POST', `/api/leases/${liveLease}/terminate`, reason('P5 test clean-up')));
    else if (liveLease) await step('cancel the test draft', () => leasing.call('POST', `/api/leases/${liveLease}/cancel`, reason('P5 test clean-up')));
    if (extraLease) {
      const g = await manager.call('GET', `/api/leases/${extraLease}`);
      if (g.data && g.data.data && g.data.data.status === 'Draft') await step('cancel the extra test draft', () => manager.call('POST', `/api/leases/${extraLease}/cancel`, reason('P5 test clean-up')));
    }
    if (appId && !liveActive) await step('release the test application', () => leasing.call('POST', `/api/applications/${appId}/cancel`, reason('P5 test clean-up')));
    if (pid) {
      await step('archive the test property', () => admin.call('POST', `/api/properties/${pid}/archive`));
      await step('remove the leasing officer', () => admin.call('DELETE', '/api/admin/property-staff', { user_id: leasingUser.id, property_id: pid }));
      await step('remove the manager', () => admin.call('DELETE', '/api/admin/property-staff', { user_id: mgrUser.id, property_id: pid }));
    }
    summary();
  }
})().catch((e) => { console.error(e); process.exit(1); });
