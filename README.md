# EyeCare – Optical Appointment and Patient Management System

EyeCare is a full-stack optical appointment, clinic examination, optical prescription, and eyewear inventory/patient management system. Built with **HTML5, CSS3, Vanilla JavaScript, Node.js, Express.js, and Neon PostgreSQL (`pg`)**, adhering strictly to modern security, relational database normalization, and optical domain principles.

---

## 👓 Core Domain & Boundaries
- **Optical Domain Focus:** Manages frames, lenses, contact lenses, optical accessories, patient appointments, optometrist-provided eyesight measurements (Sphere, Cylinder, Axis, ADD, Pupillary Distance), and optical prescriptions.
- **Strict Clinical Scope:** Excludes medical eye disease diagnosis, pathology, surgical procedures, or hospital clinical charting.
- **Database Architecture:** All data resides in **Neon PostgreSQL** using parameterized queries (`pg` pool with SSL). No client-side storage is used for persistent entity storage.
- **Timezone & Currency:** Standardized to establishment timezone **`Asia/Manila`** and **`NUMERIC(12, 2)`** (Philippine Peso ₱).

---

## 🗄️ Normalized Database Architecture

The system utilizes 15 normalized relational tables defined in [`database/schema.sql`](database/schema.sql) and versioned under [`database/migrations/001_initial_schema.sql`](database/migrations/001_initial_schema.sql):

1. **`users`**: Authentication credentials (`id`, `email`, `password_hash`, `role` [ADMIN/CUSTOMER], `is_active`, `last_login_at`).
2. **`customer_profiles`**: 1:1 patient demographics decoupled from auth (`user_id`, `customer_code`, name, contact, DOB, gender, address, city, province).
3. **`services`**: Optical services catalog with duration and pricing.
4. **`appointments`**: Optical bookings with daily capacity guard (`appointment_code`, `customer_id`, date, time, status, walk-in flag, reschedule fields).
5. **`appointment_services`**: Normalized M:N junction recording immutable snapshots of service prices and durations at booking time.
6. **`examination_records`**: Optometrist eyesight refraction records (OD/OS SPH, CYL, Axis, ADD, PD).
7. **`prescriptions`**: Formal optical prescriptions linked to examination records and patients.
8. **`product_categories`**: Hierarchical classification (`Contact Lenses`, `Eyeglass Frames`, `Lenses`, `Optical Accessories`).
9. **`products`**: Inventory catalog (`sku`, `category_id`, name, brand, description, `unit_price`, `stock_quantity`, `reorder_level`, `is_archived`).
10. **`orders`**: Optical purchases with subtotal, discount, total amount, pickup dates, and payment statuses.
11. **`order_items`**: Normalized M:N line items with price snapshots.
12. **`inventory_movements`**: Immutable inventory ledger tracking IN, OUT, and ADJUSTMENT stock changes with previous/new counts.
13. **`notifications`**: In-app notifications with read/unread tracking.
14. **`activity_logs`**: Tamper-proof audit logs recording logins, updates, and transactions with actor ID and IP address.
15. **`user_sessions`**: PostgreSQL-backed Express session persistence (`connect-pg-simple`).

---

## 🚀 Step-by-Step Setup Guide

### 1. Create a Neon PostgreSQL Account
1. Visit [neon.tech](https://neon.tech) and sign up for a free account.
2. Sign in to the Neon Console.

### 2. Create a Neon PostgreSQL Project
1. In the console, click **New Project**.
2. Give your project a name (e.g., `eyecare-optical`).
3. Select PostgreSQL version 15 or 16.
4. Choose the cloud region closest to your establishment (e.g., `ap-southeast-1` Singapore or AWS US East).
5. Click **Create Project**.

### 3. Get the Connection String
1. On the project dashboard, locate the **Connection Details** section.
2. Ensure **Connection pooling** is checked if desired, and set mode to **Node.js** or **Parameters**.
3. Copy the full connection URI. It will look like:
   ```text
   postgresql://[user]:[password]@[neon-hostname].neon.tech/[dbname]?sslmode=require
   ```

### 4. Configure `.env`
Create a `.env` file in the root directory (based on `.env.example`):
```bash
cp .env.example .env
```
Fill in your configuration:
```env
PORT=3000
NODE_ENV=development
SESSION_SECRET=eyecare_super_secure_random_key_2026_production
DATABASE_URL=postgresql://neondb_owner:YOUR_NEON_PASSWORD@ep-sample-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
```

### 5. Initialize Schema & Seed Data
Run the migration script to apply the schema and run migrations:
```bash
npm run db:migrate
```
Run the seed script to populate initial Admin credentials, optical services, product categories, and catalog products:
```bash
npm run db:seed
```

**Initial Seed Details:**
- **Admin Email:** `admin@eyecare.ph`
- **Admin Password:** `Admin@123456`
- **Initial Services (5):**
  1. Eye Examination (30 mins, ₱500.00)
  2. Eyeglass Adjustment (15 mins, ₱150.00)
  3. Eyeglass Measurement (20 mins, ₱200.00)
  4. Frame Fitting (15 mins, ₱150.00)
  5. Lens Replacement (30 mins, ₱800.00)
- **Initial Product Categories (4):** `Contact Lenses`, `Eyeglass Frames`, `Lenses`, `Optical Accessories`

---

## 💻 Running Locally

1. Install dependencies:
   ```bash
   npm install
   ```
2. Start the application:
   ```bash
   npm start
   ```
3. Open your browser and navigate to:
   ```text
   http://localhost:3000
   ```

---

## 🌐 Deploying Online (Render, Railway, Fly.io, or Heroku)

### Deploying to Render
1. Push your repository to GitHub or GitLab.
2. In the Render Dashboard, click **New > Web Service**.
3. Connect your repository.
4. Set the following settings:
   - **Environment:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
5. In **Environment Variables**, add:
   - `DATABASE_URL`: Your Neon PostgreSQL SSL connection string.
   - `SESSION_SECRET`: A strong secret key.
   - `NODE_ENV`: `production`
6. Deploy the service.
7. Run the initial migration and seed via Render's **Shell** tab:
   ```bash
   npm run db:migrate
   npm run db:seed
   ```

---

## 🔒 Security & Business Rules Implemented
- **Max 10 Appointments Per Day:** Enforced within a PostgreSQL transaction (`SELECT FOR UPDATE` on date capacity).
- **Idempotent Stock Deduction:** Orders track `stock_deducted` so fulfillment stock movements occur exactly once, with automatic restock on cancellation.
- **Two Roles Only:** `ADMIN` (optical staff/optometrist) and `CUSTOMER` (patient).
- **Session Security:** `HttpOnly`, `SameSite=Lax`, and PostgreSQL-persisted sessions via `connect-pg-simple`.
- **Brute Force Protection:** IP rate limiting on `/api/auth/login` and `/api/auth/register`.
- **Safe Uploads:** Restricted `multer` image uploads for product catalogs.
