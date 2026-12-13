// Keeps the Haven web server running and writes what it prints to logs\app-YYYY-MM-DD.log.
//   node scripts/run-server.js                   main instance (.env)
//   node scripts/run-server.js --instance=test   test instance (.env.test), logs\app-test-YYYY-MM-DD.log
// Restarts the server if it stops unexpectedly; after 5 failed starts in a row it gives up (see logs).
// Stop it with Ctrl+C, or with: schtasks /end /tn "Haven web server" (the server stops with it).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const R = require('./ops-rules');

const ROOT = path.resolve(__dirname, '..');
const LOGS = path.join(ROOT, 'logs');
const args = process.argv.slice(2);
const instance = args.includes('--instance=test') ? 'test' : 'main';

fs.mkdirSync(LOGS, { recursive: true });
process.title = `Haven web server (${instance}) - do not close; stop with schtasks /end or Ctrl+C`;

// One line per event: "<ISO time> [out|err|keeper] text". The file name follows the local date.
function write(tag, text) {
  const line = `${new Date().toISOString()} [${tag}] ${text}\n`;
  fs.appendFileSync(path.join(LOGS, R.appLogName(instance)), line);
  (tag === 'err' ? process.stderr : process.stdout).write(line);
}
const keeper = (text) => write('keeper', text);

function removeOldLogs() {
  for (const name of R.expiredLogs(fs.readdirSync(LOGS))) {
    fs.rmSync(path.join(LOGS, name), { force: true });
    keeper(`removed old log ${name} (kept ${R.LOG_KEEP_DAYS} days)`);
  }
}

// Splits a stream into whole lines, so each log line gets its own time and tag.
function lines(stream, tag) {
  let rest = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    const parts = (rest + chunk).split(/\r?\n/);
    rest = parts.pop();
    for (const p of parts) if (p.trim()) write(tag, p);
  });
  stream.on('end', () => { if (rest.trim()) write(tag, rest); rest = ''; });
}

let child = null, stopping = false, quickFailures = 0, timer = null;

function start() {
  removeOldLogs();
  const startedAt = Date.now();
  child = spawn(process.execPath, ['-r', path.join(__dirname, 'exit-with-parent.js'), path.join(ROOT, 'backend', 'server.js'), ...args], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
  });
  keeper(`started the ${instance} web server (process ${child.pid})`);
  lines(child.stdout, 'out');
  lines(child.stderr, 'err');
  child.on('exit', (code, signal) => {
    child = null;
    const ran = Date.now() - startedAt;
    const how = signal ? `signal ${signal}` : `exit code ${code > 0x7fffffff ? code - 0x100000000 : code}`;   // Windows codes as signed numbers
    if (stopping) { keeper(`web server stopped (${how})`); return process.exit(0); }
    quickFailures = ran < R.QUICK_RUN_MS ? quickFailures + 1 : 0;
    if (R.shouldGiveUp(quickFailures)) {
      keeper(`web server stopped (${how}) ${quickFailures} times in a row within a minute of starting; gave up. Read the [err] lines above, fix the cause, then start the task again.`);
      return process.exit(1);
    }
    const wait = R.restartDelay(quickFailures);
    keeper(`web server stopped unexpectedly (${how}) after ${Math.round(ran / 1000)} s; restarting in ${wait / 1000} s`);
    timer = setTimeout(start, wait);
  });
}

function stop(why) {
  if (stopping) return;
  stopping = true;
  keeper(`stop requested (${why})`);
  clearTimeout(timer);
  if (!child) process.exit(0);
  child.kill();
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', () => stop('Ctrl+C'));
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGBREAK', () => stop('Ctrl+Break'));
process.on('SIGHUP', () => stop('the window was closed'));   // Windows gives a few seconds to log this

keeper(`keeper started (process ${process.pid}); logs in ${path.relative(ROOT, LOGS)}\\`);
start();
// Daily clean-up while running for weeks.
setInterval(removeOldLogs, 6 * 3600 * 1000).unref();
