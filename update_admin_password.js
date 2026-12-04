require('dotenv').config();
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');
(async () => {
  try {
    const hash = await bcrypt.hash('Admin@123456', 12);
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const res = await pool.query('UPDATE users SET password_hash = $1 WHERE email = $2 RETURNING id, email', [hash, 'admin@eyecare.ph']);
    console.log('Updated rows:', res.rowCount, res.rows);
    await pool.end();
  } catch (e) {
    console.error('Error:', e);
  }
})();
