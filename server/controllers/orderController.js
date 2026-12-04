/**
 * EyeCare Orders Controller
 * Multi-item optical orders, automatic subtotal/discount/total calculations,
 * status transitions, printable receipts, and IDEMPOTENT stock deduction guard inside DB transactions.
 */
const db = require('../config/db');
const { orderCode } = require('../utils/generator');
const { logActivity, createNotification, notifyAdmins } = require('../utils/audit');

// List orders
exports.listOrders = async (req, res) => {
  try {
    const { order_status, payment_status, customer_id, search, page = 1, limit = 20 } = req.query;
    const offset = (Math.max(1, parseInt(page, 10)) - 1) * parseInt(limit, 10);

    let queryText = `
      SELECT o.*, cp.customer_code, cp.first_name, cp.last_name, cp.contact_number,
             p.prescription_code,
             COALESCE(
               json_agg(
                 json_build_object(
                   'item_id', oi.id,
                   'product_id', pr.id,
                   'product_name', pr.name,
                   'sku', pr.sku,
                   'image_path', pr.image_path,
                   'quantity', oi.quantity,
                   'unit_price', oi.unit_price,
                   'line_total', oi.line_total
                 )
               ) FILTER (WHERE pr.id IS NOT NULL), '[]'
             ) AS items
      FROM orders o
      JOIN customer_profiles cp ON o.customer_id = cp.id
      LEFT JOIN prescriptions p ON o.prescription_id = p.id
      LEFT JOIN order_items oi ON o.id = oi.order_id
      LEFT JOIN products pr ON oi.product_id = pr.id
      WHERE 1=1
    `;
    const params = [];

    if (req.session.user.role === 'CUSTOMER') {
      params.push(req.session.user.customer_id);
      queryText += ` AND o.customer_id = $${params.length}`;
    } else if (customer_id) {
      params.push(parseInt(customer_id, 10));
      queryText += ` AND o.customer_id = $${params.length}`;
    }

    if (order_status) {
      params.push(order_status);
      queryText += ` AND o.order_status = $${params.length}`;
    }

    if (payment_status) {
      params.push(payment_status);
      queryText += ` AND o.payment_status = $${params.length}`;
    }

    if (search && search.trim()) {
      params.push(`%${search.trim().toLowerCase()}%`);
      queryText += ` AND (
        LOWER(o.order_code) LIKE $${params.length}
        OR LOWER(cp.first_name) LIKE $${params.length}
        OR LOWER(cp.last_name) LIKE $${params.length}
        OR LOWER(cp.customer_code) LIKE $${params.length}
      )`;
    }

    queryText += ` GROUP BY o.id, cp.id, p.id ORDER BY o.order_date DESC, o.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(parseInt(limit, 10), offset);

    const result = await db.query(queryText, params);

    // Count
    let countQuery = `
      SELECT COUNT(DISTINCT o.id)
      FROM orders o
      JOIN customer_profiles cp ON o.customer_id = cp.id
      WHERE 1=1
    `;
    const countParams = [];
    if (req.session.user.role === 'CUSTOMER') {
      countParams.push(req.session.user.customer_id);
      countQuery += ` AND o.customer_id = $${countParams.length}`;
    } else if (customer_id) {
      countParams.push(parseInt(customer_id, 10));
      countQuery += ` AND o.customer_id = $${countParams.length}`;
    }
    if (order_status) {
      countParams.push(order_status);
      countQuery += ` AND o.order_status = $${countParams.length}`;
    }
    if (payment_status) {
      countParams.push(payment_status);
      countQuery += ` AND o.payment_status = $${countParams.length}`;
    }
    if (search && search.trim()) {
      countParams.push(`%${search.trim().toLowerCase()}%`);
      countQuery += ` AND (
        LOWER(o.order_code) LIKE $${countParams.length}
        OR LOWER(cp.first_name) LIKE $${countParams.length}
        OR LOWER(cp.last_name) LIKE $${countParams.length}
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
    console.error('List orders error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve orders.' });
  }
};

