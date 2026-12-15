// Diagrams for docs/4-security/SECURITY.md:  node docs/tools/diagrams-sec.js
const fs = require('fs');
const path = require('path');
const S = require('./svg');
const { RISKS, score, level } = require('../4-security/risks');

const { COLOR } = S;
const OUT = path.join(__dirname, '..', '4-security', 'diagrams');

// ---------- 1. Security architecture ----------
function architecture() {
  const W = 1000;
  let s = S.text(30, 36, 'Haven security architecture', { size: 22, bold: true });
  s += S.text(30, 58, 'What is protected, the three core controls, how risk is managed, and how Haven prevents, detects and recovers.', { size: 14, cls: 'm' });

  s += S.band(20, 76, 960, 96, 'Assets protected', { head: COLOR.navy, fill: COLOR.white });
  const assets = ['Tenant personal data', 'Payments and bills', 'Leases and contracts', 'Accounts and secrets', 'Site, servers, databases', 'Backups'];
  assets.forEach((a, i) => {
    const x = 34 + i * 157;
    s += S.rect(x, 112, 146, 44, { fill: COLOR.tealSoft, stroke: COLOR.teal });
    s += S.text(x + 73, 139, a, { size: 13, anchor: 'middle', bold: true, fill: COLOR.teal2 });
  });

  const pillars = [
    ['key', 'Authentication', ['password: 12+ characters, history', 'two-step sign-in (TOTP), all roles', 'lockout after 5 failures', 'HTTPS, secure session cookie']],
    ['shield', 'Authorization', ['7 roles, least privilege', 'checked on the server for every', 'request and every record', 'database login without DELETE']],
    ['log', 'Audit logs', ['sign-ins, failures, changes,', 'payments, denied access', 'append-only table', 'reviewed weekly']],
  ];
  pillars.forEach(([ic, t, sub], i) => {
    const x = 20 + i * 326;
    s += S.arrow([[x + 154, 172], [x + 154, 196]]);
    s += S.card(x, 198, 308, 126, { title: t, sub, ic, size: 14 });
    s += S.arrow([[x + 154, 324], [x + 154, 350]]);
  });

  s += S.band(20, 352, 960, 84, 'Risk management', { head: COLOR.navy2, fill: COLOR.white });
  const steps = ['Asset inventory', 'Risk assessment', 'Risk register', 'Treatment plan', '10 policies', 'Review'];
  steps.forEach((t, i) => {
    const x = 36 + i * 157;
    s += S.rect(x, 386, 132, 36, { fill: COLOR.bg, stroke: COLOR.border });
    s += S.text(x + 66, 409, t, { size: 13.5, anchor: 'middle', bold: true });
    if (i < steps.length - 1) s += S.arrow([[x + 134, 404], [x + 155, 404]]);
  });

  const cols = [
    ['Prevent', COLOR.info, COLOR.infoFg, ['parameterised SQL, safe rendering', 'CSRF tokens, security headers', 'file type and size checks', 'locked records, no deletes', 'firewall; SSL to the database']],
    ['Detect', COLOR.warn, COLOR.warnFg, ['audit log of every sign-in', 'and change', 'health checks, Vercel logs', 'backup.log, app log', 'weekly log review']],
    ['Recover', COLOR.ok, COLOR.okFg, ['Neon restore history, weekly dump', 'PC backups to Google Drive', 'tested restore (PC): 31.4 s', 'incident response plan', 'disaster recovery plan']],
  ];
  cols.forEach(([t, fill, fg, items], i) => {
    const x = 20 + i * 326;
    s += S.arrow([[x + 154, 436], [x + 154, 460]]);
    s += S.rect(x, 462, 308, 160, { fill, stroke: fg });
    s += S.text(x + 16, 490, t, { size: 17, bold: true, fill: fg });
    s += S.lines(x + 16, 516, items, { size: 14 });
  });
  return S.doc(W, 640, s, 'Haven security architecture');
}

// ---------- 2. Heat maps ----------
function heatmaps() {
  const W = 1000, cell = 118, gx = [120, 600], gy = 100;
  const fill = (sc) => (sc >= 6 ? COLOR.danger : sc >= 3 ? COLOR.warn : COLOR.ok);
  const fg = (sc) => (sc >= 6 ? COLOR.dangerFg : sc >= 3 ? COLOR.warnFg : COLOR.okFg);
  let s = S.text(30, 36, 'Risk heat maps', { size: 22, bold: true });
  s += S.text(30, 58, `${RISKS.length} risks, placed by likelihood and impact: before Haven's controls, and with them in place.`, { size: 14, cls: 'm' });
  const names = ['Low', 'Medium', 'High'];
  ['before', 'after'].forEach((key, m) => {
    const x0 = gx[m];
    s += S.text(x0 + cell * 1.5, gy - 14, key === 'before' ? 'Before controls (inherent risk)' : 'With controls (residual risk)', { size: 15, bold: true, anchor: 'middle' });
    for (let li = 3; li >= 1; li--) {
      for (let ii = 1; ii <= 3; ii++) {
        const x = x0 + (ii - 1) * cell, y = gy + (3 - li) * cell, sc = li * ii;
        s += S.rect(x, y, cell - 4, cell - 4, { fill: fill(sc), stroke: fg(sc), rx: 4 });
        const ids = RISKS.filter((r) => r[key][0] === li && r[key][1] === ii).map((r) => r.id.replace('R-', ''));
        s += S.text(x + 8, y + 18, `${level(sc)} (${sc})`, { size: 11.5, fill: fg(sc), bold: true });
        for (let k = 0; k < ids.length; k += 4) s += S.text(x + 8, y + 40 + (k / 4) * 18, ids.slice(k, k + 4).join(' '), { size: 13.5, bold: true });
      }
    }
    names.forEach((n, i) => { s += S.text(x0 + i * cell + (cell - 4) / 2, gy + 3 * cell + 16, n, { size: 13, anchor: 'middle' }); });
    s += S.text(x0 + cell * 1.5, gy + 3 * cell + 36, 'Impact', { size: 13.5, anchor: 'middle', bold: true });
    names.slice().reverse().forEach((n, i) => { s += S.text(x0 - 8, gy + i * cell + cell / 2, n, { size: 13, anchor: 'end' }); });
    s += `<text x="${x0 - 74}" y="${gy + 1.5 * cell}" font-size="13.5" class="b" text-anchor="middle" transform="rotate(-90 ${x0 - 74} ${gy + 1.5 * cell})">Likelihood</text>`;
  });
  const count = (key, lv) => RISKS.filter((r) => level(score(r[key])) === lv).length;
  const y = gy + 3 * cell + 66;
  s += S.text(30, y, `Before: ${count('before', 'High')} High, ${count('before', 'Medium')} Medium, ${count('before', 'Low')} Low.   With controls: ${count('after', 'High')} High, ${count('after', 'Medium')} Medium, ${count('after', 'Low')} Low.   Numbers are risk ids (R-01 ... R-${RISKS.length}).`, { size: 13.5 });
  return S.doc(W, y + 20, s, 'Risk heat maps');
}

fs.mkdirSync(OUT, { recursive: true });
const all = { 'security-architecture.svg': architecture(), 'heatmaps.svg': heatmaps() };
for (const [name, svg] of Object.entries(all)) { fs.writeFileSync(path.join(OUT, name), svg); console.log('  ' + name); }
