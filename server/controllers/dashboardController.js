/**
 * EyeCare Dashboard Controller
 * Admin live operational metrics, today's schedule, Chart.js aggregated trends,
 * low stock alerts, customer registrations, and Customer summary stats.
 */
const db = require('../config/db');
const { autoMarkPastDueNoShow } = require('./appointmentController');

// Admin Dashboard live statistics & chart data
exports.getAdminDashboardStats = async (req, res) => {
  try {
    await autoMarkPastDueNoShow();
    // 1. Total counts
    const countsPromise = db.query(`
      SELECT
        (SELECT COUNT(*) FROM customer_profiles) AS total_customers,
        (SELECT COUNT(*) FROM appointments) AS total_appointments,
        (SELECT COUNT(*) FROM appointments WHERE appointment_date = CURRENT_DATE) AS today_appointments,
        (SELECT COUNT(*) FROM appointments WHERE status = 'Pending') AS pending_appointments,
        (SELECT COUNT(*) FROM appointments WHERE status = 'Approved') AS approved_appointments,
        (SELECT COUNT(*) FROM appointments WHERE status = 'Completed') AS completed_appointments,
        (SELECT COUNT(*) FROM products WHERE is_archived = FALSE) AS total_products,
        (SELECT COUNT(*) FROM products WHERE is_archived = FALSE AND stock_quantity <= reorder_level) AS low_stock_products,
        (SELECT COUNT(*) FROM orders) AS total_orders,
        (SELECT COALESCE(SUM(total_amount), 0) FROM orders WHERE payment_status = 'Paid') AS total_revenue
    `);

    // 2. Appointment status distribution
    const statusDistributionPromise = db.query(`
      SELECT status, COUNT(*) AS count
      FROM appointments
      GROUP BY status
      ORDER BY count DESC
    `);

    // 3. Weekly appointment trends (last 7 days)
    const weeklyTrendsPromise = db.query(`
      SELECT to_char(appointment_date, 'YYYY-MM-DD') AS day_date,
             to_char(appointment_date, 'Dy') AS day_name,
             COUNT(*) AS count
      FROM appointments
      WHERE appointment_date >= CURRENT_DATE - INTERVAL '6 days'
        AND appointment_date <= CURRENT_DATE
      GROUP BY appointment_date
      ORDER BY appointment_date ASC
    `);

    // 4. Today's appointments schedule
    const todayAppointmentsPromise = db.query(`
      SELECT a.*, cp.first_name, cp.last_name, cp.customer_code, cp.contact_number,
             COALESCE(
               json_agg(
                 json_build_object('name', s.name, 'duration', aps.duration_minutes_snapshot)
               ) FILTER (WHERE s.id IS NOT NULL), '[]'
             ) AS services
      FROM appointments a
      JOIN customer_profiles cp ON a.customer_id = cp.id
      LEFT JOIN appointment_services aps ON a.id = aps.appointment_id
      LEFT JOIN services s ON aps.service_id = s.id
      WHERE a.appointment_date = CURRENT_DATE
      GROUP BY a.id, cp.id
      ORDER BY a.appointment_time ASC
      LIMIT 10
    `);

    // 5. Recent customer registrations
    const recentCustomersPromise = db.query(`
      SELECT cp.*, u.email, u.created_at AS registered_at
      FROM customer_profiles cp
      JOIN users u ON cp.user_id = u.id
      ORDER BY cp.created_at DESC
      LIMIT 6
    `);

    // 6. Low stock alerts
    const lowStockAlertsPromise = db.query(`
      SELECT p.*, pc.name AS category_name
      FROM products p
      JOIN product_categories pc ON p.category_id = pc.id
      WHERE p.is_archived = FALSE AND p.stock_quantity <= p.reorder_level
      ORDER BY p.stock_quantity ASC
      LIMIT 6
    `);

    // 7. Recent activity logs
    const recentActivitiesPromise = db.query(`
      SELECT al.*, u.email AS actor_email
      FROM activity_logs al
      LEFT JOIN users u ON al.actor_user_id = u.id
      ORDER BY al.created_at DESC
      LIMIT 10
    `);

    const [
      countsRes,
      statusDistRes,
      weeklyTrendsRes,
      todayApptRes,
      recentCustRes,
      lowStockRes,
      recentActRes
    ] = await Promise.all([
      countsPromise,
      statusDistributionPromise,
      weeklyTrendsPromise,
      todayAppointmentsPromise,
      recentCustomersPromise,
      lowStockAlertsPromise,
      recentActivitiesPromise
    ]);

    return res.json({
      success: true,
      stats: countsRes.rows[0],
      charts: {
        statusDistribution: statusDistRes.rows,
        weeklyTrends: weeklyTrendsRes.rows
      },
      todayAppointments: todayApptRes.rows,
      recentCustomers: recentCustRes.rows,
      lowStockProducts: lowStockRes.rows,
      recentActivities: recentActRes.rows
    });
  } catch (err) {
    console.error('Admin dashboard stats error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve admin dashboard stats.' });
  }
};