// Get single order with line items & customer details
exports.getOrderById = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const result = await db.query(
      `SELECT o.*, cp.customer_code, cp.first_name, cp.middle_name, cp.last_name, cp.contact_number,
              cp.address_line, cp.city, cp.province, cp.postal_code, u.email AS customer_email,
              p.prescription_code, p.od_sph, p.od_cyl, p.od_axis, p.os_sph, p.os_cyl, p.os_axis, p.add_power, p.pd_mm,
              COALESCE(
                json_agg(
                  json_build_object(
                    'item_id', oi.id,
                    'product_id', pr.id,
                    'product_name', pr.name,
                    'sku', pr.sku,
                    'brand', pr.brand,
                    'image_path', pr.image_path,
                    'quantity', oi.quantity,
                    'unit_price', oi.unit_price,
                    'line_total', oi.line_total
                  )
                ) FILTER (WHERE pr.id IS NOT NULL), '[]'
              ) AS items
       FROM orders o
       JOIN customer_profiles cp ON o.customer_id = cp.id
       JOIN users u ON cp.user_id = u.id
       LEFT JOIN prescriptions p ON o.prescription_id = p.id
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN products pr ON oi.product_id = pr.id
       WHERE o.id = $1
       GROUP BY o.id, cp.id, u.id, p.id`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    const order = result.rows[0];
    if (req.session.user.role === 'CUSTOMER' && order.customer_id !== req.session.user.customer_id) {
      return res.status(403).json({ success: false, message: 'Unauthorized to view this order.' });
    }

    return res.json({ success: true, data: order });
  } catch (err) {
    console.error('Get order error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve order.' });
  }
};

// Create new order (Admin or Customer)
// Auto-calculates subtotal/total and deducts inventory idempotently if processed
exports.createOrder = async (req, res) => {
  const client = await db.getClient();
  try {
    const {
      customer_id,
      prescription_id,
      pickup_date,
      items, // array of { product_id, quantity }
      discount_amount = 0,
      payment_status = 'Unpaid',
      order_status = 'Pending',
      notes
    } = req.body;

    let targetCustomerId;
    if (req.session.user.role === 'ADMIN') {
      if (!customer_id) {
        return res.status(400).json({ success: false, message: 'Customer ID is required.' });
      }
      targetCustomerId = parseInt(customer_id, 10);
    } else {
      targetCustomerId = req.session.user.customer_id;
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'At least one optical product item is required.' });
    }

    // Merge duplicate product rows so uq_order_product is respected and quantities aggregate cleanly
    const mergedQtyByProduct = new Map();
    for (const item of items) {
      const prodId = parseInt(item.product_id, 10);
      const qty = parseInt(item.quantity, 10);
      if (isNaN(prodId) || isNaN(qty) || qty <= 0) {
        return res.status(400).json({ success: false, message: 'Invalid product or quantity in order items.' });
      }
      mergedQtyByProduct.set(prodId, (mergedQtyByProduct.get(prodId) || 0) + qty);
    }

    await client.query('BEGIN');

    // Fetch and validate product prices & stock availability
    let subtotal = 0;
    const validatedItems = [];

    for (const [prodId, qty] of mergedQtyByProduct.entries()) {
      const prodRes = await client.query('SELECT * FROM products WHERE id = $1 FOR UPDATE', [prodId]);
      if (prodRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: `Product ID ${prodId} not found.` });
      }

      const prod = prodRes.rows[0];
      if (prod.is_archived) {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: `Product "${prod.name}" is archived and cannot be ordered.` });
      }

      const unitPrice = parseFloat(prod.unit_price);
      const lineTotal = unitPrice * qty;
      subtotal += lineTotal;

      validatedItems.push({
        product: prod,
        quantity: qty,
        unit_price: unitPrice,
        line_total: lineTotal
      });
    }

    const discount = Math.max(0, parseFloat(discount_amount) || 0);
    const totalAmount = Math.max(0, subtotal - discount);
    const code = orderCode();

    const orderRes = await client.query(
      `INSERT INTO orders (
        order_code, customer_id, prescription_id, order_date, pickup_date,
        subtotal, discount_amount, total_amount, payment_status, order_status,
        stock_deducted, notes, created_by_user_id
      ) VALUES ($1, $2, $3, CURRENT_DATE, $4, $5, $6, $7, $8, $9, FALSE, $10, $11)
      RETURNING *`,
      [
        code,
        targetCustomerId,
        prescription_id ? parseInt(prescription_id, 10) : null,
        pickup_date || null,
        subtotal.toFixed(2),
        discount.toFixed(2),
        totalAmount.toFixed(2),
        payment_status,
        order_status,
        notes ? notes.trim() : null,
        req.session.user.id
      ]
    );

    const newOrder = orderRes.rows[0];

    // Insert order items
    for (const vItem of validatedItems) {
      await client.query(
        `INSERT INTO order_items (order_id, product_id, quantity, unit_price, line_total)
         VALUES ($1, $2, $3, $4, $5)`,
        [newOrder.id, vItem.product.id, vItem.quantity, vItem.unit_price.toFixed(2), vItem.line_total.toFixed(2)]
      );
    }

    // IDEMPOTENT Stock deduction logic:
    // If order is created in Processing/Ready for Pickup/Completed, deduct inventory immediately inside this same transaction
    const shouldDeductNow = ['Processing', 'Ready for Pickup', 'Completed'].includes(order_status);
    if (shouldDeductNow) {
      for (const vItem of validatedItems) {
        const currentStock = vItem.product.stock_quantity;
        if (currentStock < vItem.quantity) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            success: false,
            message: `Insufficient stock for "${vItem.product.name}". Available: ${currentStock}, Required: ${vItem.quantity}`
          });
        }

        const updatedStock = currentStock - vItem.quantity;
        await client.query('UPDATE products SET stock_quantity = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [updatedStock, vItem.product.id]);
        
        await client.query(
          `INSERT INTO inventory_movements (
            product_id, order_id, movement_type, quantity_change, previous_stock, new_stock, reason, performed_by_user_id
          ) VALUES ($1, $2, 'OUT', $3, $4, $5, $6, $7)`,
          [
            vItem.product.id,
            newOrder.id,
            -vItem.quantity,
            currentStock,
            updatedStock,
            `Order fulfillment: ${code}`,
            req.session.user.id
          ]
        );
      }

      await client.query('UPDATE orders SET stock_deducted = TRUE WHERE id = $1', [newOrder.id]);
      newOrder.stock_deducted = true;
    }

    await client.query('COMMIT');

    // Notify customer
    const custUser = await db.query('SELECT user_id FROM customer_profiles WHERE id = $1', [targetCustomerId]);
    if (custUser.rows.length > 0) {
      await createNotification({
        recipient_user_id: custUser.rows[0].user_id,
        category: 'ORDER',
        title: 'Order Placed Successfully',
        message: `Your optical order (${code}) for ₱${totalAmount.toFixed(2)} has been recorded. Status: ${order_status}.`,
        reference_type: 'ORDER',
        reference_id: newOrder.id
      });
    }

    // If customer placed, notify admin
    if (req.session.user.role === 'CUSTOMER') {
      await notifyAdmins({
        category: 'NEW_ORDER',
        title: 'New Optical Order Placed',
        message: `${req.session.user.name} placed order ${code} totaling ₱${totalAmount.toFixed(2)}.`,
        reference_type: 'ORDER',
        reference_id: newOrder.id
      });
    }

    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: req.session.user.role,
      action: 'CREATE_ORDER',
      module: 'ORDERS',
      record_id: newOrder.id,
      description: `Order ${code} created with total ₱${totalAmount.toFixed(2)} (Status: ${order_status})`,
      ip_address: req.ip
    });

    return res.status(201).json({ success: true, message: `Order ${code} created.`, data: newOrder });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Create order error:', err);
    return res.status(500).json({ success: false, message: 'Failed to create order: ' + err.message });
  } finally {
    client.release();
  }
};

