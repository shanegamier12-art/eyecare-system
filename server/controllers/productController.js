/**
 * EyeCare Products & Inventory Controller
 * Category management, Product CRUD, Archive/Unarchive, Stock adjustments & audit trail
 */
const db = require('../config/db');
const { logActivity, notifyAdmins } = require('../utils/audit');

// List product categories
exports.listCategories = async (req, res) => {
  try {
    const result = await db.query(
      `SELECT pc.*, COUNT(p.id) AS product_count
       FROM product_categories pc
       LEFT JOIN products p ON pc.id = p.category_id AND p.is_archived = FALSE
       GROUP BY pc.id
       ORDER BY pc.name ASC`
    );
    return res.json({ success: true, data: result.rows });
  } catch (err) {
    console.error('List categories error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve categories.' });
  }
};

// Create product category (Admin only)
exports.createCategory = async (req, res) => {
  try {
    const { name, description } = req.body;
    if (!name) {
      return res.status(400).json({ success: false, message: 'Category name is required.' });
    }

    const check = await db.query('SELECT id FROM product_categories WHERE LOWER(name) = LOWER($1)', [name.trim()]);
    if (check.rows.length > 0) {
      return res.status(409).json({ success: false, message: 'Category already exists.' });
    }

    const result = await db.query(
      `INSERT INTO product_categories (name, description)
       VALUES ($1, $2)
       RETURNING *`,
      [name.trim(), description?.trim() || null]
    );

    return res.status(201).json({ success: true, message: 'Category created.', data: result.rows[0] });
  } catch (err) {
    console.error('Create category error:', err);
    return res.status(500).json({ success: false, message: 'Failed to create category.' });
  }
};

// List products (search, category filter, stock status, archived filter)
exports.listProducts = async (req, res) => {
  try {
    const {
      category_id,
      search,
      low_stock_only,
      include_archived = 'false',
      page = 1,
      limit = 20
    } = req.query;

    const offset = (Math.max(1, parseInt(page, 10)) - 1) * parseInt(limit, 10);

    let queryText = `
      SELECT p.*, pc.name AS category_name
      FROM products p
      JOIN product_categories pc ON p.category_id = pc.id
      WHERE 1=1
    `;
    const params = [];

    // Filter archived
    if (include_archived !== 'true') {
      queryText += ' AND p.is_archived = FALSE';
    }

    if (category_id) {
      params.push(parseInt(category_id, 10));
      queryText += ` AND p.category_id = $${params.length}`;
    }

    if (low_stock_only === 'true') {
      queryText += ' AND p.stock_quantity <= p.reorder_level';
    }

    if (search && search.trim()) {
      params.push(`%${search.trim().toLowerCase()}%`);
      queryText += ` AND (
        LOWER(p.name) LIKE $${params.length}
        OR LOWER(p.sku) LIKE $${params.length}
        OR LOWER(p.brand) LIKE $${params.length}
        OR LOWER(pc.name) LIKE $${params.length}
      )`;
    }

    queryText += ` ORDER BY p.stock_quantity <= p.reorder_level DESC, p.name ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(parseInt(limit, 10), offset);

    const result = await db.query(queryText, params);

    // Count
    let countQuery = `
      SELECT COUNT(*)
      FROM products p
      JOIN product_categories pc ON p.category_id = pc.id
      WHERE 1=1
    `;
    const countParams = [];
    if (include_archived !== 'true') {
      countQuery += ' AND p.is_archived = FALSE';
    }
    if (category_id) {
      countParams.push(parseInt(category_id, 10));
      countQuery += ` AND p.category_id = $${countParams.length}`;
    }
    if (low_stock_only === 'true') {
      countQuery += ' AND p.stock_quantity <= p.reorder_level';
    }
    if (search && search.trim()) {
      countParams.push(`%${search.trim().toLowerCase()}%`);
      countQuery += ` AND (
        LOWER(p.name) LIKE $${countParams.length}
        OR LOWER(p.sku) LIKE $${countParams.length}
        OR LOWER(p.brand) LIKE $${countParams.length}
        OR LOWER(pc.name) LIKE $${countParams.length}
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
    console.error('List products error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve products.' });
  }
};

// Get single product by ID
exports.getProductById = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      return res.status(400).json({ success: false, message: 'Invalid product ID.' });
    }
    const result = await db.query(
      `SELECT p.*, pc.name AS category_name
       FROM products p
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       WHERE p.id = $1`,
      [id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }
    return res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    console.error('Get product error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve product.' });
  }
};

