// Diagrams for docs/3-sysadmin/SYSADMIN.md:  node docs/tools/diagrams-sys.js
const fs = require('fs');
const path = require('path');
const S = require('./svg');

const { COLOR } = S;
const OUT = path.join(__dirname, '..', '3-sysadmin', 'diagrams');

// ---------- 1. System architecture ----------
function architecture() {
  const W = 1000;
  let s = S.text(30, 36, 'Haven system architecture', { size: 22, bold: true });
  s += S.text(30, 58, 'Who uses the system, what runs on the server PC, and where data, logs and backups go.', { size: 14, cls: 'm' });

  // Users
  const users = [
    ['users', 'Staff (5 roles)', ['Owner, Manager, Leasing Officer,', 'Accountant, Maintenance Staff']],
    ['user', 'Tenants and applicants', ['own lease, bills and requests;', 'public registration form']],
    ['shield', 'Administrator', ['accounts, roles, settings,', 'audit log, MFA resets']],
  ];
  users.forEach(([ic, t, sub], i) => { s += S.card(30 + i * 320, 76, 300, 84, { title: t, sub, ic, size: 14 }); });
  users.forEach((u, i) => {
    const x = 180 + i * 320;
    s += S.arrow([[x, 160], [x, 212]], i === 1 ? { label: 'web browser, HTTPS (TLS), port 3000', at: [x, 186] } : {});
  });

  // Server PC frame
  s += S.rect(20, 214, 960, 498, { fill: COLOR.bg, stroke: COLOR.navy2, dash: '6 4', sw: 1.6 });
  s += S.icon('server', 32, 222, 28, COLOR.navy) + S.text(68, 242, 'Haven server PC   ·   Windows 10 Pro 64-bit   ·   firewall on, no inbound rules', { size: 15.5, bold: true });

  // Web application
  s += S.band(40, 262, 600, 150, 'Haven web server   ·   Node.js 24 + Express 5   ·   port 3000, HTTPS', { head: COLOR.navy2, fill: COLOR.white });
  s += S.card(55, 296, 280, 104, { title: 'Frontend', sub: ['HTML, CSS, vanilla JavaScript', 'one set of pages, menus', 'shown per role'], size: 14 });
  s += S.card(345, 296, 280, 104, { title: 'API  /api/...', sub: ['sessions, CSRF, rate limits,', 'role checks (RBAC), audit log,', 'input validation'], size: 14 });
  s += S.card(660, 262, 300, 150, { title: 'Keeper (run-server.js)', ic: 'gear', sub: ['started by Task Scheduler at', 'log on; restarts the server', 'after a crash; writes', 'logs\\app-YYYY-MM-DD.log'], size: 14 });
  s += S.arrow([[660, 337], [642, 337]], { label: 'starts', at: [651, 322] });

  // Data, files, logs
  s += S.card(40, 452, 290, 120, { title: 'PostgreSQL 18 service', ic: 'db', sub: ['localhost:5432 only', 'property_mgmt (main data)', 'property_mgmt_test (tests)', 'login pms_app (SCRAM)'], size: 14 });
  s += S.card(350, 452, 290, 120, { title: 'File storage', ic: 'folder', sub: ['uploads\\ (property photos,', 'signed contracts)', 'SHA-256 checked on', 'every download'], size: 14 });
  s += S.card(660, 452, 300, 120, { title: 'Logs', ic: 'log', sub: ['logs\\app-*.log, monitor-*.log', 'PostgreSQL log (data\\log)', 'audit_logs table', 'backup.log (on G:)'], size: 14 });
  s += S.arrow([[185, 412], [185, 450]], { label: 'SQL, parameterised', at: [185, 432] });
  s += S.arrow([[495, 412], [495, 450]], { label: 'read / write files', at: [495, 432] });
  s += S.arrow([[810, 412], [810, 450]], { label: 'log lines', at: [810, 432] });

  // Scheduled jobs
  s += S.band(40, 592, 920, 104, 'Task Scheduler (runs as the Admin account, at Limited rights)', { head: COLOR.teal2, fill: COLOR.white });
  const jobs = [['Haven web server', 'at log on, always running'], ['Haven health check', 'every hour'], ['Daily incremental backup', 'Monday to Saturday, 20:00'], ['Weekly full backup', 'Sunday, 20:00']];
  jobs.forEach(([t, w], i) => { s += S.card(54 + i * 226, 626, 216, 58, { title: t, sub: [w], size: 13.5 }); });

  // Outside the PC
  s += S.card(40, 740, 450, 92, { title: 'Backup storage: G:\\My Drive\\PMS-Backups', ic: 'cloud', sub: ['weekly full + daily incremental, 4 weeks kept;', 'Google Drive copies every file off this PC'], fill: COLOR.tealSoft, stroke: COLOR.teal, size: 14 });
  s += S.card(510, 740, 450, 92, { title: 'Gmail SMTP (outbound only)', ic: 'mail', sub: ['emails each new user a temporary', 'password (TLS, app password)'], size: 14 });
  s += S.arrow([[600, 684], [600, 725], [265, 725], [265, 738]], { color: COLOR.teal, marker: 'arrT', label: 'pg_basebackup as pms_backup', at: [430, 725] });
  s += S.arrow([[630, 412], [630, 441], [975, 441], [975, 790], [962, 790]], { label: 'email: SMTP 465', at: [712, 441] });

  // Security controls across all layers
  s += S.band(20, 856, 960, 112, 'Security controls across every layer', { head: COLOR.navy, fill: COLOR.white });
  const sec = [['Authenticate', 'password + TOTP MFA, lockout'], ['Authorize', '7 roles, checked on the server'], ['Detect', 'audit log, hourly health check'], ['Recover', 'tested backups, RTO 31 s']];
  sec.forEach(([t, w], i) => { s += S.card(34 + i * 236, 890, 224, 64, { title: t, sub: [w], size: 14 }); });

  return S.doc(W, 990, s, 'Haven system architecture');
}

