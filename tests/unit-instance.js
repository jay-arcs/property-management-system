// Unit test for the start-up guard (backend/config/instance.js). No server, database or password needed:
// verifyDatabase() gets a fake pool that answers like PostgreSQL would for each database.
//   node tests/unit-instance.js
const assert = require('assert');
const path = require('path');
const { checkSettings, verifyDatabase, INSTANCES } = require('../backend/config/instance');

const root = path.resolve('C:/pms-root');                   // a made-up project folder; nothing is read from it
const secretA = 'a'.repeat(64), secretB = 'b'.repeat(64);
const good = {
  test: { PMS_INSTANCE: 'test', DB_NAME: 'property_mgmt_test', UPLOAD_DIR: './uploads-test', SESSION_COOKIE: 'pms_test.sid', PORT: '3000', SESSION_SECRET: secretA },
  demo: { PMS_INSTANCE: 'demo', DB_NAME: 'property_mgmt_demo', UPLOAD_DIR: './uploads-demo', SESSION_COOKIE: 'pms_demo.sid', PORT: '3100', SESSION_SECRET: secretB },
};
const opts = (requested, other = null) => ({ root, cwd: root, requested, readOther: () => other });
const settings = (name, changes = {}, requested = name === 'demo' ? 'demo' : null, other = null) =>
  checkSettings({ ...good[name], ...changes }, opts(requested, other));
const fakePool = (db, marker) => ({ query: async () => ({ rows: [{ db, marker }] }) });

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('  ok   ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); }
}
const refused = (r, text) => { assert.strictEqual(r.ok, false, 'expected a refusal'); if (text) assert.ok(r.errors.some((e) => e.includes(text)), JSON.stringify(r.errors)); };

(async () => {
  console.log('Settings check');
  await test('correct test settings are accepted', () => assert.strictEqual(settings('test').ok, true));
  await test('correct demo settings are accepted', () => assert.strictEqual(settings('demo').ok, true));
  await test('missing PMS_INSTANCE is refused', () => refused(settings('test', { PMS_INSTANCE: undefined }), 'PMS_INSTANCE'));
  await test('unknown PMS_INSTANCE is refused', () => refused(settings('test', { PMS_INSTANCE: 'prod' }), 'PMS_INSTANCE'));
  await test('test instance on the original property_mgmt is refused', () => refused(settings('test', { DB_NAME: 'property_mgmt' }), 'original database'));
  await test('demo instance on the original property_mgmt is refused', () => refused(settings('demo', { DB_NAME: 'property_mgmt' }), 'original database'));
  await test('test instance on the demo database is refused', () => refused(settings('test', { DB_NAME: 'property_mgmt_demo' }), 'DB_NAME=property_mgmt_test'));
  await test('demo instance on the test database is refused', () => refused(settings('demo', { DB_NAME: 'property_mgmt_test' }), 'DB_NAME=property_mgmt_demo'));
  await test('test instance with the original uploads folder is refused', () => refused(settings('test', { UPLOAD_DIR: './uploads' }), 'UPLOAD_DIR'));
  await test('test instance with the demo uploads folder is refused', () => refused(settings('test', { UPLOAD_DIR: './uploads-demo' }), 'UPLOAD_DIR'));
  await test('demo instance with the test uploads folder is refused', () => refused(settings('demo', { UPLOAD_DIR: './uploads-test' }), 'UPLOAD_DIR'));
  await test('missing UPLOAD_DIR (would mean ./uploads) is refused', () => refused(settings('test', { UPLOAD_DIR: undefined }), 'UPLOAD_DIR'));
  await test('started from another folder is refused (relative upload path would point elsewhere)',
    () => refused(checkSettings(good.test, { root, cwd: path.join(root, 'backend'), requested: null, readOther: () => null }), 'UPLOAD_DIR'));
  await test('the old cookie name pms.sid is refused', () => refused(settings('test', { SESSION_COOKIE: 'pms.sid' }), 'SESSION_COOKIE'));
  await test('test instance with the demo cookie name is refused', () => refused(settings('test', { SESSION_COOKIE: 'pms_demo.sid' }), 'SESSION_COOKIE'));
  await test('demo instance on port 3000 is refused', () => refused(settings('demo', { PORT: '3000' }), 'PORT=3100'));
  await test('test instance with no PORT (3000) is accepted', () => assert.strictEqual(settings('test', { PORT: undefined }).ok, true));
  await test('short session secret is refused', () => refused(settings('test', { SESSION_SECRET: 'short' }), 'SESSION_SECRET'));
  await test('started with --instance=demo but the file says test is refused', () => refused(settings('test', {}, 'demo'), 'started as the demo instance'));
  await test('started as test but the file says demo is refused', () => refused(settings('demo', {}, null), 'started as the test instance'));
  await test('same session secret in .env and .env.demo is refused', () => refused(settings('demo', {}, 'demo', { ...good.test, SESSION_SECRET: secretB }), 'same SESSION_SECRET'));
  await test('same cookie name in both files is refused', () => refused(settings('test', {}, null, { ...good.demo, SESSION_COOKIE: 'pms_test.sid' }), 'same SESSION_COOKIE'));
  await test('same database in both files is refused', () => refused(settings('test', {}, null, { ...good.demo, DB_NAME: 'property_mgmt_test' }), 'same DB_NAME'));
  await test('same upload folder in both files is refused', () => refused(settings('test', {}, null, { ...good.demo, UPLOAD_DIR: './uploads-test' }), 'same UPLOAD_DIR'));
  await test('independent .env and .env.demo are accepted', () => assert.strictEqual(settings('test', {}, null, good.demo).ok, true));

  console.log('Database check');
  await test('test database with the test marker is accepted', async () => assert.strictEqual((await verifyDatabase(fakePool('property_mgmt_test', 'PMS_INSTANCE=test'), 'test')).ok, true));
  await test('demo database with the demo marker is accepted', async () => assert.strictEqual((await verifyDatabase(fakePool('property_mgmt_demo', 'PMS_INSTANCE=demo'), 'demo')).ok, true));
  await test('original property_mgmt (no marker) is refused for test', async () => refused(await verifyDatabase(fakePool('property_mgmt', null), 'test'), 'original database'));
  await test('original property_mgmt is refused for demo', async () => refused(await verifyDatabase(fakePool('property_mgmt', null), 'demo'), 'original database'));
  await test('original property_mgmt is refused even with a forged test marker', async () => refused(await verifyDatabase(fakePool('property_mgmt', 'PMS_INSTANCE=test'), 'test'), 'original database'));
  await test('test instance connected to the demo database is refused', async () => refused(await verifyDatabase(fakePool('property_mgmt_demo', 'PMS_INSTANCE=demo'), 'test')));
  await test('test database without its marker is refused', async () => refused(await verifyDatabase(fakePool('property_mgmt_test', null), 'test'), 'not marked'));
  await test('test database with the demo marker is refused', async () => refused(await verifyDatabase(fakePool('property_mgmt_test', 'PMS_INSTANCE=demo'), 'test'), 'not marked'));
  await test('the instance table keeps test and demo apart', () => {
    for (const k of ['database', 'marker', 'uploadDir', 'cookie', 'port', 'file']) assert.notStrictEqual(INSTANCES.test[k], INSTANCES.demo[k], k);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
