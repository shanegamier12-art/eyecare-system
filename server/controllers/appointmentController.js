/**
 * EyeCare Appointments Controller
 * Multi-service booking, same-day slots, walk-ins, calendar/table views,
 * reschedule/cancellation flows, and strict MAX 10 appointments per day inside DB transaction.
 */
const db = require('../config/db');
const { appointmentCode } = require('../utils/generator');
const { logActivity, createNotification, notifyAdmins } = require('../utils/audit');

const DEFAULT_MAX_DAILY_APPOINTMENTS = 10;

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAY_MAP = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6
};

function parseOpenWeekdays(openDaysStr) {
  if (!openDaysStr || !String(openDaysStr).trim()) {
    return new Set([1, 2, 3, 4, 5, 6]); // Default Mon-Sat
  }
  const raw = String(openDaysStr).trim().toLowerCase();
  if (raw.includes('daily') || raw.includes('every day') || raw.includes('7 days')) {
    return new Set([0, 1, 2, 3, 4, 5, 6]);
  }
  const rangeMatch = raw.match(/(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)\s*(?:-|–|—|to)\s*(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)/);
  if (rangeMatch) {
    const start = WEEKDAY_MAP[rangeMatch[1]];
    const end = WEEKDAY_MAP[rangeMatch[2]];
    if (start !== undefined && end !== undefined) {
      const set = new Set();
      let cur = start;
      for (let i = 0; i < 7; i++) {
        set.add(cur);
        if (cur === end) break;
        cur = (cur + 1) % 7;
      }
      return set;
    }
  }
  const found = new Set();
  for (const [token, idx] of Object.entries(WEEKDAY_MAP)) {
    if (new RegExp(`\\b${token}\\b`).test(raw)) found.add(idx);
  }
  return found.size > 0 ? found : new Set([1, 2, 3, 4, 5, 6]);
}

async function getClinicSchedule(executor = db) {
  try {
    const res = await executor.query(
      'SELECT max_daily_appointments, open_days FROM clinic_settings ORDER BY id ASC LIMIT 1'
    );
    const val = parseInt(res.rows[0]?.max_daily_appointments, 10);
    const openDays = res.rows[0]?.open_days || 'Monday – Saturday';
    return {
      maxDailyAppointments: Number.isInteger(val) && val >= 1 ? val : DEFAULT_MAX_DAILY_APPOINTMENTS,
      openDays,
      openWeekdays: parseOpenWeekdays(openDays)
    };
  } catch (_) {
    return {
      maxDailyAppointments: DEFAULT_MAX_DAILY_APPOINTMENTS,
      openDays: 'Monday – Saturday',
      openWeekdays: new Set([1, 2, 3, 4, 5, 6])
    };
  }
}

function isDateOpenForSchedule(dateStr, schedule) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))) return { open: true };
  const dayIdx = new Date(`${dateStr}T12:00:00Z`).getUTCDay();
  const open = schedule.openWeekdays.has(dayIdx);
  return { open, dayName: WEEKDAY_NAMES[dayIdx] };
}

async function autoMarkPastDueNoShow() {
  try {
    const res = await db.query(
      `UPDATE appointments
       SET status = 'No Show', updated_at = CURRENT_TIMESTAMP
       WHERE appointment_date < (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::date
         AND status IN ('Pending', 'Approved')
       RETURNING id, appointment_code`
    );
    for (const row of res.rows) {
      await logActivity({
        actor_user_id: null,
        actor_role: 'SYSTEM',
        action: 'AUTO_NO_SHOW',
        module: 'APPOINTMENTS',
        record_id: row.id,
        description: `Appointment ${row.appointment_code} automatically marked as No Show (past-due date in Asia/Manila)`,
        ip_address: '127.0.0.1'
      }).catch(() => {});
    }
  } catch (err) {
    console.error('Auto No Show error:', err.message);
  }
}

exports.autoMarkPastDueNoShow = autoMarkPastDueNoShow;

