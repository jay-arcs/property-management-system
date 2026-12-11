// Read-only fingerprint of one database (and optionally an upload folder), and comparison of two fingerprints.
// It only reads: read-only connection + READ ONLY transaction + ROLLBACK (see db.js). Output holds digests and counts
// only, never row contents, password hashes, MFA secrets or session data.
//
//   node database/tools/fingerprint.js --db property_mgmt --uploads uploads --out "G:\My Drive\PMS-Backups\fingerprints\F0.json"
//   node database/tools/fingerprint.js --compare F0.json F1.json
//   node database/tools/fingerprint.js --compare F0.json TEST.json --sections tables,sequences,structure,uploads --expect-cleared session
//
// Sections: database (name, marker, permissions), tables (row count + digest of every row in primary-key order),
// sequences, structure (columns, constraints, indexes, triggers, functions, views, grants, extensions), uploads
// (SHA-256 of every file, and a check of each contract file against the sha256 column of contracts).
// --expect-cleared session: the second fingerprint must have 0 rows in session (cleared on purpose); that table's
// digest is then not compared and the report says so. Exit code 0 only when every compared section matches.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { readOnly, identity, ROOT } = require('./db');

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i === -1 ? null : args[i + 1]; };
const md5 = (s) => crypto.createHash('md5').update(String(s)).digest('hex');
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const ALL = ['database', 'tables', 'sequences', 'structure', 'uploads'];

async function take(dbName, uploadsDir) {
  return readOnly(dbName, async (q) => {
    const id = await identity(q);
    const [dbRow] = await q(`SELECT datacl::text AS acl, pg_encoding_to_char(encoding) AS enc, datcollate, datctype
                               FROM pg_database WHERE datname = current_database()`);
    const fp = { taken_at: new Date().toISOString(), database: { name: id.db, marker: id.marker, ...dbRow },
                 tables: {}, sequences: {}, structure: {}, uploads: null };

    const tables = await q(`SELECT c.relname AS t,
                                   (SELECT string_agg(quote_ident(a.attname), ',' ORDER BY k.ord)
                                      FROM unnest(i.indkey) WITH ORDINALITY k(attnum, ord)
                                      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum) AS pk
                              FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                              LEFT JOIN pg_index i ON i.indrelid = c.oid AND i.indisprimary
                             WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1`);
    for (const { t, pk } of tables) {
      if (!pk) throw new Error(`Table ${t} has no primary key; cannot order its rows`);
      const order = pk.split(',').map((c) => 'x.' + c).join(', ');           // pk columns are already quoted
      const table = '"' + t.replace(/"/g, '""') + '"';
      const [r] = await q(`SELECT count(*)::int AS n, md5(coalesce(string_agg(x::text, E'\\n' ORDER BY ${order}), '')) AS d FROM public.${table} x`);
      fp.tables[t] = { rows: r.n, digest: r.d };
    }

    for (const s of await q(`SELECT sequencename AS s, last_value::text AS v FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1`))
      fp.sequences[s.s] = s.v;

    const put = (k, v) => { fp.structure[k] = md5(v); };
    for (const r of await q(`SELECT table_name, column_name, data_type, is_nullable, column_default, character_maximum_length, numeric_precision, numeric_scale
                               FROM information_schema.columns WHERE table_schema = 'public'`))
      put(`column ${r.table_name}.${r.column_name}`, [r.data_type, r.is_nullable, r.column_default, r.character_maximum_length, r.numeric_precision, r.numeric_scale].join('|'));
    for (const r of await q(`SELECT conrelid::regclass::text AS t, conname, pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE connamespace = 'public'::regnamespace`))
      put(`constraint ${r.t}.${r.conname}`, r.d);
    for (const r of await q(`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'`)) put(`index ${r.indexname}`, r.indexdef);
    for (const r of await q(`SELECT tgrelid::regclass::text AS t, tgname, pg_get_triggerdef(oid) AS d FROM pg_trigger WHERE NOT tgisinternal`))
      put(`trigger ${r.t}.${r.tgname}`, r.d);
    for (const r of await q(`SELECT p.oid::regprocedure::text AS f, pg_get_functiondef(p.oid) AS d, p.proacl::text AS acl
                               FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
                                AND NOT EXISTS (SELECT 1 FROM pg_depend dp WHERE dp.objid = p.oid AND dp.deptype = 'e')`)) {
      put(`function ${r.f}`, r.d); put(`function-grants ${r.f}`, r.acl);
    }
    for (const r of await q(`SELECT viewname, definition FROM pg_views WHERE schemaname = 'public'`)) put(`view ${r.viewname}`, r.definition);
    for (const r of await q(`SELECT c.relname, c.relkind, c.relacl::text AS acl FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','v','S')`))
      put(`grants ${r.relkind} ${r.relname}`, r.acl);
    for (const r of await q(`SELECT tableowner AS o, tablename FROM pg_tables WHERE schemaname = 'public'`)) put(`owner ${r.tablename}`, r.o);
    for (const r of await q(`SELECT extname, extversion FROM pg_extension`)) put(`extension ${r.extname}`, r.extversion);
    const [ns] = await q(`SELECT nspacl::text AS acl FROM pg_namespace WHERE nspname = 'public'`); put('schema-grants public', ns.acl);

    if (uploadsDir) {
      const dir = path.resolve(ROOT, uploadsDir);
      const files = {};
      const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else files[path.relative(dir, f).split(path.sep).join('/')] = sha256File(f); } };
      if (fs.existsSync(dir)) walk(dir);
      const check = { rows: 0, matched: 0, missing: 0, mismatched: 0 };
      if (fp.tables.contracts) for (const c of await q(`SELECT stored_filename, sha256 FROM contracts`)) {
        check.rows++;
        const h = files['contracts/' + c.stored_filename];
        if (!h) check.missing++; else if (h === c.sha256) check.matched++; else check.mismatched++;
      }
      fp.uploads = { folder: uploadsDir, files, contract_check: check };
    }
    return fp;
  });
}