// Customer portal overview stats
exports.getCustomerDashboardStats = async (req, res) => {
  try {
    await autoMarkPastDueNoShow();
    const customerId = req.session.user.customer_id;
    if (!customerId) {
      return res.status(400).json({ success: false, message: 'Customer account required.' });
    }

    const countsRes = await db.query(`
      SELECT
        (SELECT COUNT(*) FROM appointments WHERE customer_id = $1) AS total_appointments,
        (SELECT COUNT(*) FROM appointments WHERE customer_id = $1 AND status IN ('Pending', 'Approved')) AS active_appointments,
        (SELECT COUNT(*) FROM examination_records WHERE customer_id = $1) AS total_examinations,
        (SELECT COUNT(*) FROM prescriptions WHERE customer_id = $1) AS total_prescriptions,
        (SELECT COUNT(*) FROM orders WHERE customer_id = $1) AS total_orders
    `, [customerId]);

    const upcomingApptRes = await db.query(`
      SELECT a.*,
             COALESCE(
               json_agg(
                 json_build_object('name', s.name, 'duration', aps.duration_minutes_snapshot)
               ) FILTER (WHERE s.id IS NOT NULL), '[]'
             ) AS services
      FROM appointments a
      LEFT JOIN appointment_services aps ON a.id = aps.appointment_id
      LEFT JOIN services s ON aps.service_id = s.id
      WHERE a.customer_id = $1
        AND a.appointment_date >= CURRENT_DATE
        AND a.status IN ('Pending', 'Approved')
      GROUP BY a.id
      ORDER BY a.appointment_date ASC, a.appointment_time ASC
      LIMIT 3
    `, [customerId]);

    const latestRxRes = await db.query(`
      SELECT * FROM prescriptions
      WHERE customer_id = $1
      ORDER BY prescription_date DESC, created_at DESC
      LIMIT 1
    `, [customerId]);

    const recentOrdersRes = await db.query(`
      SELECT o.*,
             COALESCE(
               json_agg(
                 json_build_object('name', p.name, 'quantity', oi.quantity)
               ) FILTER (WHERE p.id IS NOT NULL), '[]'
             ) AS items
      FROM orders o
      LEFT JOIN order_items oi ON o.id = oi.order_id
      LEFT JOIN products p ON oi.product_id = p.id
      WHERE o.customer_id = $1
      GROUP BY o.id
      ORDER BY o.order_date DESC, o.created_at DESC
      LIMIT 5
    `, [customerId]);

    return res.json({
      success: true,
      stats: countsRes.rows[0],
      upcomingAppointments: upcomingApptRes.rows,
      latestPrescription: latestRxRes.rows[0] || null,
      recentOrders: recentOrdersRes.rows
    });
  } catch (err) {
    console.error('Customer dashboard stats error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve customer dashboard stats.' });
  }
};