async function getMaxDailyAppointments(executor = db) {
  const sched = await getClinicSchedule(executor);
  return sched.maxDailyAppointments;
}

// List appointments with filters (date range, status, customer, search)
exports.listAppointments = async (req, res) => {
  try {
    await autoMarkPastDueNoShow();
    const { status, date, start_date, end_date, search, customer_id, page = 1, limit = 20 } = req.query;
    const offset = (Math.max(1, parseInt(page, 10)) - 1) * parseInt(limit, 10);

    let queryText = `
      SELECT a.*,
             cp.customer_code, cp.first_name, cp.middle_name, cp.last_name, cp.contact_number, u.email,
             COALESCE(
               json_agg(
                 json_build_object(
                   'service_id', s.id,
                   'service_name', s.name,
                   'price', aps.service_price_snapshot,
                   'duration_minutes', aps.duration_minutes_snapshot
                 )
               ) FILTER (WHERE s.id IS NOT NULL), '[]'
             ) AS services
      FROM appointments a
      JOIN customer_profiles cp ON a.customer_id = cp.id
      JOIN users u ON cp.user_id = u.id
      LEFT JOIN appointment_services aps ON a.id = aps.appointment_id
      LEFT JOIN services s ON aps.service_id = s.id
      WHERE 1=1
    `;
    const params = [];

    // Customer can only view own appointments
    if (req.session.user.role === 'CUSTOMER') {
      params.push(req.session.user.customer_id);
      queryText += ` AND a.customer_id = $${params.length}`;
    } else if (customer_id) {
      params.push(parseInt(customer_id, 10));
      queryText += ` AND a.customer_id = $${params.length}`;
    }

    if (status) {
      params.push(status);
      queryText += ` AND a.status = $${params.length}`;
    }

    if (date) {
      params.push(date);
      queryText += ` AND a.appointment_date = $${params.length}`;
    } else if (start_date && end_date) {
      params.push(start_date, end_date);
      queryText += ` AND a.appointment_date BETWEEN $${params.length - 1} AND $${params.length}`;
    }

    if (search && search.trim()) {
      params.push(`%${search.trim().toLowerCase()}%`);
      queryText += ` AND (
        LOWER(a.appointment_code) LIKE $${params.length}
        OR LOWER(cp.first_name) LIKE $${params.length}
        OR LOWER(cp.last_name) LIKE $${params.length}
        OR LOWER(cp.customer_code) LIKE $${params.length}
        OR cp.contact_number LIKE $${params.length}
      )`;
    }

    queryText += ` GROUP BY a.id, cp.id, u.id ORDER BY a.appointment_date DESC, a.appointment_time ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(parseInt(limit, 10), offset);

    const appointmentsResult = await db.query(queryText, params);

    // Get count for pagination
    let countQuery = `
      SELECT COUNT(DISTINCT a.id)
      FROM appointments a
      JOIN customer_profiles cp ON a.customer_id = cp.id
      JOIN users u ON cp.user_id = u.id
      WHERE 1=1
    `;
    const countParams = [];
    if (req.session.user.role === 'CUSTOMER') {
      countParams.push(req.session.user.customer_id);
      countQuery += ` AND a.customer_id = $${countParams.length}`;
    } else if (customer_id) {
      countParams.push(parseInt(customer_id, 10));
      countQuery += ` AND a.customer_id = $${countParams.length}`;
    }

    if (status) {
      countParams.push(status);
      countQuery += ` AND a.status = $${countParams.length}`;
    }
    if (date) {
      countParams.push(date);
      countQuery += ` AND a.appointment_date = $${countParams.length}`;
    } else if (start_date && end_date) {
      countParams.push(start_date, end_date);
      countQuery += ` AND a.appointment_date BETWEEN $${countParams.length - 1} AND $${countParams.length}`;
    }
    if (search && search.trim()) {
      countParams.push(`%${search.trim().toLowerCase()}%`);
      countQuery += ` AND (
        LOWER(a.appointment_code) LIKE $${countParams.length}
        OR LOWER(cp.first_name) LIKE $${countParams.length}
        OR LOWER(cp.last_name) LIKE $${countParams.length}
        OR LOWER(cp.customer_code) LIKE $${countParams.length}
        OR cp.contact_number LIKE $${countParams.length}
      )`;
    }

    const totalCountRes = await db.query(countQuery, countParams);
    const total = parseInt(totalCountRes.rows[0].count, 10);

    return res.json({
      success: true,
      data: appointmentsResult.rows,
      meta: {
        total,
        page: parseInt(page, 10),
        limit: parseInt(limit, 10),
        totalPages: Math.ceil(total / parseInt(limit, 10))
      }
    });
  } catch (err) {
    console.error('List appointments error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve appointments.' });
  }
};

// Check date availability (counts active slots against MAX_DAILY_APPOINTMENTS)
exports.checkDateCapacity = async (req, res) => {
  try {
    const { date } = req.query;
    if (!date) {
      return res.status(400).json({ success: false, message: 'Date parameter is required.' });
    }

    const countRes = await db.query(
      `SELECT COUNT(*) AS active_count
       FROM appointments
       WHERE appointment_date = $1
         AND status IN ('Pending', 'Approved', 'In Progress')`,
      [date]
    );

    const schedule = await getClinicSchedule(db);
    const maxDailyAppointments = schedule.maxDailyAppointments;
    const dayCheck = isDateOpenForSchedule(date, schedule);
    const activeCount = parseInt(countRes.rows[0].active_count, 10);
    const remainingSlots = dayCheck.open ? Math.max(0, maxDailyAppointments - activeCount) : 0;

    // Also get existing booked times for this date to help client avoid time collisions
    const timesRes = await db.query(
      `SELECT appointment_time, status, is_walk_in
       FROM appointments
       WHERE appointment_date = $1
         AND status IN ('Pending', 'Approved', 'In Progress')
       ORDER BY appointment_time ASC`,
      [date]
    );

    return res.json({
      success: true,
      date,
      max_capacity: maxDailyAppointments,
      max_daily_appointments: maxDailyAppointments,
      open_days: schedule.openDays,
      is_closed_day: !dayCheck.open,
      closed_day_name: dayCheck.open ? null : dayCheck.dayName,
      active_count: activeCount,
      remaining_slots: remainingSlots,
      is_full: !dayCheck.open || activeCount >= maxDailyAppointments,
      booked_times: timesRes.rows.map(r => r.appointment_time)
    });
  } catch (err) {
    console.error('Check capacity error:', err);
    return res.status(500).json({ success: false, message: 'Failed to check date capacity.' });
  }
};

// Create new appointment (Customer or Admin)
// Enforces max 10 appointments per day inside a strict DB transaction
exports.createAppointment = async (req, res) => {
  const client = await db.getClient();
  try {
    const {
      customer_id,
      appointment_date,
      appointment_time,
      service_ids,
      notes,
      is_walk_in = false
    } = req.body;

    // Determine target customer
    let targetCustomerId;
    if (req.session.user.role === 'ADMIN') {
      if (!customer_id) {
        return res.status(400).json({ success: false, message: 'Please specify customer for appointment.' });
      }
      targetCustomerId = parseInt(customer_id, 10);
    } else {
      targetCustomerId = req.session.user.customer_id;
    }

    if (!appointment_date || !appointment_time || !service_ids || !Array.isArray(service_ids) || service_ids.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Please provide appointment date, time, and at least one optical service.'
      });
    }

    await client.query('BEGIN');

    const schedule = await getClinicSchedule(client);
    const dayCheck = isDateOpenForSchedule(appointment_date, schedule);
    if (!dayCheck.open) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        success: false,
        message: `Clinic is closed on ${dayCheck.dayName} (${appointment_date}). Operating days: ${schedule.openDays}.`
      });
    }

    // Serialize concurrent capacity checks for the target date within this transaction
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1::text))`, [appointment_date]);

    const capacityCheck = await client.query(
      `SELECT COUNT(*) AS active_count
       FROM appointments
       WHERE appointment_date = $1
         AND status IN ('Pending', 'Approved', 'In Progress')`,
      [appointment_date]
    );

    const maxDailyAppointments = await getMaxDailyAppointments(client);
    const activeCount = parseInt(capacityCheck.rows[0].active_count, 10);
    if (activeCount >= maxDailyAppointments) {
      await client.query('ROLLBACK');
      return res.status(422).json({
        success: false,
        message: `Date limit reached: EyeCare allows a maximum of ${maxDailyAppointments} appointments per day. Please choose another date.`
      });
    }

    // Verify services exist and get snapshots
    const servicesRes = await client.query(
      `SELECT id, name, price, duration_minutes, is_active
       FROM services
       WHERE id = ANY($1::int[])`,
      [service_ids]
    );

    if (servicesRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'None of the selected services exist.' });
    }

    // Check if customer already has a pending or approved appointment on that date
    const customerDupCheck = await client.query(
      `SELECT id, appointment_code FROM appointments
       WHERE customer_id = $1 AND appointment_date = $2
         AND status IN ('Pending', 'Approved', 'In Progress')`,
      [targetCustomerId, appointment_date]
    );

    if (customerDupCheck.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        success: false,
        message: `This customer already has an active appointment (${customerDupCheck.rows[0].appointment_code}) on ${appointment_date}.`
      });
    }

    const code = appointmentCode();
    const initialStatus = req.session.user.role === 'ADMIN' ? 'Approved' : 'Pending';

    // Insert into appointments
    const appointmentRes = await client.query(
      `INSERT INTO appointments (
        appointment_code, customer_id, appointment_date, appointment_time,
        status, is_walk_in, notes, created_by_user_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *`,
      [
        code,
        targetCustomerId,
        appointment_date,
        appointment_time,
        initialStatus,
        Boolean(is_walk_in),
        notes ? notes.trim() : null,
        req.session.user.id
      ]
    );

    const newAppt = appointmentRes.rows[0];

    // Insert junction appointment_services with price and duration snapshot
    for (const srv of servicesRes.rows) {
      await client.query(
        `INSERT INTO appointment_services (
          appointment_id, service_id, service_price_snapshot, duration_minutes_snapshot
        ) VALUES ($1, $2, $3, $4)`,
        [newAppt.id, srv.id, srv.price, srv.duration_minutes]
      );
    }

    await client.query('COMMIT');

    // Notify customer
    const custUser = await db.query(
      'SELECT u.id, cp.first_name, cp.last_name FROM customer_profiles cp JOIN users u ON cp.user_id = u.id WHERE cp.id = $1',
      [targetCustomerId]
    );

    if (custUser.rows.length > 0) {
      const recipientUserId = custUser.rows[0].id;
      await createNotification({
        recipient_user_id: recipientUserId,
        category: 'APPOINTMENT',
        title: initialStatus === 'Approved' ? 'Appointment Confirmed' : 'Appointment Booked',
        message: `Your appointment (${code}) on ${appointment_date} at ${appointment_time} has been submitted (${initialStatus}).`,
        reference_type: 'APPOINTMENT',
        reference_id: newAppt.id
      });
    }

    // If customer booked, notify admin
    if (req.session.user.role === 'CUSTOMER') {
      await notifyAdmins({
        category: 'NEW_APPOINTMENT',
        title: 'New Appointment Booking',
        message: `${req.session.user.name} booked appointment ${code} for ${appointment_date} at ${appointment_time}.`,
        reference_type: 'APPOINTMENT',
        reference_id: newAppt.id
      });
    }

    // Log activity
    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: req.session.user.role,
      action: 'CREATE_APPOINTMENT',
      module: 'APPOINTMENTS',
      record_id: newAppt.id,
      description: `Appointment ${code} scheduled on ${appointment_date} at ${appointment_time} (Status: ${initialStatus}, Walk-in: ${is_walk_in})`,
      ip_address: req.ip
    });

    return res.status(201).json({
      success: true,
      message: `Appointment ${code} successfully booked.`,
      data: newAppt
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Create appointment error:', err);
    return res.status(500).json({ success: false, message: 'Failed to book appointment: ' + err.message });
  } finally {
    client.release();
  }
};

