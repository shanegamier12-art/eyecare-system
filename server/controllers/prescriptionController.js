/**
 * EyeCare Prescriptions Controller
 * Connected to examination records/customers.
 * CRUD, printable optical prescription views, and patient access.
 */
const db = require('../config/db');
const { prescriptionCode } = require('../utils/generator');
const { logActivity, createNotification } = require('../utils/audit');

// List prescriptions
exports.listPrescriptions = async (req, res) => {
  try {
    const { customer_id, search, page = 1, limit = 20 } = req.query;
    const offset = (Math.max(1, parseInt(page, 10)) - 1) * parseInt(limit, 10);

    let queryText = `
      SELECT p.*, cp.customer_code, cp.first_name, cp.last_name, cp.contact_number, er.examination_code
      FROM prescriptions p
      JOIN customer_profiles cp ON p.customer_id = cp.id
      LEFT JOIN examination_records er ON p.examination_id = er.id
      WHERE 1=1
    `;
    const params = [];

    if (req.session.user.role === 'CUSTOMER') {
      params.push(req.session.user.customer_id);
      queryText += ` AND p.customer_id = $${params.length}`;
    } else if (customer_id) {
      params.push(parseInt(customer_id, 10));
      queryText += ` AND p.customer_id = $${params.length}`;
    }

    if (search && search.trim()) {
      params.push(`%${search.trim().toLowerCase()}%`);
      queryText += ` AND (
        LOWER(p.prescription_code) LIKE $${params.length}
        OR LOWER(cp.first_name) LIKE $${params.length}
        OR LOWER(cp.last_name) LIKE $${params.length}
        OR LOWER(p.optometrist_name) LIKE $${params.length}
      )`;
    }

    queryText += ` ORDER BY p.prescription_date DESC, p.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(parseInt(limit, 10), offset);

    const result = await db.query(queryText, params);

    // Count
    let countQuery = `
      SELECT COUNT(*)
      FROM prescriptions p
      JOIN customer_profiles cp ON p.customer_id = cp.id
      WHERE 1=1
    `;
    const countParams = [];
    if (req.session.user.role === 'CUSTOMER') {
      countParams.push(req.session.user.customer_id);
      countQuery += ` AND p.customer_id = $${countParams.length}`;
    } else if (customer_id) {
      countParams.push(parseInt(customer_id, 10));
      countQuery += ` AND p.customer_id = $${countParams.length}`;
    }
    if (search && search.trim()) {
      countParams.push(`%${search.trim().toLowerCase()}%`);
      countQuery += ` AND (
        LOWER(p.prescription_code) LIKE $${countParams.length}
        OR LOWER(cp.first_name) LIKE $${countParams.length}
        OR LOWER(cp.last_name) LIKE $${countParams.length}
        OR LOWER(p.optometrist_name) LIKE $${countParams.length}
      )`;
    }
    const countRes = await db.query(countQuery, countParams);
    const total = parseInt(countRes.rows[0].count, 10);

    return res.json({
      success: true,
      data: result.rows,
      meta: {
        total,
        page: parseInt(page, 10),
        limit: parseInt(limit, 10),
        totalPages: Math.ceil(total / parseInt(limit, 10))
      }
    });
  } catch (err) {
    console.error('List prescriptions error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve prescriptions.' });
  }
};

// Get single prescription
exports.getPrescriptionById = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const result = await db.query(
      `SELECT p.*, cp.customer_code, cp.first_name, cp.middle_name, cp.last_name, cp.date_of_birth, cp.gender,
              cp.contact_number, cp.address_line, cp.city, cp.province, er.examination_code
       FROM prescriptions p
       JOIN customer_profiles cp ON p.customer_id = cp.id
       LEFT JOIN examination_records er ON p.examination_id = er.id
       WHERE p.id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Prescription not found.' });
    }

    const rx = result.rows[0];
    if (req.session.user.role === 'CUSTOMER' && rx.customer_id !== req.session.user.customer_id) {
      return res.status(403).json({ success: false, message: 'Unauthorized to view this prescription.' });
    }

    return res.json({ success: true, data: rx });
  } catch (err) {
    console.error('Get prescription error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve prescription.' });
  }
};

