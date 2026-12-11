// Startup guard (Phase 5, D1). The test and demo environments share one PostgreSQL login (pms_app), so the database
// permissions do NOT keep them apart. This guard does: the server refuses to start unless the settings, the real
// database name, the database's marker comment (set by postgres; pms_app cannot change it) and the upload folder
// all belong to the same instance. The original database property_mgmt has no marker and is always refused.
// checkSettings() needs no database; verifyDatabase() runs one read-only query. Both run before the session store,
// the routes or the background jobs can touch the database.
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const INSTANCES = {
  test: { database: 'property_mgmt_test', marker: 'PMS_INSTANCE=test', uploadDir: 'uploads-test', cookie: 'pms_test.sid', port: 3000, file: '.env' },
  demo: { database: 'property_mgmt_demo', marker: 'PMS_INSTANCE=demo', uploadDir: 'uploads-demo', cookie: 'pms_demo.sid', port: 3100, file: '.env.demo' },
};
const FROZEN = ['property_mgmt'];          // the original database: kept exactly as it is, never used by the app

// env: the loaded settings; root: project folder; requested: 'demo' from --instance=demo, or null; cwd: current folder.
// readOther(file) returns the other instance's settings (or null) so the two can be compared.
function checkSettings(env, { root, requested = null, cwd = process.cwd(), readOther = defaultReadOther } = {}) {
  const errors = [];
  const name = env.PMS_INSTANCE;
  const inst = INSTANCES[name];
  if (!inst) {
    errors.push(`PMS_INSTANCE must be "test" or "demo" (found ${name ? `"${name}"` : 'nothing'}).`);
    return { ok: false, errors };
  }
  if ((requested || 'test') !== name) errors.push(`The settings file says PMS_INSTANCE=${name}, but the server was started as the ${requested || 'test'} instance.`);
  if (FROZEN.includes(env.DB_NAME)) errors.push(`DB_NAME=${env.DB_NAME} is the original database. It is kept unchanged and the app must never use it.`);
  if (env.DB_NAME !== inst.database) errors.push(`The ${name} instance must use DB_NAME=${inst.database} (found ${env.DB_NAME || 'nothing'}).`);
  const uploads = path.resolve(cwd, env.UPLOAD_DIR || './uploads');
  if (uploads !== path.join(root, inst.uploadDir)) errors.push(`The ${name} instance must use UPLOAD_DIR=./${inst.uploadDir}, started from the project folder (found ${env.UPLOAD_DIR || 'nothing'}).`);
  if (env.SESSION_COOKIE !== inst.cookie) errors.push(`The ${name} instance must use SESSION_COOKIE=${inst.cookie} (found ${env.SESSION_COOKIE || 'nothing'}).`);
  if (Number(env.PORT || 3000) !== inst.port) errors.push(`The ${name} instance must use PORT=${inst.port} (found ${env.PORT || 'nothing (3000)'}).`);
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) errors.push('SESSION_SECRET must be at least 32 characters.');

  const otherName = name === 'test' ? 'demo' : 'test';
  const other = readOther(path.join(root, INSTANCES[otherName].file));
  if (other) {
    if (other.SESSION_SECRET && other.SESSION_SECRET === env.SESSION_SECRET) errors.push(`The ${name} and ${otherName} settings use the same SESSION_SECRET; each must have its own.`);
    if (other.SESSION_COOKIE && other.SESSION_COOKIE === env.SESSION_COOKIE) errors.push(`The ${name} and ${otherName} settings use the same SESSION_COOKIE.`);
    if (other.DB_NAME && other.DB_NAME === env.DB_NAME) errors.push(`The ${name} and ${otherName} settings use the same DB_NAME.`);
    if (other.UPLOAD_DIR && path.resolve(cwd, other.UPLOAD_DIR) === uploads) errors.push(`The ${name} and ${otherName} settings use the same UPLOAD_DIR.`);
  }
  return { ok: errors.length === 0, errors, name, instance: inst };
}

function defaultReadOther(file) {
  try { return dotenv.parse(fs.readFileSync(file)); } catch { return null; }
}

// One read-only query: the real name of the connected database and its marker comment.
async function verifyDatabase(pool, name) {
  const inst = INSTANCES[name];
  const { rows } = await pool.query(
    `SELECT current_database() AS db, shobj_description(d.oid, 'pg_database') AS marker
       FROM pg_database d WHERE d.datname = current_database()`);
  const { db, marker } = rows[0];
  const errors = [];
  if (FROZEN.includes(db)) errors.push(`Connected to ${db}, the original database. The app must never use it.`);
  if (db !== inst.database) errors.push(`Connected to ${db}, but the ${name} instance must use ${inst.database}.`);
  if (marker !== inst.marker) errors.push(`Database ${db} is not marked as the ${name} database (its comment is ${marker ? `"${marker}"` : 'empty'}; expected "${inst.marker}").`);
  return { ok: errors.length === 0, errors, db };
}

module.exports = { INSTANCES, FROZEN, checkSettings, verifyDatabase };
