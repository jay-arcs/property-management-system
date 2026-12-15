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
// Layered (chosen by the owner, 2026-12-15): users at the top, the PostgreSQL boundary with the checks on the way in,
// the table groups and their main links, and file storage and backups at the bottom.
// Extra icons for the table groups, in the same 36 x 36 style as svg.js
function icon2(kind, x, y, size = 30, color = COLOR.navy2) {
  const k = size / 36, g = (b) => `<g transform="translate(${x},${y}) scale(${k})" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${b}</g>`;
  switch (kind) {
    case 'building': return g('<path d="M6 32V8l12-4v28M18 12h12v20M4 32h28M10 12h4M10 18h4M10 24h4M22 18h4M22 24h4"/>');
    case 'receipt': return g('<path d="M8 4h20v28l-4-3-3 3-3-3-3 3-3-3-4 3z"/><path d="M13 12h10M13 18h10M13 24h6"/>');
    case 'wrench': return g('<path d="M22 6a7 7 0 0 0-6 10L6 26a3 3 0 0 0 4 4l10-10a7 7 0 0 0 10-6l-4 4-4-1-1-4z"/>');
    case 'bell': return g('<path d="M9 25V16a9 9 0 0 1 18 0v9l3 3H6z"/><path d="M15 31a3 3 0 0 0 6 0"/>');
    case 'chart': return g('<path d="M5 31h26M9 27V17M16 27V9M23 27V14M30 27V20"/>');
    case 'contract': return g('<path d="M9 4h13l6 6v22H9z"/><path d="M22 4v6h6M13 16h11M13 21h11M13 27h6"/>');
    case 'flask': return g('<path d="M14 4h8M15 4v10L7 29a2 2 0 0 0 2 3h18a2 2 0 0 0 2-3l-8-15V4"/><path d="M11 22h14"/>');
    default: return S.icon(kind, x, y, size, color);
  }
}
// Box with an icon on the left, a bold title and up to three short lines
function ibox(x, y, w, h, { title, sub = [], ic, fill = '#fff', stroke = COLOR.border, strip = null, titleFill = COLOR.navy, iconColor = COLOR.navy2 }) {
  let s = S.rect(x, y, w, h, { fill, stroke, rx: 10, sw: 1.4 });
  if (strip) s += `<rect x="${x}" y="${y}" width="7" height="${h}" rx="3.5" fill="${strip}"/>`;
  const ix = x + (strip ? 18 : 14);
  s += icon2(ic, ix, y + (h - 32) / 2, 32, iconColor);
  const tx = ix + 44, ty = y + h / 2 - (sub.length * 17) / 2 + 4;
  s += S.text(tx, ty, title, { size: 14.5, bold: true, fill: titleFill });
  s += sub.map((l, i) => S.text(tx, ty + 19 + i * 17, l, { size: 12, cls: 'm' })).join('');
  return s;
}

