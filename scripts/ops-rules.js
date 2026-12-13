// Rules shared by run-server.js and health-check.js (no I/O here, so tests/unit-ops.js can check them).

const DAY = 24 * 3600 * 1000;
const pad = (n) => String(n).padStart(2, '0');
const day = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;   // local date

// ---------- run-server.js ----------
const LOG_KEEP_DAYS = 30;
const QUICK_RUN_MS = 60 * 1000;    // a run shorter than this counts as a failed start
const GIVE_UP_AFTER = 5;           // quick failures in a row before the keeper stops trying

const appLogName = (instance, d = new Date()) => `app-${instance === 'test' ? 'test-' : ''}${day(d)}.log`;

// Wait before restart: 2, 4, 8, 16 ... seconds after quick failures, at most 60; 2 s after a run that lasted.
function restartDelay(quickFailures) {
  return Math.min(60, 2 ** Math.max(1, quickFailures)) * 1000;
}
const shouldGiveUp = (quickFailures) => quickFailures >= GIVE_UP_AFTER;

// Names of app and monitor logs older than the keep period (only our own file names are ever returned).
function expiredLogs(names, now = new Date(), keepDays = LOG_KEEP_DAYS) {
  const cutoff = new Date(now.getTime() - keepDays * DAY);
  const limit = day(cutoff);
  return names.filter((n) => {
    const m = n.match(/^app-(?:test-)?(\d{4}-\d{2}-\d{2})\.log$/);
    return m && m[1] < limit;
  });
}
function expiredMonitorLogs(names, now = new Date(), keepMonths = 12) {
  const c = new Date(now.getFullYear(), now.getMonth() - keepMonths, 1);
  const limit = `${c.getFullYear()}-${pad(c.getMonth() + 1)}`;
  return names.filter((n) => { const m = n.match(/^monitor-(\d{4}-\d{2})\.log$/); return m && m[1] < limit; });
}

// ---------- health-check.js ----------
const LIMITS = {
  backupWarnHours: 26,        // daily backup at 20:00, so a little over a day
  backupFailHours: 50,        // two runs missed
  certWarnDays: 30,
  diskWarnGB: { C: 10, G: 2 },
  diskFailGB: { C: 5, G: 1 },
};

// Newest OK and newest line of backup.log ("<ISO time> <type> OK|FAILED ...").
function parseBackupLog(text) {
  let lastOk = null, last = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^(\S+) (full|incremental) (OK|FAILED)\b(.*)$/);
    if (!m || Number.isNaN(Date.parse(m[1]))) continue;
    const entry = { at: new Date(m[1]), type: m[2], ok: m[3] === 'OK', rest: m[4].trim() };
    last = entry;
    if (entry.ok) lastOk = entry;
  }
  return { lastOk, last };
}

function gradeBackup(parsed, now = new Date()) {
  if (!parsed.lastOk) return { level: 'FAIL', value: 'no successful backup in backup.log' };
  const hours = (now - parsed.lastOk.at) / 3600000;
  const value = `last OK ${hours.toFixed(1)} h ago (${parsed.lastOk.type})`;
  if (hours > LIMITS.backupFailHours) return { level: 'FAIL', value };
  if (hours > LIMITS.backupWarnHours) return { level: 'WARN', value };
  if (parsed.last && !parsed.last.ok) return { level: 'WARN', value: value + '; the latest run FAILED' };
  return { level: 'OK', value };
}

function gradeDisk(letter, freeBytes, totalBytes) {
  const gb = freeBytes / 1024 ** 3;
  const value = `${gb.toFixed(1)} GB free of ${(totalBytes / 1024 ** 3).toFixed(0)} GB`;
  if (gb < (LIMITS.diskFailGB[letter] ?? 1)) return { level: 'FAIL', value };
  if (gb < (LIMITS.diskWarnGB[letter] ?? 2)) return { level: 'WARN', value };
  return { level: 'OK', value };
}

function gradeCert(validTo, now = new Date()) {
  const days = Math.floor((Date.parse(validTo) - now) / DAY);
  if (Number.isNaN(days)) return { level: 'FAIL', value: 'certificate date unreadable' };
  if (days < 0) return { level: 'FAIL', value: `expired ${-days} day(s) ago` };
  if (days < LIMITS.certWarnDays) return { level: 'WARN', value: `expires in ${days} day(s)` };
  return { level: 'OK', value: `valid for ${days} more days` };
}

// Counts error lines and restarts in app log text written by run-server.js.
function scanAppLog(text) {
  let errors = 0, restarts = 0, gaveUp = false;
  for (const line of String(text || '').split(/\r?\n/)) {
    if (/ \[err\] /.test(line)) errors++;
    if (/ \[keeper\] .*restarting/.test(line)) restarts++;
    if (/ \[keeper\] .*gave up/.test(line)) gaveUp = true;
  }
  return { errors, restarts, gaveUp };
}
function gradeAppLog({ errors, restarts, gaveUp }) {
  const value = `${errors} error line(s), ${restarts} restart(s) today`;
  if (gaveUp) return { level: 'FAIL', value: value + '; the keeper gave up' };
  return { level: errors || restarts ? 'WARN' : 'OK', value };
}

const RANK = { OK: 0, WARN: 1, FAIL: 2 };
const overall = (checks) => checks.reduce((w, c) => (RANK[c.level] > RANK[w] ? c.level : w), 'OK');

// One line for monitor.log, e.g. "2026-12-14T09:00:00.000Z WARN app=OK db=OK backup=WARN(...)"
function monitorLine(checks, now = new Date()) {
  const parts = checks.map((c) => `${c.key}=${c.level}${c.level === 'OK' ? '' : `(${c.value})`}`);
  return `${now.toISOString()} ${overall(checks)} ${parts.join(' ')}`;
}

module.exports = {
  LOG_KEEP_DAYS, QUICK_RUN_MS, GIVE_UP_AFTER, LIMITS, day, appLogName, restartDelay, shouldGiveUp, expiredLogs, expiredMonitorLogs,
  parseBackupLog, gradeBackup, gradeDisk, gradeCert, scanAppLog, gradeAppLog, overall, monitorLine,
};
