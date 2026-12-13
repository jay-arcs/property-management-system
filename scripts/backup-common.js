// Shared by backup.js and restore-drill.js: settings, running PostgreSQL tools, checksums, database fingerprints.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const dotenv = require('dotenv');

const ROOT = path.resolve(__dirname, '..');
const envFile = path.join(ROOT, '.env');
if (!fs.existsSync(envFile)) { console.error('.env is missing.'); process.exit(1); }
const ENV = dotenv.parse(fs.readFileSync(envFile));          // read only; not put into process.env

const PG_BIN = process.env.PG_BIN || ENV.PG_BIN || 'C:\\Program Files\\PostgreSQL\\18\\bin';
const BACKUP_DIR = path.join(process.env.BACKUP_DIR || ENV.BACKUP_DIR || 'G:\\My Drive\\PMS-Backups', 'scheduled');
const UPLOADS = path.resolve(ROOT, ENV.UPLOAD_DIR || './uploads');
const DB = { host: ENV.DB_HOST || 'localhost', port: Number(ENV.DB_PORT || 5432), database: ENV.DB_NAME || 'property_mgmt', user: ENV.DB_USER, password: ENV.DB_PASSWORD };
const WEEK_MARKER = '.haven-backup-week';
const TAR = 'C:\\Windows\\System32\\tar.exe';

const tool = (name) => path.join(PG_BIN, name + '.exe');

// Runs a program; on failure throws with its error text (passwords are only ever passed in env, never in args).
function run(file, args, { env = {}, cwd } = {}) {
  try {
    return execFileSync(file, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).toString();
  } catch (e) {
    const msg = (e.stderr && e.stderr.toString().trim()) || e.message;
    throw new Error(`${path.basename(file)} failed: ${msg}`);
  }
}
const appEnv = () => ({ PGPASSWORD: DB.password });       // pms_app, for pg_dump only

const stamp = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const mb = (bytes) => (bytes / 1048576).toFixed(1) + ' MB';

function walk(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, base, out);
    else if (e.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}
// { 'properties/abc.webp': { size, sha256 } } for every file under dir
function indexFiles(dir) {
  const idx = {};
  for (const rel of walk(dir)) { const f = path.join(dir, rel); idx[rel] = { size: fs.statSync(f).size, sha256: sha256File(f) }; }
  return idx;
}
const dirSize = (dir) => walk(dir).reduce((s, rel) => s + fs.statSync(path.join(dir, rel)).size, 0);

// Backup chains: one week folder per full backup, each backup a sub-folder with manifest.json (written last, only on success).
function weeks() {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs.readdirSync(BACKUP_DIR).filter((n) => n.startsWith('week-') && fs.existsSync(path.join(BACKUP_DIR, n, WEEK_MARKER))).sort();
}
function chain(week) {
  const dir = path.join(BACKUP_DIR, week);
  return fs.readdirSync(dir).filter((n) => /^\d{8}-\d{6}-(full|incremental)$/.test(n) && fs.existsSync(path.join(dir, n, 'manifest.json'))).sort()
    .map((n) => ({ name: n, dir: path.join(dir, n), ...JSON.parse(fs.readFileSync(path.join(dir, n, 'manifest.json'), 'utf8')) }));
}

// Fingerprint of one database: row count and content checksum per public table, plus one checksum of the structure.
const STRUCTURE_SQL = `
SELECT x FROM (
  SELECT 'col ' || c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull || ' ' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') AS x
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
  UNION ALL SELECT 'con ' || conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = 'public'::regnamespace
  UNION ALL SELECT 'idx ' || pg_get_indexdef(i.indexrelid) FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid WHERE c.relnamespace = 'public'::regnamespace
  UNION ALL SELECT 'trg ' || pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace
  UNION ALL SELECT 'fn ' || p.oid::regprocedure || ' ' || md5(p.prosrc) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
) s ORDER BY x`;
async function fingerprint(conn) {
  const { Client } = require('pg');
  const c = new Client(conn);
  await c.connect();
  try {
    await c.query("SET TimeZone = 'UTC'; SET DateStyle = 'ISO, YMD'; SET extra_float_digits = 3; SET default_transaction_read_only = on");
    const tables = (await c.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")).rows.map((r) => r.tablename);
    const lines = (await c.query(STRUCTURE_SQL)).rows.map((r) => r.x);
    const out = { structure: require('crypto').createHash('md5').update(lines.join('\n')).digest('hex'), structureLines: lines, tables: {} };
    for (const t of tables) {
      const r = await c.query(`SELECT count(*)::bigint AS n, coalesce(md5(string_agg(md5(x::text), '' ORDER BY md5(x::text))), '') AS h FROM public.${c.escapeIdentifier(t)} x`);
      out.tables[t] = { rows: Number(r.rows[0].n), sha: r.rows[0].h };
    }
    out.marker = (await c.query("SELECT shobj_description((SELECT oid FROM pg_database WHERE datname = current_database()), 'pg_database') AS m")).rows[0].m;
    return out;
  } finally { await c.end(); }
}
// After a dump is restored, PostgreSQL stores IN-lists of CHECK rules with the type casts in other places
// ('a'::varchar ...)::text[] vs ('a'::varchar)::text: same rule. notation() drops casts, brackets and spaces only.
const notation = (x) => x.replace(/::(character varying|timestamp with time zone|timestamp without time zone|double precision|[a-z_]+)(\(\d+(,\d+)?\))?(\[\])?/g, '').replace(/[()\s]/g, '');
// List of differences between two fingerprints (empty = identical). loose: ignore notation-only differences.
function compare(a, b, { loose = false } = {}) {
  const diffs = [];
  if (a.structure !== b.structure) {
    const norm = loose ? notation : (x) => x;
    const sa = new Set((a.structureLines || []).map(norm)), sb = new Set((b.structureLines || []).map(norm));
    diffs.push(...[...sa].filter((x) => !sb.has(x)).map((x) => 'structure only in the first: ' + x),
               ...[...sb].filter((x) => !sa.has(x)).map((x) => 'structure only in the second: ' + x));
    if (!diffs.length && !loose) diffs.push('structure differs');
  }
  for (const t of new Set([...Object.keys(a.tables), ...Object.keys(b.tables)])) {
    const x = a.tables[t], y = b.tables[t];
    if (!x || !y) diffs.push(`table ${t} missing on one side`);
    else if (x.rows !== y.rows || x.sha !== y.sha) diffs.push(`table ${t}: ${x.rows} rows vs ${y.rows} rows${x.rows === y.rows ? ' (content differs)' : ''}`);
  }
  return diffs;
}

// Number of structure lines that differ exactly but are equal once the notation is ignored
function notationOnly(a, b) {
  const sb = new Set(b.structureLines || []);
  return (a.structureLines || []).filter((x) => !sb.has(x)).length;
}

module.exports = { notation, notationOnly, ROOT, ENV, PG_BIN, BACKUP_DIR, UPLOADS, DB, WEEK_MARKER, TAR, tool, run, appEnv, stamp, sha256File, mb, walk, indexFiles, dirSize, weeks, chain, fingerprint, compare };
