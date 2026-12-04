/**
 * EyeCare Database Connection Pool
 * Robust connection to Neon PostgreSQL with SSL support and graceful error handling
 */
const { Pool } = require('pg');
require('dotenv').config();

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  console.warn('⚠️ Warning: DATABASE_URL is not defined in environment variables. Database queries will fail.');
}

const pool = new Pool({
  connectionString,
  ssl: connectionString && connectionString.includes('sslmode=disable') 
    ? false 
    : { rejectUnauthorized: false },
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

pool.on('connect', (client) => {
  client.query("SET timezone = 'Asia/Manila'");
});

pool.on('error', (err) => {
  console.error('❌ Unexpected error on idle PostgreSQL client:', err);
});

module.exports = {
  query: (text, params) => pool.query(text, params),
  pool,
  getClient: () => pool.connect()
};
