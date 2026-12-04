/**
 * EyeCare Customer Controller
 * Customer profiles, history, directory, and updates
 */
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { customerCode } = require('../utils/generator');
const { logActivity, createNotification } = require('../utils/audit');

// List customers with search & pagination (Admin only)
exports.listCustomers = async (req, res) => {
  try {
    const { search = '', page = 1, limit = 15 } = req.query;
    const offset = (Math.max(1, parseInt(page, 10)) - 1) * parseInt(limit, 10);

    let queryText = `
      SELECT cp.*, u.email, u.is_active, u.created_at AS user_created_at,
             (SELECT COUNT(*) FROM appointments WHERE customer_id = cp.id) AS appointment_count,
             (SELECT COUNT(*) FROM orders WHERE customer_id = cp.id) AS order_count
      FROM customer_profiles cp
      JOIN users u ON cp.user_id = u.id
    `;
    const params = [];

    if (search.trim()) {
      params.push(`%${search.trim().toLowerCase()}%`);
      queryText += `
        WHERE LOWER(cp.first_name) LIKE $1
           OR LOWER(cp.last_name) LIKE $1
           OR LOWER(cp.customer_code) LIKE $1
           OR LOWER(u.email) LIKE $1
           OR cp.contact_number LIKE $1
      `;
    }

    queryText += ` ORDER BY cp.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(parseInt(limit, 10), offset);

    const customersResult = await db.query(queryText, params);

    // Count total matching
    let countQuery = `
      SELECT COUNT(*) 
      FROM customer_profiles cp
      JOIN users u ON cp.user_id = u.id
    `;
    const countParams = [];
    if (search.trim()) {
      countParams.push(`%${search.trim().toLowerCase()}%`);
      countQuery += `
        WHERE LOWER(cp.first_name) LIKE $1
           OR LOWER(cp.last_name) LIKE $1
           OR LOWER(cp.customer_code) LIKE $1
           OR LOWER(u.email) LIKE $1
           OR cp.contact_number LIKE $1
      `;
    }
    const totalResult = await db.query(countQuery, countParams);
    const total = parseInt(totalResult.rows[0].count, 10);

    return res.json({
      success: true,
      data: customersResult.rows,
      meta: {
        total,
        page: parseInt(page, 10),
        limit: parseInt(limit, 10),
        totalPages: Math.ceil(total / parseInt(limit, 10))
      }
    });
  } catch (err) {
    console.error('List customers error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve customers.' });
  }
};

// Create a new customer profile manually (Admin)
exports.createCustomer = async (req, res) => {
  const client = await db.getClient();
  try {
    const {
      email,
      password = 'Customer@123',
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
    } = req.body;

    if (!email || !first_name || !last_name || !contact_number || !date_of_birth || !gender || !address_line || !city || !province) {
      return res.status(400).json({ success: false, message: 'Missing required customer profile fields.' });
    }

    await client.query('BEGIN');

    // Duplicate checks
    const checkEmail = await client.query('SELECT id FROM users WHERE email = $1', [email.trim().toLowerCase()]);
    if (checkEmail.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ success: false, message: 'A user with this email address already exists.' });
    }

    const checkPhone = await client.query('SELECT id FROM customer_profiles WHERE contact_number = $1', [contact_number.trim()]);
    if (checkPhone.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ success: false, message: 'A customer with this contact number already exists.' });
    }

    const password_hash = await bcrypt.hash(password, 10);
    const userRes = await client.query(
      `INSERT INTO users (email, password_hash, role, is_active)
       VALUES ($1, $2, 'CUSTOMER', TRUE)
       RETURNING id, email, role`,
      [email.trim().toLowerCase(), password_hash]
    );

    const generatedCode = customerCode();
    const profileRes = await client.query(
      `INSERT INTO customer_profiles (
        user_id, customer_code, first_name, middle_name, last_name,
        contact_number, date_of_birth, gender, address_line, city, province, postal_code
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING *`,
      [
        userRes.rows[0].id,
        generatedCode,
        first_name.trim(),
        middle_name ? middle_name.trim() : null,
        last_name.trim(),
        contact_number.trim(),
        date_of_birth,
        gender,
        address_line.trim(),
        city.trim(),
        province.trim(),
        postal_code ? postal_code.trim() : null
      ]
    );

    await client.query('COMMIT');

    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: req.session.user.role,
      action: 'ADMIN_CREATE_CUSTOMER',
      module: 'CUSTOMERS',
      record_id: profileRes.rows[0].id,
      description: `Admin created customer profile for ${email} (${generatedCode})`,
      ip_address: req.ip
    });

    return res.status(201).json({
      success: true,
      message: 'Customer profile registered successfully.',
      data: profileRes.rows[0]
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Create customer error:', err);
    return res.status(500).json({ success: false, message: 'Failed to create customer: ' + err.message });
  } finally {
    client.release();
  }
};

// Shared helper to fetch unified clinical & order bundle for a customer profile ID
async function fetchCustomerBundle(customerId) {
  const profileRes = await db.query(
    `SELECT cp.*, u.email, u.is_active, u.created_at AS account_created_at
     FROM customer_profiles cp
     JOIN users u ON cp.user_id = u.id
     WHERE cp.id = $1`,
    [customerId]
  );

  if (profileRes.rows.length === 0) {
    return null;
  }

  const customer = profileRes.rows[0];

  const [appointmentsRes, examsRes, prescriptionsRes, ordersRes] = await Promise.all([
    db.query(
      `SELECT a.*,
              COALESCE(
                json_agg(
                  json_build_object(
                    'service_id', s.id,
                    'service_name', s.name,
                    'price', aps.service_price_snapshot,
                    'duration_minutes', aps.duration_minutes_snapshot
                  )
                ) FILTER (WHERE s.id IS NOT NULL), '[]'
              ) AS services
       FROM appointments a
       LEFT JOIN appointment_services aps ON a.id = aps.appointment_id
       LEFT JOIN services s ON aps.service_id = s.id
       WHERE a.customer_id = $1
       GROUP BY a.id
       ORDER BY a.appointment_date DESC, a.appointment_time DESC`,
      [customerId]
    ),
    db.query(
      `SELECT er.*, a.appointment_code
       FROM examination_records er
       LEFT JOIN appointments a ON er.appointment_id = a.id
       WHERE er.customer_id = $1
       ORDER BY er.examination_date DESC, er.created_at DESC`,
      [customerId]
    ),
    db.query(
      `SELECT p.*, er.examination_code, er.appointment_id
       FROM prescriptions p
       LEFT JOIN examination_records er ON p.examination_id = er.id
       WHERE p.customer_id = $1
       ORDER BY p.prescription_date DESC, p.created_at DESC`,
      [customerId]
    ),
    db.query(
      `SELECT o.*, p.prescription_code,
              COALESCE(
                json_agg(
                  json_build_object(
                    'item_id', oi.id,
                    'product_id', pr.id,
                    'product_name', pr.name,
                    'sku', pr.sku,
                    'image_path', pr.image_path,
                    'quantity', oi.quantity,
                    'unit_price', oi.unit_price,
                    'line_total', oi.line_total
                  )
                ) FILTER (WHERE pr.id IS NOT NULL), '[]'
              ) AS items
       FROM orders o
       LEFT JOIN prescriptions p ON o.prescription_id = p.id
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN products pr ON oi.product_id = pr.id
       WHERE o.customer_id = $1
       GROUP BY o.id, p.prescription_code
       ORDER BY o.order_date DESC, o.created_at DESC`,
      [customerId]
    )
  ]);

  const appointments = appointmentsRes.rows;
  const examinations = examsRes.rows;
  const prescriptions = prescriptionsRes.rows;
  const orders = ordersRes.rows;

  // Group each appointment with its examination(s) and linked prescription(s)
  const rxByExamId = new Map();
  for (const rx of prescriptions) {
    if (rx.examination_id) {
      if (!rxByExamId.has(rx.examination_id)) rxByExamId.set(rx.examination_id, []);
      rxByExamId.get(rx.examination_id).push(rx);
    }
  }

  const examsByApptId = new Map();
  const unlinkedExaminations = [];
  for (const exam of examinations) {
    const linkedPrescriptions = rxByExamId.get(exam.id) || [];
    const enrichedExam = { ...exam, prescriptions: linkedPrescriptions };
    if (exam.appointment_id) {
      if (!examsByApptId.has(exam.appointment_id)) examsByApptId.set(exam.appointment_id, []);
      examsByApptId.get(exam.appointment_id).push(enrichedExam);
    } else {
      unlinkedExaminations.push(enrichedExam);
    }
  }

  const unified_visits = appointments.map((appt) => {
    const apptExams = examsByApptId.get(appt.id) || [];
    return {
      ...appt,
      examinations: apptExams
    };
  });

  const unlinked_prescriptions = prescriptions.filter((rx) => !rx.examination_id);

  return {
    profile: customer,
    appointments,
    examinations,
    prescriptions,
    orders,
    unified_visits,
    unlinked_examinations: unlinkedExaminations,
    unlinked_prescriptions
  };
}

// Get single customer profile and full history
exports.getCustomerById = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      return res.status(400).json({ success: false, message: 'Invalid customer ID.' });
    }

    // Role check: customer can only view own profile
    if (req.session.user.role === 'CUSTOMER') {
      const myProfile = await db.query('SELECT id FROM customer_profiles WHERE user_id = $1', [req.session.user.id]);
      if (myProfile.rows.length === 0 || myProfile.rows[0].id !== id) {
        return res.status(403).json({ success: false, message: 'Access denied: You can only view your own profile.' });
      }
    }

    const bundle = await fetchCustomerBundle(id);
    if (!bundle) {
      return res.status(404).json({ success: false, message: 'Customer profile not found.' });
    }

    return res.json({
      success: true,
      data: bundle
    });
  } catch (err) {
    console.error('Get customer by id error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve customer history.' });
  }
};

// Get logged-in portal customer's unified clinical & order records
exports.getPortalRecords = async (req, res) => {
  try {
    const myProfile = await db.query('SELECT id FROM customer_profiles WHERE user_id = $1', [req.session.user.id]);
    if (myProfile.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Customer profile not found.' });
    }
    const bundle = await fetchCustomerBundle(myProfile.rows[0].id);
    return res.json({ success: true, data: bundle });
  } catch (err) {
    console.error('Get portal records error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve customer records.' });
  }
};

// Update customer profile
exports.updateCustomer = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      return res.status(400).json({ success: false, message: 'Invalid customer ID.' });
    }

    // Role check: customer can only edit own profile
    if (req.session.user.role === 'CUSTOMER') {
      const myProfile = await db.query('SELECT id FROM customer_profiles WHERE user_id = $1', [req.session.user.id]);
      if (myProfile.rows.length === 0 || myProfile.rows[0].id !== id) {
        return res.status(403).json({ success: false, message: 'Access denied: You can only update your own profile.' });
      }
    }

    const {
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
    } = req.body;

    const updateRes = await db.query(
      `UPDATE customer_profiles
       SET first_name = COALESCE($1, first_name),
           middle_name = COALESCE($2, middle_name),
           last_name = COALESCE($3, last_name),
           contact_number = COALESCE($4, contact_number),
           date_of_birth = COALESCE($5, date_of_birth),
           gender = COALESCE($6, gender),
           address_line = COALESCE($7, address_line),
           city = COALESCE($8, city),
           province = COALESCE($9, province),
           postal_code = COALESCE($10, postal_code),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $11
       RETURNING *`,
      [
        first_name?.trim(),
        middle_name ? middle_name.trim() : null,
        last_name?.trim(),
        contact_number?.trim(),
        date_of_birth,
        gender,
        address_line?.trim(),
        city?.trim(),
        province?.trim(),
        postal_code ? postal_code.trim() : null,
        id
      ]
    );

    if (updateRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Customer profile not found.' });
    }

    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: req.session.user.role,
      action: 'UPDATE_CUSTOMER_PROFILE',
      module: 'CUSTOMERS',
      record_id: id,
      description: `Updated customer profile ID ${id}`,
      ip_address: req.ip
    });

    return res.json({
      success: true,
      message: 'Profile updated successfully.',
      data: updateRes.rows[0]
    });
  } catch (err) {
    console.error('Update customer error:', err);
    return res.status(500).json({ success: false, message: 'Failed to update profile: ' + err.message });
  }
};

const VALID_GENDERS = ['Male', 'Female', 'Other', 'Prefer not to say'];

// Get logged-in portal user's profile (strictly scoped to req.session.user.id)
exports.getPortalProfile = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const result = await db.query(
      `SELECT u.id AS user_id, u.email, u.role, u.is_active, u.last_login_at,
              cp.id AS customer_id, cp.customer_code, cp.first_name, cp.middle_name, cp.last_name,
              cp.contact_number, cp.date_of_birth, cp.gender,
              cp.address_line, cp.city, cp.province, cp.postal_code
       FROM users u
       LEFT JOIN customer_profiles cp ON cp.user_id = u.id
       WHERE u.id = $1`,
      [userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'User account not found.' });
    }

    const row = result.rows[0];
    const profile = {
      user_id: row.user_id,
      customer_id: row.customer_id,
      customer_code: row.customer_code || '',
      email: row.email,
      role: row.role,
      first_name: row.first_name || '',
      middle_name: row.middle_name || '',
      last_name: row.last_name || '',
      full_name: `${row.first_name || ''} ${row.last_name || ''}`.trim(),
      contact_number: row.contact_number || '',
      date_of_birth: row.date_of_birth ? new Date(row.date_of_birth).toISOString().slice(0, 10) : '',
      gender: row.gender || 'Prefer not to say',
      address_line: row.address_line || '',
      city: row.city || '',
      province: row.province || '',
      postal_code: row.postal_code || ''
    };

    return res.json({ success: true, profile });
  } catch (err) {
    console.error('Get portal profile error:', err);
    return res.status(500).json({ success: false, message: 'Failed to load profile.' });
  }
};

// Update logged-in portal user's profile (strictly scoped to req.session.user.id)
exports.updatePortalProfile = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const body = req.body || {};

    const first_name = String(body.first_name || '').trim();
    const middle_name = body.middle_name ? String(body.middle_name).trim() : null;
    const last_name = String(body.last_name || '').trim();
    const contact_number = String(body.contact_number || body.phone || '').trim();
    const date_of_birth = String(body.date_of_birth || body.birth_date || '').trim();
    const gender = String(body.gender || '').trim();
    const address_line = String(body.address_line || body.address || '').trim();
    const city = String(body.city || '').trim();
    const province = String(body.province || '').trim();
    const postal_code = body.postal_code ? String(body.postal_code).trim() : null;

    if (!first_name || !last_name || !contact_number || !date_of_birth || !gender || !address_line || !city || !province) {
      return res.status(400).json({ success: false, message: 'Please complete all required profile fields.' });
    }
    if (!VALID_GENDERS.includes(gender)) {
      return res.status(400).json({ success: false, message: 'Invalid gender selection.' });
    }

    const updateRes = await db.query(
      `UPDATE customer_profiles
       SET first_name = $1,
           middle_name = $2,
           last_name = $3,
           contact_number = $4,
           date_of_birth = $5,
           gender = $6,
           address_line = $7,
           city = $8,
           province = $9,
           postal_code = $10,
           updated_at = CURRENT_TIMESTAMP
       WHERE user_id = $11
       RETURNING id, user_id, customer_code, first_name, middle_name, last_name,
                 contact_number, date_of_birth, gender, address_line, city, province, postal_code`,
      [
        first_name,
        middle_name,
        last_name,
        contact_number,
        date_of_birth,
        gender,
        address_line,
        city,
        province,
        postal_code,
        userId
      ]
    );

    if (updateRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Customer profile not found for this account.' });
    }

    const updated = updateRes.rows[0];
    const fullName = `${updated.first_name} ${updated.last_name}`.trim();
    if (req.session.user) {
      req.session.user.name = fullName;
    }

    await logActivity({
      actor_user_id: userId,
      actor_role: req.session.user.role,
      action: 'UPDATE_PORTAL_PROFILE',
      module: 'CUSTOMERS',
      record_id: updated.id,
      description: `Customer updated own profile (${updated.customer_code})`,
      ip_address: req.ip
    }).catch(() => {});

    return res.json({
      success: true,
      message: 'Profile information updated successfully.',
      profile: {
        ...updated,
        email: req.session.user.email,
        full_name: fullName,
        date_of_birth: updated.date_of_birth ? new Date(updated.date_of_birth).toISOString().slice(0, 10) : ''
      }
    });
  } catch (err) {
    console.error('Update portal profile error:', err);
    return res.status(500).json({ success: false, message: 'Failed to update profile.' });
  }
};

// Change logged-in portal user's password (strictly scoped to req.session.user.id)
exports.changePortalPassword = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const { currentPassword, newPassword, confirmPassword } = req.body || {};

    if (!currentPassword || !newPassword || !confirmPassword) {
      return res.status(400).json({ success: false, message: 'All password fields are required.' });
    }
    if (String(newPassword).length < 8) {
      return res.status(400).json({ success: false, message: 'New password must be at least 8 characters long.' });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ success: false, message: 'New password and confirmation do not match.' });
    }

    const userRes = await db.query('SELECT id, password_hash FROM users WHERE id = $1', [userId]);
    if (userRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'User account not found.' });
    }

    const match = await bcrypt.compare(currentPassword, userRes.rows[0].password_hash);
    if (!match) {
      return res.status(401).json({ success: false, message: 'Current password is incorrect.' });
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    await db.query(
      'UPDATE users SET password_hash = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
      [newHash, userId]
    );

    await logActivity({
      actor_user_id: userId,
      actor_role: req.session.user.role,
      action: 'CHANGE_PORTAL_PASSWORD',
      module: 'AUTH',
      record_id: userId,
      description: 'Customer changed account password via portal',
      ip_address: req.ip
    }).catch(() => {});

    return res.json({ success: true, message: 'Password updated successfully.' });
  } catch (err) {
    console.error('Change portal password error:', err);
    return res.status(500).json({ success: false, message: 'Failed to update password.' });
  }
};
