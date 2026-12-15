// Copies the records of the main instance (this PC, database property_mgmt) to the cloud database (Neon), so the
// online copy shows the same data. Photos and contracts are read from uploads/ and stored in the cloud rows'
// file_data column (migration 017), after their SHA-256 is checked.
//
//   $env:NEON_OWNER_URL = '<Neon owner connection string, database property_mgmt, pooling OFF>'
//   node scripts/copy-to-cloud.js            check only: compares both databases and the files, changes nothing
//   node scripts/copy-to-cloud.js --copy     replaces every row of the cloud database with the local rows
//
// Safety: the local database must be marked PMS_INSTANCE=main and the cloud one PMS_INSTANCE=cloud; both must have
// exactly the same tables and columns; the cloud database must have no users (it refuses to overwrite one in use,
// unless --overwrite is given as well). The whole load is one transaction: on any error nothing in the cloud changes.
// Local data is only read (as pms_app). Sessions are not copied: everyone signs in again online.
//
// After copying, set MFA_ENCRYPTION_KEY in Vercel to the value in .env and redeploy, or the authenticator codes
// of the copied users cannot be checked online.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { Pool } = require('pg');
const C = require('./backup-common');
const { verifyDatabase } = require('../backend/config/instance');

const COPY = process.argv.includes('--copy');
const OVERWRITE = process.argv.includes('--overwrite');
const SKIP = new Set(['session']);                       // server-side sessions: never copied
const FILE_TABLES = [
  { table: 'property_photos', id: 'photo_id', folder: 'properties' },
  { table: 'contracts', id: 'contract_id', folder: 'contracts' },
];
const CLOUD_MAX = 4 * 1024 * 1024;                        // Vercel cannot send a response over 4.5 MB

