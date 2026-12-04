/**
 * EyeCare Authentication Controller
 */
const bcrypt = require('bcryptjs');



const crypto = require('crypto');
const { logActivity } = require('../utils/audit');
const { customerCode } = require('../utils/generator');
const db = require('../config/db');

// Register a new customer account
exports.register = async (req, res) => {
  let client;
  try {
    const body = req.body || {};
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const first_name = String(body.first_name || '').trim();
    const middle_name = body.middle_name ? String(body.middle_name).trim() : null;
    const last_name = String(body.last_name || '').trim();
    const contact_number = String(body.contact_number || '').trim();
    const date_of_birth = String(body.date_of_birth || '').trim();
    const gender = String(body.gender || 'Prefer not to say').trim();
    const address_line = String(body.address_line || body.address || '').trim();
    const city = String(body.city || 'Manila').trim();
    const province = String(body.province || 'Metro Manila').trim();
    const postal_code = body.postal_code ? String(body.postal_code).trim() : null;

    if (!email || !password || !first_name || !last_name || !contact_number || !date_of_birth || !address_line) {
      return res.status(400).json({ success: false, message: 'Please complete all required registration fields.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters long.' });
    }

    client = await db.pool.connect();
    await client.query('BEGIN');

    const existingEmail = await client.query('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [email]);
    if (existingEmail.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ success: false, message: 'An account with this email already exists.' });
    }

    const password_hash = await bcrypt.hash(password, 10);
    const userRes = await client.query(
      `INSERT INTO users (email, password_hash, role, is_active)
       VALUES ($1, $2, 'CUSTOMER', TRUE)
       RETURNING id, email, role`,
      [email, password_hash]
    );
    const newUser = userRes.rows[0];
    const generatedCode = customerCode();

    const profileRes = await client.query(
      `INSERT INTO customer_profiles (
        user_id, customer_code, first_name, middle_name, last_name,
        contact_number, date_of_birth, gender, address_line, city, province, postal_code
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING id, customer_code`,
      [
        newUser.id,
        generatedCode,
        first_name,
        middle_name,
        last_name,
        contact_number,
        date_of_birth,
        gender,
        address_line,
        city,
        province,
        postal_code
      ]
    );

    await client.query('COMMIT');

    await logActivity({
      actor_user_id: newUser.id,
      actor_role: 'CUSTOMER',
      action: 'USER_REGISTER',
      module: 'AUTH',
      record_id: newUser.id,
      description: `Customer registered: ${email} (${profileRes.rows[0].customer_code})`,
      ip_address: req.ip
    }).catch(() => {});

    return res.status(201).json({
      success: true,
      message: 'Registration successful.',
      user: {
        id: newUser.id,
        email: newUser.email,
        role: newUser.role,
        customer_id: profileRes.rows[0].id,
        customer_code: profileRes.rows[0].customer_code
      }
    });
  } catch (err) {
    if (client) {
      await client.query('ROLLBACK').catch(() => {});
    }
    console.error('Registration error:', err);
    return res.status(500).json({ success: false, message: 'Failed to process registration: ' + err.message });
  } finally {
    if (client) {
      client.release();
    }
  }
};

