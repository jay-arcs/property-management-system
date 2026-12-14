require('../config/env');                   // the one settings file chosen at start-up (Phase 5, D1)
const { Pool, types } = require('pg');

types.setTypeParser(1082, (v) => v);

const cloud = process.env.PMS_INSTANCE === 'cloud';

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  // A hosted database is reached over the internet: encrypt and check its certificate
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
  // Serverless: many short-lived copies of the app may run at once, so each keeps only a few connections
  max: cloud ? 3 : 10,
  idleTimeoutMillis: cloud ? 10000 : 30000,
});

pool.on('error', (err) => console.error('Unexpected DB pool error:', err.message));

module.exports = pool;
