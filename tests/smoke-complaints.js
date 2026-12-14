const { client, check, summary, iso, has } = require('./helpers');

(async () => {
  const tenant1 = client(), tenant2 = client(), manager = client(), leasing = client(), maint = client(), acct = client(), admin = client();
  await Promise.all([
    tenant1.login('tenant1@demo.test'), tenant2.login('tenant2@demo.test'), manager.login('manager@demo.test'), leasing.login('leasing@demo.test'),
    maint.login('maint@demo.test'), acct.login('accountant@demo.test'), admin.login('admin@demo.test'),
  ]);
  const uniq = Date.now() % 1000000;

  // ---------- setup: a fresh unit with an Active lease for Tina ----------
  let r = await manager.call('GET', '/api/tenants?search=Tina');
  const tinaId = r.data.data[0].tenant_id;
  r = await manager.call('POST', '/api/buildings/1/units', { unit_number: 'K' + uniq, unit_type: '1BR', rental_rate: '5000' });
  const U = r.data.data.unit_id;
  r = await leasing.call('POST', '/api/leases', { tenant_id: tinaId, unit_id: U, start_date: iso(-10), end_date: iso(300), monthly_rent: '5000' });
  const L = r.data.data.lease_id;
  await leasing.call('POST', `/api/leases/${L}/submit`);
  r = await manager.call('POST', `/api/leases/${L}/approve`);
  check('setup: active lease created', r.status === 200, r.status + JSON.stringify(r.data));
  const leasingId = (await leasing.call('GET', '/api/auth/me')).data.user.id;
  const managerId = (await manager.call('GET', '/api/auth/me')).data.user.id;
  const file = (extra = {}) => tenant1.call('POST', '/api/complaints', { unit_id: U, category: 'Noise', title: 'Loud music ' + uniq, description: 'Loud music at night', ...extra });

  console.log('Filing');
  r = await file({ title: undefined });
  check('complaint without a title rejected (400)', r.status === 400, r.status);
  r = await file({ title: 'ab' });
  check('title shorter than 3 characters rejected (400)', r.status === 400, r.status);
  r = await tenant2.call('POST', '/api/complaints', { unit_id: U, category: 'Noise', title: 'Not my unit', description: 'x' });
  check('tenant cannot complain about a unit they do not lease (403)', r.status === 403, r.status);
  r = await file();
  check('tenant files a complaint with a title (201), status Open', r.status === 201 && r.data.data.status === 'Open', r.status + JSON.stringify(r.data));
  const C = r.data.data && r.data.data.complaint_id;
  r = await tenant1.call('GET', `/api/complaints/${C}`);
  check('tenant sees title, can edit and withdraw, cannot follow up yet', r.status === 200 && r.data.data.title === 'Loud music ' + uniq && r.data.data.can_edit === true && r.data.data.can_withdraw === true && r.data.data.can_follow_up === false, JSON.stringify(r.data));
  check('new complaint has a "Submitted" history entry', r.data.data.history.length === 1 && r.data.data.history[0].event_type === 'Submitted');

  console.log('Who can see it');
  r = await tenant2.call('GET', `/api/complaints/${C}`);
  check("tenant cannot read another tenant's complaint (404)", r.status === 404, r.status);
  r = await tenant2.call('GET', '/api/complaints?limit=50');
  check("other tenant's list excludes it", r.status === 200 && !has(r.data.data, 'complaint_id', C), r.status);
  for (const [who, name] of [[maint, 'maintenance staff'], [acct, 'accountant'], [admin, 'administrator']]) {
    r = await who.call('GET', '/api/complaints');
    check(`${name} cannot see complaints (403)`, r.status === 403, r.status);
  }
  r = await leasing.call('GET', '/api/complaints?limit=50');
  check('leasing officer sees it on the assigned property', r.status === 200 && has(r.data.data, 'complaint_id', C), r.status);
  r = await manager.call('GET', `/api/complaints?search=${encodeURIComponent('Loud music ' + uniq)}`);
  const row = r.data.data && r.data.data.find((x) => Number(x.complaint_id) === Number(C));
  check('manager search finds it, with title and tenant name', r.status === 200 && !!row && row.title === 'Loud music ' + uniq && row.tenant_name === 'Tina Tenant', JSON.stringify(row));
  r = await manager.call('GET', '/api/complaints?search=no-such-complaint-' + uniq);
  check('search with no match returns nothing', r.status === 200 && r.data.total === 0, r.status);
  r = await manager.call('GET', '/api/complaints?limit=50');
  check('every complaint, old ones too, has a title to show', r.status === 200 && r.data.data.length > 0 && r.data.data.every((x) => typeof x.title === 'string' && x.title.length > 0), r.status);

  console.log('Tenant editing (Open and unanswered only)');
  r = await tenant1.call('PUT', `/api/complaints/${C}`, { title: 'Loud music ' + uniq, category: 'Noise', description: 'Loud music at night' });
  check('saving without any change is refused (400)', r.status === 400, r.status);
  r = await tenant2.call('PUT', `/api/complaints/${C}`, { title: 'Hacked title', category: 'Noise', description: 'x' });
  check("tenant cannot edit another tenant's complaint (404)", r.status === 404, r.status);
  r = await manager.call('PUT', `/api/complaints/${C}`, { title: 'Manager edit', category: 'Noise', description: 'x' });
  check('manager cannot edit the original complaint (403)', r.status === 403, r.status);
  r = await leasing.call('PUT', `/api/complaints/${C}`, { title: 'Leasing edit', category: 'Noise', description: 'x' });
  check('leasing officer cannot edit the original complaint (403)', r.status === 403, r.status);
  r = await tenant1.call('PUT', `/api/complaints/${C}`, { title: 'Loud music, every night ' + uniq, category: 'Neighbor', description: 'Loud music every night after midnight' });
  check('tenant edits own Open complaint (200)', r.status === 200 && r.data.changed.includes('title') && r.data.changed.includes('description'), r.status + JSON.stringify(r.data));
  r = await tenant1.call('GET', `/api/complaints/${C}`);
  check('the edit is saved', r.data.data.title.startsWith('Loud music, every night') && r.data.data.category === 'Neighbor', JSON.stringify(r.data));
  const th = r.data.data.history;
  check('tenant history shows the edit but no reason and no old/new values', th.some((x) => x.event_type === 'Details edited') && th.every((x) => x.reason === undefined && x.changes === undefined), JSON.stringify(th));
  r = await manager.call('GET', `/api/complaints/${C}`);
  const mh = r.data.data.history.find((x) => x.event_type === 'Details edited');
  check('manager history shows old and new values', !!mh && mh.actor_name === 'Tina Tenant' && !!mh.changes && !!mh.changes.title, JSON.stringify(mh));
  r = await manager.call('GET', '/api/notices?limit=50');
  check('manager was told about the edit', r.status === 200 && r.data.data.some((n) => n.title === 'Complaint updated by the tenant'), r.status);

  console.log('Follow-ups and withdrawal need the right moment');
  r = await tenant1.call('POST', `/api/complaints/${C}/follow-up`, { body: 'Hello?' });
  check('follow-up before any staff response is refused (409)', r.status === 409, r.status);
  r = await tenant1.call('POST', `/api/complaints/${C}/withdraw`, {});
  check('withdrawal without a reason is refused (400)', r.status === 400, r.status);

  console.log('Staff work on it');
  r = await manager.call('POST', `/api/complaints/${C}/assign`, { user_id: leasingId });
  check('manager assigns the complaint (200)', r.status === 200, r.status + JSON.stringify(r.data));
  const noticeAbout = async (who, title, text) => { const n = await who.call('GET', '/api/notices?limit=50'); return n.status === 200 && n.data.data.some((x) => x.title === title && x.body.includes(text)); };
  check('the assigned officer is told ("Complaint assigned to you")', await noticeAbout(leasing, 'Complaint assigned to you', 'Loud music, every night ' + uniq));
  check('the tenant gets no assignment notice', !(await noticeAbout(tenant1, 'Complaint assigned to you', 'Loud music, every night ' + uniq)));
  r = await tenant1.call('PUT', `/api/complaints/${C}`, { title: 'Late change ' + uniq, category: 'Noise', description: 'x' });
  check('tenant can no longer edit once staff are reviewing it (409)', r.status === 409, r.status);
  r = await tenant1.call('GET', `/api/complaints/${C}`);
  check('tenant detail now says it cannot be edited', r.data.data.status === 'Under Review' && r.data.data.can_edit === false, JSON.stringify(r.data.data.can_edit));
  r = await tenant1.call('POST', `/api/complaints/${C}/follow-up`, { body: 'Still nothing?' });
  check('follow-up before a staff response is still refused (409)', r.status === 409, r.status);
  r = await leasing.call('POST', `/api/complaints/${C}/respond`, { body: 'We spoke with the neighbor.' });
  check('assigned officer responds (201)', r.status === 201, r.status);
  r = await tenant1.call('GET', `/api/complaints/${C}`);
  check('tenant can now send a follow-up', r.data.data.can_follow_up === true, JSON.stringify(r.data.data.can_follow_up));
  r = await manager.call('POST', `/api/complaints/${C}/follow-up`, { body: 'x' });
  check('staff cannot post tenant follow-ups (403)', r.status === 403, r.status);
  r = await tenant2.call('POST', `/api/complaints/${C}/follow-up`, { body: 'x' });
  check("another tenant cannot follow up on this complaint (404)", r.status === 404, r.status);
  r = await tenant1.call('POST', `/api/complaints/${C}/follow-up`, {});
  check('empty follow-up rejected (400)', r.status === 400, r.status);
  r = await tenant1.call('POST', `/api/complaints/${C}/follow-up`, { body: 'It happened again last night.' });
  check('tenant sends a follow-up (201)', r.status === 201, r.status + JSON.stringify(r.data));
  r = await tenant1.call('GET', `/api/complaints/${C}`);
  const d = r.data.data;
  check('the original complaint did not change, status unchanged', d.description === 'Loud music every night after midnight' && d.status === 'Under Review', JSON.stringify(d));
  check('the follow-up is in the responses, marked as written by a tenant', d.responses.length === 2 && d.responses[1].author_role === 'Tenant', JSON.stringify(d.responses));
  check('tenant cannot send two follow-ups in a row (can_follow_up false)', d.can_follow_up === false);
  r = await tenant1.call('POST', `/api/complaints/${C}/follow-up`, { body: 'Another one' });
  check('a second follow-up in a row is refused (409)', r.status === 409, r.status);
  r = await leasing.call('GET', '/api/notices?limit=50');
  check('the assigned officer was told about the follow-up', r.status === 200 && r.data.data.some((n) => n.title === 'Tenant follow-up on a complaint'), r.status);
  r = await leasing.call('POST', `/api/complaints/${C}/respond`, { body: 'Thank you, we are checking the building rules.' });
  check('officer responds again (201)', r.status === 201, r.status);
  r = await tenant1.call('POST', `/api/complaints/${C}/follow-up`, { body: 'Thanks, please keep me posted.' });
  check('after a new staff response the tenant may follow up again (201)', r.status === 201, r.status);

  console.log('Withdrawing');
  r = await tenant2.call('POST', `/api/complaints/${C}/withdraw`, { reason: 'x' });
  check("tenant cannot withdraw another tenant's complaint (404)", r.status === 404, r.status);
  r = await leasing.call('POST', `/api/complaints/${C}/withdraw`, { reason: 'x' });
  check('staff cannot withdraw a complaint (403)', r.status === 403, r.status);
  r = await tenant1.call('POST', `/api/complaints/${C}/withdraw`, { reason: 'The noise stopped (test)' });
  check('tenant withdraws own complaint while Under Review (200)', r.status === 200, r.status + JSON.stringify(r.data));
  r = await tenant1.call('GET', `/api/complaints/${C}`);
  check('complaint is Withdrawn with the reason and nothing can be done to it', r.data.data.status === 'Withdrawn' && /noise stopped/.test(r.data.data.withdrawal_reason) && !r.data.data.can_edit && !r.data.data.can_withdraw && !r.data.data.can_follow_up, JSON.stringify(r.data));
  check('tenant history shows the withdrawal without the reason text', r.data.data.history.some((x) => x.event_type === 'Withdrawn') && r.data.data.history.every((x) => x.reason === undefined));
  r = await manager.call('GET', `/api/complaints/${C}`);
  check('manager sees the withdrawal reason in the history', r.data.data.history.some((x) => x.event_type === 'Withdrawn' && /noise stopped/.test(x.reason || '')), JSON.stringify(r.data.data.history));
  r = await tenant1.call('PUT', `/api/complaints/${C}`, { title: 'Reopen ' + uniq, category: 'Noise', description: 'x' });
  check('a withdrawn complaint cannot be edited (409)', r.status === 409, r.status);
  r = await tenant1.call('POST', `/api/complaints/${C}/follow-up`, { body: 'x' });
  check('a withdrawn complaint cannot get a follow-up (409)', r.status === 409, r.status);
  r = await tenant1.call('POST', `/api/complaints/${C}/withdraw`, { reason: 'again' });
  check('cannot withdraw twice (409)', r.status === 409, r.status);
  r = await leasing.call('POST', `/api/complaints/${C}/respond`, { body: 'x' });
  check('staff cannot respond to a withdrawn complaint (409)', r.status === 409, r.status);
  r = await manager.call('POST', `/api/complaints/${C}/assign`, { user_id: leasingId });
  check('staff cannot assign a withdrawn complaint (409)', r.status === 409, r.status);
  r = await manager.call('POST', `/api/complaints/${C}/resolve`, { status: 'Resolved', resolution: 'x' });
  check('staff cannot resolve a withdrawn complaint (409)', r.status === 409, r.status);
  r = await manager.call('GET', '/api/notices?limit=50');
  check('manager was told about the withdrawal', r.status === 200 && r.data.data.some((n) => n.title === 'Complaint withdrawn by the tenant'), r.status);

  console.log('Withdrawing straight from Open, and resolved complaints');
  r = await file({ title: 'Broken lift ' + uniq, category: 'Facilities' });
  const C3 = r.data.data.complaint_id;
  r = await tenant1.call('POST', `/api/complaints/${C3}/withdraw`, { reason: 'Fixed already' });
  check('tenant withdraws a complaint that is still Open (200)', r.status === 200, r.status);
  r = await tenant1.call('GET', '/api/complaints?status=Withdrawn&limit=50');
  check('the Withdrawn filter lists both withdrawn complaints', r.status === 200 && has(r.data.data, 'complaint_id', C) && has(r.data.data, 'complaint_id', C3), r.status);
  r = await file({ title: 'Billing mistake ' + uniq, category: 'Billing' });
  const C2 = r.data.data.complaint_id;
  r = await manager.call('POST', `/api/complaints/${C2}/assign`, { user_id: leasingId });
  check('second complaint assigned to the officer (200)', r.status === 200, r.status);
  r = await manager.call('POST', `/api/complaints/${C2}/assign`, { user_id: managerId });
  check('manager reassigns it to themselves (200)', r.status === 200, r.status + JSON.stringify(r.data));
  check('the previous assignee is told ("Complaint reassigned")', await noticeAbout(leasing, 'Complaint reassigned', 'Billing mistake ' + uniq));
  check('no notice for assigning to yourself', !(await noticeAbout(manager, 'Complaint assigned to you', 'Billing mistake ' + uniq)));
  r = await leasing.call('POST', `/api/complaints/${C2}/resolve`, { status: 'Resolved', resolution: 'x' });
  check('an officer who is not assigned cannot resolve (403)', r.status === 403, r.status);
  r = await manager.call('POST', `/api/complaints/${C2}/resolve`, { status: 'Resolved', resolution: 'Corrected on the next bill' });
  check('manager resolves the complaint (200)', r.status === 200, r.status);
  r = await tenant1.call('PUT', `/api/complaints/${C2}`, { title: 'Late edit ' + uniq, category: 'Billing', description: 'x' });
  check('a resolved complaint cannot be edited (409)', r.status === 409, r.status);
  r = await tenant1.call('POST', `/api/complaints/${C2}/follow-up`, { body: 'x' });
  check('a resolved complaint cannot get a follow-up (409)', r.status === 409, r.status);
  r = await tenant1.call('POST', `/api/complaints/${C2}/withdraw`, { reason: 'x' });
  check('a resolved complaint cannot be withdrawn (409)', r.status === 409, r.status);
  r = await manager.call('GET', `/api/complaints/${C2}`);
  check('the resolution shows in the history', r.data.data.history.some((x) => x.event_type === 'Status changed'), JSON.stringify(r.data.data.history));

  console.log('Audit log');
  for (const a of ['COMPLAINT_UPDATED', 'COMPLAINT_FOLLOW_UP', 'COMPLAINT_WITHDRAWN']) {
    r = await admin.call('GET', `/api/admin/audit-logs?action=${a}&limit=5`);
    check(`${a} is in the audit log`, r.status === 200 && r.data.data.length >= 1, r.status);
  }

  // cleanup (the lease and unit are closed)
  await manager.call('POST', `/api/leases/${L}/terminate`, { reason: 'Complaints test cleanup' });
  await manager.call('POST', `/api/units/${U}/archive`);
  console.log('\nTest data left behind: complaints, their responses and history cannot be deleted.');
  summary();
})().catch((e) => { console.error('Test run crashed:', e.message); process.exit(1); });
