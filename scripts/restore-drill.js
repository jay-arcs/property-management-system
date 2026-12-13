// Restore drill: Backup -> Simulated failure -> Restore -> Verify, written up in docs/testing/restore-drill-<time>.md.
//   node scripts/restore-drill.js        (stop npm start first; needs a full backup from scripts/backup.js)
// It never touches the running database server, property_mgmt, property_mgmt_test or uploads/.
// Everything it restores goes to C:\PMS-Drill and a second server on port 5433 (localhost only), deleted at the end.
const fs = require('fs');
const net = require('net');
const path = require('path');
const C = require('./backup-common');
const { backup, takeLock, LOCK } = require('./backup');

const DRILL = 'C:\\PMS-Drill';
const DRILL_MARKER = path.join(DRILL, '.haven-drill');
const PORT = 5433;
const DATA = path.join(DRILL, 'data');
const drillConn = (database = 'property_mgmt') => ({ host: 'localhost', port: PORT, user: 'postgres', database });

const steps = [];
const t0 = Date.now();
const since = (t) => ((Date.now() - t) / 1000).toFixed(1) + ' s';
function step(title, detail, ok = true) {
  steps.push({ at: new Date().toISOString().slice(11, 19), title, detail, ok });
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${title}: ${detail}`);
}
const portOpen = (port) => new Promise((resolve) => {
  const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); resolve(true); });
  s.on('error', () => resolve(false));
  s.setTimeout(1500, () => { s.destroy(); resolve(false); });
});
// pg_ctl runs with no pipes: the server it starts would otherwise keep them open and the drill would wait forever.
function pgCtl(...args) {
  const r = require('child_process').spawnSync(C.tool('pg_ctl'), args, { stdio: 'ignore', windowsHide: true });
  if (r.status !== 0) {
    const logFile = path.join(DRILL, 'drill-server.log');
    const tail = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').slice(-5).join(' / ') : 'no server log';
    throw new Error(`pg_ctl ${args[0]} failed (exit ${r.status}): ${tail}`);
  }
}
const tar = (archive, into) => { fs.mkdirSync(into, { recursive: true }); C.run(C.TAR, ['-xzf', archive, '-C', into]); };

async function drillSql(sql, database = 'postgres') {
  const { Client } = require('pg');
  const c = new Client(drillConn(database));
  await c.connect();
  try {
    // Safety: only ever act on the drill server
    const dd = (await c.query('SHOW data_directory')).rows[0].data_directory;
    if (path.resolve(dd).toLowerCase() !== path.resolve(DATA).toLowerCase()) throw new Error(`port ${PORT} is not the drill server (${dd})`);
    return await c.query(sql);
  } finally { await c.end(); }
}

function stopDrillServer() {
  if (fs.existsSync(path.join(DATA, 'postmaster.pid'))) { try { pgCtl('stop', '-D', DATA, '-m', 'fast', '-w', '-t', '60'); } catch { /* reported by caller */ } }
}
function removeDrill() {
  stopDrillServer();
  if (fs.existsSync(DRILL)) fs.rmSync(DRILL, { recursive: true, force: true });
}

function writeReport(result) {
  const when = new Date();
  const file = path.join(C.ROOT, 'docs', 'testing', `restore-drill-${C.stamp(when)}.md`);
  const lines = [
    `# Restore drill ${when.toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    '',
    `**Result:** ${result.ok ? 'PASSED' : 'FAILED'}${result.error ? ` (${result.error})` : ''}`,
    '',
    'Made by `scripts/restore-drill.js`. The drill restores onto a separate, empty folder (`C:\\PMS-Drill`) and a second PostgreSQL server on port 5433 (localhost only), as on a replacement server. The live server, `property_mgmt`, `property_mgmt_test` and `uploads/` are only read.',
    '',
    '| Time (UTC) | Step | Result |',
    '|---|---|---|',
    ...steps.map((s) => `| ${s.at} | ${s.ok ? '' : '**FAILED** '}${s.title} | ${s.detail.replace(/\|/g, '/')} |`),
    '',
  ];
  if (result.measures) {
    lines.push('## Measured', '',
      `- Backup chain used: ${result.measures.chain}`,
      `- RPO in this drill: ${result.measures.rpo} (age of the newest backup when the failure was simulated). Scheduled RPO: up to 24 hours (daily backups).`,
      `- RTO, whole database server lost: ${result.measures.rto1 || 'n/a'} (empty folder to verified server)`,
      `- RTO, property_mgmt deleted: ${result.measures.rto2 || 'n/a'} (dropped database to verified restore from the dump)`, '');
  }
  if (result.notationLines) {
    lines.push('## Note on the dump restore', '', `${result.notationLines} CHECK constraint and index definitions read back in a different notation after \`pg_restore\` (PostgreSQL re-parses \`IN (...)\` lists and puts the type casts elsewhere, for example \`(ARRAY['A'::character varying])::text[]\` becomes \`ARRAY[('A'::character varying)::text]\`). Names, columns and allowed values are the same, so the rules are the same. The whole-server restore keeps the exact notation and matched exactly.`, '');
  }
  if (result.diffs) {
    lines.push('## Differences (first = live database, second = restored)', '', ...result.diffs.slice(0, 40).map((d) => '- `' + d.replace(/`/g, "'") + '`'), '');
  }
  if (result.live) {
    lines.push('## Fingerprint of the live property_mgmt', '', `Structure checksum: \`${result.live.structure}\``, '', '| Table | Rows | Content checksum |', '|---|---|---|',
      ...Object.entries(result.live.tables).map(([t, v]) => `| ${t} | ${v.rows} | \`${v.sha.slice(0, 12)}\` |`), '');
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.join('\n'));
  return file;
}

async function main() {
  const result = { ok: false };
  let locked = false;
  try {
    // ---------- Checks before starting ----------
    if (await portOpen(Number(C.ENV.PORT || 3000))) throw new Error(`the Haven server is running on port ${C.ENV.PORT || 3000}. Stop npm start first, so the data does not change during the drill`);
    if (await portOpen(PORT)) throw new Error(`port ${PORT} is already in use`);
    if (fs.existsSync(DRILL)) {
      if (!fs.existsSync(DRILL_MARKER)) throw new Error(`${DRILL} exists and was not made by this drill; move it away first`);
      removeDrill();                                    // left over from an interrupted drill
    }
    takeLock(); locked = true;

    // ---------- 1. Backup ----------
    console.log('1. Backup');
    let t = Date.now();
    const b = await backup('incremental', { dump: true });
    const live = await C.fingerprint(C.DB);
    const liveUploads = C.indexFiles(C.UPLOADS);
    result.live = live;
    const rows = Object.values(live.tables).reduce((s, v) => s + v.rows, 0);
    step('Backup', `${b.type} backup ${b.week}/${path.basename(b.dir)} with a property_mgmt dump, ${since(t)}; live property_mgmt: ${Object.keys(live.tables).length} tables, ${rows} rows; ${Object.keys(liveUploads).length} uploaded files`);
    const failureAt = Date.now();
    const backupAge = ((failureAt - Date.parse(b.manifest.finishedAt)) / 60000).toFixed(1) + ' min';

    // ---------- 2. Simulated failure: the database server's disk is lost ----------
    console.log('2. Simulated failure: server lost');
    fs.mkdirSync(DRILL, { recursive: true });
    fs.writeFileSync(DRILL_MARKER, 'Made by scripts/restore-drill.js; deleted at the end of the drill.\n');
    step('Simulated failure 1', `the database server and its files are lost; the replacement starts from an empty folder (${DRILL})`);

    // ---------- 3. Restore the whole server from the backup chain ----------
    console.log('3. Restore server');
    t = Date.now();
    const list = C.chain(b.week);
    const plain = [];
    for (const [i, bk] of list.entries()) {
      for (const [rel, sha] of Object.entries(bk.files)) {
        if (C.sha256File(path.join(bk.dir, ...rel.split('/'))) !== sha) throw new Error(`backup file changed or damaged: ${bk.name}/${rel}`);
      }
      const into = path.join(DRILL, 'extract', String(i).padStart(2, '0'));
      tar(path.join(bk.dir, 'cluster', 'base.tar.gz'), into);
      fs.copyFileSync(path.join(bk.dir, 'cluster', 'backup_manifest'), path.join(into, 'backup_manifest'));
      tar(path.join(bk.dir, 'cluster', 'pg_wal.tar.gz'), path.join(into, 'pg_wal'));
      plain.push(into);
    }
    if (plain.length === 1) fs.renameSync(plain[0], DATA);
    else {
      C.run(C.tool('pg_combinebackup'), [...plain, '-o', DATA]);
      tar(path.join(list[list.length - 1].dir, 'cluster', 'pg_wal.tar.gz'), path.join(DATA, 'pg_wal'));   // WAL of the newest backup
    }
    fs.rmSync(path.join(DRILL, 'extract'), { recursive: true, force: true });
    // Drill server only: local connections without a password, so the drill can check and drop/restore databases
    fs.writeFileSync(path.join(DATA, 'pg_hba.conf'), 'host all all 127.0.0.1/32 trust\nhost all all ::1/128 trust\n');
    pgCtl('start', '-D', DATA, '-l', path.join(DRILL, 'drill-server.log'), '-w', '-t', '300', '-o', `-p ${PORT} -c listen_addresses=localhost -c logging_collector=off -c summarize_wal=off`);
    // Uploaded files: the full copy, then each incremental in order
    const upl = path.join(DRILL, 'uploads');
    for (const bk of list) {
      for (const rel of C.walk(path.join(bk.dir, 'uploads'))) {
        const to = path.join(upl, ...rel.split('/'));
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(path.join(bk.dir, 'uploads', ...rel.split('/')), to);
      }
    }
    step('Restore 1', `${list.length} backup(s) checked against their checksums, combined (${list.map((x) => x.type).join(' + ')}) and started on port ${PORT}; uploads restored`);

    // ---------- 4. Verify ----------
    console.log('4. Verify server');
    await drillSql('SELECT 1', 'property_mgmt');
    const fp1 = await C.fingerprint(drillConn());
    const d1 = C.compare(live, fp1);
    if (fp1.marker !== live.marker) d1.push(`database comment ${fp1.marker} vs ${live.marker}`);
    const gotUploads = C.indexFiles(upl);
    const badUploads = Object.keys(liveUploads).filter((k) => !gotUploads[k] || gotUploads[k].sha256 !== liveUploads[k].sha256);
    if (d1.length) result.diffs = d1;
    if (d1.length || badUploads.length) throw new Error(`restored server differs: ${[...d1, ...badUploads.map((f) => 'upload ' + f)].slice(0, 5).join('; ')}`);
    const rto1 = since(t);
    step('Verify 1', `property_mgmt identical to the live database (structure, ${Object.keys(fp1.tables).length} tables, every row); ${Object.keys(gotUploads).length} uploads identical; time to recover ${rto1}`);

    // ---------- 5. Simulated failure 2: property_mgmt deleted (on the drill server only) ----------
    console.log('5. Simulated failure: database deleted');
    await drillSql('DROP DATABASE property_mgmt WITH (FORCE)');
    const gone = (await drillSql("SELECT count(*)::int AS n FROM pg_database WHERE datname = 'property_mgmt'")).rows[0].n === 0;
    if (!gone) throw new Error('property_mgmt was not dropped on the drill server');
    step('Simulated failure 2', `property_mgmt deleted (DROP DATABASE on the drill server, port ${PORT})`);

    // ---------- 6. Restore from the logical dump ----------
    console.log('6. Restore database');
    t = Date.now();
    await drillSql('CREATE DATABASE property_mgmt');
    C.run(C.tool('pg_restore'), ['-h', 'localhost', '-p', String(PORT), '-U', 'postgres', '-w', '-d', 'property_mgmt', '--exit-on-error', path.join(b.dir, 'property_mgmt.dump')]);
    step('Restore 2', `property_mgmt recreated and restored from ${path.basename(b.dir)}/property_mgmt.dump with pg_restore`);

    // ---------- 7. Verify ----------
    console.log('7. Verify database');
    const fp2 = await C.fingerprint(drillConn());
    const d2 = C.compare(live, fp2, { loose: true });
    const notationLines = C.notationOnly(live, fp2);
    if (d2.length) { result.diffs = d2; throw new Error(`restored database differs in ${d2.length} place(s); see the list in the report`); }
    const rto2 = since(t);
    step('Verify 2', `property_mgmt identical to the live database again: every table and row, every constraint, index, trigger and function${notationLines ? ` (${notationLines} CHECK/index definitions are written in a different but equivalent notation after a dump restore, see below)` : ''}; time to recover ${rto2}`);
    result.notationLines = notationLines;
    result.measures = { chain: `${b.week}: ${list.map((x) => x.name).join(', ')}`, rpo: backupAge, rto1, rto2 };
    result.ok = true;
  } catch (e) {
    result.error = e.message.replace(/\s+/g, ' ').slice(0, 400);
    step('Stopped', result.error, false);
  } finally {
    try { removeDrill(); step('Clean-up', `drill server stopped, ${DRILL} deleted; total ${since(t0)}`, !fs.existsSync(DRILL)); }
    catch (e) { step('Clean-up', `could not remove ${DRILL}: ${e.message}`, false); }
    if (locked) fs.rmSync(LOCK, { force: true });
  }
  const file = writeReport(result);
  console.log(`\nRestore drill ${result.ok ? 'PASSED' : 'FAILED'}. Report: ${path.relative(C.ROOT, file)}`);
  process.exit(result.ok ? 0 : 1);
}

main();
