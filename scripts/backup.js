// Haven backups.  node scripts/backup.js full            weekly: whole database server + property_mgmt dump + all uploads
//                 node scripts/backup.js incremental     daily: only what changed since the previous backup of the week
// Add --dump to an incremental to also take a property_mgmt dump (the restore drill does this).
// Writes to BACKUP_DIR\scheduled\week-<date>\<time>-<type>\, one line per run in BACKUP_DIR\scheduled\backup.log.
const fs = require('fs');
const path = require('path');
const C = require('./backup-common');

const KEEP_WEEKS = 4;
const MAX_CHAIN_DAYS = 7;          // older full backup: start a new week with a full backup
const LOCK = path.join(C.BACKUP_DIR, '.lock');

function log(line) {
  fs.mkdirSync(C.BACKUP_DIR, { recursive: true });
  fs.appendFileSync(path.join(C.BACKUP_DIR, 'backup.log'), `${new Date().toISOString()} ${line}\n`);
}

function takeLock() {
  fs.mkdirSync(C.BACKUP_DIR, { recursive: true });
  if (fs.existsSync(LOCK) && Date.now() - fs.statSync(LOCK).mtimeMs < 2 * 3600 * 1000) throw new Error('another backup is running (remove scheduled\\.lock if that is not true)');
  fs.writeFileSync(LOCK, String(process.pid));
}

// Returns { week, previous } for an incremental, or null when a new full backup is needed.
function currentChain() {
  const w = C.weeks().pop();
  if (!w) return null;
  const list = C.chain(w);
  if (!list.length || list[0].type !== 'full') return null;
  if (Date.now() - Date.parse(list[0].finishedAt) > MAX_CHAIN_DAYS * 86400000) return null;
  return { week: w, previous: list[list.length - 1] };
}

function pruneOldWeeks() {
  const all = C.weeks();
  const removed = [];
  for (const w of all.slice(0, Math.max(0, all.length - KEEP_WEEKS))) {
    fs.rmSync(path.join(C.BACKUP_DIR, w), { recursive: true, force: true });   // only folders with the week marker
    removed.push(w);
  }
  return removed;
}

async function backup(requested, { dump = false } = {}) {
  const started = new Date();
  let type = requested, chainInfo = null, dir = null;
  if (type === 'incremental') {
    chainInfo = currentChain();
    if (!chainInfo) type = 'full';
  }
  const week = chainInfo ? chainInfo.week : `week-${C.stamp(started)}`;   // one folder per full backup
  const weekDir = path.join(C.BACKUP_DIR, week);
  dir = path.join(weekDir, `${C.stamp(started)}-${type}`);
  if (fs.existsSync(dir)) throw new Error(`${dir} already exists`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(weekDir, C.WEEK_MARKER), 'Made by scripts/backup.js. Deleted automatically after 4 newer weeks.\n');

  try {
    // 1. Database server (physical): compressed tar files + backup_manifest
    const cluster = path.join(dir, 'cluster');
    const args = ['-h', C.DB.host, '-p', String(C.DB.port), '-U', 'pms_backup', '-w', '-D', cluster, '-Ft', '-z', '-X', 'stream', '-c', 'fast', '-l', `haven ${type} ${C.stamp(started)}`];
    if (type === 'incremental') args.push('--incremental', path.join(chainInfo.previous.dir, 'cluster', 'backup_manifest'));
    C.run(C.tool('pg_basebackup'), args);
    C.run(C.tool('pg_verifybackup'), ['-n', cluster]);   // checksums of every file (WAL inside a tar cannot be parsed)

    // 2. property_mgmt alone (logical): weekly, or when asked
    const withDump = type === 'full' || dump;
    if (withDump) {
      const f = path.join(dir, 'property_mgmt.dump');
      C.run(C.tool('pg_dump'), ['-h', C.DB.host, '-p', String(C.DB.port), '-U', C.DB.user, '-w', '-d', C.DB.database, '-Fc', '-f', f], { env: C.appEnv() });
      C.run(C.tool('pg_restore'), ['-l', f]);              // the dump can be read
    }

    // 3. Uploaded files: all of them (full) or only new/changed ones (incremental)
    const now = C.indexFiles(C.UPLOADS);
    const before = type === 'incremental' ? chainInfo.previous.uploads : {};
    const copied = Object.keys(now).filter((rel) => !before[rel] || before[rel].sha256 !== now[rel].sha256);
    for (const rel of copied) {
      const to = path.join(dir, 'uploads', ...rel.split('/'));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(path.join(C.UPLOADS, ...rel.split('/')), to);
      if (C.sha256File(to) !== now[rel].sha256) throw new Error(`copy of uploads/${rel} does not match`);
    }

    // 4. Manifest last: a folder without manifest.json is not a backup
    const files = {};
    for (const rel of C.walk(dir)) files[rel] = C.sha256File(path.join(dir, ...rel.split('/')));
    const manifest = {
      type, week, startedAt: started.toISOString(), finishedAt: new Date().toISOString(),
      basedOn: chainInfo ? chainInfo.previous.name : null, dump: withDump,
      uploadsCopied: copied.length, uploads: now, files,
    };
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1));
    const size = C.dirSize(dir), secs = Math.round((Date.now() - started) / 1000);
    const removed = pruneOldWeeks();
    const note = requested !== type ? ' (no recent full backup, so a full one was taken)' : '';
    log(`${type} OK ${C.mb(size)} ${secs}s ${week}/${path.basename(dir)}${withDump ? ' +dump' : ''} uploads:${copied.length}${removed.length ? ' removed:' + removed.join(',') : ''}`);
    console.log(`Backup OK: ${type}${note}, ${C.mb(size)}, ${secs} s, ${copied.length} upload(s) copied${withDump ? ', property_mgmt dump included' : ''}.`);
    console.log(`Folder: ${dir}`);
    if (removed.length) console.log(`Old weeks removed (keeping ${KEEP_WEEKS}): ${removed.join(', ')}`);
    return { type, dir, week, manifest };
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });        // never leave a half-made backup
    if (!fs.readdirSync(weekDir).some((n) => n !== C.WEEK_MARKER)) fs.rmSync(weekDir, { recursive: true, force: true });
    log(`${type} FAILED ${e.message.replace(/\s+/g, ' ').slice(0, 300)}`);
    throw e;
  }
}

async function main() {
  const type = process.argv[2];
  if (!['full', 'incremental'].includes(type)) {
    console.error('Usage: node scripts/backup.js full | incremental [--dump]');
    process.exit(1);
  }
  try {
    takeLock();
    try { await backup(type, { dump: process.argv.includes('--dump') }); }
    finally { fs.rmSync(LOCK, { force: true }); }
  } catch (e) {
    console.error('BACKUP FAILED: ' + e.message);
    process.exit(1);
  }
}

if (require.main === module) main();
module.exports = { backup, takeLock, LOCK };
