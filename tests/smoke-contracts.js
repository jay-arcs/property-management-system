// Contract upload/download smoke test.
// Usage (server running, migration 004 applied, `npm install multer` done):  node tests/smoke-contracts.js "YourDemoPassword#2026"
const { client, check, summary, iso } = require('./helpers');

(async () => {
  const tenant1 = client(), tenant2 = client(), manager = client(), leasing = client(), acct = client();
  await Promise.all([
    tenant1.login('tenant1@demo.test'), tenant2.login('tenant2@demo.test'), manager.login('manager@demo.test'),
    leasing.login('leasing@demo.test'), acct.login('accountant@demo.test'),
  ]);
  const uniq = Date.now() % 1000000;
  let r = await manager.call('GET', '/api/tenants?search=Tina');
  const tinaId = r.data.data[0].tenant_id;
  r = await manager.call('POST', '/api/buildings/1/units', { unit_number: 'C' + uniq, unit_type: '1BR', rental_rate: '5000' });
  const U = r.data.data.unit_id;
  r = await leasing.call('POST', '/api/leases', { tenant_id: tinaId, unit_id: U, start_date: iso(-5), end_date: iso(300), monthly_rent: '5000' });
  const L = r.data.data.lease_id;
  await leasing.call('POST', `/api/leases/${L}/submit`);
  r = await manager.call('POST', `/api/leases/${L}/approve`);
  check('setup: active lease created', r.status === 200, r.status);

  const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');
  console.log('Uploading');
  r = await tenant1.upload(`/api/leases/${L}/contracts`, { title: 'Lease Agreement' }, { name: 'lease.pdf', type: 'application/pdf', data: pdf });
  check('tenant cannot upload contracts (403)', r.status === 403, r.status);
  r = await acct.upload(`/api/leases/${L}/contracts`, { title: 'Lease Agreement' }, { name: 'lease.pdf', type: 'application/pdf', data: pdf });
  check('accountant cannot upload contracts (403)', r.status === 403, r.status);
  r = await leasing.upload(`/api/leases/${L}/contracts`, { title: 'Lease Agreement' }, { name: 'lease.pdf', type: 'application/pdf', data: Buffer.from('MZ\x90\x00 fake program') });
  check('program disguised as a PDF is rejected (400)', r.status === 400, r.status + JSON.stringify(r.data));
  r = await leasing.upload(`/api/leases/${L}/contracts`, { title: 'Lease Agreement' }, { name: 'notes.pdf', type: 'application/pdf', data: Buffer.from('just some text pretending to be a pdf') });
  check('text file named .pdf is rejected (400)', r.status === 400, r.status);
  r = await leasing.upload(`/api/leases/${L}/contracts`, { title: 'Lease Agreement' }, null);
  check('missing file rejected (400)', r.status === 400, r.status);
  r = await leasing.upload(`/api/leases/${L}/contracts`, { title: 'Lease Agreement' }, { name: 'big.pdf', type: 'application/pdf', data: Buffer.concat([pdf, Buffer.alloc(11 * 1024 * 1024)]) });
  check('file over 10 MB rejected (413)', r.status === 413, r.status);
  r = await tenant2.upload(`/api/leases/${L}/contracts`, { title: 'x' }, { name: 'a.pdf', type: 'application/pdf', data: pdf });
  check('other tenant cannot upload (403)', r.status === 403, r.status);
  r = await leasing.upload(`/api/leases/${L}/contracts`, { title: 'Lease Agreement', signed_at: iso(-4) }, { name: '../../evil/lease copy.pdf', type: 'application/pdf', data: pdf });
  check('leasing officer uploads contract (201)', r.status === 201 && r.data.data.version_no === 1, r.status + JSON.stringify(r.data));
  check('stored display name has no folder parts', r.data.data && !/[\\/]/.test(r.data.data.original_filename), JSON.stringify(r.data));
  const C1 = r.data.data && r.data.data.contract_id;
  r = await manager.upload(`/api/leases/${L}/contracts`, { title: 'Lease Agreement' }, { name: 'lease-v2.pdf', type: 'application/pdf', data: Buffer.concat([pdf, Buffer.from('v2')]) });
  check('re-upload creates version 2, history kept (201)', r.status === 201 && r.data.data.version_no === 2, r.status + JSON.stringify(r.data));

  console.log('Listing and downloading');
  r = await tenant1.call('GET', `/api/leases/${L}/contracts`);
  check('tenant lists own contracts (both versions)', r.status === 200 && r.data.data.length === 2, r.status);
  r = await tenant2.call('GET', `/api/leases/${L}/contracts`);
  check("other tenant cannot list another tenant's contracts (404)", r.status === 404, r.status);
  r = await acct.call('GET', `/api/leases/${L}/contracts`);
  check('accountant cannot list contracts (403)', r.status === 403, r.status);
  r = await client().raw('GET', `/api/contracts/${C1}/download`);
  check('anonymous download refused (401)', r.status === 401, r.status);
  r = await tenant2.raw('GET', `/api/contracts/${C1}/download`);
  check("other tenant cannot download (404)", r.status === 404, r.status);
  r = await tenant1.raw('GET', `/api/contracts/${C1}/download`);
  check('tenant downloads own contract (200)', r.status === 200 && r.body.subarray(0, 5).toString() === '%PDF-', r.status);
  check('download is forced as attachment with safe headers',
    /^attachment/.test(r.headers.get('content-disposition') || '') && r.headers.get('content-type') === 'application/pdf' && r.headers.get('x-content-type-options') === 'nosniff');
  r = await manager.call('DELETE', `/api/contracts/${C1}`);
  check('there is no way to delete a contract (404)', r.status === 404, r.status);

  await manager.call('POST', `/api/leases/${L}/terminate`, { reason: 'Contract test cleanup' });
  await manager.call('POST', `/api/units/${U}/archive`);
  summary();
})().catch((e) => { console.error('Test run crashed:', e.message); process.exit(1); });
