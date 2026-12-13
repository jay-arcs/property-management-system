// Draws the Document B diagrams into docs/2-database/diagrams/ from generated/catalog.json.
//   node docs/tools/diagrams-db.js
const fs = require('fs');
const path = require('path');
const S = require('./svg');
const ERD = require('./erd');
const { COLOR } = S;
const { GROUPS } = require('../2-database/meanings');

const DIR = path.join(__dirname, '..', '2-database');
const OUT = path.join(DIR, 'diagrams');
const cat = JSON.parse(fs.readFileSync(path.join(DIR, 'generated', 'catalog.json'), 'utf8'));
fs.mkdirSync(OUT, { recursive: true });
const save = (name, svg) => { fs.writeFileSync(path.join(OUT, name), svg); console.log('  ' + name); };

const count = (type) => cat.tables.reduce((n, t) => n + t.constraints.filter((k) => k.type === type).length, 0);
const triggers = cat.tables.reduce((n, t) => n + t.triggers.length, 0);

// ---------- 1. Database architecture ----------
function architecture() {
  const W = 1240, x0 = 30, iw = W - 60;
  let s = S.text(x0, 36, 'Haven database architecture (PostgreSQL ' + cat.server.version + ')', { size: 20, bold: true });
  s += S.text(x0, 58, 'Who connects, through which checks a request passes, and where the data and its backups are kept.', { size: 13, cls: 'm' });

  // Clients
  const cy = 80, cw = 280, gap = (iw - 4 * cw) / 3;
  const clients = [
    ['server', 'Haven web server', ['Node.js / Express (port 3000)', 'login: pms_app', 'read, add, update; almost no delete']],
    ['user', 'Database administrator', ['psql, by the owner only', 'login: postgres (superuser)', 'migrations, setup, restore']],
    ['clock', 'Backup scripts', ['Task Scheduler, daily 20:00', 'pms_backup: physical backups', 'pms_app: pg_dump of property_mgmt']],
    ['gear', 'Automated tests', ['test server (port 3100)', 'login: pms_app', 'only property_mgmt_test']],
  ];
  clients.forEach(([ic, t, sub], i) => { s += S.card(x0 + i * (cw + gap), cy, cw, 96, { title: t, sub, ic }); });
  // Server frame (drawn last-known height after the layers are placed)
  const fy = 232;
  clients.forEach((c, i) => {
    const ax = x0 + i * (cw + gap) + cw / 2;
    s += S.arrow([[ax, cy + 96], [ax, fy - 2]], { label: i === 2 ? 'TCP, replication protocol' : 'TCP, SCRAM-SHA-256', at: [ax, cy + 116] });
  });
  let inner = S.icon('db', x0 + 4, fy + 10, 30, COLOR.navy) + S.text(x0 + 42, fy + 31, 'PostgreSQL 18 server   ·   Windows service postgresql-x64-18   ·   localhost:5432', { size: 14.5, bold: true });

  // Layers, stacked with a cursor
  let y = fy + 50;
  const L = (h, title, items, head) => {
    let r = S.band(x0 + 10, y, iw - 20, h, title, { head });
    const n = items.length, w = (iw - 40 - (n - 1) * 14) / n;
    items.forEach(([t, sub], i) => { r += S.card(x0 + 20 + i * (w + 14), y + 34, w, h - 44, { title: t, sub, size: 12 }); });
    y += h + 12;
    return r;
  };
  inner += L(112, '1  Access control: who may connect, and what each login may do', [
    ['pg_hba.conf', ['which hosts and logins may connect', 'passwords stored and checked as scram-sha-256']],
    ['Logins and privileges', ['pms_app: SELECT/INSERT/UPDATE; DELETE only', 'on 4 tables; no DDL; audit log add-only']],
    ['Instance marker', ['database comment PMS_INSTANCE=main/test,', 'settable only by postgres; checked at start']],
  ], COLOR.navy2);
  inner += L(112, '2  Query processing and transactions', [
    ['Parser and planner', ['parameterised SQL from the server', '($1, $2 ...): no SQL injection']],
    ['Executor', ['uses indexes: primary, unique,', 'partial and expression indexes']],
    ['Transaction manager (MVCC)', ['BEGIN ... COMMIT, row locks FOR UPDATE,', 'all-or-nothing changes (ACID)']],
  ], COLOR.navy3);
  inner += L(112, '3  Integrity rules inside the database (they hold even if the application has a bug)', [
    [`${count('PRIMARY KEY') + count('FOREIGN KEY') + count('UNIQUE')} keys`, [`${count('PRIMARY KEY')} primary, ${count('FOREIGN KEY')} foreign, ${count('UNIQUE')} unique`, 'plus unique indexes (email, cover photo ...)']],
    [`${count('CHECK')} CHECK rules`, ['allowed values, amounts > 0, dates in order,', 'status and its dates always agree']],
    ['1 exclusion rule', ['no two Active leases on the same unit', 'for overlapping dates (btree_gist)']],
    [`${triggers} triggers`, ['locks, add-only records, workflows,', 'renewal and age checks']],
  ], COLOR.teal);
  // Databases
  inner += S.band(x0 + 10, y, iw - 20, 150, '4  Databases (same structure, separate data)', { head: COLOR.teal2 });
  inner += S.rect(x0 + 20, y + 34, 760, 106, { fill: COLOR.tealSoft, stroke: COLOR.teal }) + S.icon('db', x0 + 30, y + 44, 32);
  inner += S.text(x0 + 72, y + 58, 'property_mgmt  (main, real data)', { size: 14, bold: true });
  inner += S.text(x0 + 72, y + 76, `${cat.tables.length} tables in 6 groups, ${cat.views.length} views, ${cat.functions.length} functions:`, { size: 12, cls: 'm' });
  GROUPS.forEach((g, i) => {
    const gx = x0 + 72 + (i % 2) * 340, gy = y + 96 + Math.floor(i / 2) * 17;
    inner += S.text(gx, gy, '• ' + g.title + ` (${g.tables.length})`, { size: 11.5 });
  });
  inner += S.card(x0 + 796, y + 34, iw - 836, 106, { title: 'property_mgmt_test', sub: ['copy of the structure for the', 'automated tests; never holds', 'real data'], ic: 'db' });
  y += 162;
  inner += L(112, '5  Storage on disk (C:\\Program Files\\PostgreSQL\\18\\data)', [
    ['Data files and indexes', ['base/: one file per table and index;', 'shared buffers cache them in memory']],
    ['Write-ahead log (WAL)', ['pg_wal/: every change is written here', 'first, so a crash loses no commit']],
    ['WAL summaries', ['summarize_wal = on: records changed', 'blocks for incremental backups']],
  ], COLOR.navy2);
  const fh = y - fy;
  s += S.rect(x0 - 10, fy, iw + 20, fh, { fill: '#fff', stroke: COLOR.navy, dash: '7 5', sw: 1.6, rx: 12 }) + inner;
  // Backups
  const by = fy + fh + 50;
  s += S.arrow([[W / 2, fy + fh - 12], [W / 2, by]], { label: 'pg_basebackup (full / incremental)  ·  pg_dump', at: [W / 2, fy + fh + 22], color: COLOR.teal, marker: 'arrT' });
  s += S.card(x0 + 250, by, iw - 500, 74, { title: 'Backups: G:\\My Drive\\PMS-Backups\\scheduled', sub: ['weekly full + daily incremental, checksums, 4 weeks kept;', 'synced off this PC by Google Drive; restore tested by the drill'], ic: 'cloud', fill: COLOR.ok, stroke: COLOR.okFg });
  return S.doc(W, by + 94, s, 'Haven database architecture');
}

