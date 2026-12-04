/**
 * EyeCare Authentication & Authorization Middleware
 */
const db = require('../config/db');

// Require user to be logged in (and active)
async function requireAuth(req, res, next) {
  if (req.session && req.session.user) {
    try {
      const result = await db.query('SELECT is_active FROM users WHERE id = $1', [req.session.user.id]);
      if (result.rows.length && result.rows[0].is_active) {
        return next();
      }
    } catch (err) {
      console.error('Auth middleware DB error:', err);
    }
  }
  // Respond based on request type
  if (req.xhr || req.headers.accept?.includes('json')) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required. Please log in to proceed.'
    });
  }
  return res.redirect('/login.html?redirect=' + encodeURIComponent(req.originalUrl || '/'));
}

// Require user to have ADMIN role (and be active)
function requireAdmin(req, res, next) {
  if (req.session && req.session.user && req.session.user.role === 'ADMIN') {
    // Verify user is active
    db.query('SELECT is_active FROM users WHERE id = $1', [req.session.user.id])
      .then(result => {
        if (result.rows.length && result.rows[0].is_active) {
          return next();
        }
        return res.status(403).json({ success: false, message: 'Account deactivated.' });
      })
      .catch(err => {
        console.error('Admin auth DB error:', err);
        return res.status(500).json({ success: false, message: 'Internal auth error.' });
      });
    return; // async handled
  }
  if (req.xhr || req.headers.accept?.includes('json')) {
    return res.status(403).json({
      success: false,
      message: 'Access denied: Administrator privileges required.'
    });
  }
  return res.status(403).redirect('/unauthorized.html');
}

// Require user to have CUSTOMER role
function requireCustomer(req, res, next) {
  if (req.session && req.session.user && req.session.user.role === 'CUSTOMER') {
    return next();
  }
  if (req.xhr || req.headers.accept?.includes('json')) {
    return res.status(403).json({
      success: false,
      message: 'Access denied: Customer account required.'
    });
  }
  return res.status(403).redirect('/unauthorized.html');
}

// Enforce customer ownership of records
// Admins can view any record; customers can only access records matching their customer_id or user_id
function requireCustomerOwner(paramName = 'id') {
  return async (req, res, next) => {
    try {
      if (!req.session?.user) {
        return res.status(401).json({ success: false, message: 'Authentication required.' });
      }
      // Admin has unrestricted access
      if (req.session.user.role === 'ADMIN') {
        return next();
      }
      const targetId = parseInt(req.params[paramName], 10);
      if (isNaN(targetId)) {
        return res.status(400).json({ success: false, message: 'Invalid ID specified.' });
      }
      // Get current customer's profile id
      const customerResult = await db.query(
        'SELECT id FROM customer_profiles WHERE user_id = $1',
        [req.session.user.id]
      );
      if (customerResult.rows.length === 0) {
        return res.status(403).json({ success: false, message: 'No associated customer profile found.' });
      }
      req.currentCustomerId = customerResult.rows[0].id;
      // Continue to route handler where further ownership checks can use req.currentCustomerId
      next();
    } catch (err) {
      console.error('Error in requireCustomerOwner middleware:', err);
      return res.status(500).json({ success: false, message: 'Internal server authorization error.' });
    }
  };
}

module.exports = {
  requireAuth,
  requireAdmin,
  requireCustomer,
  requireCustomerOwner
};