function compareMaps(a, b) {
  const diff = [];
  for (const k of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) {
    if (!(k in (a || {}))) diff.push(`only in second: ${k}`);
    else if (!(k in (b || {}))) diff.push(`only in first: ${k}`);
    else if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) diff.push(`different: ${k}`);
  }
  return diff;
}

function compare(a, b, sections, cleared) {
  let ok = true;
  console.log(`First:  ${a.database.name} (taken ${a.taken_at})\nSecond: ${b.database.name} (taken ${b.taken_at})`);
  for (const s of sections) {
    let diff = [];
    const notes = [];
    if (s === 'database') diff = compareMaps(a.database, b.database);
    if (s === 'tables') {
      const ta = { ...a.tables }, tb = { ...b.tables };
      for (const t of cleared) {
        if (!tb[t]) diff.push(`expected-cleared table ${t} is missing in second`);
        else if (tb[t].rows !== 0) diff.push(`${t} was expected to be cleared but has ${tb[t].rows} rows`);
        else notes.push(`${t}: intentionally cleared (first had ${ta[t] ? ta[t].rows : '?'} rows, second has 0); not compared`);
        delete ta[t]; delete tb[t];
      }
      diff.push(...compareMaps(ta, tb));
    }
    if (s === 'sequences') diff = compareMaps(a.sequences, b.sequences);
    if (s === 'structure') diff = compareMaps(a.structure, b.structure);
    if (s === 'uploads') {
      if (!a.uploads || !b.uploads) diff.push('an upload fingerprint is missing (use --uploads when taking it)');
      else {
        diff = compareMaps(a.uploads.files, b.uploads.files);
        for (const [n, u] of [['first', a.uploads], ['second', b.uploads]]) {
          const c = u.contract_check;
          notes.push(`${n} (${u.folder}): ${Object.keys(u.files).length} files; contract rows ${c.rows}, matching files ${c.matched}, missing ${c.missing}, wrong content ${c.mismatched}`);
          if (c.missing || c.mismatched) diff.push(`${n}: ${c.missing} contract file(s) missing and ${c.mismatched} with wrong content`);
        }
      }
    }
    const count = s === 'tables' ? Object.keys(a.tables).length : s === 'structure' ? Object.keys(a.structure).length : s === 'sequences' ? Object.keys(a.sequences).length : '';
    console.log(`\n[${s}] ${diff.length ? 'DIFFERENT' : 'MATCH'}${count !== '' ? ` (${count} items in first)` : ''}`);
    for (const n of notes) console.log('  note: ' + n);
    for (const d of diff.slice(0, 50)) console.log('  ' + d);
    if (diff.length > 50) console.log(`  ... and ${diff.length - 50} more`);
    if (diff.length) ok = false;
  }
  console.log(ok ? '\nRESULT: MATCH' : '\nRESULT: DIFFERENT');
  return ok;
}

(async () => {
  if (opt('--compare')) {
    const i = args.indexOf('--compare');
    const [fa, fb] = [args[i + 1], args[i + 2]];
    if (!fa || !fb) throw new Error('Usage: --compare first.json second.json');
    const sections = (opt('--sections') || ALL.join(',')).split(',').map((s) => s.trim()).filter(Boolean);
    const bad = sections.filter((s) => !ALL.includes(s)); if (bad.length) throw new Error('Unknown section(s): ' + bad.join(', '));
    const cleared = (opt('--expect-cleared') || '').split(',').map((s) => s.trim()).filter(Boolean);
    const ok = compare(JSON.parse(fs.readFileSync(fa, 'utf8')), JSON.parse(fs.readFileSync(fb, 'utf8')), sections, cleared);
    process.exit(ok ? 0 : 1);
  }
  const db = opt('--db'), out = opt('--out'), uploads = opt('--uploads');
  if (!db || !out) throw new Error('Usage: --db <database> [--uploads <folder>] --out <file.json>');
  if (fs.existsSync(out)) throw new Error(`${out} already exists; choose a new file name (fingerprints are never overwritten)`);
  const fp = await take(db, uploads);
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(fp, null, 2), { flag: 'wx' });
  const rows = Object.values(fp.tables).reduce((s, t) => s + t.rows, 0);
  console.log(`Fingerprint of ${fp.database.name} saved to ${out}`);
  console.log(`  ${Object.keys(fp.tables).length} tables, ${rows} rows, ${Object.keys(fp.sequences).length} sequences, ${Object.keys(fp.structure).length} structure items`);
  if (fp.uploads) { const c = fp.uploads.contract_check;
    console.log(`  ${Object.keys(fp.uploads.files).length} files in ${uploads}; contract files matching the database: ${c.matched} of ${c.rows} (missing ${c.missing}, wrong ${c.mismatched})`); }
  console.log(`  overall digest ${md5(JSON.stringify([fp.tables, fp.sequences, fp.structure, fp.uploads && fp.uploads.files]))}`);
})().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