// Update order status with idempotent stock deduction guard (Admin only)
exports.updateOrderStatus = async (req, res) => {
  const client = await db.getClient();
  try {
    const id = parseInt(req.params.id, 10);
    const { order_status, payment_status, pickup_date, notes } = req.body;

    await client.query('BEGIN');

    const orderRes = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id]);
    if (orderRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    const order = orderRes.rows[0];
    const prevStatus = order.order_status;
    const targetStatus = order_status || prevStatus;
    const isNowFulfilling = ['Confirmed', 'Processing', 'Ready for Pickup', 'Completed'].includes(targetStatus);

    // IDEMPOTENT DEDUCTION GUARD:
    // If transitioning into a fulfilling status and stock has NOT been deducted yet, deduct it now!
    if (isNowFulfilling && !order.stock_deducted) {
      const itemsRes = await client.query(
        `SELECT oi.*, p.name AS product_name, p.stock_quantity
         FROM order_items oi
         JOIN products p ON oi.product_id = p.id
         WHERE oi.order_id = $1`,
        [id]
      );

      for (const item of itemsRes.rows) {
        if (item.stock_quantity < item.quantity) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            success: false,
            message: `Cannot fulfill order: insufficient stock for "${item.product_name}". Current stock: ${item.stock_quantity}, needed: ${item.quantity}.`
          });
        }

        const newStock = item.stock_quantity - item.quantity;
        await client.query('UPDATE products SET stock_quantity = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [newStock, item.product_id]);
        
        await client.query(
          `INSERT INTO inventory_movements (
            product_id, order_id, movement_type, quantity_change, previous_stock, new_stock, reason, performed_by_user_id
          ) VALUES ($1, $2, 'OUT', $3, $4, $5, $6, $7)`,
          [
            item.product_id,
            id,
            -item.quantity,
            item.stock_quantity,
            newStock,
            `Order fulfillment: ${order.order_code}`,
            req.session.user.id
          ]
        );
      }

      await client.query('UPDATE orders SET stock_deducted = TRUE WHERE id = $1', [id]);
      order.stock_deducted = true;
    }

    // If order was cancelled and stock WAS already deducted, restock idempotently!
    if (targetStatus === 'Cancelled' && order.stock_deducted) {
      const itemsRes = await client.query(
        `SELECT oi.*, p.stock_quantity
         FROM order_items oi
         JOIN products p ON oi.product_id = p.id
         WHERE oi.order_id = $1`,
        [id]
      );

      for (const item of itemsRes.rows) {
        const restocked = item.stock_quantity + item.quantity;
        await client.query('UPDATE products SET stock_quantity = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [restocked, item.product_id]);

        await client.query(
          `INSERT INTO inventory_movements (
            product_id, order_id, movement_type, quantity_change, previous_stock, new_stock, reason, performed_by_user_id
          ) VALUES ($1, $2, 'IN', $3, $4, $5, $6, $7)`,
          [
            item.product_id,
            id,
            item.quantity,
            item.stock_quantity,
            restocked,
            `Restock from cancelled order: ${order.order_code}`,
            req.session.user.id
          ]
        );
      }

      await client.query('UPDATE orders SET stock_deducted = FALSE WHERE id = $1', [id]);
      order.stock_deducted = false;
    }

    const updatedRes = await client.query(
      `UPDATE orders
       SET order_status = COALESCE($1, order_status),
           payment_status = COALESCE($2, payment_status),
           paid_at = CASE WHEN $2 = 'Paid' THEN COALESCE(paid_at, CURRENT_TIMESTAMP) WHEN $2 = 'Unpaid' THEN NULL ELSE paid_at END,
           pickup_date = COALESCE($3, pickup_date),
           notes = COALESCE($4, notes),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $5
       RETURNING *`,
      [
        order_status || null,
        payment_status || null,
        pickup_date || null,
        notes !== undefined ? notes?.trim() : null,
        id
      ]
    );

    await client.query('COMMIT');

    const updatedOrder = updatedRes.rows[0];

    // Notify customer of status change
    const custUser = await db.query('SELECT user_id FROM customer_profiles WHERE id = $1', [order.customer_id]);
    if (custUser.rows.length > 0) {
      await createNotification({
        recipient_user_id: custUser.rows[0].user_id,
        category: 'ORDER',
        title: `Order Status: ${updatedOrder.order_status}`,
        message: `Your optical order (${order.order_code}) is now marked as "${updatedOrder.order_status}" (Payment: ${updatedOrder.payment_status}).`,
        reference_type: 'ORDER',
        reference_id: id
      });
    }

    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: 'ADMIN',
      action: 'UPDATE_ORDER_STATUS',
      module: 'ORDERS',
      record_id: id,
      description: `Order ${order.order_code} status: ${prevStatus} -> ${updatedOrder.order_status} (Payment: ${updatedOrder.payment_status})`,
      ip_address: req.ip
    });

    return res.json({ success: true, message: 'Order updated successfully.', data: updatedOrder });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Update order error:', err);
    return res.status(500).json({ success: false, message: 'Failed to update order: ' + err.message });
  } finally {
    client.release();
  }
};