// ---------- 2. Network and ports ----------
function network() {
  const W = 1000;
  let s = S.text(30, 36, 'Network and ports', { size: 22, bold: true });
  s += S.text(30, 58, 'What listens on the server PC, what may reach it, and which connections leave it.', { size: 14, cls: 'm' });

  s += S.rect(30, 80, 240, 330, { fill: COLOR.white, stroke: COLOR.line, dash: '6 4' });
  s += S.card(46, 120, 190, 96, { title: 'Other devices', ic: 'users', sub: ['phones and laptops', 'on the same Wi-Fi,', 'the Internet'], size: 14 });
  s += S.text(150, 390, 'outside the PC', { size: 13, anchor: 'middle', cls: 'm' });

  s += S.rect(300, 80, 60, 330, { fill: COLOR.danger, stroke: COLOR.dangerFg });
  s += `<text x="336" y="245" font-size="14" text-anchor="middle" class="b" transform="rotate(-90 336 245)" style="fill:${COLOR.dangerFg}">Windows Firewall on · no inbound rule</text>`;
  s += S.arrow([[238, 168], [298, 168]], { color: COLOR.dangerFg });
  s += S.text(268, 192, 'blocked', { size: 12.5, anchor: 'middle', bold: true, fill: COLOR.dangerFg });

  s += S.rect(390, 80, 580, 330, { fill: COLOR.bg, stroke: COLOR.navy2, dash: '6 4', sw: 1.6 });
  s += S.text(406, 104, 'Haven server PC', { size: 15, bold: true });
  s += S.card(406, 128, 200, 84, { title: 'Browser', ic: 'browser', sub: ['on this PC', 'localhost:3000'], size: 14 });
  const ports = [
    ['Port 3000 · HTTPS', 'Haven main instance', COLOR.white],
    ['Port 3100 · HTTP', 'Haven test instance, only while tests run', COLOR.white],
    ['Port 5432 · PostgreSQL', '127.0.0.1 and ::1 only (localhost)', COLOR.tealSoft],
    ['Port 5433 · drill server', 'localhost, only during a restore drill', COLOR.white],
  ];
  ports.forEach(([t, sub], i) => { s += S.card(636, 120 + i * 70, 318, 60, { title: t, sub: [sub], fill: ports[i][2], size: 13.5 }); });
  s += S.arrow([[606, 160], [634, 150]]);
  s += S.text(406, 250, 'The web server connects to', { size: 13, cls: 'm' });
  s += S.text(406, 268, 'PostgreSQL on localhost:5432', { size: 13, cls: 'm' });
  s += S.text(406, 286, 'with the pms_app login.', { size: 13, cls: 'm' });

  s += S.band(30, 432, 940, 92, 'Outbound connections (started by this PC, over TLS)', { head: COLOR.teal2, fill: COLOR.white });
  s += S.text(46, 478, 'smtp.gmail.com:465: temporary passwords for new users', { size: 14 });
  s += S.text(46, 504, 'Google Drive sync (443): off-site copy of backups   ·   Windows Update, npm registry (443): updates', { size: 14 });
  return S.doc(W, 540, s, 'Network and ports');
}

