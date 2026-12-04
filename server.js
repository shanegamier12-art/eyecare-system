/**
 * EyeCare - Optical Appointment and Patient Management System
 * Express Server Application
 */
const express = require('express');
const path = require('path');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
// Load environment variables
require('dotenv').config();

// Validate required environment variables
if (!process.env.DATABASE_URL) {
  console.error('❌ Fatal: DATABASE_URL is not set. Exiting.');
  process.exit(1);
}
if (!process.env.SESSION_SECRET) {
  console.error('❌ Fatal: SESSION_SECRET is not set. Exiting.');
  process.exit(1);
}

const { pool } = require('./server/config/db');
const db = require('./server/config/db');
const apiRoutes = require('./server/routes/api');

const app = express();
const PORT = parseInt(process.env.PORT, 10) || 3000;

// Ensure clinic_settings table exists
(async () => {
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS clinic_settings (
        id SERIAL PRIMARY KEY,
        clinic_name VARCHAR(255) DEFAULT 'EyeCare Optical',
        hero_description TEXT DEFAULT 'Clear Vision, Personalized Optical Care',
        about_text TEXT DEFAULT 'We provide professional eye exams and quality eyewear.',
        location VARCHAR(255) DEFAULT '',
        contact_number VARCHAR(50) DEFAULT '',
        contact_email VARCHAR(100) DEFAULT '',
        open_days VARCHAR(100) DEFAULT 'Monday – Saturday',
        open_time TIME DEFAULT '08:00',
        close_time TIME DEFAULT '17:00',
        max_daily_appointments INTEGER NOT NULL DEFAULT 10
      );
    `);
    await db.query(`
      ALTER TABLE clinic_settings
      ADD COLUMN IF NOT EXISTS max_daily_appointments INTEGER NOT NULL DEFAULT 10;
    `);
    await db.query(`
      ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_order_status_check;
      ALTER TABLE orders ADD CONSTRAINT orders_order_status_check
        CHECK (order_status IN ('Pending', 'Confirmed', 'Processing', 'Ready for Pickup', 'Completed', 'Cancelled'));
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;
    `);
    console.log('✅ clinic_settings table ensured');
  } catch (e) {
    console.error('Error ensuring clinic_settings table:', e);
  }
})();

// Session middleware must be initialized before CSRF protection


// (allow necessary CDNs for Bootstrap Icons, Chart.js, SweetAlert2, Google Fonts)
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",
          'https://cdn.jsdelivr.net',
          'https://cdnjs.cloudflare.com',
          'https://unpkg.com'
        ],
        scriptSrcAttr: ["'unsafe-inline'"],
        styleSrc: [
          "'self'",
          "'unsafe-inline'",
          'https://cdn.jsdelivr.net',
          'https://cdnjs.cloudflare.com',
          'https://fonts.googleapis.com'
        ],
        fontSrc: [
          "'self'",
          'https://cdn.jsdelivr.net',
          'https://cdnjs.cloudflare.com',
          'https://fonts.gstatic.com'
        ],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        connectSrc: ["'self'"]
      }
    },
    crossOriginEmbedderPolicy: false
  })
);

// Standard body and cookie parsers
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());

// Trust proxy for secure cookies / rate limiters in production environments
app.set('trust proxy', 1);

// PostgreSQL-backed Session Store
const sessionStore = process.env.DATABASE_URL
  ? new pgSession({
      pool,
      tableName: 'user_sessions',
      createTableIfMissing: true
    })
  : new session.MemoryStore();

app.use(
  session({
    store: sessionStore,
    secret: process.env.SESSION_SECRET || 'eyecare-default-secret-change-in-production-2026',
    resave: false,
    saveUninitialized: false,
    name: 'eyecare.sid',
    cookie: {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
    }
  })
);

// CSRF protection middlewares
const { ensureCsrfToken, verifyCsrf } = require('./server/middleware/csrf');
app.use(ensureCsrfToken);
app.use(verifyCsrf);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 50,
  message: {
    success: false,
    message: 'Too many authentication attempts from this IP. Please try again after 15 minutes.'
  },
  standardHeaders: true,
  legacyHeaders: false
});

app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);

// API Routes
app.use('/api', apiRoutes);

// Static assets
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'public/uploads')));

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    system: 'EyeCare Optical Appointment & Patient Management System',
    timestamp: new Date().toISOString(),
    timezone: 'Asia/Manila'
  });
});

// Fallback route: redirect root to index or dashboard
app.get('/', (req, res) => {
  if (req.session?.user) {
    if (req.session.user.role === 'ADMIN') {
      return res.redirect('/admin/dashboard.html');
    }
    return res.redirect('/portal/dashboard.html');
  }
  res.sendFile(path.join(__dirname, 'public/index.html'));
});

// 404 handler
app.use((req, res) => {
  if (req.xhr || req.headers.accept?.includes('json')) {
    return res.status(404).json({ success: false, message: 'Endpoint not found.' });
  }
  res.status(404).sendFile(path.join(__dirname, 'public/404.html'));
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled server error:', err);
  if (res.headersSent) {
    return next(err);
  }
  return res.status(500).json({
    success: false,
    message: 'An unexpected server error occurred: ' + (process.env.NODE_ENV === 'development' ? err.message : 'Please contact support.')
  });
});

app.listen(PORT, () => {
  console.log(`================================================================`);
  console.log(`👓 EyeCare - Optical Appointment and Patient Management System`);
  console.log(`🚀 Server running on http://localhost:${PORT}`);
  console.log(`🌏 Timezone configured: Asia/Manila`);
  console.log(`================================================================`);
});

module.exports = app;