// Admin Statistics & Reports endpoint with optional date range filtering
exports.getAdminReports = async (req, res) => {
  try {
    const { start_date, end_date } = req.query;
    const hasStart = Boolean(start_date && /^\d{4}-\d{2}-\d{2}$/.test(start_date));
    const hasEnd = Boolean(end_date && /^\d{4}-\d{2}-\d{2}$/.test(end_date));

    const buildDateFilter = (column, params) => {
      let clause = '';
      if (hasStart) {
        params.push(start_date);
        clause += ` AND ${column} >= $${params.length}`;
      }
      if (hasEnd) {
        params.push(end_date);
        clause += ` AND ${column} <= $${params.length}`;
      }
      return clause;
    };

    const apptParams = [];
    const apptFilter = buildDateFilter('appointment_date', apptParams);

    const examParams = [];
    const examFilter = buildDateFilter('examination_date', examParams);

    const rxParams = [];
    const rxFilter = buildDateFilter('prescription_date', rxParams);

    const orderParams = [];
    const orderFilter = buildDateFilter('order_date', orderParams);

    const custParams = [];
    const custFilter = buildDateFilter('created_at::date', custParams);

    const [
      custCountRes,
      apptStatsRes,
      apptByStatusRes,
      examCountRes,
      rxCountRes,
      orderStatsRes,
      topServicesRes,
      topProductsRes,
      ordersListRes,
      apptsListRes,
      inventoryRes
    ] = await Promise.all([
      db.query(
        `SELECT COUNT(*) AS total_customers,
                (SELECT COUNT(*) FROM customer_profiles WHERE 1=1 ${custFilter}) AS range_customers
         FROM customer_profiles`,
        custParams
      ),
      db.query(
        `SELECT COUNT(*) AS total_appointments,
                COUNT(*) FILTER (WHERE status = 'Completed') AS completed_appointments,
                COUNT(*) FILTER (WHERE status IN ('Cancelled', 'Rejected', 'No Show')) AS cancelled_appointments,
                COUNT(*) FILTER (WHERE status IN ('Pending', 'Approved', 'In Progress')) AS active_appointments
         FROM appointments
         WHERE 1=1 ${apptFilter}`,
        apptParams
      ),
      db.query(
        `SELECT status, COUNT(*)::int AS count
         FROM appointments
         WHERE 1=1 ${apptFilter}
         GROUP BY status
         ORDER BY count DESC`,
        apptParams
      ),
      db.query(
        `SELECT COUNT(*) AS total_examinations FROM examination_records WHERE 1=1 ${examFilter}`,
        examParams
      ),
      db.query(
        `SELECT COUNT(*) AS total_prescriptions FROM prescriptions WHERE 1=1 ${rxFilter}`,
        rxParams
      ),
      db.query(
        `SELECT COUNT(*) AS total_orders,
                COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'Paid' AND order_status != 'Cancelled'), 0) AS paid_revenue,
                COALESCE(SUM(total_amount) FILTER (WHERE payment_status != 'Paid' AND order_status != 'Cancelled'), 0) AS unpaid_balance,
                COALESCE(SUM(total_amount) FILTER (WHERE order_status != 'Cancelled'), 0) AS gross_order_value
         FROM orders
         WHERE 1=1 ${orderFilter}`,
        orderParams
      ),
      (() => {
        const p = [];
        const f = buildDateFilter('a.appointment_date', p);
        return db.query(
          `SELECT s.name AS service_name,
                  COUNT(aps.id)::int AS booking_count,
                  COALESCE(SUM(aps.service_price_snapshot), 0)::numeric(12,2) AS total_amount
           FROM appointment_services aps
           JOIN appointments a ON aps.appointment_id = a.id
           JOIN services s ON aps.service_id = s.id
           WHERE a.status != 'Cancelled' ${f}
           GROUP BY s.id, s.name
           ORDER BY booking_count DESC, total_amount DESC`,
          p
        );
      })(),
      (() => {
        const p = [];
        const f = buildDateFilter('o.order_date', p);
        return db.query(
          `SELECT pr.sku, pr.name AS product_name, pr.image_path, pr.stock_quantity,
                  COALESCE(SUM(oi.quantity), 0)::int AS units_sold,
                  COALESCE(SUM(oi.line_total), 0)::numeric(12,2) AS total_sales
           FROM order_items oi
           JOIN orders o ON oi.order_id = o.id
           JOIN products pr ON oi.product_id = pr.id
           WHERE o.order_status != 'Cancelled' ${f}
           GROUP BY pr.id, pr.sku, pr.name, pr.image_path, pr.stock_quantity
           ORDER BY units_sold DESC, total_sales DESC
           LIMIT 20`,
          p
        );
      })(),
      (() => {
        const p = [];
        const f = buildDateFilter('o.order_date', p);
        return db.query(
          `SELECT o.order_code, o.order_date, o.pickup_date, o.subtotal, o.discount_amount,
                  o.total_amount, o.payment_status, o.order_status,
                  cp.customer_code, cp.first_name, cp.last_name
           FROM orders o
           JOIN customer_profiles cp ON o.customer_id = cp.id
           WHERE 1=1 ${f}
           ORDER BY o.order_date DESC, o.created_at DESC
           LIMIT 200`,
          p
        );
      })(),
      (() => {
        const p = [];
        const f = buildDateFilter('a.appointment_date', p);
        return db.query(
          `SELECT a.appointment_code, a.appointment_date, a.appointment_time, a.status, a.is_walk_in,
                  cp.customer_code, cp.first_name, cp.last_name,
                  COALESCE(STRING_AGG(s.name, '; '), '') AS services_list
           FROM appointments a
           JOIN customer_profiles cp ON a.customer_id = cp.id
           LEFT JOIN appointment_services aps ON a.id = aps.appointment_id
           LEFT JOIN services s ON aps.service_id = s.id
           WHERE 1=1 ${f}
           GROUP BY a.id, cp.id
           ORDER BY a.appointment_date DESC, a.appointment_time DESC
           LIMIT 200`,
          p
        );
      })(),
      db.query(
        `SELECT p.sku, p.name, p.brand, pc.name AS category_name, p.unit_price,
                p.stock_quantity, p.reorder_level, p.image_path,
                (p.unit_price * p.stock_quantity)::numeric(12,2) AS stock_value
         FROM products p
         JOIN product_categories pc ON p.category_id = pc.id
         WHERE p.is_archived = FALSE
         ORDER BY p.stock_quantity <= p.reorder_level DESC, p.name ASC`
      )
    ]);

    const invRows = inventoryRes.rows;
    const totalInventoryUnits = invRows.reduce((acc, r) => acc + parseInt(r.stock_quantity, 10), 0);
    const totalInventoryValue = invRows.reduce((acc, r) => acc + parseFloat(r.stock_value || 0), 0);
    const lowStockCount = invRows.filter((r) => parseInt(r.stock_quantity, 10) <= parseInt(r.reorder_level, 10)).length;

    return res.json({
      success: true,
      filters: {
        start_date: hasStart ? start_date : null,
        end_date: hasEnd ? end_date : null
      },
      summary: {
        total_customers: parseInt(custCountRes.rows[0].total_customers, 10),
        new_customers: parseInt(custCountRes.rows[0].range_customers, 10),
        total_appointments: parseInt(apptStatsRes.rows[0].total_appointments, 10),
        completed_appointments: parseInt(apptStatsRes.rows[0].completed_appointments, 10),
        cancelled_appointments: parseInt(apptStatsRes.rows[0].cancelled_appointments, 10),
        active_appointments: parseInt(apptStatsRes.rows[0].active_appointments, 10),
        total_examinations: parseInt(examCountRes.rows[0].total_examinations, 10),
        total_prescriptions: parseInt(rxCountRes.rows[0].total_prescriptions, 10),
        total_orders: parseInt(orderStatsRes.rows[0].total_orders, 10),
        paid_revenue: parseFloat(orderStatsRes.rows[0].paid_revenue),
        unpaid_balance: parseFloat(orderStatsRes.rows[0].unpaid_balance),
        gross_order_value: parseFloat(orderStatsRes.rows[0].gross_order_value),
        total_inventory_units: totalInventoryUnits,
        total_inventory_value: totalInventoryValue,
        low_stock_count: lowStockCount
      },
      appointmentsByStatus: apptByStatusRes.rows,
      topServices: topServicesRes.rows,
      topProducts: topProductsRes.rows,
      orders: ordersListRes.rows,
      appointments: apptsListRes.rows,
      inventory: invRows
    });
  } catch (err) {
    console.error('Admin reports error:', err);
    return res.status(500).json({ success: false, message: 'Failed to generate statistics and reports.' });
  }
};
