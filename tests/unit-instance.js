const assert = require('assert');
const path = require('path');
const { checkSettings, verifyDatabase, INSTANCES } = require('../backend/config/instance');

const root = path.resolve('C:/pms-root');                   // a made-up project folder; nothing is read from it
const secretA = 'a'.repeat(64), secretB = 'b'.repeat(64);
const good = {
  main: { PMS_INSTANCE: 'main', DB_NAME: 'property_mgmt', UPLOAD_DIR: './uploads', SESSION_COOKIE: 'haven.sid', PORT: '3000', SESSION_SECRET: secretA },
  test: { PMS_INSTANCE: 'test', DB_NAME: 'property_mgmt_test', UPLOAD_DIR: './uploads-test', SESSION_COOKIE: 'pms_test.sid', PORT: '3100', SESSION_SECRET: secretB },
};
const opts = (requested, other = null) => ({ root, cwd: root, requested, readOther: () => other });
const settings = (name, changes = {}, requested = name === 'test' ? 'test' : null, other = null) =>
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
  await test('correct main settings are accepted', () => assert.strictEqual(settings('main').ok, true));
  await test('correct test settings are accepted', () => assert.strictEqual(settings('test').ok, true));
  await test('missing PMS_INSTANCE is refused', () => refused(settings('main', { PMS_INSTANCE: undefined }), 'PMS_INSTANCE'));
  await test('unknown PMS_INSTANCE (the old demo) is refused', () => refused(settings('main', { PMS_INSTANCE: 'demo' }), 'PMS_INSTANCE'));
  await test('main instance on the test database is refused', () => refused(settings('main', { DB_NAME: 'property_mgmt_test' }), 'DB_NAME=property_mgmt'));
  await test('test instance on the main database is refused', () => refused(settings('test', { DB_NAME: 'property_mgmt' }), 'DB_NAME=property_mgmt_test'));
  await test('main instance on the dropped demo database is refused', () => refused(settings('main', { DB_NAME: 'property_mgmt_demo' }), 'DB_NAME=property_mgmt'));
  await test('main instance with the test uploads folder is refused', () => refused(settings('main', { UPLOAD_DIR: './uploads-test' }), 'UPLOAD_DIR'));
  await test('test instance with the main uploads folder is refused', () => refused(settings('test', { UPLOAD_DIR: './uploads' }), 'UPLOAD_DIR'));
  await test('test instance with no UPLOAD_DIR (would mean ./uploads) is refused', () => refused(settings('test', { UPLOAD_DIR: undefined }), 'UPLOAD_DIR'));
  await test('started from another folder is refused (relative upload path would point elsewhere)',
    () => refused(checkSettings(good.main, { root, cwd: path.join(root, 'backend'), requested: null, readOther: () => null }), 'UPLOAD_DIR'));
  await test('main instance with the test cookie name is refused', () => refused(settings('main', { SESSION_COOKIE: 'pms_test.sid' }), 'SESSION_COOKIE'));
  await test('the old cookie name pms.sid is refused', () => refused(settings('main', { SESSION_COOKIE: 'pms.sid' }), 'SESSION_COOKIE'));
  await test('test instance on port 3000 is refused', () => refused(settings('test', { PORT: '3000' }), 'PORT=3100'));
  await test('main instance with no PORT (3000) is accepted', () => assert.strictEqual(settings('main', { PORT: undefined }).ok, true));
  await test('short session secret is refused', () => refused(settings('main', { SESSION_SECRET: 'short' }), 'SESSION_SECRET'));
  await test('started with --instance=test but the file says main is refused', () => refused(settings('main', {}, 'test'), 'started as the test instance'));
  await test('started as main but the file says test is refused', () => refused(settings('test', {}, null), 'started as the main instance'));
  await test('same session secret in .env and .env.test is refused', () => refused(settings('test', {}, 'test', { ...good.main, SESSION_SECRET: secretB }), 'same SESSION_SECRET'));
  await test('same cookie name in both files is refused', () => refused(settings('main', {}, null, { ...good.test, SESSION_COOKIE: 'haven.sid' }), 'same SESSION_COOKIE'));
  await test('same database in both files is refused', () => refused(settings('main', {}, null, { ...good.test, DB_NAME: 'property_mgmt' }), 'same DB_NAME'));
  await test('same upload folder in both files is refused', () => refused(settings('main', {}, null, { ...good.test, UPLOAD_DIR: './uploads' }), 'same UPLOAD_DIR'));
  await test('independent .env and .env.test are accepted', () => assert.strictEqual(settings('main', {}, null, good.test).ok, true));

  console.log('Database check');
  await test('main database with the main marker is accepted', async () => assert.strictEqual((await verifyDatabase(fakePool('property_mgmt', 'PMS_INSTANCE=main'), 'main')).ok, true));
  await test('test database with the test marker is accepted', async () => assert.strictEqual((await verifyDatabase(fakePool('property_mgmt_test', 'PMS_INSTANCE=test'), 'test')).ok, true));
  await test('main database without its marker is refused', async () => refused(await verifyDatabase(fakePool('property_mgmt', null), 'main'), 'not marked'));
  await test('main database with the test marker is refused', async () => refused(await verifyDatabase(fakePool('property_mgmt', 'PMS_INSTANCE=test'), 'main'), 'not marked'));
  await test('test database with the main marker is refused', async () => refused(await verifyDatabase(fakePool('property_mgmt_test', 'PMS_INSTANCE=main'), 'test'), 'not marked'));
  await test('main instance connected to the test database is refused', async () => refused(await verifyDatabase(fakePool('property_mgmt_test', 'PMS_INSTANCE=test'), 'main'), 'must use property_mgmt'));
  await test('test instance connected to the main database is refused', async () => refused(await verifyDatabase(fakePool('property_mgmt', 'PMS_INSTANCE=main'), 'test'), 'must use property_mgmt_test'));
  await test('the instance table keeps main and test apart', () => {
    for (const k of ['database', 'marker', 'uploadDir', 'cookie', 'port', 'file']) assert.notStrictEqual(INSTANCES.main[k], INSTANCES.test[k], k);
  });

  console.log('Cloud instance (Vercel)');
  const cloudGood = { PMS_INSTANCE: 'cloud', NODE_ENV: 'production', DB_NAME: 'property_mgmt', DB_SSL: 'true', FILE_STORAGE: 'database',
                      SESSION_COOKIE: 'haven.sid', SESSION_SECRET: 'c'.repeat(64), CRON_SECRET: 'd'.repeat(40), APP_URL: 'https://haven.example.app' };
  const cloud = (changes = {}, requested = 'cloud') => checkSettings({ ...cloudGood, ...changes }, { root, cwd: root, requested, readOther: () => { throw new Error('cloud must not read another settings file'); } });
  await test('correct cloud settings are accepted', () => assert.strictEqual(cloud().ok, true, JSON.stringify(cloud().errors)));
  await test('cloud settings in a local .env (started as main) are refused', () => refused(cloud({}, null), 'started as the main instance'));
  await test('cloud without NODE_ENV=production is refused', () => refused(cloud({ NODE_ENV: 'development' }), 'NODE_ENV=production'));
  await test('cloud with files on disk is refused', () => refused(cloud({ FILE_STORAGE: 'disk' }), 'FILE_STORAGE=database'));
  await test('cloud with no FILE_STORAGE is refused', () => refused(cloud({ FILE_STORAGE: undefined }), 'FILE_STORAGE=database'));
  await test('cloud without DB_SSL=true is refused', () => refused(cloud({ DB_SSL: undefined }), 'DB_SSL=true'));
  await test('cloud with a short CRON_SECRET is refused', () => refused(cloud({ CRON_SECRET: 'short' }), 'CRON_SECRET'));
  await test('cloud with an http:// APP_URL is refused', () => refused(cloud({ APP_URL: 'http://haven.example.app' }), 'APP_URL'));
  await test('cloud with a short session secret is refused', () => refused(cloud({ SESSION_SECRET: 'short' }), 'SESSION_SECRET'));
  await test('cloud with the test cookie name is refused', () => refused(cloud({ SESSION_COOKIE: 'pms_test.sid' }), 'SESSION_COOKIE'));
  await test('cloud on the test database name is refused', () => refused(cloud({ DB_NAME: 'property_mgmt_test' }), 'DB_NAME=property_mgmt'));
  await test('cloud with the test email outbox is refused', () => refused(cloud({ EMAIL_MODE: 'outbox' }), 'outbox'));
  await test('local instance with an unknown FILE_STORAGE is refused', () => refused(settings('main', { FILE_STORAGE: 'cloud' }), 'FILE_STORAGE'));
  await test('local instance may keep files in the database', () => assert.strictEqual(settings('test', { FILE_STORAGE: 'database' }).ok, true));
  await test('cloud database with the cloud marker is accepted', async () => assert.strictEqual((await verifyDatabase(fakePool('property_mgmt', 'PMS_INSTANCE=cloud'), 'cloud')).ok, true));
  await test('the local main database (main marker) is refused as cloud', async () => refused(await verifyDatabase(fakePool('property_mgmt', 'PMS_INSTANCE=main'), 'cloud'), 'not marked'));
  await test('the cloud database is refused as main', async () => refused(await verifyDatabase(fakePool('property_mgmt', 'PMS_INSTANCE=cloud'), 'main'), 'not marked'));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