// Create prescription (Admin only)
exports.createPrescription = async (req, res) => {
  try {
    const {
      customer_id,
      examination_id,
      prescription_date,
      optometrist_name,
      od_sph,
      od_cyl,
      od_axis,
      os_sph,
      os_cyl,
      os_axis,
      add_power,
      pd_mm,
      notes
    } = req.body;

    if (!customer_id || !optometrist_name) {
      return res.status(400).json({ success: false, message: 'Customer and Optometrist name are required.' });
    }

    const code = prescriptionCode();
    const result = await db.query(
      `INSERT INTO prescriptions (
        prescription_code, customer_id, examination_id, prescription_date,
        optometrist_name, od_sph, od_cyl, od_axis, os_sph, os_cyl, os_axis,
        add_power, pd_mm, notes, created_by_user_id
      ) VALUES ($1, $2, $3, COALESCE($4, CURRENT_DATE), $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
      RETURNING *`,
      [
        code,
        parseInt(customer_id, 10),
        examination_id ? parseInt(examination_id, 10) : null,
        prescription_date || null,
        optometrist_name.trim(),
        od_sph || null,
        od_cyl || null,
        od_axis || null,
        os_sph || null,
        os_cyl || null,
        os_axis || null,
        add_power || null,
        pd_mm || null,
        notes ? notes.trim() : null,
        req.session.user.id
      ]
    );

    const rx = result.rows[0];

    // Notify customer
    const custUser = await db.query('SELECT user_id FROM customer_profiles WHERE id = $1', [parseInt(customer_id, 10)]);
    if (custUser.rows.length > 0) {
      await createNotification({
        recipient_user_id: custUser.rows[0].user_id,
        category: 'PRESCRIPTION',
        title: 'New Optical Prescription Issued',
        message: `Your optical prescription (${code}) is now ready for viewing and printing.`,
        reference_type: 'PRESCRIPTION',
        reference_id: rx.id
      });
    }

    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: 'ADMIN',
      action: 'CREATE_PRESCRIPTION',
      module: 'PRESCRIPTIONS',
      record_id: rx.id,
      description: `Issued optical prescription ${code} for customer ID ${customer_id}`,
      ip_address: req.ip
    });

    return res.status(201).json({ success: true, message: `Prescription ${code} issued.`, data: rx });
  } catch (err) {
    console.error('Create prescription error:', err);
    return res.status(500).json({ success: false, message: 'Failed to issue prescription.' });
  }
};

// Update prescription (Admin only)
exports.updatePrescription = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const {
      prescription_date,
      optometrist_name,
      od_sph,
      od_cyl,
      od_axis,
      os_sph,
      os_cyl,
      os_axis,
      add_power,
      pd_mm,
      notes
    } = req.body;

    const result = await db.query(
      `UPDATE prescriptions
       SET prescription_date = COALESCE($1, prescription_date),
           optometrist_name = COALESCE($2, optometrist_name),
           od_sph = COALESCE($3, od_sph),
           od_cyl = COALESCE($4, od_cyl),
           od_axis = COALESCE($5, od_axis),
           os_sph = COALESCE($6, os_sph),
           os_cyl = COALESCE($7, os_cyl),
           os_axis = COALESCE($8, os_axis),
           add_power = COALESCE($9, add_power),
           pd_mm = COALESCE($10, pd_mm),
           notes = COALESCE($11, notes),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $12
       RETURNING *`,
      [
        prescription_date || null,
        optometrist_name?.trim() || null,
        od_sph || null,
        od_cyl || null,
        od_axis || null,
        os_sph || null,
        os_cyl || null,
        os_axis || null,
        add_power || null,
        pd_mm || null,
        notes !== undefined ? notes?.trim() : null,
        id
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Prescription not found.' });
    }

    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: 'ADMIN',
      action: 'UPDATE_PRESCRIPTION',
      module: 'PRESCRIPTIONS',
      record_id: id,
      description: `Updated optical prescription ID ${id}`,
      ip_address: req.ip
    });

    return res.json({ success: true, message: 'Prescription updated.', data: result.rows[0] });
  } catch (err) {
    console.error('Update prescription error:', err);
    return res.status(500).json({ success: false, message: 'Failed to update prescription.' });
  }
};