// ---------- 2. ERDs ----------
const LAYOUTS = {
  accounts: [['roles', 'system_settings', 'session'], ['users'], ['mfa_recovery_codes', 'password_history', 'tenant_registrations', 'audit_logs']],
  properties: [['ghost:users'], ['properties', 'property_staff', 'property_photos'], ['buildings'], ['units']],
  leasing: [['ghost:units', 'ghost:users'], ['tenants', 'rental_applications', 'contracts'], ['leases', 'lease_amendments'], ['ghost:users', 'ghost:units']],
  billing: [['ghost:leases', 'ghost:users'], ['rent_bills', 'utility_bills'], ['payment_allocations'], ['payments'], ['ghost:leases', 'ghost:users']],
  operations: [['ghost:units', 'ghost:users'], ['maintenance_requests', 'maintenance_assignments', 'maintenance_notes'],
    ['record_history', 'ghost:users', 'ghost:rental_applications', 'ghost:leases', 'ghost:lease_amendments'], ['complaints', 'complaint_responses', 'inspections'], ['ghost:tenants', 'ghost:units', 'ghost:users']],
  notices: [['ghost:users'], ['notices', 'notice_recipients']],
};

// Overview: the six groups, their tables, and the main links between groups
function overview() {
  const W = 1270, H = 760;
  let s = S.text(30, 36, 'Haven data model overview: 6 groups, ' + cat.tables.length + ' tables', { size: 20, bold: true });
  s += S.text(30, 58, 'Each group has its own detailed ERD with every column and foreign key. Arrows show the main links between groups (1—* = one to many).', { size: 12.5, cls: 'm' });
  const panel = (x, y, w, h, g, chain) => {
    let r = S.band(x, y, w, h, g.title + '  (' + g.tables.length + ' tables)', { head: COLOR.navy2, fill: '#fff' });
    let cx = x + 12, cy = y + 36;
    for (const t of g.tables) {
      const tw = t.length * 7.1 + 18;
      if (cx + tw > x + w - 10) { cx = x + 12; cy += 30; }
      r += S.rect(cx, cy, tw, 22, { fill: COLOR.tealSoft, stroke: COLOR.teal, rx: 11 }) + S.text(cx + tw / 2, cy + 15, t, { size: 11.5, anchor: 'middle', cls: 'mono' });
      cx += tw + 8;
    }
    r += S.lines(x + 12, cy + 48, chain, { size: 11.5, cls: 'm' });
    return r;
  };
  const G = Object.fromEntries(GROUPS.map((g) => [g.id, g]));
  // positions
  const P = { accounts: [330, 80, 580, 170], properties: [30, 330, 360, 170], leasing: [440, 330, 360, 190], billing: [850, 330, 360, 170], operations: [30, 590, 770, 150], notices: [850, 590, 360, 150] };
  s += panel(...P.accounts, G.accounts, ['roles 1—* users;  users 1—* recovery codes, password history, audit logs;', 'an approved registration creates 1 user']);
  s += panel(...P.properties, G.properties, ['properties 1—* buildings 1—* units;', 'properties 1—* photos;  staff *—* properties']);
  s += panel(...P.leasing, G.leasing, ['users 1—1 tenants 1—* leases;  units 1—* leases;', 'application 1—0..1 lease;  lease 1—* amendments,', 'contracts;  lease 1—0..1 renewal lease']);
  s += panel(...P.billing, G.billing, ['leases 1—* rent bills, utility bills, payments;', 'payments 1—* allocations; each allocation', 'pays 1 rent bill or 1 utility bill']);
  s += panel(...P.operations, G.operations, ['requests 1—* assignments, notes;  complaints 1—* responses;', 'record_history: 1 row about exactly 1 request, complaint, application, lease, amendment or inspection']);
  s += panel(...P.notices, G.notices, ['notices 1—* recipients (users),', 'each with its own read date']);
  const mid = (k, side) => { const [x, y, w, h] = P[k]; return { top: [x + w / 2, y], bottom: [x + w / 2, y + h], left: [x, y + h / 2], right: [x + w, y + h / 2] }[side]; };
  const T = COLOR.teal;
  s += S.arrow([[480, 250], [480, 285], [210, 285], [210, 328]], { label: 'users 1—* owners, staff', at: [330, 285], color: T, marker: 'arrT' });
  s += S.arrow([[620, 250], [620, 328]], { label: 'users 1—1 tenants', at: [620, 305], color: T, marker: 'arrT' });
  s += S.arrow([[760, 250], [760, 285], [1030, 285], [1030, 328]], { label: 'users record and approve', at: [900, 285], color: T, marker: 'arrT' });
  s += S.arrow([[910, 165], [1240, 165], [1240, 665], [1212, 665]], { label: 'users 1—* recipients', at: [1180, 165], color: T, marker: 'arrT' });
  s += S.arrow([mid('properties', 'right'), [438, 415]]);
  s += S.arrow([mid('leasing', 'right'), [848, 425]]);
  s += S.arrow([[210, 500], [210, 588]], { label: 'units 1—* requests, inspections, complaints', at: [210, 545] });
  s += S.arrow([[620, 520], [620, 588]], { label: 'tenants 1—* complaints; history of leases', at: [620, 555] });
  return S.doc(W, H, s, 'Haven data model overview');
}