// Customer Portal Catalog: active products with price and image fallback
exports.listPortalProducts = async (req, res) => {
  try {
    const { category_id, search } = req.query;
    let queryText = `
      SELECT p.id, p.sku, p.name, p.brand, COALESCE(pc.name, 'Optical') AS category, p.category_id,
             p.description, p.unit_price AS price, p.unit_price, p.stock_quantity,
             COALESCE(NULLIF(TRIM(p.image_path), ''), '/img/product-placeholder.svg') AS image_url,
             p.image_path
      FROM products p
      LEFT JOIN product_categories pc ON p.category_id = pc.id
      WHERE COALESCE(p.is_archived, FALSE) = FALSE
    `;
    const params = [];

    if (category_id) {
      params.push(parseInt(category_id, 10));
      queryText += ` AND p.category_id = $${params.length}`;
    }
    if (search && search.trim()) {
      params.push(`%${search.trim().toLowerCase()}%`);
      queryText += ` AND (
        LOWER(p.name) LIKE $${params.length}
        OR LOWER(p.brand) LIKE $${params.length}
        OR LOWER(pc.name) LIKE $${params.length}
      )`;
    }

    queryText += ' ORDER BY p.stock_quantity > 0 DESC, p.name ASC';
    const result = await db.query(queryText, params);
    return res.json({ success: true, data: result.rows });
  } catch (err) {
    console.error('List portal products error:', err);
    return res.status(500).json({ success: false, message: 'Failed to load product catalog.' });
  }
};

// Create product (Admin only)
exports.createProduct = async (req, res) => {
  const client = await db.getClient();
  try {
    const {
      sku,
      category_id,
      name,
      brand,
      description,
      unit_price,
      stock_quantity = 0,
      reorder_level = 5
    } = req.body;

    if (!sku || !category_id || !name || unit_price === undefined) {
      return res.status(400).json({ success: false, message: 'SKU, Category, Name, and Unit Price are required.' });
    }

    const image_path = req.file
      ? `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`
      : (req.body.image_url || req.body.image_path || null);

    await client.query('BEGIN');

    const checkSku = await client.query('SELECT id FROM products WHERE LOWER(sku) = LOWER($1)', [sku.trim()]);
    if (checkSku.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ success: false, message: 'A product with this SKU already exists.' });
    }

    const initStock = Math.max(0, parseInt(stock_quantity, 10) || 0);

    const result = await client.query(
      `INSERT INTO products (
        sku, category_id, name, brand, description, unit_price,
        stock_quantity, reorder_level, image_path, is_archived
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, FALSE)
      RETURNING *`,
      [
        sku.trim().toUpperCase(),
        parseInt(category_id, 10),
        name.trim(),
        brand ? brand.trim() : null,
        description ? description.trim() : null,
        parseFloat(unit_price),
        initStock,
        parseInt(reorder_level, 10) || 5,
        image_path
      ]
    );

    const product = result.rows[0];

    // Record initial inventory movement if stock > 0
    if (initStock > 0) {
      await client.query(
        `INSERT INTO inventory_movements (
          product_id, movement_type, quantity_change, previous_stock, new_stock, reason, performed_by_user_id
        ) VALUES ($1, 'IN', $2, 0, $2, 'Initial stock entry', $3)`,
        [product.id, initStock, req.session.user.id]
      );
    }

    await client.query('COMMIT');

    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: 'ADMIN',
      action: 'CREATE_PRODUCT',
      module: 'INVENTORY',
      record_id: product.id,
      description: `Created product: ${name} (SKU: ${product.sku}, Stock: ${initStock})`,
      ip_address: req.ip
    });

    return res.status(201).json({ success: true, message: 'Product created successfully.', data: product });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Create product error:', err);
    return res.status(500).json({ success: false, message: 'Failed to create product: ' + err.message });
  } finally {
    client.release();
  }
};

// Update product (Admin only)
exports.updateProduct = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const {
      category_id,
      name,
      brand,
      description,
      unit_price,
      reorder_level,
      is_archived
    } = req.body;

    const image_path = req.file
      ? `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`
      : (req.body.image_url || req.body.image_path || undefined);

    const result = await db.query(
      `UPDATE products
       SET category_id = COALESCE($1, category_id),
           name = COALESCE($2, name),
           brand = COALESCE($3, brand),
           description = COALESCE($4, description),
           unit_price = COALESCE($5, unit_price),
           reorder_level = COALESCE($6, reorder_level),
           image_path = COALESCE($7, image_path),
           is_archived = COALESCE($8, is_archived),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $9
       RETURNING *`,
      [
        category_id ? parseInt(category_id, 10) : null,
        name?.trim() || null,
        brand !== undefined ? brand?.trim() : null,
        description !== undefined ? description?.trim() : null,
        unit_price !== undefined ? parseFloat(unit_price) : null,
        reorder_level !== undefined ? parseInt(reorder_level, 10) : null,
        image_path,
        is_archived !== undefined ? Boolean(is_archived) : null,
        id
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: 'ADMIN',
      action: 'UPDATE_PRODUCT',
      module: 'INVENTORY',
      record_id: id,
      description: `Updated product details for ID ${id}`,
      ip_address: req.ip
    });

    return res.json({ success: true, message: 'Product updated successfully.', data: result.rows[0] });
  } catch (err) {
    console.error('Update product error:', err);
    return res.status(500).json({ success: false, message: 'Failed to update product.' });
  }
};