// ---------- 3. Operations schedule ----------
function operations() {
  const W = 1000, x0 = 170, cw = 113;
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  let s = S.text(30, 36, 'What runs when', { size: 22, bold: true });
  s += S.text(30, 58, 'Automatic jobs (Task Scheduler) and the administrator\'s routine checks.', { size: 14, cls: 'm' });
  days.forEach((d, i) => { s += S.text(x0 + i * cw + cw / 2, 92, d, { size: 14, bold: true, anchor: 'middle' }); });
  const label = (y, t, sub) => S.text(30, y, t, { size: 14, bold: true }) + S.text(30, y + 17, sub, { size: 12.5, cls: 'm' });

  s += label(120, 'Web server', 'always');
  s += S.rect(x0, 104, cw * 7 - 6, 40, { fill: COLOR.info, stroke: COLOR.infoFg });
  s += S.text(x0 + 14, 129, 'Haven web server: started at log on, restarted by the keeper after a crash  →  logs\\app-YYYY-MM-DD.log', { size: 13.5, fill: COLOR.infoFg });

  s += label(170, 'Monitoring', 'every hour');
  s += S.rect(x0, 154, cw * 7 - 6, 40, { fill: COLOR.ok, stroke: COLOR.okFg });
  for (let i = 0; i < 7 * 24; i += 4) s += `<line x1="${x0 + 4 + i * (cw * 7 - 14) / 168}" y1="186" x2="${x0 + 4 + i * (cw * 7 - 14) / 168}" y2="192" stroke="${COLOR.okFg}"/>`;
  s += S.text(x0 + 14, 177, 'Health check: web, database, service, disks, last backup, certificate, app log  →  logs\\monitor-YYYY-MM.log', { size: 13.5, fill: COLOR.okFg });

  s += label(222, 'Backup', '20:00');
  days.forEach((d, i) => {
    const full = i === 6;
    s += S.rect(x0 + i * cw, 204, cw - 6, 48, { fill: full ? COLOR.navy : COLOR.tealSoft, stroke: full ? COLOR.navy : COLOR.teal });
    s += S.text(x0 + i * cw + (cw - 6) / 2, 225, full ? 'FULL' : 'incremental', { size: 13.5, bold: true, anchor: 'middle', fill: full ? COLOR.white : COLOR.teal2 });
    s += S.text(x0 + i * cw + (cw - 6) / 2, 243, full ? 'new week chain' : 'changes only', { size: 12, anchor: 'middle', fill: full ? COLOR.white : COLOR.muted });
  });

  s += label(278, 'Administrator', 'routine');
  days.forEach((d, i) => {
    const weekly = i === 0;
    s += S.rect(x0 + i * cw, 262, cw - 6, 40, { fill: weekly ? COLOR.warn : COLOR.white, stroke: weekly ? COLOR.warnFg : COLOR.border });
    s += S.text(x0 + i * cw + (cw - 6) / 2, 287, weekly ? 'weekly review' : 'read report', { size: 12.5, anchor: 'middle', bold: weekly, fill: weekly ? COLOR.warnFg : COLOR.text });
  });

  const cards = [
    ['Daily', ['health-check --report', 'all lines OK?', 'act on WARN / FAIL']],
    ['Weekly (Monday)', ['backup.log: 7 OK lines', 'audit log: failed logins', 'Windows Update']],
    ['Monthly', ['restore drill', 'npm audit, npm outdated', 'review user accounts']],
    ['Yearly / as needed', ['PostgreSQL, Node.js updates', 'new certificate (825 days)', 'disk space trend']],
  ];
  cards.forEach(([t, sub], i) => { s += S.card(30 + i * 237, 330, 225, 104, { title: t, sub, ic: 'clock', size: 13.5 }); });
  return S.doc(W, 452, s, 'Operations schedule');
}

fs.mkdirSync(OUT, { recursive: true });
const all = { 'system-architecture.svg': architecture(), 'network.svg': network(), 'operations.svg': operations() };
for (const [name, svg] of Object.entries(all)) { fs.writeFileSync(path.join(OUT, name), svg); console.log('  ' + name); }