// Update status (Admin only: Approved, Rejected, In Progress, Completed, Cancelled, No Show)
exports.updateAppointmentStatus = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const { status, notes } = req.body;

    const allowed = ['Pending', 'Approved', 'Rejected', 'In Progress', 'Completed', 'Cancelled', 'No Show'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid appointment status.' });
    }

    const apptRes = await db.query(
      `UPDATE appointments
       SET status = $1,
           notes = COALESCE($2, notes),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $3
       RETURNING *`,
      [status, notes ? notes.trim() : null, id]
    );

    if (apptRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Appointment not found.' });
    }

    const appt = apptRes.rows[0];

    // Notify customer of status change
    const custUser = await db.query(
      'SELECT u.id FROM customer_profiles cp JOIN users u ON cp.user_id = u.id WHERE cp.id = $1',
      [appt.customer_id]
    );

    if (custUser.rows.length > 0) {
      await createNotification({
        recipient_user_id: custUser.rows[0].id,
        category: 'APPOINTMENT',
        title: `Appointment ${status}`,
        message: `Your appointment (${appt.appointment_code}) on ${appt.appointment_date} status has been updated to "${status}".`,
        reference_type: 'APPOINTMENT',
        reference_id: appt.id
      });
    }

    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: req.session.user.role,
      action: 'UPDATE_APPOINTMENT_STATUS',
      module: 'APPOINTMENTS',
      record_id: appt.id,
      description: `Appointment ${appt.appointment_code} marked as "${status}"`,
      ip_address: req.ip
    });

    return res.json({ success: true, message: `Appointment status updated to ${status}.`, data: appt });
  } catch (err) {
    console.error('Update status error:', err);
    return res.status(500).json({ success: false, message: 'Failed to update status.' });
  }
};