// Adjust product stock inside a DB transaction with inventory movement logging
exports.adjustStock = async (req, res) => {
  const client = await db.getClient();
  try {
    const id = parseInt(req.params.id, 10);
    const { movement_type, quantity, reason } = req.body;

    if (!movement_type || isNaN(parseInt(quantity, 10)) || parseInt(quantity, 10) <= 0) {
      return res.status(400).json({ success: false, message: 'Valid movement type (IN, OUT, ADJUSTMENT) and positive quantity required.' });
    }

    if (!['IN', 'OUT', 'ADJUSTMENT'].includes(movement_type)) {
      return res.status(400).json({ success: false, message: 'Invalid movement type.' });
    }

    await client.query('BEGIN');

    const productRes = await client.query('SELECT * FROM products WHERE id = $1 FOR UPDATE', [id]);
    if (productRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    const product = productRes.rows[0];
    const prevStock = product.stock_quantity;
    const qty = parseInt(quantity, 10);
    let newStock;
    let qtyChange;

    if (movement_type === 'IN') {
      newStock = prevStock + qty;
      qtyChange = qty;
    } else if (movement_type === 'OUT') {
      if (prevStock < qty) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          message: `Insufficient stock: current stock is ${prevStock}, cannot deduct ${qty}.`
        });
      }
      newStock = prevStock - qty;
      qtyChange = -qty;
    } else {
      // ADJUSTMENT: quantity is the new target count
      newStock = qty;
      qtyChange = newStock - prevStock;
    }

    // Update product stock
    await client.query(
      'UPDATE products SET stock_quantity = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
      [newStock, id]
    );

    // Record movement in inventory_movements
    const movementRes = await client.query(
      `INSERT INTO inventory_movements (
        product_id, movement_type, quantity_change, previous_stock, new_stock, reason, performed_by_user_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING *`,
      [
        id,
        movement_type,
        qtyChange,
        prevStock,
        newStock,
        reason ? reason.trim() : `Manual ${movement_type} adjustment`,
        req.session.user.id
      ]
    );

    await client.query('COMMIT');

    // Low stock alert check
    if (newStock <= product.reorder_level) {
      await notifyAdmins({
        category: 'LOW_STOCK',
        title: 'Low Stock Alert',
        message: `Product "${product.name}" (SKU: ${product.sku}) is at or below reorder level (${newStock} remaining).`,
        reference_type: 'PRODUCT',
        reference_id: id
      });
    }

    await logActivity({
      actor_user_id: req.session.user.id,
      actor_role: 'ADMIN',
      action: 'ADJUST_STOCK',
      module: 'INVENTORY',
      record_id: id,
      description: `Stock adjusted for "${product.name}": ${prevStock} -> ${newStock} (${movement_type} ${qtyChange})`,
      ip_address: req.ip
    });

    return res.json({
      success: true,
      message: 'Stock adjusted successfully.',
      data: {
        product_id: id,
        previous_stock: prevStock,
        new_stock: newStock,
        movement: movementRes.rows[0]
      }
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Adjust stock error:', err);
    return res.status(500).json({ success: false, message: 'Failed to adjust stock: ' + err.message });
  } finally {
    client.release();
  }
};

// Get inventory movements history for a product or globally
exports.listMovements = async (req, res) => {
  try {
    const { product_id, order_id, page = 1, limit = 25 } = req.query;
    const offset = (Math.max(1, parseInt(page, 10)) - 1) * parseInt(limit, 10);

    let queryText = `
      SELECT im.*, p.name AS product_name, p.sku, u.email AS performed_by_email, o.order_code
      FROM inventory_movements im
      JOIN products p ON im.product_id = p.id
      LEFT JOIN users u ON im.performed_by_user_id = u.id
      LEFT JOIN orders o ON im.order_id = o.id
      WHERE 1=1
    `;
    const params = [];

    if (product_id) {
      params.push(parseInt(product_id, 10));
      queryText += ` AND im.product_id = $${params.length}`;
    }
    if (order_id) {
      params.push(parseInt(order_id, 10));
      queryText += ` AND im.order_id = $${params.length}`;
    }

    queryText += ` ORDER BY im.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(parseInt(limit, 10), offset);

    const result = await db.query(queryText, params);

    return res.json({ success: true, data: result.rows });
  } catch (err) {
    console.error('List movements error:', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve inventory movements.' });
  }
};
