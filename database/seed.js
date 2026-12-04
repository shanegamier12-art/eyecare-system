/**
 * EyeCare Database Seed Runner
 * Seeds initial admin account, services, categories, and sample products
 */
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
require('dotenv').config();

async function runSeed() {
  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    console.error('❌ Error: DATABASE_URL is not set in environment or .env file.');
    process.exit(1);
  }

  const pool = new Pool({
    connectionString,
    ssl: { rejectUnauthorized: false }
  });

  const client = await pool.connect();

  try {
    console.log('🔄 Connecting to Neon PostgreSQL for Seeding...');
    await client.query("SET timezone = 'Asia/Manila'");

    // Generate secure fresh hash for Admin@123456
    const adminPassword = process.env.INITIAL_ADMIN_PASSWORD || 'Admin@123456';
    const adminHash = await bcrypt.hash(adminPassword, 10);

    // Read seed.sql
    const seedPath = path.join(__dirname, 'seed.sql');
    let seedSql = fs.readFileSync(seedPath, 'utf8');

    // Replace fallback hash with freshly computed hash
    seedSql = seedSql.replace(
      /\$2a\$10\$8K1p\/a0dL1LXMIg9\/n8j8uL5W2X8Gk3z7R8F1l5q8f6v5G3w4Z7tW/g,
      adminHash
    );

    console.log('🌱 Seeding initial database data...');
    await client.query(seedSql);

    console.log('✅ Initial Admin created (or already exists):');
    console.log(`   Email:    admin@eyecare.ph`);
    console.log(`   Password: ${adminPassword}`);
    console.log('✅ 5 initial optical services seeded:');
    console.log('   - Eye Examination (30 mins, ₱500.00)');
    console.log('   - Eyeglass Adjustment (15 mins, ₱150.00)');
    console.log('   - Eyeglass Measurement (20 mins, ₱200.00)');
    console.log('   - Frame Fitting (15 mins, ₱150.00)');
    console.log('   - Lens Replacement (30 mins, ₱800.00)');
    console.log('✅ 4 initial product categories seeded:');
    console.log('   - Contact Lenses, Eyeglass Frames, Lenses, Optical Accessories');
    console.log('✅ Initial optical products & accessories seeded.');
    console.log('🎉 Seeding completed successfully.');
  } catch (err) {
    console.error('❌ Seeding failed:', err.message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  runSeed();
}

module.exports = { runSeed };
