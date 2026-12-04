/**
 * EyeCare Notifications & Activity Logs Controller
 */
const db = require('../config/db');

// List notifications for current user
exports.listNotifications = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const { unread_only = 'false' } = req.query;

    let queryText = 'SELECT * FROM notifications WHERE recipient_user_id = $1';
    const params = [userId];

    if (unread_only === 'true') {
      queryText += ' AND is_read = FALSE';
    }

    queryText += ' ORDER BY created_at DESC LIMIT 30';

    const result = await db.query(queryText, params);
    const unreadCountRes = await db.query(
      'SELECT COUNT(*) AS unread_count FROM notifications WHERE recipient_user_id = $1 AND is_read = FALSE',
      [userId]
    );

    return res.json({
      success: true,
      unread_count: parseInt(unreadCountRes.rows[0].unread_count, 10),
      data: result.rows
    });
  } catch (err) {
    console.error('List notifications error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve notifications.' });
  }
};

// Mark single notification as read
exports.markAsRead = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const userId = req.session.user.id;

    await db.query(
      'UPDATE notifications SET is_read = TRUE, read_at = CURRENT_TIMESTAMP WHERE id = $1 AND recipient_user_id = $2',
      [id, userId]
    );

    return res.json({ success: true, message: 'Notification marked as read.' });
  } catch (err) {
    console.error('Mark notification read error:', err);
    return res.status(500).json({ success: false, message: 'Failed to update notification.' });
  }
};

// Mark all notifications as read
exports.markAllAsRead = async (req, res) => {
  try {
    const userId = req.session.user.id;
    await db.query(
      'UPDATE notifications SET is_read = TRUE, read_at = CURRENT_TIMESTAMP WHERE recipient_user_id = $1 AND is_read = FALSE',
      [userId]
    );
    return res.json({ success: true, message: 'All notifications marked as read.' });
  } catch (err) {
    console.error('Mark all read error:', err);
    return res.status(500).json({ success: false, message: 'Failed to mark notifications.' });
  }
};

// List Activity Logs (Admin only)
exports.listActivityLogs = async (req, res) => {
  try {
    const { module, actor_role, search, page = 1, limit = 25 } = req.query;
    const offset = (Math.max(1, parseInt(page, 10)) - 1) * parseInt(limit, 10);

    let queryText = `
      SELECT al.*, u.email AS actor_email
      FROM activity_logs al
      LEFT JOIN users u ON al.actor_user_id = u.id
      WHERE 1=1
    `;
    const params = [];

    if (module) {
      params.push(module);
      queryText += ` AND al.module = $${params.length}`;
    }

    if (actor_role) {
      params.push(actor_role);
      queryText += ` AND al.actor_role = $${params.length}`;
    }

    if (search && search.trim()) {
      params.push(`%${search.trim().toLowerCase()}%`);
      queryText += ` AND (
        LOWER(al.action) LIKE $${params.length}
        OR LOWER(al.description) LIKE $${params.length}
        OR LOWER(u.email) LIKE $${params.length}
      )`;
    }

    queryText += ` ORDER BY al.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(parseInt(limit, 10), offset);

    const result = await db.query(queryText, params);

    // Count
    let countQuery = `
      SELECT COUNT(*)
      FROM activity_logs al
      LEFT JOIN users u ON al.actor_user_id = u.id
      WHERE 1=1
    `;
    const countParams = [];
    if (module) {
      countParams.push(module);
      countQuery += ` AND al.module = $${countParams.length}`;
    }
    if (actor_role) {
      countParams.push(actor_role);
      countQuery += ` AND al.actor_role = $${countParams.length}`;
    }
    if (search && search.trim()) {
      countParams.push(`%${search.trim().toLowerCase()}%`);
      countQuery += ` AND (
        LOWER(al.action) LIKE $${countParams.length}
        OR LOWER(al.description) LIKE $${countParams.length}
        OR LOWER(u.email) LIKE $${countParams.length}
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
    console.error('List activity logs error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve activity logs.' });
  }
};
