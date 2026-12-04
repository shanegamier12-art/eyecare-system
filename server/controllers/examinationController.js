/**
 * EyeCare Examination Records Controller
 * Admin-only CRUD for recording optometrist-provided eyesight measurements.
 * Strictly optical: OD/OS SPH, CYL, Axis, ADD, PD. No pathology/medical diagnosis tracking.
 */
const db = require('../config/db');
const { examinationCode } = require('../utils/generator');
const { logActivity, createNotification } = require('../utils/audit');

// List examination records
exports.listExaminations = async (req, res) => {
  try {
    const { customer_id, search, page = 1, limit = 20 } = req.query;
    const offset = (Math.max(1, parseInt(page, 10)) - 1) * parseInt(limit, 10);

    let queryText = `
      SELECT er.*, cp.customer_code, cp.first_name, cp.last_name, cp.contact_number, a.appointment_code
      FROM examination_records er
      JOIN customer_profiles cp ON er.customer_id = cp.id
      LEFT JOIN appointments a ON er.appointment_id = a.id
      WHERE 1=1
    `;
    const params = [];

    // Customers can only view their own examination records
    if (req.session.user.role === 'CUSTOMER') {
      params.push(req.session.user.customer_id);
      queryText += ` AND er.customer_id = $${params.length}`;
    } else if (customer_id) {
      params.push(parseInt(customer_id, 10));
      queryText += ` AND er.customer_id = $${params.length}`;
    }

    if (search && search.trim()) {
      params.push(`%${search.trim().toLowerCase()}%`);
      queryText += ` AND (
        LOWER(er.examination_code) LIKE $${params.length}
        OR LOWER(cp.first_name) LIKE $${params.length}
        OR LOWER(cp.last_name) LIKE $${params.length}
        OR LOWER(er.optometrist_name) LIKE $${params.length}
      )`;
    }

    queryText += ` ORDER BY er.examination_date DESC, er.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(parseInt(limit, 10), offset);

    const result = await db.query(queryText, params);

    // Count
    let countQuery = `
      SELECT COUNT(*)
      FROM examination_records er
      JOIN customer_profiles cp ON er.customer_id = cp.id
      WHERE 1=1
    `;
    const countParams = [];
    if (req.session.user.role === 'CUSTOMER') {
      countParams.push(req.session.user.customer_id);
      countQuery += ` AND er.customer_id = $${countParams.length}`;
    } else if (customer_id) {
      countParams.push(parseInt(customer_id, 10));
      countQuery += ` AND er.customer_id = $${countParams.length}`;
    }
    if (search && search.trim()) {
      countParams.push(`%${search.trim().toLowerCase()}%`);
      countQuery += ` AND (
        LOWER(er.examination_code) LIKE $${countParams.length}
        OR LOWER(cp.first_name) LIKE $${countParams.length}
        OR LOWER(cp.last_name) LIKE $${countParams.length}
        OR LOWER(er.optometrist_name) LIKE $${countParams.length}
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
    console.error('List examinations error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve examination records.' });
  }
};

// Get single examination record
exports.getExaminationById = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const result = await db.query(
      `SELECT er.*, cp.customer_code, cp.first_name, cp.last_name, cp.date_of_birth, cp.gender, cp.contact_number,
              a.appointment_code, a.appointment_date, a.appointment_time
       FROM examination_records er
       JOIN customer_profiles cp ON er.customer_id = cp.id
       LEFT JOIN appointments a ON er.appointment_id = a.id
       WHERE er.id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Examination record not found.' });
    }

    const exam = result.rows[0];

    // Customer ownership check
    if (req.session.user.role === 'CUSTOMER' && exam.customer_id !== req.session.user.customer_id) {
      return res.status(403).json({ success: false, message: 'Unauthorized to view this examination.' });
    }

    return res.json({ success: true, data: exam });
  } catch (err) {
    console.error('Get examination error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve examination.' });
  }
};

// Create examination record (Admin only)
exports.createExamination = async (req, res) => {
  try {
    const {
      customer_id,
      appointment_id,
      examination_date,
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

    const code = examinationCode();
    const result = await db.query(
      `INSERT INTO examination_records (
        examination_code, customer_id, appointment_id, examination_date,
        optometrist_name, od_sph, od_cyl, od_axis, os_sph, os_cyl, os_axis,
        add_power, pd_mm, notes, created_by_user_id
      ) VALUES ($1, $2, $3, COALESCE($4, CURRENT_DATE), $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
      RETURNING *`,
      [
        code,
        parseInt(customer_id, 10),
        appointment_id ? parseInt(appointment_id, 10) : null,
        examination_date || null,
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

    const exam = result.rows[0];

    // If linked to appointment, can optionally update appointment to Completed
    if (appointment_id) {
      await db.query(
        "UPDATE appointments SET status = 'Completed', updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND status != 'Completed'",
        [parseInt(appointment_id, 10)]
      );
    }

    // Notify customer
    const custUser = await db.query('SELECT user_id FROM customer_profiles WHERE id = $1', [parseInt(customer_id, 10)]);
    if (custUser.rows.length > 0) {
      await createNotification({
        recipient_user_id: custUser.rows[0].user_id,
        category: 'EXAMINATION',
        title: 'New Eye Examination Record',
        message: `Your optical eyesight record (${code}) by Dr./Opt. ${optometrist_name} is now available in your portal.`,
        reference_type: 'EXAMINATION',
        reference_id: exam.id
      });
    }

    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: 'ADMIN',
      action: 'CREATE_EXAMINATION',
      module: 'EXAMINATIONS',
      record_id: exam.id,
      description: `Created examination record ${code} for customer ID ${customer_id}`,
      ip_address: req.ip
    });

    return res.status(201).json({ success: true, message: `Examination record ${code} created.`, data: exam });
  } catch (err) {
    console.error('Create examination error:', err);
    return res.status(500).json({ success: false, message: 'Failed to create examination record.' });
  }
};

// Update examination record (Admin only)
exports.updateExamination = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const {
      examination_date,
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
      `UPDATE examination_records
       SET examination_date = COALESCE($1, examination_date),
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
        examination_date || null,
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
      return res.status(404).json({ success: false, message: 'Examination record not found.' });
    }

    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: 'ADMIN',
      action: 'UPDATE_EXAMINATION',
      module: 'EXAMINATIONS',
      record_id: id,
      description: `Updated examination record ID ${id}`,
      ip_address: req.ip
    });

    return res.json({ success: true, message: 'Examination record updated.', data: result.rows[0] });
  } catch (err) {
    console.error('Update examination error:', err);
    return res.status(500).json({ success: false, message: 'Failed to update examination record.' });
  }
};
