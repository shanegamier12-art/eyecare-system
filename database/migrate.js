/**
 * EyeCare Database Migration Runner
 * Executes database/schema.sql and database/migrations against Neon PostgreSQL
 */
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
require('dotenv').config();

async function runMigrations() {
  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    console.error('❌ Error: DATABASE_URL is not set in environment or .env file.');
    console.error('Please configure your Neon connection string in .env:');
    console.error('DATABASE_URL=postgresql://[user]:[password]@[neon-host]/[dbname]?sslmode=require');
    process.exit(1);
  }

  const pool = new Pool({
    connectionString,
    ssl: { rejectUnauthorized: false }
  });

  const client = await pool.connect();

  try {
    console.log('🔄 Connecting to Neon PostgreSQL...');
    await client.query("SET timezone = 'Asia/Manila'");

    const schemaPath = path.join(__dirname, 'schema.sql');
    if (!fs.existsSync(schemaPath)) {
      throw new Error(`Schema file not found at ${schemaPath}`);
    }

    console.log('📜 Executing schema.sql...');
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    await client.query(schemaSql);
    console.log('✅ Base schema successfully applied.');

    // Execute migrations directory if any incremental scripts exist
    const migrationsDir = path.join(__dirname, 'migrations');
    if (fs.existsSync(migrationsDir)) {
      const files = fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql')).sort();
      for (const file of files) {
        console.log(`⏩ Executing migration: ${file}...`);
        const migrationSql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
        await client.query(migrationSql);
      }
      console.log(`✅ All ${files.length} migration(s) executed successfully.`);
    }

    console.log('🎉 Database migrations finished with 0 errors.');
  } catch (err) {
    console.error('❌ Migration failed:', err.message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  runMigrations();
}

module.exports = { runMigrations };
