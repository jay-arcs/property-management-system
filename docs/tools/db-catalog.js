// Reads the STRUCTURE of property_mgmt (never its records) and writes docs/2-database/generated/catalog.json.
// Read-only, as pms_app from .env:  node docs/tools/db-catalog.js
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const C = require('../../scripts/backup-common');

const OUT = path.join(C.ROOT, 'docs', '2-database', 'generated', 'catalog.json');

(async () => {
  const c = new Client(C.DB);
  await c.connect();
  try {
    await c.query('SET default_transaction_read_only = on');
    const q = async (sql) => (await c.query(sql)).rows;
    const tables = await q(`SELECT c.oid, c.relname AS name, obj_description(c.oid, 'pg_class') AS comment
      FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p') ORDER BY c.relname`);
    const cols = await q(`SELECT a.attrelid AS oid, a.attnum AS num, a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
        a.attnotnull AS not_null, pg_get_expr(d.adbin, d.adrelid) AS default, col_description(a.attrelid, a.attnum) AS comment,
        a.attidentity <> '' AS identity
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','p'))
        AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attrelid, a.attnum`);
    const cons = await q(`SELECT conrelid AS oid, conname AS name, contype AS type, pg_get_constraintdef(oid) AS def,
        conkey AS cols, confrelid::regclass::text AS ref_table, confkey AS ref_cols
      FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND conrelid <> 0 AND contype <> 'n' ORDER BY conrelid, conname`);
    const idx = await q(`SELECT i.indrelid AS oid, c.relname AS name, pg_get_indexdef(i.indexrelid) AS def, i.indisunique AS uniq,
        EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = i.indexrelid) AS for_constraint
      FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_class t ON t.oid = i.indrelid
      WHERE t.relnamespace = 'public'::regnamespace ORDER BY c.relname`);
    const trg = await q(`SELECT t.tgrelid AS oid, t.tgname AS name, p.proname AS func, pg_get_triggerdef(t.oid) AS def
      FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
      WHERE NOT t.tgisinternal AND t.tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace) ORDER BY t.tgname`);
    const funcs = await q(`SELECT p.oid::regprocedure::text AS sig, p.proname AS name, l.lanname AS lang, p.prosecdef AS security_definer,
        obj_description(p.oid, 'pg_proc') AS comment
      FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
      WHERE p.pronamespace = 'public'::regnamespace AND l.lanname IN ('plpgsql','sql')
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') ORDER BY p.proname`);
    const grants = await q(`SELECT table_name AS table, grantee, string_agg(privilege_type, ',' ORDER BY privilege_type) AS privs
      FROM information_schema.role_table_grants WHERE table_schema = 'public' AND grantee IN ('pms_app')
      GROUP BY table_name, grantee ORDER BY table_name`);
    const views = await q(`SELECT c.relname AS name, string_agg(a.attname, ', ' ORDER BY a.attnum) AS columns
      FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'v' GROUP BY c.relname ORDER BY c.relname`);
    const ext = await q(`SELECT extname AS name, extversion AS version FROM pg_extension ORDER BY extname`);
    const server = (await q(`SELECT current_setting('server_version') AS version, current_database() AS db`))[0];

    const byOid = (list, oid) => list.filter((r) => r.oid === oid);
    const out = {
      generatedAt: new Date().toISOString(), server, extensions: ext, functions: funcs, views,
      tables: tables.map((t) => {
        const tc = byOid(cols, t.oid);
        const name = (nums) => (nums || []).map((n) => (tc.find((x) => x.num === n) || {}).name);
        return {
          name: t.name, comment: t.comment,
          columns: tc.map(({ oid, num, ...r }) => r),
          constraints: byOid(cons, t.oid).map((k) => ({ name: k.name, type: { p: 'PRIMARY KEY', f: 'FOREIGN KEY', u: 'UNIQUE', c: 'CHECK', x: 'EXCLUDE' }[k.type] || k.type,
            def: k.def, columns: name(k.cols), refTable: k.ref_table && k.ref_table !== '-' ? k.ref_table : null })),
          indexes: byOid(idx, t.oid).filter((i) => !i.for_constraint).map(({ oid, for_constraint, ...r }) => r),
          triggers: byOid(trg, t.oid).map(({ oid, ...r }) => r),
          appPrivileges: (grants.find((g) => g.table === t.name) || {}).privs || '',
        };
      }),
    };
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
    console.log(`Wrote ${path.relative(C.ROOT, OUT)}: ${out.tables.length} tables, ${out.functions.length} functions (PostgreSQL ${server.version}).`);
  } finally { await c.end(); }
})().catch((e) => { console.error('Catalog NOT written: ' + e.message); process.exit(1); });
