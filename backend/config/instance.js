const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const INSTANCES = {
  main: { database: 'property_mgmt', marker: 'PMS_INSTANCE=main', uploadDir: 'uploads', cookie: 'haven.sid', port: 3000, file: '.env' },
  test: { database: 'property_mgmt_test', marker: 'PMS_INSTANCE=test', uploadDir: 'uploads-test', cookie: 'pms_test.sid', port: 3100, file: '.env.test' },
  // Online copy on Vercel with a hosted PostgreSQL. No settings file, port, certificate or upload folder:
  // the platform provides HTTPS, and files are kept in the database (FILE_STORAGE=database).
  cloud: { database: 'property_mgmt', marker: 'PMS_INSTANCE=cloud', uploadDir: null, cookie: 'haven.sid', port: null, file: null },
};
const DEFAULT = 'main';

// The cloud instance's own rules (it never runs next to another instance on the same machine)
function checkCloud(env, errors) {
  if (env.NODE_ENV !== 'production') errors.push(`The cloud instance must use NODE_ENV=production (found ${env.NODE_ENV || 'nothing'}).`);
  if (env.FILE_STORAGE !== 'database') errors.push(`The cloud instance must use FILE_STORAGE=database: its disk is not kept between requests (found ${env.FILE_STORAGE || 'nothing'}).`);
  if (env.DB_SSL !== 'true') errors.push(`The cloud instance must use DB_SSL=true: its database is reached over the internet (found ${env.DB_SSL || 'nothing'}).`);
  if (!env.CRON_SECRET || env.CRON_SECRET.length < 32) errors.push('CRON_SECRET must be at least 32 characters (it protects the daily lease job).');
  if (!/^https:\/\//.test(env.APP_URL || '')) errors.push(`The cloud instance must set APP_URL to its https:// address (used in emails; found ${env.APP_URL || 'nothing'}).`);
  if (env.EMAIL_MODE === 'outbox') errors.push('EMAIL_MODE=outbox is allowed only on the test instance.');
}

// requested: the name from --instance=..., 'cloud' when PMS_INSTANCE=cloud came from the environment, or null for the default (main).
// readOther(file) returns the other instance's settings (or null) so the two can be compared.
function checkSettings(env, { root, requested = null, cwd = process.cwd(), readOther = defaultReadOther } = {}) {
  const errors = [];
  const name = env.PMS_INSTANCE;
  const inst = INSTANCES[name];
  if (!inst) {
    errors.push(`PMS_INSTANCE must be "main", "test" or "cloud" (found ${name ? `"${name}"` : 'nothing'}).`);
    return { ok: false, errors };
  }
  const wanted = requested || DEFAULT;
  if (wanted !== name) errors.push(`The settings file says PMS_INSTANCE=${name}, but the server was started as the ${wanted} instance.`);
  if (env.DB_NAME !== inst.database) errors.push(`The ${name} instance must use DB_NAME=${inst.database} (found ${env.DB_NAME || 'nothing'}).`);
  if (name === 'cloud') {
    if (env.SESSION_COOKIE !== inst.cookie) errors.push(`The ${name} instance must use SESSION_COOKIE=${inst.cookie} (found ${env.SESSION_COOKIE || 'nothing'}).`);
    if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) errors.push('SESSION_SECRET must be at least 32 characters.');
    checkCloud(env, errors);
    return { ok: errors.length === 0, errors, name, instance: inst };
  }
  if (env.FILE_STORAGE && !['disk', 'database'].includes(env.FILE_STORAGE)) errors.push(`FILE_STORAGE must be "disk" or "database" (found "${env.FILE_STORAGE}").`);
  const uploads = path.resolve(cwd, env.UPLOAD_DIR || './uploads');
  if (uploads !== path.join(root, inst.uploadDir)) errors.push(`The ${name} instance must use UPLOAD_DIR=./${inst.uploadDir}, started from the project folder (found ${env.UPLOAD_DIR || 'nothing'}).`);
  if (env.SESSION_COOKIE !== inst.cookie) errors.push(`The ${name} instance must use SESSION_COOKIE=${inst.cookie} (found ${env.SESSION_COOKIE || 'nothing'}).`);
  if (Number(env.PORT || 3000) !== inst.port) errors.push(`The ${name} instance must use PORT=${inst.port} (found ${env.PORT || 'nothing (3000)'}).`);
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) errors.push('SESSION_SECRET must be at least 32 characters.');

  const otherName = name === 'main' ? 'test' : 'main';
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
  if (db !== inst.database) errors.push(`Connected to ${db}, but the ${name} instance must use ${inst.database}.`);
  if (marker !== inst.marker) errors.push(`Database ${db} is not marked as the ${name} database (its comment is ${marker ? `"${marker}"` : 'empty'}; expected "${inst.marker}").`);
  return { ok: errors.length === 0, errors, db };
}

module.exports = { INSTANCES, DEFAULT, checkSettings, verifyDatabase };
