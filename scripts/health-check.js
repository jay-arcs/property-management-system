// Checks that Haven is healthy and adds one line to logs\monitor-YYYY-MM.log. Read-only: it changes nothing.
//   node scripts/health-check.js            one line (for the hourly scheduled task); exit code 1 if anything FAILs
//   node scripts/health-check.js --report   a table to read (for the administrator)
// Checks: web server /api/health, database, PostgreSQL service, free disk space, last backup, HTTPS certificate, app log.
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const C = require('./backup-common');           // reads .env (main instance) without printing it
const R = require('./ops-rules');

const LOGS = path.join(C.ROOT, 'logs');
const PG_SERVICE = C.ENV.PG_SERVICE || 'postgresql-x64-18';
const report = process.argv.includes('--report');

function webHealth() {
  const port = Number(C.ENV.PORT || 3000);
  const tls = Boolean(C.ENV.HTTPS_CERT);
  const caFile = path.join(C.ROOT, 'certs', 'haven-local-ca.pem');
  const opts = { host: 'localhost', port, path: '/api/health', timeout: 5000 };
  if (tls && fs.existsSync(caFile)) opts.ca = fs.readFileSync(caFile);
  return new Promise((resolve) => {
    const req = (tls ? https : http).get(opts, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        let j = {};
        try { j = JSON.parse(body); } catch { /* not JSON */ }
        if (res.statusCode === 200 && j.status === 'ok') resolve({ level: 'OK', value: `${tls ? 'https' : 'http'}://localhost:${port} answers (${j.instance} instance)` });
        else resolve({ level: 'FAIL', value: `HTTP ${res.statusCode}, database ${j.db || 'unknown'}` });
      });
    });
    req.on('timeout', () => req.destroy(new Error('no answer within 5 s')));
    req.on('error', (e) => resolve({ level: 'FAIL', value: `not reachable on port ${port} (${e.code || e.message})` }));
  });
}

async function database() {
  const { Client } = require('pg');
  const c = new Client({ ...C.DB, connectionTimeoutMillis: 5000 });
  try {
    await c.connect();
    const r = await c.query("SELECT current_database() AS db, pg_size_pretty(pg_database_size(current_database())) AS size, (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database())::int AS conns");
    return { level: 'OK', value: `${r.rows[0].db}: ${r.rows[0].size}, ${r.rows[0].conns} connection(s)` };
  } catch (e) {
    return { level: 'FAIL', value: `cannot connect (${e.code || e.message})` };
  } finally { await c.end().catch(() => {}); }
}

function pgService() {
  try {
    const out = execFileSync('sc.exe', ['query', PG_SERVICE], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
    const state = (out.match(/STATE\s*:\s*\d+\s+(\w+)/) || [])[1] || 'UNKNOWN';
    return { level: state === 'RUNNING' ? 'OK' : 'FAIL', value: `${PG_SERVICE} is ${state.toLowerCase()}` };
  } catch {
    return { level: 'FAIL', value: `service ${PG_SERVICE} not found` };
  }
}

function disk(letter, dir) {
  try {
    const s = fs.statfsSync(dir);
    return R.gradeDisk(letter, s.bavail * s.bsize, s.blocks * s.bsize);
  } catch (e) {
    return { level: 'FAIL', value: `${letter}: not readable (${e.code || e.message})` };
  }
}

function backup() {
  const f = path.join(C.BACKUP_DIR, 'backup.log');
  if (!fs.existsSync(f)) return { level: 'FAIL', value: `${f} not found` };
  return R.gradeBackup(R.parseBackupLog(fs.readFileSync(f, 'utf8')));
}

function certificate() {
  if (!C.ENV.HTTPS_CERT) return { level: 'WARN', value: 'HTTPS is not configured' };
  try {
    const x = new crypto.X509Certificate(fs.readFileSync(path.resolve(C.ROOT, C.ENV.HTTPS_CERT)));
    return R.gradeCert(x.validTo);
  } catch (e) {
    return { level: 'FAIL', value: `certificate not readable (${e.code || e.message})` };
  }
}

function appLog() {
  const f = path.join(LOGS, R.appLogName('main'));
  if (!fs.existsSync(f)) return { level: 'WARN', value: `no log for today (${path.basename(f)}): is the server started with run-server.js?` };
  return R.gradeAppLog(R.scanAppLog(fs.readFileSync(f, 'utf8')));
}

(async () => {
  const checks = [
    { key: 'web', name: 'Web server', ...(await webHealth()) },
    { key: 'db', name: 'Database', ...(await database()) },
    { key: 'pg', name: 'PostgreSQL service', ...pgService() },
    { key: 'diskC', name: 'Disk C: (system, database)', ...disk('C', 'C:\\') },
    { key: 'diskG', name: 'Disk G: (backups)', ...disk('G', path.parse(C.BACKUP_DIR).root) },
    { key: 'backup', name: 'Last backup', ...backup() },
    { key: 'cert', name: 'HTTPS certificate', ...certificate() },
    { key: 'applog', name: 'App log today', ...appLog() },
  ];
  const now = new Date();
  const line = R.monitorLine(checks, now);

  fs.mkdirSync(LOGS, { recursive: true });
  const month = R.day(now).slice(0, 7);
  fs.appendFileSync(path.join(LOGS, `monitor-${month}.log`), line + '\n');
  for (const old of R.expiredMonitorLogs(fs.readdirSync(LOGS), now)) fs.rmSync(path.join(LOGS, old), { force: true });

  if (report) {
    const w = Math.max(...checks.map((c) => c.name.length));
    console.log(`Haven health check, ${now.toLocaleString()}\n`);
    for (const c of checks) console.log(`${c.level.padEnd(5)} ${c.name.padEnd(w)}  ${c.value}`);
    console.log(`\nOverall: ${R.overall(checks)}   (written to logs\\monitor-${month}.log)`);
  } else {
    console.log(line);
  }
  process.exit(R.overall(checks) === 'FAIL' ? 1 : 0);
})().catch((e) => { console.error('Health check could not run:', e.message); process.exit(2); });
