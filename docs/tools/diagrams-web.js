// Diagrams for docs/1-web/WEB.md:  node docs/tools/diagrams-web.js
const fs = require('fs');
const path = require('path');
const S = require('./svg');

const { COLOR } = S;
const OUT = path.join(__dirname, '..', '1-web', 'diagrams');

// ---------- 1. Website architecture (three tiers) ----------
function architecture() {
  const W = 1000;
  let s = S.text(30, 36, 'Haven website architecture', { size: 22, bold: true });
  s += S.text(30, 58, 'Three tiers: the browser runs the pages, Node.js + Express answers the API, PostgreSQL keeps the data.', { size: 14, cls: 'm' });

  // Tier 1: browser
  s += S.band(20, 78, 960, 210, 'Tier 1 · Browser (client): HTML, CSS and plain JavaScript, no framework', { head: COLOR.navy, fill: COLOR.white });
  const pages = [
    ['browser', 'index.html', ['public landing page', 'landing.css, landing.js']],
    ['user', 'register.html', ['tenant registration', 'and status check', 'register.js']],
    ['shield', 'app.html', ['the signed-in app', '(single-page app,', 'hash routes #/...)']],
  ];
  pages.forEach(([ic, t, sub], i) => { s += S.card(36 + i * 196, 114, 182, 104, { title: t, sub, ic, size: 13 }); });
  s += S.rect(630, 114, 334, 160, { fill: COLOR.bg, stroke: COLOR.border });
  s += S.text(646, 138, 'JavaScript modules of app.html', { size: 14, bold: true });
  const mods = [['app.js', 'shell, menu, session'], ['router.js', 'hash routes, role check'], ['api.js', 'fetch, CSRF token, errors'],
    ['ui.js', 'h(), forms, tables, dialogs'], ['pages/*.js', '14 page modules'], ['others', 'icons, charts, MFA screens']];
  mods.forEach(([n, d], i) => { s += S.text(646, 162 + i * 18, n, { size: 12.5, cls: 'mono', bold: true }) + S.text(738, 162 + i * 18, d, { size: 12.5, cls: 'm' }); });
  s += S.rect(36, 230, 574, 44, { fill: COLOR.tealSoft, stroke: COLOR.teal });
  s += S.text(52, 257, 'app.css: design tokens in :root, components, 3 breakpoints, print styles', { size: 13.5, bold: true, fill: COLOR.teal2 });

  // HTTPS link
  s += S.arrow([[500, 290], [500, 336]], { both: true, label: 'HTTPS (TLS) · JSON over fetch · cookie haven.sid', at: [500, 313], width: 2 });

  // Tier 2: server
  s += S.band(20, 340, 960, 250, 'Tier 2 · Web server: Node.js 24 + Express 5 (backend/server.js), port 3000', { head: COLOR.navy2, fill: COLOR.white });
  const srv = [
    ['gear', 'config/', ['env.js, instance.js', '(main or test guard),', 'https.js (certificate)']],
    ['shield', 'middleware/', ['auth.js: requireAuth,', 'requireRole, CSRF', 'passwordChange.js,', 'errors.js']],
    ['server', 'routes/ (13 files)', ['137 API routes under', '/api, grouped by area', '(see section 7)']],
    ['key', 'validators/', ['common.js: validate(),', 'paging(); password.js:', 'password policy']],
    ['log', 'services/', ['access.js, audit.js,', 'mailer.js, notify.js,', 'MFA, jobs, images']],
  ];
  srv.forEach(([ic, t, sub], i) => { s += S.card(32 + i * 190, 376, 180, 114, { title: t, sub, ic, size: 12.5 }); });
  s += S.rect(32, 502, 936, 74, { fill: COLOR.bg, stroke: COLOR.border });
  s += S.text(48, 526, 'Also served: the static files of frontend/ (express.static) and GET /api/health.', { size: 13.5, bold: true });
  s += S.text(48, 548, 'Kept running by scripts/run-server.js (restarts on crash, writes logs/app-YYYY-MM-DD.log); checked hourly', { size: 13, cls: 'm' });
  s += S.text(48, 566, 'by scripts/health-check.js. Both run as Windows scheduled tasks (Document C).', { size: 13, cls: 'm' });

  // links to tier 3
  s += S.arrow([[250, 592], [250, 640]], { both: true, label: 'pg pool (max 10) · SQL with $1 params', at: [250, 616] });
  s += S.arrow([[640, 592], [640, 640]], { label: 'write / read files', at: [640, 616] });
  s += S.arrow([[870, 592], [870, 640]], { label: 'SMTP', at: [870, 616] });

  // Tier 3: data
  s += S.band(20, 644, 960, 150, 'Tier 3 · Data and outside services', { head: COLOR.teal2, fill: COLOR.white });
  s += S.card(36, 680, 430, 100, { title: 'PostgreSQL 18 (localhost:5432 only)', sub: ['database property_mgmt, login pms_app (no DELETE)', 'sessions table, audit_logs (append-only),', 'triggers and constraints for business rules (Doc. B)'], ic: 'db', size: 13 });
  s += S.card(482, 680, 300, 100, { title: 'uploads/ (outside frontend/)', sub: ['property photos, lease contracts', 'served only through the API', 'after a role and record check'], ic: 'folder', size: 13 });
  s += S.card(798, 680, 166, 100, { title: 'Mail server', sub: ['sends temporary', 'passwords only', '(nodemailer)'], ic: 'mail', size: 13 });
  return S.doc(W, 810, s, 'Haven website architecture');
}

