// Fills the generated parts of docs/4-security/SECURITY.md from risks.js and docs/PERMISSION_MATRIX.md:
//   node docs/tools/build-sec-doc.js
const fs = require('fs');
const path = require('path');
const { RISKS, score, level } = require('../4-security/risks');

const DOC = path.join(__dirname, '..', '4-security', 'SECURITY.md');
const MATRIX = path.join(__dirname, '..', 'PERMISSION_MATRIX.md');
const cell = (s) => String(s).replace(/\|/g, '\\|');
const rate = (li) => `${level(score(li))} (${score(li)})`;
const word = (n) => ['', 'Low', 'Medium', 'High'][n];

function register() {
  const out = ['| ID | Threat | Vulnerability | Asset | Likelihood | Impact | Risk |', '|---|---|---|---|---|---|---|'];
  for (const r of RISKS) out.push(`| ${r.id} | ${cell(r.threat)} | ${cell(r.vuln)} | ${cell(r.asset)} | ${word(r.before[0])} | ${word(r.before[1])} | **${rate(r.before)}** |`);
  return out.join('\n');
}

function treatment() {
  const out = ['| ID | Treatment | Controls in Haven | Residual risk | Owner |', '|---|---|---|---|---|'];
  for (const r of RISKS) out.push(`| ${r.id} | ${r.treatment} | ${cell(r.controls)} | **${rate(r.after)}** | ${cell(r.owner)} |`);
  return out.join('\n');
}

function summary() {
  const n = (key, lv) => RISKS.filter((r) => level(score(r[key])) === lv).length;
  const t = (x) => RISKS.filter((r) => r.treatment === x).length;
  return [
    '| | High | Medium | Low |', '|---|---|---|---|',
    `| Before controls | ${n('before', 'High')} | ${n('before', 'Medium')} | ${n('before', 'Low')} |`,
    `| With controls | ${n('after', 'High')} | ${n('after', 'Medium')} | ${n('after', 'Low')} |`,
    '',
    `Treatment: ${t('Mitigate')} mitigated, ${t('Accept')} accepted, ${t('Avoid')} avoided, ${t('Transfer')} transferred.`,
  ].join('\n');
}

// Appendix: the full matrix (section 1 of PERMISSION_MATRIX.md), without internal phase labels.
function fullMatrix() {
  const src = fs.readFileSync(MATRIX, 'utf8').replace(/\r\n/g, '\n');
  const start = src.indexOf('| Function |');
  const end = src.indexOf('\n\n', start);
  return src.slice(start, end)
    .replace(/;\s*(P\d+b?|Phase \d+(, [A-Z]-\d+)?)\)/g, ')')
    .replace(/\s*\((P\d+b?|Phase \d+(, [A-Z]-\d+)?)\)/g, '');
}

const PARTS = { 'risk-register': register, 'risk-treatment': treatment, 'risk-summary': summary, 'full-matrix': fullMatrix };
let doc = fs.readFileSync(DOC, 'utf8');
for (const [id, fn] of Object.entries(PARTS)) {
  const re = new RegExp(`(<!-- BEGIN GENERATED: ${id} -->)[\\s\\S]*?(<!-- END GENERATED: ${id} -->)`);
  if (!re.test(doc)) throw new Error(`marker ${id} not found in SECURITY.md`);
  doc = doc.replace(re, (m, a, b) => `${a}\n${fn()}\n${b}`);
}
fs.writeFileSync(DOC, doc);
console.log(`SECURITY.md updated (${Object.keys(PARTS).join(', ')}).`);
