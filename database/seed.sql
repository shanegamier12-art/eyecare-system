-- =========================================================================
-- EyeCare - Seed Data
-- Initial Admin, 5 Optical Services, 4 Product Categories, Products, and Initial Setup
-- =========================================================================

-- Note: The admin user will be inserted with password 'Admin@123456' 
-- Bcrypt hash with salt rounds 10 for 'Admin@123456':
-- $2a$10$w8.b1l8FzL8Rsh4aN26J4OFyO9FwF4mffw5z5h.P33b9V4l33p6y2 (generated via bcryptjs)

-- 1. Insert Initial Admin User if not exists
INSERT INTO users (id, email, password_hash, role, is_active, created_at, updated_at)
VALUES (
    1,
    'admin@eyecare.ph',
    '$2a$10$8K1p/a0dL1LXMIg9/n8j8uL5W2X8Gk3z7R8F1l5q8f6v5G3w4Z7tW', -- Admin@123456
    'ADMIN',
    TRUE,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
) ON CONFLICT (email) DO NOTHING;

-- Reset sequence for users
SELECT setval('users_id_seq', (SELECT GREATEST(MAX(id), 1) FROM users));

-- 2. Insert 5 Initial Optical Services
INSERT INTO services (name, description, duration_minutes, price, is_active)
VALUES
    ('Eye Examination', 'Comprehensive visual acuity assessment, refraction check, and preliminary eyesight measurements by an optometrist.', 30, 500.00, TRUE),
    ('Eyeglass Adjustment', 'Frame alignment, temple tightening, nose pad replacement, and fitting adjustments for optimal comfort.', 15, 150.00, TRUE),
    ('Eyeglass Measurement', 'Precise pupillary distance (PD), segment height, and optical center measurements for custom prescription lenses.', 20, 200.00, TRUE),
    ('Frame Fitting', 'Professional styling assistance, bridge width fitting, and temple curve shaping for new and existing frames.', 15, 150.00, TRUE),
    ('Lens Replacement', 'Precision edging and mounting of replacement prescription or tint lenses into existing compatible frames.', 30, 800.00, TRUE)
ON CONFLICT (name) DO UPDATE SET
    description = EXCLUDED.description,
    duration_minutes = EXCLUDED.duration_minutes,
    price = EXCLUDED.price,
    is_active = EXCLUDED.is_active;

-- 3. Insert 4 Initial Product Categories
INSERT INTO product_categories (id, name, description)
VALUES
    (1, 'Contact Lenses', 'Soft, rigid gas-permeable, daily disposable, and monthly corrective contact lenses.'),
    (2, 'Eyeglass Frames', 'Designer, lightweight titanium, acetate, metal, and TR90 optical frames for men, women, and kids.'),
    (3, 'Lenses', 'Single vision, bifocal, progressive, anti-radiation, photochromic, and blue-light filter prescription lenses.'),
    (4, 'Optical Accessories', 'Hard cases, microfiber cleaning cloths, lens cleaning sprays, anti-fog wipes, silicone nose pads, and eyeglass chains.')
ON CONFLICT (name) DO NOTHING;

SELECT setval('product_categories_id_seq', (SELECT GREATEST(MAX(id), 4) FROM product_categories));

-- 4. Initial Sample Optical Products
INSERT INTO products (sku, category_id, name, brand, description, unit_price, stock_quantity, reorder_level, is_archived)
VALUES
    ('FRM-CL-001', 2, 'Classic Classic Acetate Round Frame', 'AcuView Specs', 'High-quality handcrafted Italian acetate frame in tortoise shell brown.', 2490.00, 25, 5, FALSE),
    ('FRM-TI-002', 2, 'Titanium Air-Light Rimless Frame', 'TitanOptics', 'Featherweight pure Japanese titanium semi-rimless frames, hypoallergenic.', 4890.00, 15, 4, FALSE),
    ('FRM-TR-003', 2, 'Urban Flex TR90 Matte Black Frame', 'VisionCraft', 'Flexible memory-polymer frames designed for all-day comfort and durability.', 1890.00, 30, 8, FALSE),
    ('LNS-SV-001', 3, '1.56 Mid-Index Anti-Radiation Single Vision Lenses', 'ClearSight', 'Includes UV400, anti-scratch hard coat, and digital blue light filter.', 1200.00, 40, 10, FALSE),
    ('LNS-PR-002', 3, '1.61 High-Index Digital Progressive Lenses', 'OptiFocus', 'Smooth distance, intermediate, and near vision transition without visible lines.', 3800.00, 20, 5, FALSE),
    ('LNS-PH-003', 3, '1.56 Photochromic Fast-Transition Lenses', 'SolarShift', 'Rapidly darkens outdoors under sunlight and clears indoors quickly.', 2200.00, 18, 6, FALSE),
    ('CNT-DL-001', 1, 'HydraMoist Daily Disposable Contacts (30 Pack)', 'BioFresh', 'Ultra-breathable silicone hydrogel daily lenses with 55% water content.', 1650.00, 35, 8, FALSE),
    ('CNT-MO-002', 1, 'ComfortAir Monthly Disposable Contacts (6 Pack)', 'BioFresh', 'Moisture-rich monthly lenses with superior oxygen transmissibility.', 1950.00, 22, 5, FALSE),
    ('CNT-CL-003', 1, 'Natural Glow Color Cosmetic Lenses (Hazel, Monthly)', 'AuraColor', 'Natural-enhancing hazel tinted plano lenses with wetting agents.', 980.00, 12, 4, FALSE),
    ('ACC-CS-001', 4, 'Premium Hard Clamshell Eyeglass Case', 'EyeCare Signature', 'Shock-resistant steel core case with velvet interior lining.', 250.00, 50, 10, FALSE),
    ('ACC-SP-002', 4, 'Anti-Static Optical Lens Cleaning Spray 60ml', 'ClearSight', 'Safe for all multi-coated, AR, and polarized lenses with streak-free formula.', 180.00, 60, 15, FALSE),
    ('ACC-CL-003', 4, 'High-Density Microfiber Cleaning Cloth (Pack of 3)', 'EyeCare Signature', 'Superfine 200gsm microfiber cloth that lifts oils without micro-scratching.', 120.00, 80, 20, FALSE),
    ('ACC-FG-004', 4, 'Anti-Fog Reusable Microfiber Lens Wipe', 'FogGuard', 'Prevents lens fogging for up to 24 hours per application (200+ uses).', 220.00, 45, 10, FALSE)
ON CONFLICT (sku) DO NOTHING;

-- Initial Activity Log for System Seeding
INSERT INTO activity_logs (actor_user_id, actor_role, action, module, record_id, description, ip_address)
VALUES (1, 'ADMIN', 'SYSTEM_INITIALIZATION', 'SYSTEM', '1', 'Initial database schema and baseline data initialized successfully.', '127.0.0.1');
