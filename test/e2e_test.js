// e2e_test.js – Final comprehensive Phase 5 test
// Run with: node test/e2e_test.js (server must be running on the PORT in .env)
// Uses native fetch (Node >=18) and a simple cookie jar for session persistence.

const assert = require('assert');

// Simple cookie jar that stores name=value pairs from Set‑Cookie headers.
function createFetch() {
  const jar = new Map();
  const baseFetch = (globalThis.fetch ?? (() => { throw new Error('Native fetch not available – upgrade Node to >=18'); }));
  return async (url, opts = {}) => {
    const headers = { ...(opts.headers ?? {}) };
    if (jar.size) {
      headers.cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    }
    const response = await baseFetch(url, { ...opts, headers, redirect: 'manual' });
    // Extract Set-Cookie headers in a Node-fetch compatible way
    const setCookies = response.headers.getSetCookie?.() ?? (response.headers.get('set-cookie') ? [response.headers.get('set-cookie')] : []);
    for (const sc of setCookies) {
      const [pair] = sc.split(';');
      const [name, value] = pair.split('=');
      jar.set(name.trim(), value.trim());
    }
    return response;
  };
}

const baseUrl = process.env.BASE_URL || `http://localhost:${process.env.PORT || 3000}`;

(async () => {
  try {
    const fetch = createFetch();

    // ---------- 1️⃣ ADMIN LOGIN ----------
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@eyecare.ph', password: 'Admin@123456' })
    });
    assert.strictEqual(loginRes.status, 200, 'Admin login failed');
    const loginBody = await loginRes.json();
    assert.ok(loginBody.success, 'Login response indicated failure');

    // ---------- 2️⃣ FETCH CSRF TOKEN ----------
    const csrfRes = await fetch(`${baseUrl}/api/auth/csrf-token`);
    assert.strictEqual(csrfRes.status, 200, 'CSRF token endpoint failed');
    const { csrfToken } = await csrfRes.json();
    assert.ok(csrfToken, 'CSRF token missing');
    const csrfHeader = { 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' };

    // ---------- 3️⃣ CREATE TEST CUSTOMER ----------
    const ts = Date.now();
    const customerEmail = `testcust_${ts}@example.com`;
    const customerPass = 'CustPass123';
    const custRes = await fetch(`${baseUrl}/api/customers`, {
      method: 'POST',
      headers: csrfHeader,
      body: JSON.stringify({
        email: customerEmail,
        password: customerPass,
        first_name: 'Test',
        last_name: 'Customer',
        contact_number: `0917${String(ts).slice(-7)}`,
        date_of_birth: '1990-01-01',
        gender: 'Male',
        address_line: '123 Street',
        city: 'Manila',
        province: 'Metro Manila',
        postal_code: '1000'
      })
    });
    assert.strictEqual(custRes.status, 201, 'Customer creation failed');
    const custBody = await custRes.json();
    assert.ok(custBody.success, 'Customer API returned failure');
    const customerId = custBody.data.id;

    // ---------- 4️⃣ SERVICE SAFE‑DELETE CHECK ----------
    const svcRes = await fetch(`${baseUrl}/api/services`, {
      method: 'POST',
      headers: csrfHeader,
      body: JSON.stringify({ name: `Temp Service ${ts}`, price: 100, duration_minutes: 30 })
    });
    assert.strictEqual(svcRes.status, 201, 'Temp service creation failed');
    const svc = await svcRes.json();
    const serviceId = svc.data.id;

    // Find a clean future date with full daily capacity (10 slots)
    let date = '2027-01-01';
    for (let dayOffset = 0; dayOffset < 60; dayOffset++) {
      const candidate = new Date(Date.UTC(2027, 0, 1 + dayOffset)).toISOString().slice(0, 10);
      const capRes = await fetch(`${baseUrl}/api/appointments/check-capacity?date=${candidate}`);
      const capData = await capRes.json();
      if (capRes.status === 200 && capData.remaining_slots === 10) {
        date = candidate;
        break;
      }
    }

    // Create an appointment that references the service (admin creates directly)
    const apptResTmp = await fetch(`${baseUrl}/api/appointments`, {
      method: 'POST',
      headers: csrfHeader,
      body: JSON.stringify({
        customer_id: customerId,
        appointment_date: date,
        appointment_time: '09:00',
        service_ids: [serviceId],
        notes: 'Temp service link'
      })
    });
    assert.strictEqual(apptResTmp.status, 201, 'Appointment for safe‑delete test failed');
    const apptTmp = await apptResTmp.json();
    const apptId = apptTmp.data.id;

    // Attempt to delete the service – expect 409 and deactivation
    const delSvcRes = await fetch(`${baseUrl}/api/services/${serviceId}`, {
      method: 'DELETE',
      headers: csrfHeader
    });
    assert.strictEqual(delSvcRes.status, 409, 'Service delete should be blocked and deactivated');
    const delInfo = await delSvcRes.json();
    assert.strictEqual(delInfo.data.is_active, false, 'Service should be deactivated when deletion blocked');

    // ---------- 5️⃣ APPOINTMENT CAPACITY ----------
    const serviceIds = [serviceId];
    // Book 9 more appointments using distinct customers (1 active appt/customer/day, 10/day max)
    const extraCustomerIds = [];
    for (let i = 0; i < 9; i++) {
      const slotCustRes = await fetch(`${baseUrl}/api/customers`, {
        method: 'POST',
        headers: csrfHeader,
        body: JSON.stringify({
          email: `slotcust_${ts}_${i}@example.com`,
          password: customerPass,
          first_name: `Slot${i}`,
          last_name: 'Patient',
          contact_number: `0918${String(ts + i).slice(-7)}`,
          date_of_birth: '1992-02-02',
          gender: 'Female',
          address_line: `${10 + i} Vision Ave`,
          city: 'Manila',
          province: 'Metro Manila',
          postal_code: '1000'
        })
      });
      assert.strictEqual(slotCustRes.status, 201, `Creating slot customer ${i} failed`);
      const slotCust = await slotCustRes.json();
      extraCustomerIds.push(slotCust.data.id);

      const time = `${10 + i}:00`;
      const res = await fetch(`${baseUrl}/api/appointments`, {
        method: 'POST',
        headers: csrfHeader,
        body: JSON.stringify({
          customer_id: slotCust.data.id,
          appointment_date: date,
          appointment_time: time,
          service_ids: serviceIds,
          notes: `Slot ${i}`
        })
      });
      assert.strictEqual(res.status, 201, `Booking slot ${i} failed`);
    }

    // Create an extra customer for overflow check
    const overflowCustRes = await fetch(`${baseUrl}/api/customers`, {
      method: 'POST',
      headers: csrfHeader,
      body: JSON.stringify({
        email: `overflow_${ts}@example.com`,
        password: customerPass,
        first_name: 'Overflow',
        last_name: 'Patient',
        contact_number: `0919${String(ts).slice(-7)}`,
        date_of_birth: '1993-03-03',
        gender: 'Other',
        address_line: '999 Overflow St',
        city: 'Manila',
        province: 'Metro Manila',
        postal_code: '1000'
      })
    });
    assert.strictEqual(overflowCustRes.status, 201, 'Creating overflow customer failed');
    const overflowCust = await overflowCustRes.json();

    // 11th should be rejected with 422
    const overflowRes = await fetch(`${baseUrl}/api/appointments`, {
      method: 'POST',
      headers: csrfHeader,
      body: JSON.stringify({
        customer_id: overflowCust.data.id,
        appointment_date: date,
        appointment_time: '20:00',
        service_ids: serviceIds,
        notes: 'Overflow test'
      })
    });
    assert.strictEqual(overflowRes.status, 422, 'Expected 422 when exceeding daily capacity');

    // Free a slot by marking the first appointment as Completed
    const completeRes = await fetch(`${baseUrl}/api/appointments/${apptId}/status`, {
      method: 'PATCH',
      headers: csrfHeader,
      body: JSON.stringify({ status: 'Completed' })
    });
    assert.strictEqual(completeRes.status, 200, 'Failed to complete appointment to free slot');

    // Now 11th booking should succeed
    const finalRes = await fetch(`${baseUrl}/api/appointments`, {
      method: 'POST',
      headers: csrfHeader,
      body: JSON.stringify({
        customer_id: overflowCust.data.id,
        appointment_date: date,
        appointment_time: '20:00',
        service_ids: serviceIds,
        notes: 'After free slot'
      })
    });
    assert.strictEqual(finalRes.status, 201, 'Booking after freeing a slot should succeed');

    // ---------- 6️⃣ EXAMINATION & PRESCRIPTION ----------
    const examRes = await fetch(`${baseUrl}/api/examinations`, {
      method: 'POST',
      headers: csrfHeader,
      body: JSON.stringify({
        customer_id: customerId,
        appointment_id: apptId,
        optometrist_name: 'Dr. Elena Santos',
        od_sph: -1.25,
        od_cyl: -0.5,
        od_axis: 180,
        os_sph: -1.00,
        os_cyl: -0.25,
        os_axis: 175,
        add_power: 2.5,
        pd_mm: 63,
        notes: 'Routine check'
      })
    });
    assert.strictEqual(examRes.status, 201, 'Examination creation failed');
    const exam = await examRes.json();
    const examId = exam.data.id;

    const presRes = await fetch(`${baseUrl}/api/prescriptions`, {
      method: 'POST',
      headers: csrfHeader,
      body: JSON.stringify({
        customer_id: customerId,
        examination_id: examId,
        optometrist_name: 'Dr. Elena Santos',
        od_sph: -1.25,
        od_cyl: -0.5,
        od_axis: 180,
        os_sph: -1.00,
        os_cyl: -0.25,
        os_axis: 175,
        add_power: 2.5,
        pd_mm: 63,
        notes: 'Prescription for test customer'
      })
    });
    assert.strictEqual(presRes.status, 201, 'Prescription creation failed');
    const pres = await presRes.json();
    const presId = pres.data.id;

    // ---------- 7️⃣ ORDER CREATION & STOCK DEDUCTION ----------
    const catsRes = await fetch(`${baseUrl}/api/categories`);
    assert.strictEqual(catsRes.status, 200, 'Fetching categories failed');
    const cats = await catsRes.json();
    assert.ok(Array.isArray(cats.data) && cats.data.length > 0, 'At least one category must exist');

    const prodRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: csrfHeader,
      body: JSON.stringify({
        name: `Test Lens ${ts}`,
        sku: `TL-${ts}`,
        brand: 'TestBrand',
        unit_price: 500,
        stock_quantity: 5,
        category_id: cats.data[0].id,
        description: 'Test product for order flow'
      })
    });
    assert.strictEqual(prodRes.status, 201, 'Product creation failed');
    const product = await prodRes.json();
    const productId = product.data.id;

    const orderRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: csrfHeader,
      body: JSON.stringify({
        customer_id: customerId,
        prescription_id: presId,
        items: [
          { product_id: productId, quantity: 1 },
          { product_id: productId, quantity: 1 }
        ],
        discount_amount: 0,
        payment_status: 'Unpaid',
        order_status: 'Pending',
        notes: 'Test order'
      })
    });
    assert.strictEqual(orderRes.status, 201, 'Order creation failed');
    const order = await orderRes.json();
    const orderId = order.data.id;
    const expectedSubtotal = 500 * 2;
    assert.strictEqual(parseFloat(order.data.subtotal), expectedSubtotal, 'Order subtotal mis‑calculated');

    async function updateOrderStatus(newStatus) {
      const res = await fetch(`${baseUrl}/api/orders/${orderId}/status`, {
        method: 'PATCH',
        headers: csrfHeader,
        body: JSON.stringify({ order_status: newStatus })
      });
      assert.strictEqual(res.status, 200, `Failed to set order status to ${newStatus}`);
      return await res.json();
    }
    await updateOrderStatus('Processing');
    await updateOrderStatus('Ready for Pickup');
    await updateOrderStatus('Completed');

    const prodAfterRes = await fetch(`${baseUrl}/api/products/${productId}`, {
      method: 'GET',
      headers: csrfHeader
    });
    assert.strictEqual(prodAfterRes.status, 200, 'Failed to fetch product after order');
    const productAfter = await prodAfterRes.json();
    assert.strictEqual(productAfter.data.stock_quantity, 3, 'Stock deduction not idempotent');

    const movesRes = await fetch(`${baseUrl}/api/inventory/movements?order_id=${orderId}`, {
      method: 'GET',
      headers: csrfHeader
    });
    assert.strictEqual(movesRes.status, 200, 'Failed to fetch inventory movements');
    const moves = await movesRes.json();
    const outMovements = moves.data.filter(m => m.movement_type === 'OUT');
    assert.strictEqual(outMovements.length, 1, 'Expected exactly one OUT movement for the order');

    // ---------- 8️⃣ ACTIVITY LOGS, UNIFIED RECORD & REPORTS ----------
    const logsRes = await fetch(`${baseUrl}/api/audit/activity-logs?limit=50`, {
      method: 'GET',
      headers: csrfHeader
    });
    assert.strictEqual(logsRes.status, 200, 'Fetching activity logs failed');
    const logs = await logsRes.json();
    assert.ok(Array.isArray(logs.data) && logs.data.length > 0, 'Activity logs should contain entries');
    for (const mod of ['SERVICES', 'APPOINTMENTS', 'EXAMINATIONS', 'PRESCRIPTIONS', 'ORDERS']) {
      const exists = logs.data.some(l => l.module === mod);
      assert.ok(exists, `Missing activity log for module ${mod}`);
    }

    // Unified patient record check (Admin view)
    const unifiedRes = await fetch(`${baseUrl}/api/customers/${customerId}`, { headers: csrfHeader });
    assert.strictEqual(unifiedRes.status, 200, 'Fetching unified customer record failed');
    const unifiedData = await unifiedRes.json();
    assert.ok(Array.isArray(unifiedData.data.unified_visits) && unifiedData.data.unified_visits.length > 0, 'Unified visits missing');
    assert.ok(unifiedData.data.unified_visits[0].examinations.length > 0, 'Expected examination grouped under appointment');

    // Order detail includes image_path field
    const orderDetailRes = await fetch(`${baseUrl}/api/orders/${orderId}`, { headers: csrfHeader });
    assert.strictEqual(orderDetailRes.status, 200, 'Fetching order details failed');
    const orderDetail = await orderDetailRes.json();
    assert.ok(Object.prototype.hasOwnProperty.call(orderDetail.data.items[0], 'image_path'), 'Order items should include image_path');

    // Admin statistics & reports endpoint
    const reportsRes = await fetch(`${baseUrl}/api/admin/reports`, { headers: csrfHeader });
    assert.strictEqual(reportsRes.status, 200, 'Admin reports endpoint failed');
    const reportsData = await reportsRes.json();
    assert.ok(reportsData.summary && typeof reportsData.summary.total_orders === 'number', 'Reports summary missing');

    // Public clinic info endpoint (without service prices)
    const pubClinicRes = await fetch(`${baseUrl}/api/public/clinic-info`);
    assert.strictEqual(pubClinicRes.status, 200, 'Public clinic-info failed');
    const pubClinic = await pubClinicRes.json();
    assert.ok(pubClinic.success && Array.isArray(pubClinic.services), 'Public clinic info malformed');
    assert.ok(!pubClinic.services.some(s => Object.prototype.hasOwnProperty.call(s, 'price')), 'Public services must omit price');

    // ---------- 9️⃣ CUSTOMER PORTAL UNIFIED RECORDS & ACCOUNT SETTINGS ----------
    const custFetch = createFetch();
    const custLoginRes = await custFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: customerEmail, password: customerPass })
    });
    assert.strictEqual(custLoginRes.status, 200, 'Customer login failed');

    const custCsrfRes = await custFetch(`${baseUrl}/api/auth/csrf-token`);
    const { csrfToken: custCsrf } = await custCsrfRes.json();
    const custHeaders = { 'X-CSRF-Token': custCsrf, 'Content-Type': 'application/json' };

    const custNotifRes = await custFetch(`${baseUrl}/api/notifications`);
    assert.strictEqual(custNotifRes.status, 200, 'Fetching customer notifications failed');
    const custNotifs = await custNotifRes.json();
    for (const cat of ['APPOINTMENT', 'EXAMINATION', 'PRESCRIPTION', 'ORDER']) {
      const exists = custNotifs.data.some(n => n.category === cat);
      assert.ok(exists, `Missing customer notification of category ${cat}`);
    }

    const portalRecordsRes = await custFetch(`${baseUrl}/api/portal/records`);
    assert.strictEqual(portalRecordsRes.status, 200, 'Portal unified records endpoint failed');
    const portalRecords = await portalRecordsRes.json();
    assert.ok(portalRecords.data.unified_visits.length > 0 && portalRecords.data.unified_visits[0].examinations.length > 0, 'Portal unified visit missing grouped exam');

    const portalProfRes = await custFetch(`${baseUrl}/api/portal/profile`);
    assert.strictEqual(portalProfRes.status, 200, 'Portal profile GET failed');

    const portalUpdRes = await custFetch(`${baseUrl}/api/portal/profile`, {
      method: 'PUT',
      headers: custHeaders,
      body: JSON.stringify({
        first_name: 'UpdatedTest',
        last_name: 'Customer',
        contact_number: `0917${String(ts).slice(-7)}`,
        date_of_birth: '1990-01-01',
        gender: 'Male',
        address_line: '456 Updated St',
        city: 'Manila',
        province: 'Metro Manila'
      })
    });
    assert.strictEqual(portalUpdRes.status, 200, 'Portal profile PUT failed');

    const portalPassRes = await custFetch(`${baseUrl}/api/portal/change-password`, {
      method: 'PUT',
      headers: custHeaders,
      body: JSON.stringify({
        currentPassword: customerPass,
        newPassword: 'UpdatedCustPass123',
        confirmPassword: 'UpdatedCustPass123'
      })
    });
    assert.strictEqual(portalPassRes.status, 200, 'Portal password change failed');

    console.log('✅ Phase 5 E2E test completed successfully.');
  } catch (err) {
    console.error('❌ Phase 5 E2E test failed:', err);
    process.exit(1);
  }
})();