// Customer Portal: Place optical product order (transactional stock lock & server-side pricing)
exports.createPortalOrder = async (req, res) => {
  let client;
  try {
    const userId = req.session.user.id;
    const { items, notes, pickup_date } = req.body || {};

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Please select at least one product to order.' });
    }

    const mergedQty = new Map();
    for (const item of items) {
      const prodId = parseInt(item.product_id, 10);
      const qty = parseInt(item.quantity, 10);
      if (isNaN(prodId) || isNaN(qty) || qty <= 0) {
        return res.status(400).json({ success: false, message: 'Invalid product or quantity.' });
      }
      mergedQty.set(prodId, (mergedQty.get(prodId) || 0) + qty);
    }

    client = await db.pool.connect();
    await client.query('BEGIN');

    const custRes = await client.query(
      `SELECT cp.id, cp.customer_code, cp.first_name, cp.last_name, cp.contact_number, u.email
       FROM customer_profiles cp
       JOIN users u ON cp.user_id = u.id
       WHERE cp.user_id = $1`,
      [userId]
    );
    if (custRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(403).json({ success: false, message: 'Customer profile required to place an order.' });
    }
    const customer = custRes.rows[0];

    let subtotal = 0;
    const validatedItems = [];

    for (const [prodId, qty] of mergedQty.entries()) {
      const prodRes = await client.query('SELECT * FROM products WHERE id = $1 FOR UPDATE', [prodId]);
      if (prodRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'One of the selected products was not found.' });
      }
      const prod = prodRes.rows[0];
      if (prod.is_archived) {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: `Product "${prod.name}" is no longer available.` });
      }
      if (prod.stock_quantity < qty) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          message: `Insufficient stock for "${prod.name}". Available: ${prod.stock_quantity}, requested: ${qty}.`
        });
      }

      const unitPrice = parseFloat(prod.unit_price);
      const lineTotal = unitPrice * qty;
      subtotal += lineTotal;
      validatedItems.push({ product: prod, quantity: qty, unit_price: unitPrice, line_total: lineTotal });
    }

    const code = orderCode();
    const orderRes = await client.query(
      `INSERT INTO orders (
        order_code, customer_id, order_date, pickup_date,
        subtotal, discount_amount, total_amount, payment_status, order_status,
        stock_deducted, notes, created_by_user_id
      ) VALUES ($1, $2, CURRENT_DATE, $3, $4, 0.00, $4, 'Unpaid', 'Pending', TRUE, $5, $6)
      RETURNING *`,
      [
        code,
        customer.id,
        pickup_date || null,
        subtotal.toFixed(2),
        notes ? String(notes).trim() : null,
        userId
      ]
    );
    const newOrder = orderRes.rows[0];

    const receiptItems = [];
    for (const vItem of validatedItems) {
      await client.query(
        `INSERT INTO order_items (order_id, product_id, quantity, unit_price, line_total)
         VALUES ($1, $2, $3, $4, $5)`,
        [newOrder.id, vItem.product.id, vItem.quantity, vItem.unit_price.toFixed(2), vItem.line_total.toFixed(2)]
      );

      const newStock = vItem.product.stock_quantity - vItem.quantity;
      await client.query(
        'UPDATE products SET stock_quantity = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
        [newStock, vItem.product.id]
      );

      await client.query(
        `INSERT INTO inventory_movements (
          product_id, order_id, movement_type, quantity_change, previous_stock, new_stock, reason, performed_by_user_id
        ) VALUES ($1, $2, 'OUT', $3, $4, $5, $6, $7)`,
        [
          vItem.product.id,
          newOrder.id,
          -vItem.quantity,
          vItem.product.stock_quantity,
          newStock,
          `Customer portal order: ${code}`,
          userId
        ]
      );

      receiptItems.push({
        product_id: vItem.product.id,
        product_name: vItem.product.name,
        sku: vItem.product.sku,
        image_path: vItem.product.image_path,
        quantity: vItem.quantity,
        unit_price: vItem.unit_price,
        line_total: vItem.line_total
      });
    }

    await client.query('COMMIT');

    await notifyAdmins({
      category: 'ORDER',
      title: 'New Customer Order',
      message: `${customer.first_name} ${customer.last_name} placed order ${code} (${subtotal.toFixed(2)}).`,
      reference_type: 'ORDER',
      reference_id: newOrder.id
    }).catch(() => {});

    await logActivity({
      actor_user_id: userId,
      actor_role: 'CUSTOMER',
      action: 'CREATE_PORTAL_ORDER',
      module: 'ORDERS',
      record_id: newOrder.id,
      description: `Customer placed order ${code} (Total: ${subtotal.toFixed(2)})`,
      ip_address: req.ip
    }).catch(() => {});

    return res.status(201).json({
      success: true,
      message: `Order ${code} placed successfully.`,
      data: {
        ...newOrder,
        customer_code: customer.customer_code,
        first_name: customer.first_name,
        last_name: customer.last_name,
        contact_number: customer.contact_number,
        customer_email: customer.email,
        items: receiptItems
      }
    });
  } catch (err) {
    if (client) {
      await client.query('ROLLBACK').catch(() => {});
    }
    console.error('Create portal order error:', err);
    return res.status(500).json({ success: false, message: 'Failed to place order: ' + err.message });
  } finally {
    if (client) {
      client.release();
    }
  }
};
