// API smoke test for properties/buildings/units + access control.
// Usage (server must be running):  node tests/smoke-properties.js "YourDemoPassword#2026"
// NOTE: login is rate-limited to 20 attempts / 15 min / IP. This script uses 6 logins.
const BASE = process.env.BASE || 'http://localhost:3000';
const PASSWORD = process.argv[2];
if (!PASSWORD) { console.error('Pass the demo password as the first argument.'); process.exit(1); }

function client() {
  let cookie = '', csrf = '';
  async function call(method, path, body, opts = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (cookie) headers.Cookie = cookie;
    if (csrf && !opts.noCsrf) headers['x-csrf-token'] = csrf;
    const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
    let data = null; try { data = await res.json(); } catch {}
    return { status: res.status, data };
  }
  async function login(email) {
    csrf = (await call('GET', '/api/auth/csrf')).data.csrfToken;
    const r = await call('POST', '/api/auth/login', { email, password: PASSWORD });
    if (r.status !== 200) throw new Error(`Login failed for ${email}: ${r.status} ${JSON.stringify(r.data)}`);
    csrf = r.data.csrfToken;
  }
  return { call, login };
}

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('  PASS ', name); } else { fail++; console.log('  FAIL ', name, extra); }
}

(async () => {
  const anon = client();
  const tenant = client(), manager = client(), owner = client(), maint = client(), acct = client(), leasing = client();
  await Promise.all([
    tenant.login('tenant1@demo.test'), manager.login('manager@demo.test'), owner.login('owner@demo.test'),
    maint.login('maint@demo.test'), acct.login('accountant@demo.test'), leasing.login('leasing@demo.test'),
  ]);

  console.log('Authentication / role checks');
  let r = await anon.call('GET', '/api/properties');
  check('anonymous cannot list properties (401)', r.status === 401, r.status);
  r = await tenant.call('GET', '/api/properties');
  check('tenant cannot list properties (403)', r.status === 403, r.status);
  r = await maint.call('GET', '/api/properties');
  check('maintenance staff cannot list properties (403)', r.status === 403, r.status);

  console.log('Visibility scoping');
  r = await manager.call('GET', '/api/properties');
  check('manager sees assigned property', r.status === 200 && r.data.data.some((p) => Number(p.property_id) === 1), r.status);
  check('property list shows unit counts', r.data.data[0] && r.data.data[0].units >= 4 && r.data.data[0].occupied_units >= 1);
  r = await owner.call('GET', '/api/properties');
  check('owner sees owned property', r.status === 200 && r.data.data.some((p) => Number(p.property_id) === 1), r.status);
  r = await acct.call('GET', '/api/properties/1');
  check('unassigned accountant gets 404 on property 1 (no existence leak)', r.status === 404, r.status);
  r = await acct.call('GET', '/api/properties');
  check('unassigned accountant list is empty', r.status === 200 && r.data.total === 0, r.status);

  console.log('Write permissions');
  r = await leasing.call('PUT', '/api/properties/1', { name: 'Hacked', address_line: 'x', city: 'x', property_type: 'Apartment' });
  check('leasing officer cannot edit property (403)', r.status === 403, r.status);
  r = await manager.call('POST', '/api/properties', { name: 'CSRF test', address_line: 'x', city: 'x', property_type: 'Apartment' });
  // send without CSRF header
  const noCsrf = await manager.call('POST', '/api/properties', { name: 'CSRF test', address_line: 'x', city: 'x', property_type: 'Apartment' }, { noCsrf: true });
  check('POST without CSRF token is rejected (403)', noCsrf.status === 403, noCsrf.status);
  // r above created a property named "CSRF test" with a valid token; archive it below
  const csrfProp = r.data && r.data.data ? r.data.data.property_id : null;
  if (csrfProp) await manager.call('POST', `/api/properties/${csrfProp}/archive`);

  console.log('Manager CRUD + validation');
  const name = 'Test Tower ' + Date.now();
  r = await manager.call('POST', '/api/properties', { name: '', address_line: '', city: '', property_type: 'Castle' });
  check('invalid property rejected (400)', r.status === 400, r.status);
  r = await manager.call('POST', '/api/properties', { name, address_line: '1 Test Rd', city: 'Demo City', property_type: 'Condominium' });
  check('manager creates property (201)', r.status === 201, r.status + JSON.stringify(r.data));
  const pid = r.data.data && r.data.data.property_id;
  r = await owner.call('GET', `/api/properties/${pid}`);
  check('owner cannot see property they do not own (404)', r.status === 404, r.status);
  r = await manager.call('POST', `/api/properties/${pid}/buildings`, { name: 'Tower 1', floors: 10 });
  check('manager creates building (201)', r.status === 201, r.status);
  const bid = r.data.data && r.data.data.building_id;
  r = await manager.call('POST', `/api/buildings/${bid}/units`, { unit_number: '1001', unit_type: '2BR', rental_rate: '18500.50' });
  check('manager creates unit (201)', r.status === 201, r.status + JSON.stringify(r.data));
  const uid = r.data.data && r.data.data.unit_id;
  r = await manager.call('POST', `/api/buildings/${bid}/units`, { unit_number: '1001', unit_type: '2BR', rental_rate: '18500.50' });
  check('duplicate unit number rejected (409)', r.status === 409, r.status);
  r = await manager.call('POST', `/api/buildings/${bid}/units`, { unit_number: '1002', unit_type: '2BR', rental_rate: '-5' });
  check('negative rent rejected (400)', r.status === 400, r.status);
  r = await manager.call('GET', `/api/buildings/${bid}/units`);
  check('new unit shows as Vacant (derived)', r.status === 200 && r.data.data[0].effective_status === 'Vacant', JSON.stringify(r.data));
  r = await manager.call('GET', '/api/units?status=Vacant');
  check('unit search by status works', r.status === 200 && r.data.total >= 3, r.status);

  console.log('Business rules');
  r = await manager.call('POST', '/api/properties/1/archive');
  check('cannot archive property with active lease (409)', r.status === 409, r.status);
  r = await manager.call('POST', '/api/units/1/archive');
  check('cannot archive unit with active lease (409)', r.status === 409, r.status);
  r = await manager.call('POST', `/api/units/${uid}/archive`);
  check('can archive an unleased unit (200)', r.status === 200, r.status);
  r = await manager.call('POST', `/api/properties/${pid}/archive`);
  check('can archive test property (200)', r.status === 200, r.status);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('Test run crashed:', e.message); process.exit(1); });
