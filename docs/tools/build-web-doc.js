'use strict';
/*
 * Fills the generated parts of docs/1-web/WEB.md from the route files:
 *   node docs/tools/build-web-doc.js
 * Sections between <!-- BEGIN GENERATED: id --> and <!-- END GENERATED: id -->:
 *   api-summary    endpoints per area and per kind of access
 *   api-reference  every endpoint: method, path, purpose, who may call it, source line
 * Stops with an error when an endpoint has no purpose in api-meanings.js (or the other way round).
 */
const fs = require('fs');
const path = require('path');
const { catalog, whoText } = require('./api-catalog');
const MEANING = require('./api-meanings');

const DOC = path.join(__dirname, '..', '1-web', 'WEB.md');

// Areas in reading order; each route file belongs to one area.
const AREAS = [
  ['Sign-in, session and two-step verification', ['server.js', 'auth.js', 'mfa.js']],
  ['Tenant registration', ['registrations.js']],
  ['Administration', ['admin.js']],
  ['Dashboard and notices', ['dashboard.js', 'notices.js']],
  ['Properties, buildings, units and photos', ['properties.js', 'photos.js']],
  ['Tenants, applications, leases and contracts', ['leasing.js', 'contracts.js']],
  ['Billing, payments and reports', ['finance.js']],
  ['Maintenance, inspections and complaints', ['operations.js', 'complaints.js']],
];

const { rows, problems } = catalog();
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
const key = (r) => `${r.method} ${r.path}`;
const missing = rows.filter((r) => !MEANING[key(r)]).map(key);
const extra = Object.keys(MEANING).filter((k) => !rows.some((r) => key(r) === k));
if (missing.length || extra.length) {
  if (missing.length) console.error('No purpose in api-meanings.js for:\n  ' + missing.join('\n  '));
  if (extra.length) console.error('api-meanings.js names endpoints that no longer exist:\n  ' + extra.join('\n  '));
  process.exit(1);
}

const area = (r) => AREAS.findIndex(([, files]) => files.includes(path.basename(r.file)));
for (const r of rows) if (area(r) < 0) { console.error('No area for ' + r.file); process.exit(1); }
const cell = (s) => String(s).replace(/\|/g, '\\|');

// ---- summary ----
const kinds = [['public', 'Anyone'], ['signin', 'Sign-in step'], ['auth', 'Any signed-in user'], ['role', 'Named roles only']];
let summary = '| Area | Endpoints | ' + kinds.map((k) => k[1]).join(' | ') + ' |\n|---|---:|' + kinds.map(() => '---:').join('|') + '|\n';
AREAS.forEach(([name], i) => {
  const list = rows.filter((r) => area(r) === i);
  summary += `| ${name} | ${list.length} | ` + kinds.map(([k]) => list.filter((r) => r.access === k).length || '–').join(' | ') + ' |\n';
});
summary += `| **Total** | **${rows.length}** | ` + kinds.map(([k]) => `**${rows.filter((r) => r.access === k).length}**`).join(' | ') + ' |\n';
const methods = ['GET', 'POST', 'PUT', 'DELETE'].map((m) => `${rows.filter((r) => r.method === m).length} ${m}`).join(', ');
summary += `\nBy method: ${methods}.\n`;

// ---- reference ----
let ref = '';
AREAS.forEach(([name], i) => {
  const list = rows.filter((r) => area(r) === i);
  ref += `\n### 6.${5 + i} ${name}\n\n`;
  ref += '| Method | Endpoint | Purpose | Who may call | Source |\n|---|---|---|---|---|\n';
  for (const r of list) {
    const note = r.notes.length ? ` (${r.notes.join(', ')})` : '';
    const p = r.path.replace(/^\/api/, '');
    ref += `| ${r.method} | \`${cell(p)}\` | ${cell(MEANING[key(r)])}${note} | ${cell(whoText(r))} | ${path.basename(r.file)}:${r.line} |\n`;
  }
});

function fill(text, id, content) {
  const re = new RegExp(`(<!-- BEGIN GENERATED: ${id} -->\\n)[\\s\\S]*?(<!-- END GENERATED: ${id} -->)`);
  if (!re.test(text)) { console.error(`Marker ${id} not found in WEB.md`); process.exit(1); }
  return text.replace(re, `$1${content.trim()}\n$2`);
}

let doc = fs.readFileSync(DOC, 'utf8').replace(/\r\n/g, '\n');
doc = fill(doc, 'api-summary', summary);
doc = fill(doc, 'api-reference', ref);
fs.writeFileSync(DOC, doc);
console.log(`WEB.md: ${rows.length} endpoints in ${AREAS.length} areas written.`);
