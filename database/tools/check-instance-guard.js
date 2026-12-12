const { readOnly, MAIN, TEST } = require('./db');
const { verifyDatabase } = require('../../backend/config/instance');

const EXPECT = { [MAIN]: { main: true, test: false }, [TEST]: { main: false, test: true } };

(async () => {
  let ok = true;
  const rows = [];
  for (const db of Object.keys(EXPECT)) {
    const row = { database: db };
    try {
      await readOnly(db, async (q) => {
        const pool = { query: async (sql, params) => ({ rows: await q(sql, params) }) };
        for (const inst of ['main', 'test']) {
          const r = await verifyDatabase(pool, inst);
          const good = r.ok === EXPECT[db][inst];
          if (!good) ok = false;
          row[`as ${inst}`] = `${r.ok ? 'accepted' : 'refused'} (${good ? 'as expected' : 'WRONG'})`;
        }
      });
    } catch (e) {
      ok = false;
      row['as main'] = row['as test'] = `cannot connect: ${e.message}`;
    }
    rows.push(row);
  }
  console.table(rows);
  console.log(ok ? 'RESULT: the guard accepts only the right database for each instance.' : 'RESULT: PROBLEM (see above).');
  process.exit(ok ? 0 : 1);
})();
