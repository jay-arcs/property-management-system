const { client, check, summary, iso, has } = require('./helpers');

(async () => {
  const tenant1 = client(), tenant2 = client(), manager = client(), leasing = client(), maint = client(), acct = client(), admin = client(), owner = client();
  await Promise.all([
    tenant1.login('tenant1@demo.test'), tenant2.login('tenant2@demo.test'), manager.login('manager@demo.test'), leasing.login('leasing@demo.test'),
    maint.login('maint@demo.test'), acct.login('accountant@demo.test'), admin.login('admin@demo.test'), owner.login('owner@demo.test'),
  ]);
  const uniq = Date.now() % 1000000;
  let n = 0;
  const newUnit = async (buildingId = 1) => {
    const r = await manager.call('POST', `/api/buildings/${buildingId}/units`, { unit_number: 'AP' + uniq + '-' + (++n), unit_type: '1BR', rental_rate: '7000' });
    if (r.status !== 201) throw new Error('Could not create a test unit: ' + r.status + JSON.stringify(r.data));
    return r.data.data.unit_id;
  };
  const applyFor = (who, unit, extra = {}) => who.call('POST', '/api/applications', { unit_id: unit, desired_start_date: iso(10), occupants: 2, remarks: 'Original remarks ' + uniq, ...extra });
  const approve = (id) => leasing.call('POST', `/api/applications/${id}/decide`, { decision: 'Approved' });
  // CHANGED in P4: every page is read. The server sends at most 50 rows per page (limit=100 was cut to 50), and each
  // run adds vacant test units, so a unit can be past the first page. This also keeps the "is NOT available" checks honest.
  const available = async (who, unit) => {
    const rows = [];
    for (let page = 1; page < 100; page++) {
      const r = await who.call('GET', `/api/available-units?limit=50&page=${page}`);
      if (r.status !== 200) throw new Error(`available-units page ${page}: HTTP ${r.status}`);
      rows.push(...r.data.data);
      if (rows.length >= r.data.total || !r.data.data.length) break;
    }
    return has(rows, 'unit_id', unit);
  };
  const auditHas = async (action, id) => {
    const r = await admin.call('GET', `/api/admin/audit-logs?action=${action}&limit=50`);
    return r.status === 200 && r.data.data.some((x) => Number(x.entity_id) === Number(id));
  };

  // ======================= 1. Editing =======================
  console.log('Editing');
  const U1 = await newUnit();
  let r = await applyFor(tenant1, U1);
  check('tenant applies (201)', r.status === 201, r.status + JSON.stringify(r.data));
  const A1 = r.data.data.application_id;
  r = await tenant1.call('GET', `/api/applications/${A1}`);
  check('new application: can edit, can withdraw, cannot cancel', r.data.data.can_edit === true && r.data.data.can_withdraw === true && r.data.data.can_cancel === false, JSON.stringify(r.data.data));
  check('new application has a "Submitted" history entry', r.data.data.history.length === 1 && r.data.data.history[0].event_type === 'Submitted' && r.data.data.history[0].actor === 'You', JSON.stringify(r.data.data.history));

  r = await tenant1.call('PUT', `/api/applications/${A1}`, { desired_start_date: iso(20), occupants: 3, remarks: 'Updated remarks ' + uniq, unit_id: 999999, status: 'Approved' });
  check('tenant edits own Pending application (200)', r.status === 200 && r.data.changed.length === 3, r.status + JSON.stringify(r.data));
  r = await tenant1.call('GET', `/api/applications/${A1}`);
  const a1 = r.data.data;
  check('the edit is saved; unit and status sent in the body are ignored', a1.desired_start_date === iso(20) && a1.occupants === 3 && a1.remarks === 'Updated remarks ' + uniq && Number(a1.unit_id) === Number(U1) && a1.status === 'Pending', JSON.stringify(a1));
  check('tenant history shows the edit but no reason and no old/new values', a1.history.some((x) => x.event_type === 'Details edited') && a1.history.every((x) => x.reason === undefined && x.changes === undefined), JSON.stringify(a1.history));

  r = await tenant1.call('PUT', `/api/applications/${A1}`, { desired_start_date: iso(20), occupants: 3, remarks: 'Updated remarks ' + uniq });
  check('edit with nothing changed rejected (400)', r.status === 400, r.status);
  r = await tenant1.call('PUT', `/api/applications/${A1}`, { desired_start_date: iso(-3), occupants: 3 });
  check('edit to a past move-in date rejected (400)', r.status === 400, r.status);
  r = await tenant1.call('PUT', `/api/applications/${A1}`, { desired_start_date: iso(20), occupants: 25 });
  check('edit with 25 occupants rejected (400)', r.status === 400, r.status);
  r = await tenant2.call('PUT', `/api/applications/${A1}`, { desired_start_date: iso(25), occupants: 1 });
  check("another tenant cannot edit (404)", r.status === 404, r.status);
  r = await acct.call('PUT', `/api/applications/${A1}`, { desired_start_date: iso(25), occupants: 1 });
  check('accountant cannot edit (403)', r.status === 403, r.status);
  r = await maint.call('PUT', `/api/applications/${A1}`, { desired_start_date: iso(25), occupants: 1 });
  check('maintenance staff cannot edit (403)', r.status === 403, r.status);
  r = await admin.call('PUT', `/api/applications/${A1}`, { desired_start_date: iso(25), occupants: 1 });
  check('administrator cannot edit (403)', r.status === 403, r.status);

  r = await leasing.call('PUT', `/api/applications/${A1}`, { desired_start_date: iso(25), occupants: 2 });
  check('staff edit without a reason rejected (400)', r.status === 400, r.status);
  r = await leasing.call('PUT', `/api/applications/${A1}`, { desired_start_date: iso(25), occupants: 2, remarks: 'Staff text', reason: 'x' });
  check("staff cannot change the applicant's remarks (403)", r.status === 403, r.status);
  r = await leasing.call('PUT', `/api/applications/${A1}`, { desired_start_date: iso(25), occupants: 2, reason: 'Applicant phoned to correct the date' });
  check('staff edit with a reason (200)', r.status === 200, r.status + JSON.stringify(r.data));
  r = await manager.call('GET', `/api/applications/${A1}`);
  const staffEdit = r.data.data.history.filter((x) => x.event_type === 'Details edited').pop();
  check('remarks are still the applicant\'s own text', r.data.data.remarks === 'Updated remarks ' + uniq, r.data.data.remarks);
  check('staff history shows old and new values and the reason', !!staffEdit && staffEdit.actor_name === 'Lara Leasing' && staffEdit.reason === 'Applicant phoned to correct the date'
    && staffEdit.changes.desired_start_date.from === iso(20) && staffEdit.changes.desired_start_date.to === iso(25) && staffEdit.changes.occupants.from === 3 && staffEdit.changes.occupants.to === 2, JSON.stringify(staffEdit));
  check('audit has APPLICATION_UPDATED', await auditHas('APPLICATION_UPDATED', A1));
  r = await tenant1.call('GET', '/api/notices?limit=50');
  check('tenant was told that staff updated the application', r.status === 200 && r.data.data.some((x) => x.title === 'Your rental application was updated'), r.status);

  r = await leasing.call('POST', `/api/applications/${A1}/review`);
  check('staff start the review (200)', r.status === 200, r.status);
  r = await tenant1.call('PUT', `/api/applications/${A1}`, { desired_start_date: iso(30), occupants: 2 });
  check('tenant cannot edit once the review started (409)', r.status === 409, r.status);
  r = await tenant1.call('GET', `/api/applications/${A1}`);
  check('tenant no longer gets the edit button, can still withdraw', r.data.data.can_edit === false && r.data.data.can_withdraw === true, JSON.stringify(r.data.data));
  r = await manager.call('PUT', `/api/applications/${A1}`, { desired_start_date: iso(30), occupants: 2, reason: 'Date confirmed by phone' });
  check('staff can still edit Under Review (200)', r.status === 200, r.status);

  // Staff on a property they are NOT assigned to. The manager creates a property; only the manager is assigned to it.
  r = await manager.call('GET', '/api/properties?search=' + encodeURIComponent('Applications scope test'));
  let scopeProp = r.data.data.find((p) => p.name === 'Applications scope test');
  if (!scopeProp) {
    // The manager cannot see it. It may still exist from an earlier run but be archived, or have lost its manager
    // (property names are unique per address). The Administrator looks for it, active first, then archived.
    const managerId = (await manager.call('GET', '/api/auth/me')).data.user.id;
    const findAsAdmin = async (archived) => {
      const x = await admin.call('GET', '/api/properties?limit=50&search=' + encodeURIComponent('Applications scope test') + (archived ? '&archived=true' : ''));
      return x.status === 200 ? x.data.data.find((p) => p.name === 'Applications scope test' && p.address_line === '1 Test Lane') : null;
    };
    scopeProp = (await findAsAdmin(false)) || (await findAsAdmin(true));
    if (scopeProp) {
      // This is the test's own property, not demo data: bring it back to the state the test needs.
      if (scopeProp.archived_at) {
        r = await admin.call('POST', `/api/properties/${scopeProp.property_id}/restore`);
        if (r.status !== 200) throw new Error('Could not restore the "Applications scope test" property: ' + r.status + ' ' + JSON.stringify(r.data));
      }
      r = await admin.call('POST', '/api/admin/property-staff', { user_id: managerId, property_id: scopeProp.property_id });
      if (r.status !== 201 && r.status !== 200) throw new Error('Could not assign the manager to "Applications scope test": ' + r.status + ' ' + JSON.stringify(r.data));
    } else {
      // Since P1b only the Administrator adds properties; the manager is assigned at the same time, the leasing officer is not.
      r = await admin.call('POST', '/api/properties', { name: 'Applications scope test', address_line: '1 Test Lane', city: 'Demo City', property_type: 'Apartment', manager_user_id: managerId });
      if (r.status !== 201) throw new Error('Could not create the "Applications scope test" property: ' + r.status + ' ' + JSON.stringify(r.data));
      scopeProp = r.data.data;
    }
  }
  r = await manager.call('GET', `/api/properties/${scopeProp.property_id}/buildings`);
  let scopeBuilding = r.data.data[0];
  if (!scopeBuilding) scopeBuilding = (await manager.call('POST', `/api/properties/${scopeProp.property_id}/buildings`, { name: 'Scope Building', floors: 1 })).data.data;
  const US = await newUnit(scopeBuilding.building_id);
  r = await applyFor(tenant2, US);
  const AS = r.data.data.application_id;
  r = await leasing.call('PUT', `/api/applications/${AS}`, { desired_start_date: iso(15), occupants: 1, reason: 'Test' });
  check('leasing officer not assigned to the property cannot edit (404)', r.status === 404, r.status);
  r = await leasing.call('GET', '/api/applications?limit=100');
  check('leasing officer list excludes the unassigned property', r.status === 200 && !has(r.data.data, 'application_id', AS), r.status);

  // ======================= 2. Release by staff =======================
  console.log('Release by staff');
  const U2 = await newUnit();
  r = await applyFor(tenant1, U2);
  const A2 = r.data.data.application_id;
  r = await leasing.call('POST', `/api/applications/${A2}/cancel`, { reason: 'Too early' });
  check('release of a Pending application refused (409)', r.status === 409, r.status);
  r = await approve(A2);
  check('application approved (200)', r.status === 200, r.status + JSON.stringify(r.data));
  check('approved unit is NOT in available units', !(await available(tenant2, U2)));
  r = await leasing.call('GET', `/api/applications/${A2}`);
  check('staff see can_cancel and can_create_lease; edit locked', r.data.data.can_cancel === true && r.data.data.can_create_lease === true && r.data.data.can_edit === false, JSON.stringify(r.data.data));
  r = await leasing.call('PUT', `/api/applications/${A2}`, { desired_start_date: iso(40), occupants: 1, reason: 'Try' });
  check('editing an Approved application refused (409)', r.status === 409, r.status);
  r = await tenant1.call('POST', `/api/applications/${A2}/withdraw`);
  check('withdrawing an Approved application still refused (409)', r.status === 409, r.status);
  r = await leasing.call('POST', `/api/applications/${A2}/cancel`, {});
  check('release without a reason rejected (400)', r.status === 400, r.status);
  r = await acct.call('POST', `/api/applications/${A2}/cancel`, { reason: 'x' });
  check('accountant cannot release (403)', r.status === 403, r.status);
  r = await owner.call('POST', `/api/applications/${A2}/cancel`, { reason: 'x' });
  check('property owner cannot release (403)', r.status === 403, r.status);
  r = await tenant2.call('POST', `/api/applications/${A2}/cancel`, { reason: 'x' });
  check('another tenant cannot cancel (404)', r.status === 404, r.status);
  r = await leasing.call('POST', `/api/applications/${A2}/cancel`, { reason: 'Applicant did not sign within 7 days ' + uniq });
  check('leasing officer releases the Approved application (200)', r.status === 200, r.status + JSON.stringify(r.data));
  r = await tenant1.call('GET', `/api/applications/${A2}`);
  const a2t = r.data.data;
  check('status is Cancelled, source Staff, tenant sees the reason', a2t.status === 'Cancelled' && a2t.cancellation_source === 'Staff' && a2t.cancellation_reason === 'Applicant did not sign within 7 days ' + uniq, JSON.stringify(a2t));
  check('tenant does not see which staff member released it', a2t.cancelled_by_name === undefined, JSON.stringify(a2t));
  check('tenant history shows "Released by staff" without reason fields', a2t.history.some((x) => x.event_type === 'Released by staff') && a2t.history.every((x) => x.reason === undefined), JSON.stringify(a2t.history));
  check('the unit is available again at once', await available(tenant2, U2));
  check('audit has APPLICATION_RELEASED_BY_STAFF', await auditHas('APPLICATION_RELEASED_BY_STAFF', A2));
  r = await tenant1.call('GET', '/api/notices?limit=50');
  check('tenant was told about the release', r.status === 200 && r.data.data.some((x) => x.title === 'Your approved application was cancelled'), r.status);
  r = await leasing.call('POST', '/api/leases', { application_id: A2, start_date: iso(10), end_date: iso(375) });
  check('no lease can be created from a Cancelled application (409)', r.status === 409, r.status);
  r = await applyFor(tenant2, U2);
  check('another tenant can now apply for the released unit (201)', r.status === 201, r.status + JSON.stringify(r.data));

  // ======================= 3. Cancel by the tenant, and the Cancelled status =======================
  console.log('Cancel by the tenant');
  const U3 = await newUnit();
  r = await applyFor(tenant1, U3);
  const A3 = r.data.data.application_id;
  r = await tenant1.call('POST', `/api/applications/${A3}/cancel`, { reason: 'x' });
  check('tenant cannot cancel before approval (409, withdraw instead)', r.status === 409, r.status);
  await approve(A3);
  r = await tenant1.call('GET', `/api/applications/${A3}`);
  check('tenant sees can_cancel on own Approved application', r.data.data.can_cancel === true && r.data.data.can_withdraw === false && r.data.data.can_create_lease === false, JSON.stringify(r.data.data));
  r = await tenant1.call('POST', `/api/applications/${A3}/cancel`, {});
  check('tenant cancel without a reason rejected (400)', r.status === 400, r.status);
  r = await tenant1.call('POST', `/api/applications/${A3}/cancel`, { reason: 'I found another place ' + uniq });
  check('tenant cancels own Approved application (200)', r.status === 200, r.status + JSON.stringify(r.data));
  r = await manager.call('GET', `/api/applications/${A3}`);
  const a3m = r.data.data;
  check('status Cancelled, source Tenant, decision kept', a3m.status === 'Cancelled' && a3m.cancellation_source === 'Tenant' && !!a3m.decided_at && a3m.cancelled_by_name === 'Tina Tenant', JSON.stringify(a3m));
  check('staff history shows "Cancelled by applicant" with the reason', a3m.history.some((x) => x.event_type === 'Cancelled by applicant' && x.reason === 'I found another place ' + uniq), JSON.stringify(a3m.history));
  check('audit has APPLICATION_CANCELLED_BY_TENANT', await auditHas('APPLICATION_CANCELLED_BY_TENANT', A3));
  check('the unit is available again', await available(tenant2, U3));
  r = await leasing.call('GET', '/api/notices?limit=50');
  check('leasing officer was told the applicant cancelled', r.status === 200 && r.data.data.some((x) => x.title === 'Approved application cancelled by the applicant'), r.status);

  r = await tenant1.call('POST', `/api/applications/${A3}/cancel`, { reason: 'again' });
  check('cancelling twice refused (409)', r.status === 409, r.status);
  r = await tenant1.call('PUT', `/api/applications/${A3}`, { desired_start_date: iso(40), occupants: 1 });
  check('editing a Cancelled application refused (409)', r.status === 409, r.status);
  r = await tenant1.call('POST', `/api/applications/${A3}/withdraw`);
  check('withdrawing a Cancelled application refused (409)', r.status === 409, r.status);
  r = await leasing.call('POST', `/api/applications/${A3}/decide`, { decision: 'Approved' });
  check('approving a Cancelled application again refused (409)', r.status === 409, r.status);
  r = await manager.call('GET', '/api/applications?status=Cancelled&limit=100');
  check('status filter "Cancelled" lists both cancelled applications', r.status === 200 && has(r.data.data, 'application_id', A2) && has(r.data.data, 'application_id', A3) && r.data.data.every((x) => x.status === 'Cancelled'), r.status);
  r = await manager.call('GET', '/api/applications?search=' + encodeURIComponent('AP' + uniq) + '&limit=100');
  check('search by unit number finds this run\'s applications', r.status === 200 && has(r.data.data, 'application_id', A1) && has(r.data.data, 'application_id', A3), r.status);
  r = await tenant2.call('GET', '/api/applications?status=Cancelled&limit=100');
  check("other tenant's list does not include these applications", r.status === 200 && !has(r.data.data, 'application_id', A3), r.status);

  // ======================= 4. A lease exists: never cancel, never release the unit =======================
  console.log('Lease exists');
  const U4 = await newUnit();
  r = await applyFor(tenant1, U4);
  const A4 = r.data.data.application_id;
  await approve(A4);
  r = await leasing.call('POST', '/api/leases', { application_id: A4, start_date: iso(10), end_date: iso(375) });
  check('draft lease created from the application (201)', r.status === 201, r.status + JSON.stringify(r.data));
  r = await leasing.call('POST', `/api/applications/${A4}/cancel`, { reason: 'Try' });
  check('release refused once a Draft lease exists (409)', r.status === 409, r.status);
  r = await tenant1.call('POST', `/api/applications/${A4}/cancel`, { reason: 'Try' });
  check('tenant cancel refused once a lease exists (409)', r.status === 409, r.status);
  r = await tenant1.call('GET', `/api/applications/${A4}`);
  check('application stays Approved, no cancel button', r.data.data.status === 'Approved' && r.data.data.can_cancel === false, JSON.stringify(r.data.data));
  check('unit is NOT released while a lease exists', !(await available(tenant2, U4)));
  r = await leasing.call('GET', `/api/applications/${A4}`);
  check('history shows "Lease drafted"', r.data.data.history.some((x) => x.event_type === 'Lease drafted'), JSON.stringify(r.data.data.history));

  // ======================= 5. Race: release and lease creation at the same moment =======================
  console.log('Race: release and lease at the same time');
  let races = 0, bad = 0;
  for (let i = 0; i < 3; i++) {
    const U = await newUnit();
    const A = (await applyFor(tenant1, U)).data.data.application_id;
    await approve(A);
    const [c1, l1] = await Promise.all([
      manager.call('POST', `/api/applications/${A}/cancel`, { reason: 'Race test ' + i }),
      leasing.call('POST', '/api/leases', { application_id: A, start_date: iso(10), end_date: iso(375) }),
    ]);
    const after = (await manager.call('GET', `/api/applications/${A}`)).data.data;
    const ok = (c1.status === 200) !== (l1.status === 201)                                   // exactly one succeeded
      && (c1.status === 200 ? after.status === 'Cancelled' && !after.lease_id : after.status === 'Approved' && !!after.lease_id);
    races++; if (!ok) bad++;
    if (!ok) console.log('   race detail:', c1.status, l1.status, after.status, after.lease_id);
  }
  check(`release and lease creation never both succeed (${races} races)`, bad === 0);

  // ======================= 6. Existing behaviour still works =======================
  console.log('Existing behaviour');
  const U6 = await newUnit();
  r = await applyFor(tenant1, U6);
  const A6 = r.data.data.application_id;
  r = await applyFor(tenant1, U6);
  check('duplicate open application still rejected (409)', r.status === 409, r.status);
  r = await leasing.call('POST', `/api/applications/${A6}/decide`, { decision: 'Rejected' });
  check('reject without notes still rejected (400)', r.status === 400, r.status);
  r = await tenant1.call('POST', `/api/applications/${A6}/withdraw`);
  check('tenant withdraws a Pending application (200)', r.status === 200, r.status);
  r = await tenant1.call('GET', `/api/applications/${A6}`);
  check('withdrawn: no edit, no cancel; history shows "Withdrawn"', r.data.data.status === 'Withdrawn' && !r.data.data.can_edit && !r.data.data.can_cancel && r.data.data.history.some((x) => x.event_type === 'Withdrawn'), JSON.stringify(r.data.data));
  r = await acct.call('GET', '/api/applications');
  check('accountant still cannot list applications (403)', r.status === 403, r.status);
  r = await admin.call('GET', `/api/applications/${A1}`);
  check('administrator still cannot read applications (403)', r.status === 403, r.status);
  r = await manager.call('GET', '/api/applications?status=Bogus');
  check('unknown status filter rejected (400)', r.status === 400, r.status);
  r = await tenant1.call('GET', '/api/dashboard');
  check('tenant dashboard still loads', r.status === 200, r.status);
  r = await manager.call('GET', '/api/dashboard');
  check('manager dashboard still loads', r.status === 200, r.status);

  summary();
})().catch((e) => { console.error(e); process.exit(1); });
