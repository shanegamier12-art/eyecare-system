/**
 * EyeCare Activity Logger & Notification Helper
 */
const db = require('../config/db');

/**
 * Log an action to activity_logs
 */
async function logActivity({ actor_user_id, actor_role, action, module, record_id, description, ip_address }) {
  try {
    await db.query(
      `INSERT INTO activity_logs (actor_user_id, actor_role, action, module, record_id, description, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        actor_user_id || null,
        actor_role || 'SYSTEM',
        action,
        module,
        record_id ? String(record_id) : null,
        description,
        ip_address || '127.0.0.1'
      ]
    );
  } catch (err) {
    console.error('Failed to write activity log:', err.message);
  }
}

/**
 * Send in-app notification to a user
 */
async function createNotification({ recipient_user_id, category = 'SYSTEM', title, message, reference_type = null, reference_id = null }) {
  try {
    const res = await db.query(
      `INSERT INTO notifications (recipient_user_id, category, title, message, reference_type, reference_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [recipient_user_id, category, title, message, reference_type, reference_id ? String(reference_id) : null]
    );
    return res.rows[0];
  } catch (err) {
    console.error('Failed to create notification:', err.message);
    return null;
  }
}

/**
 * Notify all admins
 */
async function notifyAdmins({ category = 'ADMIN_ALERT', title, message, reference_type = null, reference_id = null }) {
  try {
    const admins = await db.query("SELECT id FROM users WHERE role = 'ADMIN' AND is_active = TRUE");
    for (const admin of admins.rows) {
      await createNotification({
        recipient_user_id: admin.id,
        category,
        title,
        message,
        reference_type,
        reference_id
      });
    }
  } catch (err) {
    console.error('Failed to notify admins:', err.message);
  }
}

module.exports = {
  logActivity,
  createNotification,
  notifyAdmins
};