// Login user - fixed syntax
exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Please provide both email and password.' });
    }

    const userRes = await db.query(
      `SELECT u.id, u.email, u.password_hash, u.role, u.is_active,
              cp.id AS customer_id, cp.customer_code, cp.first_name, cp.last_name
       FROM users u
       LEFT JOIN customer_profiles cp ON u.id = cp.user_id
       WHERE LOWER(u.email) = LOWER($1)`,
      [email.trim()]
    );

    if (userRes.rows.length === 0) {
      // Log failed login attempt (no such user)
      await logActivity({
        actor_user_id: null,
        actor_role: null,
        action: 'FAILED_LOGIN',
        module: 'AUTH',
        record_id: null,
        description: `Failed login attempt for unknown email: ${email.trim()}`,
        ip_address: req.ip
      });
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    const user = userRes.rows[0];

    if (!user.is_active) {
      return res.status(403).json({ success: false, message: 'Your account has been deactivated. Please contact EyeCare administration.' });
    }

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      // Log failed login attempt (wrong password)
      await logActivity({
        actor_user_id: user.id,
        actor_role: user.role,
        action: 'FAILED_LOGIN',
        module: 'AUTH',
        record_id: user.id,
        description: `Failed login attempt: incorrect password for ${email.trim()}`,
        ip_address: req.ip
      });
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    // Update last_login_at
    await db.query('UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = $1', [user.id]);

    const displayName = user.role === 'ADMIN' ? 'Administrator' : `${user.first_name || ''} ${user.last_name || ''}`.trim();

    // Regenerate session to prevent fixation
    const oldCsrf = req.session.csrfToken;
    req.session.regenerate((err) => {
      if (err) {
        console.error('Session regeneration error:', err);
        return res.status(500).json({ success: false, message: 'Session error.' });
      }
      // Preserve or create CSRF token in the new session
      req.session.csrfToken = oldCsrf || crypto.randomBytes(24).toString('hex');
      // Store user data in new session
      req.session.user = {
        id: user.id,
        email: user.email,
        role: user.role,
        customer_id: user.customer_id,
        customer_code: user.customer_code,
        name: displayName
      };

      // Ensure session is saved before responding
      req.session.save((saveErr) => {
        if (saveErr) {
          console.error('Session save error:', saveErr);
          return res.status(500).json({ success: false, message: 'Session save error.' });
        }
        // Log login activity (ignore errors, still return success)
        logActivity({
          actor_user_id: user.id,
          actor_role: user.role,
          action: 'USER_LOGIN',
          module: 'AUTH',
          record_id: user.id,
          description: `User logged in: ${user.email} (${user.role})`,
          ip_address: req.ip
        })
          .catch((logErr) => {
            console.error('Login activity log error:', logErr);
          })
          .finally(() => {
            return res.json({ success: true, message: 'Login successful.', user: req.session.user });
          });
      });
    });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ success: false, message: 'Authentication error: ' + err.message });
  }
};

// Logout user
exports.logout = async (req, res) => {
  const user = req.session?.user;
  if (user) {
    await logActivity({
      actor_user_id: user.id,
      actor_role: user.role,
      action: 'USER_LOGOUT',
      module: 'AUTH',
      record_id: user.id,
      description: `User logged out: ${user.email}`,
      ip_address: req.ip
    });
  }
  req.session.destroy((err) => {
    if (err) {
      return res.status(500).json({ success: false, message: 'Could not log out. Please try again.' });
    }
    res.clearCookie('eyecare.sid');
    return res.json({ success: true, message: 'Logged out successfully.' });
  });
};

// Get current authenticated user
exports.getCurrentUser = async (req, res) => {
  if (!req.session?.user) {
    return res.json({ success: true, user: null });
  }
  try {
    const userRes = await db.query(
      `SELECT u.id, u.email, u.role, u.is_active, u.last_login_at,
              cp.id AS customer_id, cp.customer_code, cp.first_name, cp.middle_name, cp.last_name,
              cp.contact_number, cp.date_of_birth, cp.gender, cp.address_line, cp.city, cp.province, cp.postal_code
       FROM users u
       LEFT JOIN customer_profiles cp ON u.id = cp.user_id
       WHERE u.id = $1`,
      [req.session.user.id]
    );
    if (userRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    const u = userRes.rows[0];
    const userPayload = {
      id: u.id,
      email: u.email,
      role: u.role,
      is_active: u.is_active,
      last_login_at: u.last_login_at,
      name: u.role === 'ADMIN' ? 'Administrator' : `${u.first_name || ''} ${u.last_name || ''}`.trim(),
      customer: u.customer_id ? {
        id: u.customer_id,
        customer_code: u.customer_code,
        first_name: u.first_name,
        middle_name: u.middle_name,
        last_name: u.last_name,
        contact_number: u.contact_number,
        date_of_birth: u.date_of_birth,
        gender: u.gender,
        address_line: u.address_line,
        city: u.city,
        province: u.province,
        postal_code: u.postal_code
      } : null
    };
    return res.json({ success: true, user: userPayload });
  } catch (err) {
    console.error('Error fetching current user:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve user session.' });
  }
};
