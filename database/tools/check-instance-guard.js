// Phase 5, D1 (V5): read-only check of the server's database guard against the REAL databases, without starting a server.
//   node database/tools/check-instance-guard.js
// For each database it runs the same check the server runs at start-up (backend/config/instance.js verifyDatabase),
// once as the test instance and once as the demo instance. Expected: only property_mgmt_test is accepted for test,
// only property_mgmt_demo for demo, and property_mgmt is refused for both. Read-only connections only.
const { readOnly, ORIGINAL, TEST, DEMO } = require('./db');
const { verifyDatabase } = require('../../backend/config/instance');

const EXPECT = { [ORIGINAL]: { test: false, demo: false }, [TEST]: { test: true, demo: false }, [DEMO]: { test: false, demo: true } };

(async () => {
  let ok = true;
  const rows = [];
  for (const db of Object.keys(EXPECT)) {
    const row = { database: db };
    try {
      await readOnly(db, async (q) => {
        const pool = { query: async (sql, params) => ({ rows: await q(sql, params) }) };
        for (const inst of ['test', 'demo']) {
          const r = await verifyDatabase(pool, inst);
          const good = r.ok === EXPECT[db][inst];
          if (!good) ok = false;
          row[`as ${inst}`] = `${r.ok ? 'accepted' : 'refused'} (${good ? 'as expected' : 'WRONG'})`;
        }
      });
    } catch (e) {
      ok = false;
      row['as test'] = row['as demo'] = `cannot connect: ${e.message}`;
    }
    rows.push(row);
  }
  console.table(rows);
  console.log(ok ? 'RESULT: the guard accepts only the right database for each instance and refuses property_mgmt.' : 'RESULT: PROBLEM (see above).');
  process.exit(ok ? 0 : 1);
})();