const stop = (msg) => { console.error('\nSTOPPED: ' + msg + '\nNothing in the cloud database was changed.'); process.exit(1); };
const ident = (s) => '"' + String(s).replace(/"/g, '""') + '"';

// For node-pg: SSL with certificate checking is set here, so psql's sslmode and channel_binding options are removed
// (psql still gets the string as given)
function neonConfig(url) {
  const u = new URL(url);
  u.searchParams.delete('channel_binding');
  u.searchParams.delete('sslmode');
  return { connectionString: u.toString(), ssl: { rejectUnauthorized: true }, max: 2 };
}

async function columns(pool) {
  const r = await pool.query(`SELECT table_name, column_name, data_type FROM information_schema.columns
                              WHERE table_schema = 'public' AND table_name IN (SELECT tablename FROM pg_tables WHERE schemaname = 'public')
                              ORDER BY table_name, column_name`);
  return r.rows.map((x) => `${x.table_name}.${x.column_name}:${x.data_type}`);
}
async function counts(pool, tables) {
  const out = {};
  for (const t of tables) out[t] = (await pool.query(`SELECT count(*)::int AS n FROM public.${ident(t)}`)).rows[0].n;
  return out;
}

(async () => {
  if (!process.env.NEON_OWNER_URL) stop('set NEON_OWNER_URL first (the Neon owner connection string, database property_mgmt, pooling off).');
  if (/-pooler\./.test(process.env.NEON_OWNER_URL)) stop('use the direct connection string (Connection pooling OFF; the host must not contain "-pooler").');
  if (C.ENV.PMS_INSTANCE !== 'main') stop('.env must be the main instance (PMS_INSTANCE=main).');

  const local = new Pool({ ...C.DB, max: 2 });
  const cloud = new Pool(neonConfig(process.env.NEON_OWNER_URL));
  try {
    console.log('Haven: copy the local records to the cloud database' + (COPY ? '' : ' (check only, nothing is changed)'));

    // 1. Right databases on both sides
    const l = await verifyDatabase(local, 'main');
    if (!l.ok) stop('local database: ' + l.errors.join(' '));
    let c;
    try { c = await verifyDatabase(cloud, 'cloud'); } catch (e) { stop(`cannot connect to the cloud database (${e.message}).`); }
    if (!c.ok) stop('cloud database: ' + c.errors.join(' '));
    console.log(`  local  ${l.db} (marked main)   cloud  ${c.db} (marked cloud)`);

    // 2. Same structure (both have every migration up to the same number)
    const [lc, cc] = [await columns(local), await columns(cloud)];
    const onlyLocal = lc.filter((x) => !cc.includes(x)), onlyCloud = cc.filter((x) => !lc.includes(x));
    if (onlyLocal.length || onlyCloud.length) {
      stop('the two databases do not have the same tables and columns. Apply the same migrations to both first.\n' +
           (onlyLocal.length ? '  only local: ' + onlyLocal.slice(0, 10).join(', ') + '\n' : '') +
           (onlyCloud.length ? '  only cloud: ' + onlyCloud.slice(0, 10).join(', ') : ''));
    }
    const tables = [...new Set(lc.map((x) => x.split('.')[0]))].filter((t) => !SKIP.has(t)).sort();
    console.log(`  same structure: ${tables.length + SKIP.size} tables`);

    // 3. Do not overwrite a cloud database that is already in use
    const cloudUsers = (await cloud.query('SELECT count(*)::int AS n FROM public.users')).rows[0].n;
    if (cloudUsers && !OVERWRITE) {
      stop(`the cloud database already has ${cloudUsers} user(s). Copying would delete everything entered online.\n` +
           'If that is really wanted, run again with --copy --overwrite.');
    }

    // 4. Files: present, unchanged (SHA-256), small enough to be sent online
    const files = [], problems = [];
    for (const ft of FILE_TABLES) {
      const rows = (await local.query(`SELECT ${ft.id} AS id, stored_filename, sha256, size_bytes, file_data IS NOT NULL AS in_db FROM public.${ft.table} ORDER BY ${ft.id}`)).rows;
      const root = path.join(C.UPLOADS, ft.folder);
      for (const r of rows) {
        if (r.in_db) continue;                               // already in the row: copied with the data
        const full = path.join(root, r.stored_filename);
        if (!full.startsWith(root + path.sep) || !fs.existsSync(full)) { problems.push(`${ft.table} ${r.id}: file missing (${r.stored_filename})`); continue; }
        const data = fs.readFileSync(full);
        if (crypto.createHash('sha256').update(data).digest('hex') !== r.sha256) { problems.push(`${ft.table} ${r.id}: file changed (SHA-256 does not match)`); continue; }
        if (data.length > CLOUD_MAX) problems.push(`${ft.table} ${r.id}: ${C.mb(data.length)}, too large to be shown online (copied anyway)`);
        files.push({ ...ft, id: r.id, sha256: r.sha256, data });
      }
    }

    const lCounts = await counts(local, tables);
    const cCounts = await counts(cloud, tables);
    console.table(tables.filter((t) => lCounts[t] || cCounts[t]).map((t) => ({ table: t, 'local rows': lCounts[t], 'cloud rows now': cCounts[t] })));
    console.log(`  files to store in the cloud rows: ${files.length} (${C.mb(files.reduce((s, f) => s + f.data.length, 0))})`);
    for (const p of problems) console.log('  NOTE ' + p);

    if (!COPY) {
      console.log('\nCheck only: nothing was changed. To copy, run again with --copy.');
      console.log('The cloud rows above will be REPLACED by the local rows.');
      return;
    }

    // 5. Dump the local rows (data only), then load everything in ONE transaction with psql
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'haven-copy-'));
    try {
      const dataFile = path.join(work, 'data.sql');
      C.run(C.tool('pg_dump'), ['-h', C.DB.host, '-p', String(C.DB.port), '-U', C.DB.user, '-w', '-d', C.DB.database,
        '--data-only', '--no-owner', '--no-privileges', ...[...SKIP].map((t) => `--exclude-table-data=public.${t}`), '-f', dataFile], { env: C.appEnv() });

      const loadFile = path.join(work, 'load.sql');
      const out = fs.openSync(loadFile, 'w');
      const w = (s) => fs.writeSync(out, s + '\n');
      w('\\set ON_ERROR_STOP on');
      // Empty every table (the seed rows from haven_full.sql come back with the data), then switch off the rule
      // triggers while the rows go in: they check each change as it happens and would refuse rows that are already
      // final (for example a payment that is already reversed). Foreign keys and CHECKs stay on.
      w(`DO $$ DECLARE t text; BEGIN
  EXECUTE (SELECT 'TRUNCATE ' || string_agg(format('public.%I', tablename), ', ') || ' RESTART IDENTITY CASCADE' FROM pg_tables WHERE schemaname = 'public');
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', t); END LOOP;
END $$;`);
      w(`\\i '${dataFile.replace(/\\/g, '/')}'`);
      for (const f of files) {
        w(`UPDATE public.${f.table} SET file_data = decode('${f.data.toString('base64')}', 'base64') WHERE ${f.id} = ${Number(f.id)} AND sha256 = '${f.sha256}' AND file_data IS NULL;`);
      }
      w(`DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', t); END LOOP;
END $$;`);
      fs.closeSync(out);

      console.log('\nLoading into the cloud database (one transaction)...');
      const r = spawnSync(C.tool('psql'), [process.env.NEON_OWNER_URL, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-f', loadFile],
        { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      // throw, not stop(): the finally below must still delete the dump
      if (r.status !== 0) throw new Error('psql failed:\n' + String(r.stderr || r.stdout || r.error).trim().split('\n').slice(-8).join('\n') +
                                          '\nNothing in the cloud database was changed (the load is one transaction).');
    } finally {
      fs.rmSync(work, { recursive: true, force: true });       // the dump holds every record: never left behind
    }

    // 6. Check the result
    const after = await counts(cloud, tables);
    const diff = tables.filter((t) => after[t] !== lCounts[t]);
    const bad = (await cloud.query(`SELECT 'property_photos' AS t, photo_id AS id FROM public.property_photos WHERE file_data IS NOT NULL AND encode(sha256(file_data), 'hex') <> sha256
                                    UNION ALL SELECT 'contracts', contract_id FROM public.contracts WHERE file_data IS NOT NULL AND encode(sha256(file_data), 'hex') <> sha256`)).rows;
    const stored = (await cloud.query(`SELECT (SELECT count(*) FROM public.property_photos WHERE file_data IS NOT NULL) + (SELECT count(*) FROM public.contracts WHERE file_data IS NOT NULL) AS n`)).rows[0].n;
    const disabled = (await cloud.query(`SELECT count(*)::int AS n FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace s ON s.oid = c.relnamespace
                                         WHERE s.nspname = 'public' AND NOT t.tgisinternal AND t.tgenabled = 'D'`)).rows[0].n;
    console.log(`  rows: ${diff.length ? 'DIFFERENT in ' + diff.join(', ') : 'every table matches the local database'}`);
    console.log(`  files stored in the cloud: ${stored}, SHA-256 ${bad.length ? 'WRONG for ' + bad.map((b) => b.t + ' ' + b.id).join(', ') : 'all correct'}`);
    console.log(`  rule triggers switched off: ${disabled}`);
    if (diff.length || bad.length || disabled) { console.log('\nRESULT: PROBLEM (see above).'); process.exitCode = 1; return; }
    console.log('\nRESULT: copied. Next: set MFA_ENCRYPTION_KEY in Vercel to the value in .env (Production), then Redeploy.');
  } finally {
    await local.end().catch(() => {});
    await cloud.end().catch(() => {});
  }
})().catch((e) => { console.error('\nSTOPPED: ' + e.message); process.exit(1); });
