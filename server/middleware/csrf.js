/**
 * Lightweight CSRF protection middleware (session based)
 * Generates a random token per session (crypto.randomBytes) and stores it in req.session.csrfToken.
 * Exposes GET /api/auth/csrf-token to retrieve the token for the client.
 * For unsafe HTTP methods (POST, PUT, PATCH, DELETE) validates the X-CSRF-Token header against the session token.
 * Exempt routes: /api/auth/login, /api/auth/register, /api/auth/csrf-token (token fetch itself).
 */
const crypto = require('crypto');

// Ensure a CSRF token exists in the session
function ensureCsrfToken(req, res, next) {
  if (!req.session) return next(); // session must be initialized earlier
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(24).toString('hex');
  }
  next();
}

// Verify token on unsafe methods
function verifyCsrf(req, res, next) {
  const unsafe = ['POST', 'PUT', 'PATCH', 'DELETE'];
  const exempt = ['/api/auth/login', '/api/auth/register', '/api/auth/csrf-token'];
  const path = req.path.startsWith('/') ? req.path : `/${req.path}`;

  if (unsafe.includes(req.method) && !exempt.includes(path)) {
    const token = req.headers['x-csrf-token'];
    if (!token || token !== req.session?.csrfToken) {
      return res.status(403).json({ success: false, message: 'Invalid CSRF token.' });
    }
  }
  next();
}

module.exports = { ensureCsrfToken, verifyCsrf };