// Request rescheduling (Customer or Admin)
exports.requestReschedule = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const { requested_date, requested_time, reason } = req.body;

    if (!requested_date || !requested_time || !reason) {
      return res.status(400).json({ success: false, message: 'Please provide new date, time, and reason for rescheduling.' });
    }

    // Verify appointment ownership
    const apptRes = await db.query('SELECT * FROM appointments WHERE id = $1', [id]);
    if (apptRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Appointment not found.' });
    }

    const appt = apptRes.rows[0];
    if (req.session.user.role === 'CUSTOMER' && appt.customer_id !== req.session.user.customer_id) {
      return res.status(403).json({ success: false, message: 'Unauthorized to reschedule this appointment.' });
    }

    if (['Completed', 'Cancelled', 'Rejected'].includes(appt.status)) {
      return res.status(400).json({ success: false, message: `Cannot reschedule appointment with status "${appt.status}".` });
    }

    // Check capacity of target date
    const capRes = await db.query(
      `SELECT COUNT(*) AS active_count
       FROM appointments
       WHERE appointment_date = $1 AND status IN ('Pending', 'Approved', 'In Progress')`,
      [requested_date]
    );

    const schedule = await getClinicSchedule(db);
    const dayCheck = isDateOpenForSchedule(requested_date, schedule);
    if (!dayCheck.open) {
      return res.status(400).json({
        success: false,
        message: `Clinic is closed on ${dayCheck.dayName} (${requested_date}). Operating days: ${schedule.openDays}.`
      });
    }

    const maxDailyAppointments = schedule.maxDailyAppointments;
    if (parseInt(capRes.rows[0].active_count, 10) >= maxDailyAppointments) {
      return res.status(422).json({
        success: false,
        message: `The selected date (${requested_date}) is already fully booked (${maxDailyAppointments}/${maxDailyAppointments}). Please pick another date.`
      });
    }

    // If Admin reschedules, update directly; if customer requests, record request
    if (req.session.user.role === 'ADMIN') {
      const updateRes = await db.query(
        `UPDATE appointments
         SET appointment_date = $1,
             appointment_time = $2,
             reschedule_reason = $3,
             reschedule_requested_date = NULL,
             reschedule_requested_time = NULL,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $4
         RETURNING *`,
        [requested_date, requested_time, reason.trim(), id]
      );

      // Notify customer
      const custUser = await db.query('SELECT user_id FROM customer_profiles WHERE id = $1', [appt.customer_id]);
      if (custUser.rows.length > 0) {
        await createNotification({
          recipient_user_id: custUser.rows[0].user_id,
          category: 'APPOINTMENT',
          title: 'Appointment Rescheduled by Admin',
          message: `Your appointment (${appt.appointment_code}) has been moved to ${requested_date} at ${requested_time}.`,
          reference_type: 'APPOINTMENT',
          reference_id: id
        });
      }

      await logActivity({
        actor_user_id: req.session.user.id,
        actor_role: 'ADMIN',
        action: 'RESCHEDULE_APPOINTMENT_DIRECT',
        module: 'APPOINTMENTS',
        record_id: id,
        description: `Admin rescheduled ${appt.appointment_code} to ${requested_date} ${requested_time}`,
        ip_address: req.ip
      });

      return res.json({ success: true, message: 'Appointment rescheduled successfully.', data: updateRes.rows[0] });
    } else {
      // Customer submits request
      const updateRes = await db.query(
        `UPDATE appointments
         SET reschedule_requested_date = $1,
             reschedule_requested_time = $2,
             reschedule_reason = $3,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $4
         RETURNING *`,
        [requested_date, requested_time, reason.trim(), id]
      );

      await notifyAdmins({
        category: 'RESCHEDULE_REQUEST',
        title: 'Appointment Reschedule Request',
        message: `${req.session.user.name} requested to move appointment ${appt.appointment_code} to ${requested_date} at ${requested_time}.`,
        reference_type: 'APPOINTMENT',
        reference_id: id
      });

      await logActivity({
        actor_user_id: req.session.user.id,
        actor_role: 'CUSTOMER',
        action: 'REQUEST_RESCHEDULE',
        module: 'APPOINTMENTS',
        record_id: id,
        description: `Customer requested reschedule for ${appt.appointment_code} to ${requested_date} ${requested_time}`,
        ip_address: req.ip
      });

      return res.json({
        success: true,
        message: 'Reschedule request submitted to clinic admin for approval.',
        data: updateRes.rows[0]
      });
    }
  } catch (err) {
    console.error('Reschedule error:', err);
    return res.status(500).json({ success: false, message: 'Failed to process reschedule: ' + err.message });
  }
};

