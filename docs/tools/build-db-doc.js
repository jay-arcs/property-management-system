// Fills the generated parts of docs/2-database/DATABASE.md (between BEGIN/END GENERATED markers)
// from generated/catalog.json and meanings.js:  node docs/tools/build-db-doc.js
const fs = require('fs');
const path = require('path');
const { COMMON, GROUPS, TABLES } = require('../2-database/meanings');

const DIR = path.join(__dirname, '..', '2-database');
const DOC = path.join(DIR, 'DATABASE.md');
const cat = JSON.parse(fs.readFileSync(path.join(DIR, 'generated', 'catalog.json'), 'utf8'));
const byName = Object.fromEntries(cat.tables.map((t) => [t.name, t]));
const missing = [];

const cell = (s) => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const shortType = (t) => t.replace('character varying', 'varchar').replace('timestamp with time zone', 'timestamptz')
  .replace(/timestamp\(\d\) without time zone/, 'timestamp').replace('character(', 'char(');
const shortDefault = (d) => {
  if (d == null) return '';
  if (/^nextval\(/.test(d)) return 'auto number';
  return d.replace(/::[a-z ]+/g, '').replace(/^'(.*)'$/, '$1');
};
function keys(t) {
  const pk = new Set(), fk = {}, uq = new Set();
  for (const k of t.constraints) {
    if (k.type === 'PRIMARY KEY') k.columns.forEach((c) => pk.add(c));
    if (k.type === 'FOREIGN KEY') k.columns.forEach((c) => { fk[c] = k.refTable; });
    if (k.type === 'UNIQUE' && k.columns.length === 1) uq.add(k.columns[0]);
  }
  return { pk, fk, uq };
}
// Shorter rule text for reading: drop type casts PostgreSQL adds (the rule is unchanged).
const plain = (d) => d.replace(/::(character varying|text|numeric|integer|date|timestamp with time zone)(\[\])?/g, '').replace(/\(\((ARRAY\[[^\]]*\])\)/g, '($1');
const meaning = (t, c) => {
  const m = (TABLES[t] && TABLES[t].cols[c]) || COMMON[c];
  if (!m) missing.push(`${t}.${c}`);
  return m || '';
};

function relationalSchema() {
  const out = ['Notation: **bold** = primary key, *italic* = foreign key (→ referenced table). Every table is listed once, in its group.', ''];
  for (const g of GROUPS) {
    out.push(`**${g.title}**`, '');
    for (const name of g.tables) {
      const t = byName[name], { pk, fk } = keys(t);
      const cols = t.columns.map((c) => pk.has(c.name) ? `**${c.name}**` + (fk[c.name] ? ` → ${fk[c.name]}` : '') : fk[c.name] ? `*${c.name}* → ${fk[c.name]}` : c.name);
      out.push(`- ${name} (${cols.join(', ')})`);
    }
    out.push('');
  }
  return out.join('\n');
}

function dataDictionary() {
  const out = [`Generated from the live database structure (PostgreSQL ${cat.server.version}, ${cat.tables.length} tables, read on ${cat.generatedAt.slice(0, 10)}). `
    + 'Null = "no" means the value is required. "App rights" are the privileges of the `pms_app` login the web server uses.', ''];
  GROUPS.forEach((g, gi) => {
    out.push(`### 6.${gi + 1} ${g.title}`, '');
    for (const name of g.tables) {
      const t = byName[name], { pk, fk, uq } = keys(t);
      const info = TABLES[name] || {};
      if (!info.purpose) missing.push(name + ' (purpose)');
      out.push(`#### ${name}`, '', info.purpose || '', '');
      out.push('| Column | Type | Null | Default | Key | Meaning |', '|---|---|---|---|---|---|');
      for (const c of t.columns) {
        const key = [pk.has(c.name) ? 'PK' : '', fk[c.name] ? `FK → ${fk[c.name]}` : '', uq.has(c.name) ? 'UQ' : ''].filter(Boolean).join(', ');
        out.push(`| \`${c.name}\` | ${cell(shortType(c.type))} | ${c.not_null ? 'no' : 'yes'} | ${cell(shortDefault(c.default))} | ${key} | ${cell(meaning(name, c.name))} |`);
      }
      const rules = [];
      for (const k of t.constraints.filter((x) => x.type === 'CHECK' || x.type === 'EXCLUDE' || (x.type === 'UNIQUE' && x.columns.length > 1))) {
        rules.push(`${k.type === 'UNIQUE' ? 'Unique' : k.type === 'EXCLUDE' ? 'Exclusion' : 'Check'} \`${k.name}\`: \`${cell(plain(k.def))}\``);
      }
      for (const i of t.indexes) rules.push(`${i.uniq ? 'Unique index' : 'Index'} \`${i.name}\`: \`${cell(plain(i.def.replace(/^CREATE (UNIQUE )?INDEX \S+ ON public\.\S+ USING /, '')))}\``);
      for (const tr of t.triggers) rules.push(`Trigger \`${tr.name}\` → \`${tr.func}()\``);
      out.push('', `App rights: ${(t.appPrivileges || 'none').replace(/,/g, ', ')}.`);
      if (rules.length) out.push('', ...rules.map((r) => '- ' + r));
      out.push('');
    }
  });
  return out.join('\n');
}

function summary() {
  const n = (type) => cat.tables.reduce((s, t) => s + t.constraints.filter((k) => k.type === type).length, 0);
  const idx = cat.tables.reduce((s, t) => s + t.indexes.length, 0), trg = cat.tables.reduce((s, t) => s + t.triggers.length, 0);
  return [
    '| Object | Count |', '|---|---|',
    `| Tables | ${cat.tables.length} |`, `| Views | ${cat.views.length} (${cat.views.map((v) => '`' + v.name + '`').join(', ')}) |`,
    `| Primary keys / foreign keys / unique constraints | ${n('PRIMARY KEY')} / ${n('FOREIGN KEY')} / ${n('UNIQUE')} |`,
    `| CHECK constraints / exclusion constraints | ${n('CHECK')} / ${n('EXCLUDE')} |`,
    `| Extra indexes (not counting key indexes) | ${idx} |`, `| Triggers / trigger and helper functions | ${trg} / ${cat.functions.length} |`,
    `| Extensions | ${cat.extensions.map((e) => `${e.name} ${e.version}`).join(', ')} |`,
  ].join('\n');
}

const PARTS = { 'relational-schema': relationalSchema, 'data-dictionary': dataDictionary, 'object-summary': summary };
let doc = fs.readFileSync(DOC, 'utf8');
for (const [id, fn] of Object.entries(PARTS)) {
  const re = new RegExp(`(<!-- BEGIN GENERATED: ${id} -->)[\\s\\S]*?(<!-- END GENERATED: ${id} -->)`);
  if (!re.test(doc)) throw new Error(`marker ${id} not found in DATABASE.md`);
  doc = doc.replace(re, (m, a, b) => `${a}\n${fn()}\n${b}`);
}
fs.writeFileSync(DOC, doc);
console.log(`DATABASE.md updated (${Object.keys(PARTS).join(', ')}).`);
if (missing.length) console.log('Missing meanings: ' + missing.join(', '));
