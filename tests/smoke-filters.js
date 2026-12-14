// FR-5 quick filters: the lists narrow to one property, unit or lease and never show other rows.
const { client, check, summary, readAll } = require('./helpers');

(async () => {
  const manager = client(), acct = client(), tenant1 = client();
  await Promise.all([manager.login('manager@demo.test'), acct.login('accountant@demo.test'), tenant1.login('tenant1@demo.test')]);
  const same = (rows, key, id) => rows.every((x) => String(x[key]) === String(id));

  // Takes the first row of a list, filters by its value and checks every returned row matches.
  async function narrows(c, label, list, key, param) {
    const all = await readAll(c, list);
    if (all.status !== 200) { check(`${label}: list loads`, false, all.status); return; }
    const first = all.data.data[0];
    if (!first) { check(`${label}: no rows to test with (nothing to check)`, true); return; }
    const r = await readAll(c, `${list}${list.includes('?') ? '&' : '?'}${param}=${first[key]}`);
    check(`${label}: only matching rows`, r.status === 200 && r.data.data.length >= 1 && same(r.data.data, key, first[key]),
      r.status + ' ' + JSON.stringify(r.data && r.data.data && r.data.data.slice(0, 2)));
    check(`${label}: not more rows than without the filter`, r.status === 200 && r.data.data.length <= all.data.data.length);
  }

  console.log('Leases by property');
  await narrows(manager, 'leases (manager)', '/api/leases', 'property_id', 'propertyId');
  await narrows(acct, 'leases (accountant)', '/api/leases', 'property_id', 'propertyId');

  console.log('Maintenance by unit');
  await narrows(manager, 'maintenance (manager)', '/api/maintenance', 'unit_id', 'unitId');

  console.log('Billing by lease');
  await narrows(acct, 'rent bills', '/api/rent-bills', 'lease_id', 'leaseId');
  await narrows(acct, 'utility bills', '/api/utility-bills', 'lease_id', 'leaseId');
  await narrows(acct, 'payments', '/api/payments', 'lease_id', 'leaseId');
  await narrows(tenant1, 'rent bills (tenant)', '/api/rent-bills', 'lease_id', 'leaseId');

  console.log('Filters never widen what a user can see');
  const other = await readAll(acct, '/api/rent-bills');
  const mine = await readAll(tenant1, '/api/rent-bills');
  const foreign = other.status === 200 && other.data.data.find((b) => !mine.data.data.some((m) => String(m.lease_id) === String(b.lease_id)));
  if (foreign) {
    const r = await tenant1.call('GET', `/api/rent-bills?leaseId=${foreign.lease_id}`);
    check("tenant filtering by another tenant's lease gets nothing", r.status === 200 && r.data.data.length === 0, r.status + JSON.stringify(r.data));
  } else check('no other tenant\'s bills to test with (nothing to check)', true);
  const r = await manager.call('GET', '/api/leases?propertyId=abc');
  check('an invalid propertyId is refused (400)', r.status === 400, r.status);

  summary();
})().catch((e) => { console.error('Test run crashed:', e.message); process.exit(1); });