function architecture() {
  const W = 1200, BW = 300, CX = [270, 625, 980], L = (i) => CX[i] - BW / 2;
  let s = S.text(30, 36, 'Haven database architecture', { size: 22, bold: true });
  s += S.text(30, 58, `PostgreSQL ${cat.server.version.split('.')[0]}: who uses the data, the checks on the way in, the ${cat.tables.length} tables, and where files and backups are kept.`, { size: 13.5, cls: 'm' });

  // Users at the top, each with two steps
  const users = [
    ['Public users', '(tenants and applicants)', ['form', 'Registration and sign-in', ['register online, then', 'sign in with a password']], ['key', 'Authenticator code (MFA)', ['6-digit code from an', 'app, every sign-in']]],
    ['Staff users', '(Administrator, Owner, Manager, Leasing Officer, Maintenance)', ['browser', 'Role dashboards (web app)', ['each role sees only', 'its own menus and records']], ['server', 'Haven API (Node.js)', ['parameterised SQL', 'through the pms_app login']]],
    ['Accountant', '(billing and reports)', ['chart', 'Reports page', ['collections, overdue bills,', 'payments and deposits']], ['receipt', 'CSV export and print', ['downloads for the', 'chosen period']]],
  ];
  users.forEach(([who, roles, a, b], i) => {
    s += S.text(CX[i], 92, who, { size: 15.5, bold: true, anchor: 'middle', fill: COLOR.teal2 });
    s += S.text(CX[i], 110, roles, { size: 11, anchor: 'middle', cls: 'm' });
    s += S.arrow([[CX[i], 116], [CX[i], 134]]);
    s += ibox(L(i), 136, BW, 66, { title: a[1], sub: a[2], ic: a[0] === 'form' ? 'contract' : a[0], fill: COLOR.bg, stroke: COLOR.navy3 });
    s += S.arrow([[CX[i], 202], [CX[i], 222]]);
    s += ibox(L(i), 224, BW, 66, { title: b[1], sub: b[2], ic: b[0], fill: COLOR.bg, stroke: COLOR.navy3 });
  });
  s += S.arrow([[L(1) + BW + 2, 257], [L(2) - 2, 257]], { both: true });

  // PostgreSQL boundary
  const top = 322, innerTop = 462, rows = [512, 646, 780], RH = 96, innerBot = rows[2] + RH + 28, bot = innerBot + 26;
  s += S.rect(30, top, W - 60, bot - top, { fill: 'none', stroke: COLOR.navy2, dash: '7 5', sw: 1.6, rx: 14 });
  'POSTGRESQL'.split('').forEach((ch, i) => { s += S.text(62, top + 120 + i * 50, ch, { size: 30, anchor: 'middle', fill: COLOR.teal }); });

  // Checks on the way in
  s += S.arrow([[CX[0], 290], [CX[0], 348]]);
  s += S.arrow([[CX[1], 290], [CX[1], 348]]);
  s += ibox(L(0), 350, BW, 78, { title: 'Sign-in and sessions', sub: ['password (bcrypt) + MFA code,', 'session kept in the database'], ic: 'key', fill: COLOR.tealSoft, stroke: COLOR.teal, iconColor: COLOR.teal2 });
  s += ibox(L(1), 350, BW, 78, { title: 'Access control', sub: ['role checked on every request;', 'staff see assigned properties only'], ic: 'lock', fill: COLOR.tealSoft, stroke: COLOR.teal, iconColor: COLOR.teal2 });
  s += ibox(L(2), 350, BW, 78, { title: 'Notices and audit log', sub: ['who did what and when;', 'the log can never be changed'], ic: 'log', fill: COLOR.tealSoft, stroke: COLOR.teal, iconColor: COLOR.teal2 });
  s += S.arrow([[L(0) + BW + 2, 389], [L(1) - 2, 389]], { both: true });
  s += S.arrow([[L(1) + BW + 2, 389], [L(2) - 2, 389]], { both: true });

  // The database and its table groups
  s += S.rect(100, innerTop, W - 150, innerBot - innerTop, { fill: COLOR.bg, stroke: COLOR.navy2, sw: 1.4, rx: 12 });
  s += S.text(118, innerTop + 26, `property_mgmt  ·  ${cat.tables.length} tables in 6 groups  ·  ${cat.views.length} views`, { size: 13, bold: true, fill: COLOR.navy2 });
  s += S.text(W - 68, innerTop + 26, `PostgreSQL ${cat.server.version} database`, { size: 13, bold: true, anchor: 'end', fill: COLOR.navy2 });
  s += S.arrow([[CX[1], 428], [CX[1], rows[0] - 2]]);

  const n = (id) => GROUPS.find((g) => g.id === id).tables.length;
  const rules = ['PRIMARY KEY', 'FOREIGN KEY', 'UNIQUE', 'CHECK', 'EXCLUSION'].reduce((a, t) => a + cat.tables.reduce((m, tb) => m + tb.constraints.filter((k) => k.type === t).length, 0), 0);
  const triggers = cat.tables.reduce((a, t) => a + t.triggers.length, 0);
  const grid = [
    [['bell', 'Notices', `${n('notices')} tables`, ['announcements and who', 'has read them']],
     ['shield', 'Accounts and security', `${n('accounts')} tables`, ['users, roles, MFA codes,', 'password history, audit log']],
     ['building', 'Properties and units', `${n('properties')} tables`, ['properties, buildings, units,', 'assigned staff, photos']]],
    [['wrench', 'Maintenance and complaints', `${n('operations')} tables`, ['repair requests, inspections,', 'complaints, change history']],
     ['contract', 'Tenants and leasing', `${n('leasing')} tables`, ['tenants, applications, leases,', 'amendments, signed contracts']],
     ['receipt', 'Billing and payments', `${n('billing')} tables`, ['rent and utility bills, payments,', 'security deposits']]],
    [['flask', 'Test database', 'same tables', ['property_mgmt_test: test data', 'only, never the real records']],
     ['shield', 'Rules in the database', `${rules + triggers} rules`, [`${rules} keys and CHECKs, ${triggers} triggers;`, 'e.g. no overlapping leases']],
     ['chart', 'Ready-made views', `${cat.views.length} views`, ['bill balances, occupancy,', 'deposits, expiring leases']]],
  ];
  grid.forEach((row, r) => row.forEach(([ic, t, count, sub], c) => {
    const dim = r === 2;
    s += ibox(L(c), rows[r], BW, RH, { title: t, sub: [count, ...sub], ic, strip: dim ? COLOR.navy3 : COLOR.teal, iconColor: dim ? COLOR.navy3 : COLOR.teal2 });
  }));
  // Links between the groups (the main foreign keys)
  const mid = (r) => rows[r] + RH / 2;
  s += S.arrow([[L(0) + BW + 2, mid(0)], [L(1) - 2, mid(0)]], { both: true });                 // users <-> notices
  s += S.arrow([[L(1) + BW + 2, mid(0)], [L(2) - 2, mid(0)]], { both: true });                 // owners and staff <-> properties
  s += S.arrow([[CX[1] - 40, rows[0] + RH + 2], [CX[1] - 40, rows[1] - 2]]);                    // users -> tenants
  s += S.arrow([[CX[2], rows[0] + RH + 2], [CX[2], rows[0] + RH + 17], [CX[1] + 40, rows[0] + RH + 17], [CX[1] + 40, rows[1] - 2]]);   // units -> leases
  s += S.arrow([[L(1) - 2, mid(1)], [L(0) + BW + 2, mid(1)]], { both: true });                 // leases <-> maintenance
  s += S.arrow([[L(1) + BW + 2, mid(1)], [L(2) - 2, mid(1)]], { both: true });                 // leases <-> billing
  s += S.arrow([[CX[2], rows[1] + RH + 2], [CX[2], rows[2] - 2]]);                              // billing -> views
  s += S.arrow([[CX[1], rows[2] - 2], [CX[1], rows[1] + RH + 2]], { dash: '5 4' });            // rules check every save

  // Files and backups (cylinder)
  const cyT = bot + 56, cyW = 460, cyH = 112, cx = CX[1], rx = cyW / 2, ry = 18;
  s += S.arrow([[cx, innerBot + 2], [cx, cyT - ry - 3]], { both: true });
  s += `<path d="M${cx - rx},${cyT} v${cyH} a${rx},${ry} 0 0 0 ${cyW},0 v-${cyH}" fill="${COLOR.ok}" stroke="${COLOR.okFg}" stroke-width="1.6"/>`
    + `<ellipse cx="${cx}" cy="${cyT}" rx="${rx}" ry="${ry}" fill="${COLOR.ok}" stroke="${COLOR.okFg}" stroke-width="1.6"/>`;
  s += S.icon('cloud', cx - rx + 34, cyT + 42, 40, COLOR.okFg);
  s += S.text(cx - rx + 92, cyT + 50, 'File storage and backups', { size: 15.5, bold: true, fill: COLOR.okFg });
  s += S.text(cx - rx + 92, cyT + 72, 'uploads folder: property photos, signed contracts', { size: 12.5, cls: 'm' });
  s += S.text(cx - rx + 92, cyT + 91, 'Google Drive: nightly backups, 4 weeks kept', { size: 12.5, cls: 'm' });
  s += S.text(cx - rx + 92, cyT + 110, 'restore tested (31 seconds)', { size: 12.5, cls: 'm' });
  return S.doc(W, cyT + cyH + ry + 30, s, 'Haven database architecture');
}

// ---------- 2. ERDs ----------
const LAYOUTS = {
  accounts: [['roles', 'system_settings', 'session'], ['users'], ['mfa_recovery_codes', 'password_history', 'tenant_registrations', 'audit_logs']],
  properties: [['ghost:users'], ['properties', 'property_staff', 'property_photos'], ['buildings'], ['units']],
  leasing: [['ghost:units', 'ghost:users'], ['tenants', 'rental_applications', 'contracts'], ['leases', 'lease_amendments'], ['ghost:users', 'ghost:units']],
  billing: [['ghost:leases', 'ghost:users'], ['rent_bills', 'utility_bills', 'deposit_transactions'], ['payment_allocations'], ['payments'], ['ghost:leases', 'ghost:users']],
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
