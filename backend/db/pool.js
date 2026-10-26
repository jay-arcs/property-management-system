require('dotenv').config();
const { Pool, types } = require('pg');

// Keep SQL DATE values as plain 'YYYY-MM-DD' strings (no JS timezone shifting).
types.setTypeParser(1082, (v) => v);

// One shared connection pool. All queries elsewhere MUST be parameterized: pool.query(sql, [values])
const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  max: 10,
  idleTimeoutMillis: 30000,
});

pool.on('error', (err) => console.error('Unexpected DB pool error:', err.message));

module.exports = pool;
