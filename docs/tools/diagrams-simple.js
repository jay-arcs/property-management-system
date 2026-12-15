// Simpler version of the system architecture diagram, for comparison with the current one (the current file is not changed):
//   docs/3-sysadmin/diagrams/system-architecture-simple.svg
// (The database diagram chosen by the owner, in this style, is drawn by diagrams-db.js.)
// Run:  node docs/tools/diagrams-simple.js
// Idea: a few big numbered steps, read left to right or top to bottom, in plain words; technical names only as small print.
const fs = require('fs');
const path = require('path');
const S = require('./svg');
const { COLOR } = S;

// Round number badge
const badge = (x, y, n, fill = COLOR.teal) =>
  `<circle cx="${x}" cy="${y}" r="15" fill="${fill}"/>` + S.text(x, y + 5.5, String(n), { size: 15, bold: true, anchor: 'middle', cls: 'w' });

// A step column: badge + heading above a white card with an icon and short lines
function step(x, y, w, h, n, heading, ic, lines, { fill = '#fff', stroke = COLOR.border, size = 13.5 } = {}) {
  let s = badge(x + 15, y + 15, n) + S.text(x + 40, y + 21, heading, { size: 16, bold: true });
  s += S.rect(x, y + 40, w, h - 40, { fill, stroke, rx: 12, sw: 1.4 });
  s += S.icon(ic, x + w / 2 - 22, y + 56, 44, COLOR.navy2);
  s += lines.map((l, i) => S.text(x + w / 2, y + 128 + i * (size + 6), l.text || l, { size, anchor: 'middle', bold: !!l.bold, cls: l.muted ? 'm' : '' })).join('');
  return s;
}

// ---------- System architecture ----------
function system() {
  const W = 1200;
  let s = S.text(30, 40, 'Haven system architecture', { size: 24, bold: true });
  s += S.text(30, 66, 'How a person reaches Haven, and where their data is kept. Read the four steps from left to right.', { size: 14.5, cls: 'm' });

  const y = 96, w = 240, h = 330, gap = (W - 60 - 4 * w) / 3;
  const X = (i) => 30 + i * (w + gap);
  s += step(X(0), y, w, h, 1, 'The people', 'users', [
    { text: '7 roles, each sees only', muted: true }, { text: 'their own pages and data', muted: true }, '',
    ...['Administrator', 'Property Owner', 'Property Manager', 'Leasing Officer', 'Accountant', 'Maintenance Staff', 'Tenant'].map((r) => ({ text: r }))], { size: 13.5 });
  s += step(X(1), y, w, h, 2, 'Their web browser', 'browser', [
    'Opens the Haven website', '', { text: 'Secure connection', bold: true }, { text: 'HTTPS (encrypted)', muted: true }, '',
    { text: 'Sign in with', bold: true }, { text: 'password + 6-digit code', muted: true }, { text: 'from an authenticator app', muted: true }]);
  s += step(X(2), y, w, h, 3, 'The Haven server', 'server', [
    'Sends the pages and', 'answers every request', '', { text: 'Checks every request:', bold: true },
    { text: 'Are you signed in?', muted: true }, { text: 'Is your role allowed?', muted: true }, { text: 'Is the data you typed valid?', muted: true },
    { text: 'Node.js + Express', muted: true }]);

  // Step 4: two stores in one column
  const x4 = X(3);
  s += badge(x4 + 15, y + 15, 4) + S.text(x4 + 40, y + 21, 'Where things are kept', { size: 16, bold: true });
  const store = (sy, ic, title, sub) => S.rect(x4, sy, w, 135, { fill: '#fff', stroke: COLOR.border, rx: 12, sw: 1.4 }) + S.icon(ic, x4 + 14, sy + 16, 40, COLOR.navy2)
    + S.text(x4 + 64, sy + 34, title, { size: 15, bold: true }) + sub.map((l, i) => S.text(x4 + 64, sy + 58 + i * 19, l, { size: 13, cls: 'm' })).join('');
  s += store(y + 40, 'db', 'Database', ['all records: tenants,', 'leases, bills, payments ...', 'PostgreSQL 18']);
  s += store(y + 195, 'folder', 'File folder', ['property photos and', 'signed contracts', 'checked on every download']);

  // Arrows between the steps
  const ay = y + 40 + (h - 40) / 2;
  s += S.arrow([[X(0) + w + 4, ay], [X(1) - 6, ay]], { width: 2.4 });
  s += S.arrow([[X(1) + w + 4, ay], [X(2) - 6, ay]], { width: 2.4 });
  s += S.text(X(1) + w + (gap - 12) / 2, ay - 12, 'HTTPS', { size: 11.5, anchor: 'middle', bold: true, fill: COLOR.navy2 });
  s += S.arrow([[X(2) + w + 4, y + 107], [x4 - 6, y + 107]], { width: 2.4, label: 'saves', at: [X(2) + w + gap / 2, y + 89] });
  s += S.arrow([[X(2) + w + 4, y + 262], [x4 - 6, y + 262]], { width: 2.4, label: 'saves', at: [X(2) + w + gap / 2, y + 244] });

  // The PC boundary around steps 3 and 4
  const px = X(2) - 10, pw = x4 + w + 18 - px;
  s += S.rect(px, y - 14, pw, h + 70, { fill: 'none', stroke: COLOR.navy2, dash: '7 5', sw: 1.6, rx: 14 });
  s += S.text(px + pw / 2, y + h + 46, 'One Windows PC  ·  firewall on: other computers cannot connect to it', { size: 13, anchor: 'middle', bold: true, fill: COLOR.navy2 });

  // Behind the scenes
  const by = y + h + 90;
  s += S.text(30, by + 20, 'Behind the scenes (runs by itself)', { size: 17, bold: true });
  const jobs = [
    ['gear', 'Keeps Haven running', ['starts the server when the PC', 'starts; restarts it after a crash']],
    ['clock', 'Health check', ['every hour: is the server,', 'database and disk OK?']],
    ['cloud', 'Nightly backup', ['20:00 every night, to Google Drive;', '4 weeks kept, restore tested']],
    ['mail', 'Email', ['sends each new user a', 'temporary password (Gmail)']],
  ];
  const jw = (W - 60 - 3 * 20) / 4;
  jobs.forEach(([ic, t, sub], i) => {
    const jx = 30 + i * (jw + 20), fill = i === 2 ? COLOR.ok : COLOR.bg, stroke = i === 2 ? COLOR.okFg : COLOR.border;
    s += S.rect(jx, by + 36, jw, 96, { fill, stroke, rx: 12 }) + S.icon(ic, jx + 14, by + 52, 36, COLOR.teal)
      + S.text(jx + 60, by + 66, t, { size: 15, bold: true }) + sub.map((l, k) => S.text(jx + 60, by + 89 + k * 18, l, { size: 12.5, cls: 'm' })).join('');
  });
  return S.doc(W, by + 150, s, 'Haven system architecture (simple)');
}

const out = [
  [path.join(__dirname, '..', '3-sysadmin', 'diagrams', 'system-architecture-simple.svg'), system()],
];
for (const [file, svg] of out) { fs.writeFileSync(file, svg); console.log('  ' + path.relative(process.cwd(), file)); }
