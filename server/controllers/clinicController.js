// Clinic Settings Controller
// Provides public clinic info and admin update of clinic settings
const db = require('../config/db');
const { logActivity } = require('../utils/audit');

// Helper to get active services without price
const getActiveServices = async () => {
  const result = await db.query(
    `SELECT id, name, duration_minutes AS duration, description FROM services WHERE is_active = true ORDER BY name`
  );
  return result.rows;
};

// Public endpoint: returns clinic settings + active services (no prices)
exports.getPublicClinicInfo = async (req, res) => {
  try {
    const settingsRes = await db.query('SELECT * FROM clinic_settings ORDER BY id ASC LIMIT 1');
    const defaultClinic = {
      clinic_name: 'EyeCare Optical',
      hero_description: 'Clear Vision, Personalized Optical Care',
      about_text: 'We provide professional eye exams and quality eyewear.',
      location: '',
      contact_number: '',
      contact_email: '',
      open_days: 'Monday – Saturday',
      open_time: '08:00',
      close_time: '17:00',
      max_daily_appointments: 10,
    };
    const row = settingsRes.rows[0];
    const settings = row
      ? {
        ...row,
        open_time: row.open_time ? String(row.open_time).slice(0, 5) : '',
        close_time: row.close_time ? String(row.close_time).slice(0, 5) : '',
        max_daily_appointments: parseInt(row.max_daily_appointments, 10) || 10,
      }
      : defaultClinic;
    const services = await getActiveServices();
    return res.json({ success: true, clinic: settings, services });
  } catch (err) {
    console.error('Error fetching public clinic info:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve clinic info.' });
  }
};

// Admin endpoint: update clinic settings (single row with id=1)
exports.updateClinicSettings = async (req, res) => {
  const {
    clinic_name,
    hero_description,
    about_text,
    location,
    contact_number,
    contact_email,
    open_days,
    open_time,
    close_time,
    max_daily_appointments,
  } = req.body;

  if (!clinic_name || !String(clinic_name).trim()) {
    return res.status(400).json({ success: false, message: 'Clinic name is required.' });
  }
  if (!open_days || !String(open_days).trim()) {
    return res.status(400).json({ success: false, message: 'Please select at least one operating day.' });
  }

  const parsedLimit = max_daily_appointments !== undefined ? Number(max_daily_appointments) : 10;
  if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 200) {
    return res.status(400).json({
      success: false,
      message: 'Daily appointment limit must be a whole number between 1 and 200.',
    });
  }

  const normalizedOpenTime = open_time && String(open_time).trim() ? String(open_time).trim() : null;
  const normalizedCloseTime = close_time && String(close_time).trim() ? String(close_time).trim() : null;
  const values = [
    String(clinic_name).trim(),
    hero_description ? String(hero_description).trim() : '',
    about_text ? String(about_text).trim() : '',
    location ? String(location).trim() : '',
    contact_number ? String(contact_number).trim() : '',
    contact_email ? String(contact_email).trim() : '',
    open_days ? String(open_days).trim() : '',
    normalizedOpenTime,
    normalizedCloseTime,
    parsedLimit,
  ];

  try {
    // Try to update existing row (id=1)
    const updateRes = await db.query(
      `UPDATE clinic_settings SET
        clinic_name = $1,
        hero_description = $2,
        about_text = $3,
        location = $4,
        contact_number = $5,
        contact_email = $6,
        open_days = $7,
        open_time = $8,
        close_time = $9,
        max_daily_appointments = $10
       WHERE id = 1`,
      values
    );
    if (updateRes.rowCount === 0) {
      // Insert as first row with id=1
      await db.query(
        `INSERT INTO clinic_settings (
          id, clinic_name, hero_description, about_text, location, contact_number, contact_email, open_days, open_time, close_time, max_daily_appointments
        ) VALUES (1, $1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        values
      );
    }
    // Audit log
    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: req.session.user.role,
      action: 'UPDATE_CLINIC_SETTINGS',
      module: 'ADMIN',
      record_id: null,
      description: `Clinic settings updated via admin UI (max_daily_appointments=${parsedLimit})`,
      ip_address: req.ip,
    }).catch(() => { });
    return res.json({ success: true, message: 'Clinic settings saved.' });
  } catch (err) {
    console.error('Error updating clinic settings:', err);
    return res.status(500).json({ success: false, message: 'Failed to save clinic settings.' });
  }
};