function backupChain() {
  const W = 1180, H = 330;
  let s = S.text(30, 36, 'Backup cycle: weekly full + daily incremental (one chain per week)', { size: 18, bold: true });
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const bw = 140, gap = 22, y = 80;
  days.forEach((d, i) => {
    const x = 30 + i * (bw + gap), full = i === 0;
    s += S.rect(x, y, bw, 96, { fill: full ? COLOR.navy2 : COLOR.tealSoft, stroke: full ? COLOR.navy : COLOR.teal });
    s += S.text(x + bw / 2, y + 24, `${d} 20:00`, { size: 13, bold: true, anchor: 'middle', cls: full ? 'w' : '' });
    s += S.text(x + bw / 2, y + 46, full ? 'FULL' : 'incremental', { size: 13, bold: true, anchor: 'middle', cls: full ? 'w' : '' });
    s += S.text(x + bw / 2, y + 66, full ? '~13 MB + dump' : '~0.5 MB', { size: 11.5, anchor: 'middle', cls: full ? 'w' : 'm' });
    s += S.text(x + bw / 2, y + 84, full ? '+ all uploads' : '+ new uploads', { size: 11.5, anchor: 'middle', cls: full ? 'w' : 'm' });
    if (i) s += S.arrow([[x - gap + 2, y + 48], [x - 2, y + 48]], { color: COLOR.teal, marker: 'arrT' });
  });
  s += S.text(30, y + 120, 'Each incremental stores only the blocks changed since the backup before it (pg_basebackup --incremental, using WAL summaries).', { size: 12.5, cls: 'm' });
  s += S.card(30, y + 140, 540, 92, { title: 'Restore (pg_combinebackup)', sub: ['full + every incremental up to the chosen day', '→ one complete data folder → start PostgreSQL', 'drill: 31.4 s from empty folder to verified server'], ic: 'db' });
  s += S.card(600, y + 140, 550, 92, { title: 'Checks and retention', sub: ['pg_verifybackup + SHA-256 of every file (manifest.json)', 'newest 4 weekly chains kept; older ones deleted', 'log: scheduled\\backup.log (one line per run)'], ic: 'shield' });
  return S.doc(W, H, s, 'Haven backup cycle');
}

console.log('Writing diagrams:');
save('db-architecture.svg', architecture());
save('erd-overview.svg', overview());
for (const g of GROUPS) save(`erd-${g.id}.svg`, ERD.draw(cat, LAYOUTS[g.id], { title: `ERD: ${g.title}` }).svg);
save('backup-cycle.svg', backupChain());
