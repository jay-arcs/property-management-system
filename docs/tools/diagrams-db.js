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
// Kept simple on purpose: who connects, the three checks every request passes, and where the data is kept.
function architecture() {
  const W = 1240, x0 = 30, iw = W - 60;
  let s = S.text(x0, 36, 'Haven database architecture (PostgreSQL ' + cat.server.version + ')', { size: 20, bold: true });
  s += S.text(x0, 58, 'Read from top to bottom: who connects, the checks every request passes, and where the data is kept.', { size: 13, cls: 'm' });

  // Who connects
  const cy = 80, ch = 84, cw = 280, gap = (iw - 4 * cw) / 3;
  const clients = [
    ['users', 'Haven website', ['used by the 7 roles in the browser', 'login: pms_app (limited)']],
    ['user', 'Database administrator', ['builds and changes the tables', 'login: postgres (full control)']],
    ['clock', 'Backup scripts', ['run every night at 20:00', 'login: pms_backup (backups only)']],
    ['gear', 'Automated tests', ['check that the system works', 'use the separate test database']],
  ];
  clients.forEach(([ic, t, sub], i) => { s += S.card(x0 + i * (cw + gap), cy, cw, ch, { title: t, sub, ic }); });
  const fy = 200;
  clients.forEach((c, i) => { const ax = x0 + i * (cw + gap) + cw / 2; s += S.arrow([[ax, cy + ch], [ax, fy - 2]]); });
  let inner = S.icon('db', x0 + 4, fy + 10, 30, COLOR.navy) + S.text(x0 + 42, fy + 31, 'PostgreSQL ' + cat.server.version.split('.')[0] + ' database server', { size: 15, bold: true });

  // Layers, stacked with a cursor; every layer has three cards
  let y = fy + 50;
  const L = (title, items, head) => {
    const h = 116;
    let r = S.band(x0 + 10, y, iw - 20, h, title, { head });
    const n = items.length, w = (iw - 40 - (n - 1) * 14) / n;
    items.forEach(([t, sub], i) => { r += S.card(x0 + 20 + i * (w + 14), y + 34, w, h - 44, { title: t, sub, size: 12.5 }); });
    y += h + 12;
    return r;
  };
  inner += L('1  Security check: who is allowed in, and what they may do', [
    ['Password check', ['every login needs its own password', '(stored scrambled, never as plain text)']],
    ['Permissions', ['the website may read, add and update data,', 'but may not create or remove tables']],
    ['Right database', ['a marker on each database stops the', 'test server from opening the real data']],
  ], COLOR.navy2);
  inner += L('2  Running the request', [
    ['Read the SQL safely', ['values are sent apart from the SQL ($1, $2),', 'so SQL injection is not possible']],
    ['Find the data fast', ['indexes work like the index of a book:', 'no need to read the whole table']],
    ['All or nothing', ['a change is saved completely or not at all', '(transactions: BEGIN ... COMMIT)']],
  ], COLOR.navy3);
  inner += L('3  Rule check before saving (works even if the website has a bug)', [
    [`${count('PRIMARY KEY') + count('FOREIGN KEY') + count('UNIQUE')} keys`, ['no duplicate rows, and every link', 'points to a record that exists']],
    [`${count('CHECK')} CHECK rules`, ['e.g. amounts above 0,', 'end date after start date']],
    [`${triggers} triggers + 1 exclusion rule`, ['e.g. leases on one unit cannot overlap;', 'the audit log can never be changed']],
  ], COLOR.teal);
  inner += L('4  Where the data is kept', [
    ['property_mgmt (real data)', [`${cat.tables.length} tables and ${cat.views.length} views in 6 groups:`, 'accounts, properties, leasing, billing ...']],
    ['property_mgmt_test', ['same tables, used only by the', 'automated tests; never real data']],
    ['Change log (WAL)', ['every change is written here first,', 'so a crash loses no saved change']],
  ], COLOR.navy2);
  const fh = y - fy;
  s += S.rect(x0 - 10, fy, iw + 20, fh, { fill: '#fff', stroke: COLOR.navy, dash: '7 5', sw: 1.6, rx: 12 }) + inner;

  // Backups
  const by = fy + fh + 40;
  s += S.arrow([[W / 2, fy + fh - 12], [W / 2, by]], { color: COLOR.teal, marker: 'arrT' });
  s += S.card(x0 + 250, by, iw - 500, 74, { title: 'Backups (Google Drive folder)', sub: ['full copy every Sunday, only the changes on other nights;', '4 weeks kept, and a full restore has been tested'], ic: 'cloud', fill: COLOR.ok, stroke: COLOR.okFg });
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
