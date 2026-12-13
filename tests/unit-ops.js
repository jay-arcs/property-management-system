// Unit checks for scripts/ops-rules.js (keeper restarts, log clean-up, health thresholds). No server or password needed.
const R = require('../scripts/ops-rules');

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name); }
}
const at = (s) => new Date(s);

console.log('Keeper');
check('log name main', R.appLogName('main', new Date(2026, 11, 14)) === 'app-2026-12-14.log');
check('log name test', R.appLogName('test', new Date(2026, 0, 5)) === 'app-test-2026-01-05.log');
check('delay after a run that lasted is 2 s', R.restartDelay(0) === 2000);
check('delay doubles after quick failures', R.restartDelay(2) === 4000 && R.restartDelay(3) === 8000);
check('delay is at most 60 s', R.restartDelay(10) === 60000);
check('keeps trying after 4 quick failures', !R.shouldGiveUp(4));
check('gives up after 5 quick failures', R.shouldGiveUp(5));

console.log('Log clean-up');
const names = ['app-2026-11-13.log', 'app-2026-11-14.log', 'app-test-2026-10-01.log', 'app-2026-12-14.log', 'monitor-2026-12.log', 'notes.txt', 'app-2026-01-01.txt'];
const old = R.expiredLogs(names, new Date(2026, 11, 14));
check('removes app logs older than 30 days', old.includes('app-2026-11-13.log') && old.includes('app-test-2026-10-01.log'));
check('keeps the last 30 days', !old.includes('app-2026-11-14.log') && !old.includes('app-2026-12-14.log'));
check('never touches other files', !old.includes('notes.txt') && !old.includes('app-2026-01-01.txt') && !old.includes('monitor-2026-12.log'));
const oldMon = R.expiredMonitorLogs(['monitor-2025-11.log', 'monitor-2025-12.log', 'monitor-2026-12.log', 'app-2020-01-01.log'], new Date(2026, 11, 14));
check('monitor logs kept 12 months', oldMon.length === 1 && oldMon[0] === 'monitor-2025-11.log');

console.log('Backup log');
const log = [
  '2026-12-13T12:00:00.000Z full OK 13.3 MB 4s week-a/x-full uploads:3',
  'garbage line',
  '2026-12-14T12:00:00.000Z incremental OK 0.5 MB 1s week-a/y-incremental uploads:0',
].join('\n');
const p = R.parseBackupLog(log);
check('finds newest OK', p.lastOk && p.lastOk.type === 'incremental' && p.lastOk.at.toISOString() === '2026-12-14T12:00:00.000Z');
check('OK when 3 h old', R.gradeBackup(p, at('2026-12-14T15:00:00Z')).level === 'OK');
check('WARN when 30 h old', R.gradeBackup(p, at('2026-12-15T18:00:00Z')).level === 'WARN');
check('FAIL when 3 days old', R.gradeBackup(p, at('2026-12-17T12:00:00Z')).level === 'FAIL');
const failedLast = R.parseBackupLog(log + '\n2026-12-14T13:00:00.000Z incremental FAILED pg_basebackup failed: x');
check('WARN when the latest run failed', R.gradeBackup(failedLast, at('2026-12-14T14:00:00Z')).level === 'WARN');
check('FAIL when no backup at all', R.gradeBackup(R.parseBackupLog(''), new Date()).level === 'FAIL');

console.log('Disk, certificate, app log');
const GB = 1024 ** 3;
check('disk C OK at 127 GB', R.gradeDisk('C', 127 * GB, 238 * GB).level === 'OK');
check('disk C WARN at 8 GB', R.gradeDisk('C', 8 * GB, 238 * GB).level === 'WARN');
check('disk C FAIL at 3 GB', R.gradeDisk('C', 3 * GB, 238 * GB).level === 'FAIL');
check('disk G WARN at 1.5 GB', R.gradeDisk('G', 1.5 * GB, 15 * GB).level === 'WARN');
const now = at('2026-12-14T00:00:00Z');
check('cert OK with a year left', R.gradeCert('Dec 14 00:00:00 2027 GMT', now).level === 'OK');
check('cert WARN with 10 days left', R.gradeCert('Dec 24 00:00:00 2026 GMT', now).level === 'WARN');
check('cert FAIL when expired', R.gradeCert('Dec 1 00:00:00 2026 GMT', now).level === 'FAIL');
const app = R.scanAppLog([
  '2026-12-14T01:00:00.000Z [keeper] started the main web server (process 1)',
  '2026-12-14T01:00:01.000Z [out] PMS running',
  '2026-12-14T02:00:00.000Z [err] Health check DB error: x',
  '2026-12-14T02:00:01.000Z [keeper] web server stopped unexpectedly (exit code 1) after 3600 s; restarting in 2 s',
].join('\n'));
check('counts error lines and restarts', app.errors === 1 && app.restarts === 1 && !app.gaveUp);
check('app log WARN with a restart', R.gradeAppLog(app).level === 'WARN');
check('app log OK when clean', R.gradeAppLog(R.scanAppLog('2026-12-14T01:00:01.000Z [out] PMS running')).level === 'OK');
check('app log FAIL when the keeper gave up', R.gradeAppLog(R.scanAppLog('t [keeper] web server stopped ... gave up. Read')).level === 'FAIL');

console.log('Summary line');
const checks = [{ key: 'web', level: 'OK', value: 'x' }, { key: 'backup', level: 'WARN', value: 'last OK 30.0 h ago' }];
check('overall is the worst level', R.overall(checks) === 'WARN' && R.overall([...checks, { level: 'FAIL' }]) === 'FAIL');
check('line shows details only for problems', R.monitorLine(checks, now) === '2026-12-14T00:00:00.000Z WARN web=OK backup=WARN(last OK 30.0 h ago)');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
