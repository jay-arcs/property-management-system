// Diagrams for docs/3-sysadmin/SYSADMIN.md:  node docs/tools/diagrams-sys.js
const fs = require('fs');
const path = require('path');
const S = require('./svg');

const { COLOR } = S;
const OUT = path.join(__dirname, '..', '3-sysadmin', 'diagrams');

// ---------- 1. System architecture ----------
// Left-to-right service view of the live site on Vercel (owner, 2026-12-16): coloured service tiles, the Vercel
// runtime with the serverless function, source and deployment, and the Neon database.
const TILE = { net: '#6B4FC0', sec: '#C0392B', app: '#D2691E', evt: '#C2287A', db: '#2F5FC4', store: '#3D8B27', ops: '#4A5568', web: COLOR.teal };

// A coloured square with a white icon, a bold title under it and short grey lines
function tile(cx, y, kind, color, title, sub = [], size = 56) {
  let s = '<rect x="' + (cx - size / 2) + '" y="' + y + '" width="' + size + '" height="' + size + '" rx="9" fill="' + color + '"/>';
  const k = size * 0.62;
  s += S.icon(kind, cx - k / 2, y + (size - k) / 2, k, '#fff');
  s += S.text(cx, y + size + 17, title, { size: 12.5, bold: true, anchor: 'middle' });
  s += sub.map((l, i) => S.text(cx, y + size + 32 + i * 14, l, { size: 11, anchor: 'middle', cls: 'm' })).join('');
  return s;
}
// Dashed boundary with a small coloured flag and a label (like a cloud "region")
function region(x, y, w, h, label, { color = COLOR.teal, ic = 'server' } = {}) {
  return S.rect(x, y, w, h, { fill: 'none', stroke: color, dash: '6 4', sw: 1.6, rx: 6 })
    + '<rect x="' + (x + 8) + '" y="' + (y + 8) + '" width="20" height="20" rx="4" fill="' + color + '"/>' + S.icon(ic, x + 10, y + 10, 16, '#fff')
    + S.text(x + 36, y + 23, label, { size: 12.5, bold: true, fill: color });
}
// Text turned 90 degrees, reading top to bottom
const vtext = (x, y, t, { size = 12, fill = COLOR.navy2 } = {}) =>
  '<text x="' + x + '" y="' + y + '" font-size="' + size + '" text-anchor="middle" class="b" transform="rotate(90 ' + x + ' ' + y + ')" style="fill:' + fill + '">' + S.esc(t) + '</text>';

