// Shared helpers for the Phase 5 D1 scripts. Every script names its database EXPLICITLY; only the login (host, port,
// user, password) is taken from .env, and nothing from it is ever printed.
const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..', '..');
const dotenv = require(path.join(ROOT, 'node_modules', 'dotenv'));
const { Client } = require(path.join(ROOT, 'node_modules', 'pg'));

const ORIGINAL = 'property_mgmt';
const TEST = 'property_mgmt_test';
const DEMO = 'property_mgmt_demo';
const MARKERS = { [TEST]: 'PMS_INSTANCE=test', [DEMO]: 'PMS_INSTANCE=demo' };

function login() {
  const env = dotenv.parse(fs.readFileSync(path.join(ROOT, '.env')));
  for (const k of ['DB_USER', 'DB_PASSWORD']) if (!env[k]) throw new Error(`${k} is missing in .env`);
  return { host: env.DB_HOST || 'localhost', port: Number(env.DB_PORT || 5432), user: env.DB_USER, password: env.DB_PASSWORD };
}

// Read-only connection: the server itself refuses every write (default_transaction_read_only), and the work runs in
// one READ ONLY, REPEATABLE READ transaction (one consistent snapshot) that always ends with ROLLBACK.
// raw: true returns every value exactly as PostgreSQL prints it (text), so a copy keeps full precision
// (for example microseconds in timestamps, which a JavaScript Date would drop).
const RAW_TYPES = { getTypeParser: () => (v) => v };
async function readOnly(database, fn, { raw = false } = {}) {
  const c = new Client({ ...login(), database, options: '-c default_transaction_read_only=on', ...(raw ? { types: RAW_TYPES } : {}) });
  await c.connect();
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await c.query(`SET LOCAL TIME ZONE 'UTC'`);
    const q = async (sql, params) => (await c.query(sql, params)).rows;
    const [{ db }] = await q('SELECT current_database() AS db');
    if (db !== database) throw new Error(`Connected to ${db}, expected ${database}`);
    return await fn(q);
  } finally {
    await c.query('ROLLBACK').catch(() => {});
    await c.end();
  }
}

// Name and marker of the connected database (one read-only query).
async function identity(q) {
  const [r] = await q(`SELECT current_database() AS db, current_user AS usr,
                              shobj_description(d.oid, 'pg_database') AS marker
                         FROM pg_database d WHERE d.datname = current_database()`);
  return r;
}

module.exports = { ROOT, Client, RAW_TYPES, login, readOnly, identity, ORIGINAL, TEST, DEMO, MARKERS };
