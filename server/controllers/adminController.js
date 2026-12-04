// Admin controller for password changes
const db = require('../config/db');
const bcrypt = require('bcryptjs');
const { logActivity } = require('../utils/audit');

exports.changePassword = async (req, res) => {
  const { currentPassword, newPassword, confirmPassword } = req.body;
  if (!currentPassword || !newPassword || !confirmPassword) {
    return res.status(400).json({ success: false, message: 'All fields are required.' });
  }
  if (String(newPassword).length < 8) {
    return res.status(400).json({ success: false, message: 'New password must be at least 8 characters long.' });
  }
  if (newPassword !== confirmPassword) {
    return res.status(400).json({ success: false, message: 'New passwords do not match.' });
  }
  try {
    const userId = req.session.user.id;
    const result = await db.query('SELECT password_hash FROM users WHERE id = $1', [userId]);
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    const hash = result.rows[0].password_hash;
    const match = await bcrypt.compare(currentPassword, hash);
    if (!match) {
      return res.status(401).json({ success: false, message: 'Current password incorrect.' });
    }
    const newHash = await bcrypt.hash(newPassword, 10);
    await db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [newHash, userId]);
    await logActivity({
      actor_user_id: userId,
      actor_role: req.session.user.role,
      action: 'CHANGE_PASSWORD',
      module: 'ADMIN',
      record_id: null,
      description: 'Admin password changed',
      ip_address: req.ip,
    }).catch(()=>{});
    return res.json({ success: true, message: 'Password updated successfully.' });
  } catch (err) {
    console.error('Password change error:', err);
    return res.status(500).json({ success: false, message: 'Failed to change password.' });
  }
};