function architecture() {
  const W = 1730, H = 1165;
  let s = S.text(30, 36, 'Haven system architecture (online, on Vercel)', { size: 22, bold: true });
  s += S.text(30, 58, 'How a request travels from the user to the data on the live site, and the services that build, run and store it.', { size: 13.5, cls: 'm' });

  // ----- Outside service (top right) -----
  s += S.rect(1440, 14, 270, 100, { fill: '#fff', stroke: COLOR.navy, sw: 1.6, rx: 4 });
  s += S.icon('cloud', 1448, 18, 20, COLOR.navy) + S.text(1472, 33, 'Email service (outgoing)', { size: 12, bold: true, fill: COLOR.navy });
  s += '<rect x="1494" y="44" width="48" height="48" rx="8" fill="' + TILE.evt + '"/>' + S.icon('mail', 1503, 53, 30, '#fff')
    + S.text(1552, 62, 'Gmail SMTP', { size: 13, bold: true }) + S.text(1552, 79, 'smtp.gmail.com:465', { size: 11, cls: 'm' });

  // ----- Users, browser and phone (left, on the internet) -----
  s += S.icon('users', 88, 290, 64, COLOR.navy);
  s += S.text(120, 374, 'Users (anywhere)', { size: 13, bold: true, anchor: 'middle' });
  ['Tenants and applicants;', 'Owner, Property Manager,', 'Leasing Officer, Accountant,', 'Maintenance Staff,', 'Administrator'].forEach((l, i) => { s += S.text(120, 391 + i * 14, l, { size: 10.5, anchor: 'middle', cls: 'm' }); });
  s += S.arrow([[120, 462], [120, 498]]);
  const RY = 500, mid = RY + 28;
  s += tile(120, RY, 'browser', TILE.web, 'Web browser', ['phone or computer,', 'the site address']);
  s += S.rect(40, 700, 160, 160, { fill: '#fff', stroke: COLOR.navy, sw: 1.6, rx: 2 });
  s += S.icon('phone', 46, 705, 18, COLOR.navy) + S.text(66, 719, "On the user's phone", { size: 11, bold: true, fill: COLOR.navy });
  s += tile(120, 740, 'key', TILE.net, 'Authenticator app', ['6-digit code (TOTP),', 'new every 30 seconds']);
  s += S.arrow([[120, 698], [120, 644]], { dash: '5 4', label: 'code typed', at: [120, 676] });
  s += S.arrow([[150, mid], [353, mid]], { label: 'HTTPS', at: [205, mid] });

  // ----- Vercel (runtime) -----
  const PX = 250, PY = 150;
  s += S.rect(PX, PY, 1450, 600, { fill: 'none', stroke: COLOR.navy, sw: 1.6, rx: 2 });
  s += '<rect x="' + PX + '" y="' + PY + '" width="46" height="46" fill="' + COLOR.navy + '"/>' + S.icon('triangle', PX + 8, PY + 8, 30, '#fff');
  s += S.text(PX + 56, PY + 20, 'Vercel', { size: 14, bold: true, fill: COLOR.navy });
  s += S.text(PX + 56, PY + 37, 'Hobby plan  ·  region Singapore (sin1)  ·  production = the main branch', { size: 11.5, cls: 'm' });

  // Left column: platform parts
  s += tile(385, 230, 'clock', TILE.ops, 'Vercel Cron', ['once a day,', '00:05 Manila time']);
  s += S.arrow([[415, 258], [760, 258], [760, 318], [790, 318]], { label: '/api/cron/daily + secret', at: [650, 258] });
  s += tile(385, 365, 'lock', TILE.ops, 'Environment variables', ['settings and secrets,', 'PMS_INSTANCE=cloud']);
  s += tile(385, RY, 'globe', TILE.net, 'Edge network', ['HTTPS certificate;', 'every path → function']);
  s += S.arrow([[415, mid], [558, mid]]);
  s += tile(385, 630, 'log', TILE.ops, 'Function logs', ['errors, start-up', 'checks, daily job']);

  // Serverless function
  s += region(520, 200, 1160, 535, 'Serverless function  ·  api/index.js  ·  Express 5, the same code as on the PC  ·  up to 30 s a request');
  const pipe = [
    [590, 'shield', 'Security headers', ['Helmet: CSP, HSTS,', 'nosniff, frame ban']],
    [705, 'key', 'Session', ['30 minutes; stored', 'in the database']],
    [820, 'lock', 'CSRF check', ['token on every', 'change request']],
    [935, 'users', 'Role checks', ['7 roles + assigned', 'properties only']],
  ];
  pipe.forEach(([cx, ic, t, sub], i) => {
    s += tile(cx, RY, ic, TILE.sec, t, sub);
    if (i) s += S.arrow([[pipe[i - 1][0] + 30, mid], [cx - 32, mid]]);
  });
  s += S.arrow([[965, mid], [1078, mid]], { label: '/api/...', at: [1022, mid] });
  s += tile(590, 290, 'code', TILE.web, 'Frontend pages', ['HTML, CSS, JS;', 'sent by Express']);
  s += S.arrow([[590, RY - 2], [590, 408]], { label: 'pages', at: [590, 455] });
  s += tile(820, 290, 'clock', TILE.app, 'Daily job', ['lease expiry, reminders,', 'old sessions removed']);
  s += S.arrow([[852, 318], [1000, 318], [1000, 282], [1078, 282]], { label: 'notices', at: [940, 318] });

  // Notices and audit
  s += S.rect(1080, 235, 400, 95, { fill: '#fff', stroke: COLOR.border, sw: 1.4, rx: 2 });
  const evt = (x, ic, t, l1, l2) => '<rect x="' + x + '" y="252" width="48" height="48" rx="9" fill="' + TILE.evt + '"/>' + S.icon(ic, x + 9, 261, 30, '#fff')
    + S.text(x + 60, 270, t, { size: 13, bold: true }) + S.text(x + 60, 286, l1, { size: 11, cls: 'm' }) + S.text(x + 60, 300, l2, { size: 11, cls: 'm' });
  s += evt(1096, 'bell', 'Notices', 'announcements, reminders,', 'who has read them');
  s += evt(1296, 'log', 'Audit log', 'who did what and when;', 'can never be changed');

  // Logic layer
  s += S.rect(1080, 360, 530, 340, { fill: '#fff', stroke: COLOR.border, sw: 1.4, rx: 2 });
  s += S.esc ? '' : '';
  s += '<text x="1596" y="530" font-size="11.5" text-anchor="middle" class="b" transform="rotate(90 1596 530)" style="fill:' + COLOR.navy2 + '">Logic layer  ·  /api routes</text>';
  const mods = [
    ['key', 'Sign-in, MFA', ['auth.js, mfa.js', 'rate-limited']], ['contract', 'Registrations', ['registrations.js', 'public form']],
    ['building', 'Properties', ['properties.js', 'photos.js']], ['pen', 'Leasing', ['leasing.js', 'contracts.js']],
    ['receipt', 'Billing', ['finance.js: bills,', 'payments, deposits']], ['wrench', 'Maintenance', ['operations.js', 'complaints.js']],
    ['bell', 'Notices', ['notices.js', 'dashboard.js']], ['gear', 'Administration', ['admin.js: users,', 'settings, audit']],
  ];
  mods.forEach(([ic, t, sub], i) => { s += tile(1148 + (i % 4) * 128, 380 + Math.floor(i / 4) * 150, ic, TILE.app, t, sub, 50); });
  s += S.arrow([[1200, 358], [1200, 332]]);
  s += S.text(1208, 349, 'audit events, notices', { size: 10.5, cls: 'm' });
  s += S.arrow([[1524, 358], [1524, 116]], { label: 'temporary password email · TLS', at: [1524, 134] });

  // ----- Source and deployment (bottom left) -----
  s += S.rect(PX, 790, 480, 350, { fill: 'none', stroke: COLOR.navy, sw: 1.6, rx: 2 });
  s += '<rect x="' + PX + '" y="790" width="46" height="46" fill="' + COLOR.navy + '"/>' + S.icon('branch', PX + 8, 798, 30, '#fff');
  s += S.text(PX + 56, 810, 'Source and deployment', { size: 14, bold: true, fill: COLOR.navy });
  s += S.text(PX + 56, 827, 'the owner develops and tests on the PC first', { size: 11.5, cls: 'm' });
  s += tile(330, 870, 'server', TILE.ops, "Owner's PC", ['main + test instances,', 'all tests run here']);
  s += S.arrow([[360, 898], [458, 898]], { label: 'git push', at: [409, 898] });
  s += tile(490, 870, 'branch', TILE.ops, 'GitHub', ['repository,', 'main branch']);
  s += S.arrow([[520, 898], [618, 898]], { label: 'build', at: [569, 898] });
  s += tile(650, 870, 'triangle', TILE.ops, 'Deployment', ['function + pages,', 'new version live']);
  s += S.arrow([[650, 868], [650, 752]], { label: 'deploys', at: [650, 770] });
  s += S.arrow([[330, 978], [330, 1100], [788, 1100]], { dash: '5 4', label: 'copy-to-cloud.js: records copied once (SSL)', at: [560, 1100] });

  // ----- Neon (bottom right) -----
  const NX = 760;
  s += S.rect(NX, 790, 940, 350, { fill: 'none', stroke: COLOR.navy, sw: 1.6, rx: 2 });
  s += '<rect x="' + NX + '" y="790" width="46" height="46" fill="' + COLOR.navy + '"/>' + S.icon('db', NX + 8, 798, 30, '#fff');
  s += S.text(NX + 56, 810, 'Neon (hosted PostgreSQL)', { size: 14, bold: true, fill: COLOR.navy });
  s += S.text(NX + 56, 827, 'free plan  ·  Singapore (ap-southeast-1)', { size: 11.5, cls: 'm' });
  s += S.rect(790, 850, 700, 270, { fill: 'none', stroke: '#E0A526', dash: '4 3', sw: 1.4, rx: 2 });
  s += S.text(1482, 1110, 'database property_mgmt  ·  marked PMS_INSTANCE=cloud  ·  time zone Asia/Manila  ·  login pms_app over SSL, pooled, 3 connections per copy', { size: 10, anchor: 'end', fill: '#7A4B00' });
  s += '<text x="1676" y="955" font-size="11.5" text-anchor="middle" class="b" transform="rotate(90 1676 955)" style="fill:' + COLOR.navy2 + '">Data layer</text>';
  const data = [[880, 'db', 'Tables and views', ['32 tables, 7 views,', 'rules and triggers']], [1050, 'key', 'Sessions', ['session table,', '30-minute expiry']],
    [1220, 'folder', 'Photos and contracts', ['bytes in file_data,', 'SHA-256 checked']], [1390, 'log', 'Audit log', ['audit_logs,', 'append only']]];
  data.forEach(([cx, ic, t, sub]) => { s += tile(cx, 900, ic, TILE.db, t, sub); });
  s += S.text(1140, 1070, 'Same structure as the PC database (haven_full.sql); uploads limited to 4 MB online.', { size: 11, anchor: 'middle', cls: 'm' });
  s += tile(1580, 900, 'clock', TILE.store, 'Restore history', ["Neon's own", 'point-in-time restore']);
  s += S.arrow([[1492, 928], [1548, 928]], { dash: '5 4' });

  // Requests from the function to the database
  s += S.arrow([[1150, 702], [1150, 848]], { label: 'SQL over SSL, as pms_app', at: [1150, 770] });
  s += S.arrow([[1400, 702], [1400, 872], [1220, 872], [1220, 896]], { both: true, label: 'photos, contracts (max 4 MB)', at: [1400, 770] });
  s += S.arrow([[705, 610], [705, 660], [1050, 660], [1050, 896]], { label: 'session', at: [880, 660] });

  return S.doc(W, H, s, 'Haven system architecture (online, on Vercel)');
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
