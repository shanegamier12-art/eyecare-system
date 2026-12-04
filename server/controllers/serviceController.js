/**
 * EyeCare Services Controller
 * Optical service management (CRUD, activation/deactivation)
 */
const db = require('../config/db');
const { logActivity } = require('../utils/audit');

// List optical services (Active only for customers, all for Admin)
exports.listServices = async (req, res) => {
  try {
    const isAdmin = req.session?.user?.role === 'ADMIN';
    const query = isAdmin
      ? 'SELECT * FROM services ORDER BY is_active DESC, name ASC'
      : 'SELECT * FROM services WHERE is_active = TRUE ORDER BY name ASC';
    const result = await db.query(query);
    return res.json({ success: true, data: result.rows });
  } catch (err) {
    console.error('List services error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve services.' });
  }
};

// Create a service (Admin only)
exports.createService = async (req, res) => {
  try {
    const { name, description, duration_minutes = 30, price = 0 } = req.body;
    if (!name || isNaN(parseFloat(price)) || isNaN(parseInt(duration_minutes, 10))) {
      return res.status(400).json({ success: false, message: 'Please provide valid service name, price, and duration.' });
    }
    const check = await db.query('SELECT id FROM services WHERE LOWER(name) = LOWER($1)', [name.trim()]);
    if (check.rows.length > 0) {
      return res.status(409).json({ success: false, message: 'A service with this name already exists.' });
    }
    const result = await db.query(
      `INSERT INTO services (name, description, duration_minutes, price, is_active)
       VALUES ($1, $2, $3, $4, TRUE)
       RETURNING *`,
      [name.trim(), description?.trim() || null, parseInt(duration_minutes, 10), parseFloat(price)]
    );
    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: 'ADMIN',
      action: 'CREATE_SERVICE',
      module: 'SERVICES',
      record_id: result.rows[0].id,
      description: `Created service: ${name} (₱${price})`,
      ip_address: req.ip
    });
    return res.status(201).json({ success: true, message: 'Optical service created.', data: result.rows[0] });
  } catch (err) {
    console.error('Create service error:', err);
    return res.status(500).json({ success: false, message: 'Failed to create service.' });
  }
};

// Update a service (Admin only)
exports.updateService = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const { name, description, duration_minutes, price, is_active } = req.body;
    if (isNaN(id)) {
      return res.status(400).json({ success: false, message: 'Invalid service ID.' });
    }
    const result = await db.query(
      `UPDATE services
       SET name = COALESCE($1, name),
           description = COALESCE($2, description),
           duration_minutes = COALESCE($3, duration_minutes),
           price = COALESCE($4, price),
           is_active = COALESCE($5, is_active),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $6
       RETURNING *`,
      [
        name?.trim(),
        description !== undefined ? description.trim() : null,
        duration_minutes ? parseInt(duration_minutes, 10) : null,
        price !== undefined ? parseFloat(price) : null,
        is_active !== undefined ? Boolean(is_active) : null,
        id
      ]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Service not found.' });
    }
    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: 'ADMIN',
      action: 'UPDATE_SERVICE',
      module: 'SERVICES',
      record_id: id,
      description: `Updated service ID ${id}: ${result.rows[0].name}`,
      ip_address: req.ip
    });
    return res.json({ success: true, message: 'Service updated.', data: result.rows[0] });
  } catch (err) {
    console.error('Update service error:', err);
    return res.status(500).json({ success: false, message: 'Failed to update service.' });
  }
};

// Toggle active state (Admin only)
exports.toggleServiceStatus = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const result = await db.query(
      'UPDATE services SET is_active = NOT is_active, updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *',
      [id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Service not found.' });
    }
    const s = result.rows[0];
    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: 'ADMIN',
      action: s.is_active ? 'ACTIVATE_SERVICE' : 'DEACTIVATE_SERVICE',
      module: 'SERVICES',
      record_id: id,
      description: `${s.is_active ? 'Activated' : 'Deactivated'} service: ${s.name}`,
      ip_address: req.ip
    });
    return res.json({ success: true, message: `Service ${s.is_active ? 'activated' : 'deactivated'}.`, data: s });
  } catch (err) {
    console.error('Toggle service status error:', err);
    return res.status(500).json({ success: false, message: 'Failed to toggle service status.' });
  }
};

// Safe delete (Admin only) – If service has appointments, deactivate instead of delete
exports.deleteService = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const refRes = await db.query('SELECT 1 FROM appointment_services WHERE service_id = $1 LIMIT 1', [id]);
    if (refRes.rowCount > 0) {
      // Deactivate instead of delete
      const deactivateRes = await db.query('UPDATE services SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *', [id]);
      if (deactivateRes.rows.length === 0) {
        return res.status(404).json({ success: false, message: 'Service not found.' });
      }
      const s = deactivateRes.rows[0];
      await logActivity({
        actor_user_id: req.session.user.id,
        actor_role: 'ADMIN',
        action: 'DEACTIVATE_SERVICE',
        module: 'SERVICES',
        record_id: id,
        description: `Deactivated service (cannot delete due to existing appointments): ${s.name}`,
        ip_address: req.ip
      });
      return res.status(409).json({ success: false, message: 'Service has existing appointments; deactivated instead of deletion.', data: s });
    }
    // No references, safe to delete
    const delRes = await db.query('DELETE FROM services WHERE id = $1 RETURNING *', [id]);
    if (delRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Service not found.' });
    }
    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: 'ADMIN',
      action: 'DELETE_SERVICE',
      module: 'SERVICES',
      record_id: id,
      description: `Deleted service: ${delRes.rows[0].name}`,
      ip_address: req.ip
    });
    return res.json({ success: true, message: 'Service deleted successfully.', data: delRes.rows[0] });
  } catch (err) {
    console.error('Delete service error:', err);
    return res.status(500).json({ success: false, message: 'Failed to delete service.' });
  }
};