// Approve reschedule request (Admin only)
exports.approveReschedule = async (req, res) => {
  const client = await db.getClient();
  try {
    const id = parseInt(req.params.id, 10);
    await client.query('BEGIN');

    const schedule = await getClinicSchedule(client);
    const dayCheck = isDateOpenForSchedule(appointment_date, schedule);
    if (!dayCheck.open) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        success: false,
        message: `Clinic is closed on ${dayCheck.dayName} (${appointment_date}). Operating days: ${schedule.openDays}.`
      });
    }

    const apptRes = await client.query('SELECT * FROM appointments WHERE id = $1 FOR UPDATE', [id]);
    if (apptRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, message: 'Appointment not found.' });
    }

    const appt = apptRes.rows[0];
    if (!appt.reschedule_requested_date) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'No pending reschedule request for this appointment.' });
    }

    // Check capacity for requested date
    const capRes = await client.query(
      `SELECT COUNT(*) AS active_count
       FROM appointments
       WHERE appointment_date = $1 AND status IN ('Pending', 'Approved', 'In Progress')`,
      [appt.reschedule_requested_date]
    );

    const maxDailyAppointments = await getMaxDailyAppointments(client);
    if (parseInt(capRes.rows[0].active_count, 10) >= maxDailyAppointments) {
      await client.query('ROLLBACK');
      return res.status(422).json({
        success: false,
        message: `Cannot approve: Date ${appt.reschedule_requested_date} has reached full capacity (${maxDailyAppointments}/${maxDailyAppointments}).`
      });
    }

    const updated = await client.query(
      `UPDATE appointments
       SET appointment_date = reschedule_requested_date,
           appointment_time = reschedule_requested_time,
           status = 'Approved',
           reschedule_requested_date = NULL,
           reschedule_requested_time = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [id]
    );

    await client.query('COMMIT');

    // Notify customer
    const custUser = await db.query('SELECT user_id FROM customer_profiles WHERE id = $1', [appt.customer_id]);
    if (custUser.rows.length > 0) {
      await createNotification({
        recipient_user_id: custUser.rows[0].user_id,
        category: 'APPOINTMENT',
        title: 'Reschedule Approved',
        message: `Your appointment (${appt.appointment_code}) has been rescheduled to ${updated.rows[0].appointment_date} at ${updated.rows[0].appointment_time}.`,
        reference_type: 'APPOINTMENT',
        reference_id: id
      });
    }

    return res.json({ success: true, message: 'Reschedule request approved.', data: updated.rows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Approve reschedule error:', err);
    return res.status(500).json({ success: false, message: 'Failed to approve reschedule.' });
  } finally {
    client.release();
  }
};

// Cancel appointment (Customer or Admin)
exports.cancelAppointment = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const { cancellation_reason } = req.body;

    const apptRes = await db.query('SELECT * FROM appointments WHERE id = $1', [id]);
    if (apptRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Appointment not found.' });
    }

    const appt = apptRes.rows[0];

    // Customer check
    if (req.session.user.role === 'CUSTOMER' && appt.customer_id !== req.session.user.customer_id) {
      return res.status(403).json({ success: false, message: 'Unauthorized to cancel this appointment.' });
    }

    if (['Completed', 'Cancelled'].includes(appt.status)) {
      return res.status(400).json({ success: false, message: `Appointment is already ${appt.status.toLowerCase()}.` });
    }

    const updateRes = await db.query(
      `UPDATE appointments
       SET status = 'Cancelled',
           cancellation_reason = $1,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $2
       RETURNING *`,
      [cancellation_reason ? cancellation_reason.trim() : 'Cancelled by user', id]
    );

    const cancelledAppt = updateRes.rows[0];

    // If customer cancelled, notify admin
    if (req.session.user.role === 'CUSTOMER') {
      await notifyAdmins({
        category: 'APPOINTMENT_CANCELLED',
        title: 'Appointment Cancelled by Customer',
        message: `${req.session.user.name} cancelled appointment ${appt.appointment_code}. Reason: ${cancellation_reason || 'None provided'}`,
        reference_type: 'APPOINTMENT',
        reference_id: id
      });
    } else {
      // Admin cancelled, notify customer
      const custUser = await db.query('SELECT user_id FROM customer_profiles WHERE id = $1', [appt.customer_id]);
      if (custUser.rows.length > 0) {
        await createNotification({
          recipient_user_id: custUser.rows[0].user_id,
          category: 'APPOINTMENT',
          title: 'Appointment Cancelled',
          message: `Your appointment (${appt.appointment_code}) on ${appt.appointment_date} was cancelled. Reason: ${cancellation_reason || 'Clinic adjustment'}`,
          reference_type: 'APPOINTMENT',
          reference_id: id
        });
      }
    }

    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: req.session.user.role,
      action: 'CANCEL_APPOINTMENT',
      module: 'APPOINTMENTS',
      record_id: id,
      description: `Appointment ${appt.appointment_code} cancelled. Reason: ${cancellation_reason || 'N/A'}`,
      ip_address: req.ip
    });

    return res.json({ success: true, message: 'Appointment cancelled successfully.', data: cancelledAppt });
  } catch (err) {
    console.error('Cancel appointment error:', err);
    return res.status(500).json({ success: false, message: 'Failed to cancel appointment.' });
  }
};