// ---------- 2. Request flow ----------
function requestFlow() {
  const W = 1000;
  let s = S.text(30, 36, 'How one API request is handled', { size: 22, bold: true });
  s += S.text(30, 58, 'Example: a Property Manager saves a changed property (PUT /api/properties/7). Each step can refuse the request.', { size: 14, cls: 'm' });

  const steps = [
    ['browser', 'Browser: api.js', 'fetch() with JSON body, x-csrf-token header and the session cookie', null],
    ['lock', 'HTTPS (TLS)', 'request and cookie are encrypted; the cookie is Secure and HttpOnly', null],
    ['shield', 'helmet', 'security headers on every answer: CSP, nosniff, frame and referrer rules', null],
    ['log', 'express.json', 'reads the JSON body; refuses bodies over 100 kb', '413 too large'],
    ['key', 'Session', 'finds the session in PostgreSQL from the haven.sid cookie (30 min, rolling)', null],
    ['shield', 'csrfProtect', 'POST, PUT, DELETE: header must equal the token stored in the session', '403 CSRF'],
    ['user', 'Password-change gate', 'a user with a temporary password may only change it', '403 must change'],
    ['users', 'requireRole(...)', 'signed in? role allowed for this route? (denials are audited)', '401 / 403'],
    ['gear', 'validate()', 'required fields, types, lengths, allowed values, dates, amounts', '400 + details'],
    ['shield', 'Record access', 'access.js: is the record on a property this user works on?', '404 / 403'],
    ['db', 'PostgreSQL', 'parameterised SQL in a transaction; constraints and triggers check rules', '409 conflict'],
    ['log', 'audit()', 'writes who, what, which record, outcome and IP to audit_logs', null],
    ['browser', 'Answer', 'JSON { data } with 200 or 201; api.js shows the result or the error', null],
  ];
  const x = 30, w = 690, h = 48, gap = 12, top = 80;
  steps.forEach(([ic, t, sub, deny], i) => {
    const y = top + i * (h + gap);
    const last = i === steps.length - 1;
    s += S.rect(x, y, w, h, { fill: last ? COLOR.ok : (i === 0 ? COLOR.info : COLOR.white), stroke: last ? COLOR.okFg : COLOR.border });
    s += S.icon(ic, x + 10, y + 8, 30);
    s += S.text(x + 52, y + 21, t, { size: 14, bold: true });
    s += S.text(x + 52, y + 39, sub, { size: 12.5, cls: 'm' });
    s += S.text(x - 4, y + 29, String(i + 1), { size: 12, anchor: 'end', bold: true, fill: COLOR.teal });
    if (!last) s += S.arrow([[x + 30, y + h], [x + 30, y + h + gap]]);
    if (deny) {
      s += S.arrow([[x + w, y + h / 2], [x + w + 70, y + h / 2]], { color: COLOR.dangerFg, dash: '5 4' });
      s += S.rect(x + w + 72, y + 8, 196, 32, { fill: COLOR.danger, stroke: COLOR.dangerFg });
      s += S.text(x + w + 170, y + 29, deny, { size: 13, bold: true, anchor: 'middle', fill: COLOR.dangerFg });
    }
  });
  const yEnd = top + steps.length * (h + gap);
  s += S.rect(30, yEnd + 4, 940, 56, { fill: COLOR.bg, stroke: COLOR.border });
  s += S.text(46, yEnd + 27, 'Any error after step 4 goes to errors.js: it logs the details on the server and sends only a safe', { size: 13 });
  s += S.text(46, yEnd + 46, 'message, for example { "error": "Validation failed.", "details": [...] }. Stack traces never reach the browser.', { size: 13 });
  return S.doc(W, yEnd + 76, s, 'How one API request is handled');
}

fs.mkdirSync(OUT, { recursive: true });
for (const [name, svg] of [['website-architecture.svg', architecture()], ['request-flow.svg', requestFlow()]]) {
  fs.writeFileSync(path.join(OUT, name), svg);
  console.log('written', path.join('docs', '1-web', 'diagrams', name));
}
