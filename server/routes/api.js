/**
 * EyeCare Unified API Router
 */
const express = require('express');
const router = express.Router();

const { requireAuth, requireAdmin } = require('../middleware/auth');
const { uploadProductImage } = require('../middleware/upload');

// Controllers
const authCtrl = require('../controllers/authController');
const custCtrl = require('../controllers/customerController');
const servCtrl = require('../controllers/serviceController');
const apptCtrl = require('../controllers/appointmentController');
const examCtrl = require('../controllers/examinationController');
const presCtrl = require('../controllers/prescriptionController');
const prodCtrl = require('../controllers/productController');
const ordCtrl = require('../controllers/orderController');
const audCtrl = require('../controllers/auditController');
const dashCtrl = require('../controllers/dashboardController');

const clinicCtrl = require('../controllers/clinicController');
const adminCtrl = require('../controllers/adminController');

// --- AUTH & SESSION ---
router.post('/auth/register', authCtrl.register);
router.post('/auth/login', authCtrl.login);
// CSRF token endpoint
router.get('/auth/csrf-token', (req, res) => {
  // ensure token exists via middleware
  const token = req.session?.csrfToken || null;
  res.json({ success: true, csrfToken: token });
});

router.post('/auth/logout', authCtrl.logout);
router.get('/auth/me', authCtrl.getCurrentUser);

// Public clinic info
router.get('/public/clinic-info', clinicCtrl.getPublicClinicInfo);

// --- DASHBOARDS & REPORTS ---
router.get('/dashboard/admin', requireAdmin, dashCtrl.getAdminDashboardStats);
router.get('/dashboard/customer', requireAuth, dashCtrl.getCustomerDashboardStats);
router.get('/admin/reports', requireAdmin, dashCtrl.getAdminReports);

// --- NOTIFICATIONS ---
router.get('/notifications', requireAuth, audCtrl.listNotifications);
router.patch('/notifications/:id/read', requireAuth, audCtrl.markAsRead);
router.post('/notifications/mark-all-read', requireAuth, audCtrl.markAllAsRead);

// --- ACTIVITY LOGS (Admin) ---
router.get('/audit/activity-logs', requireAdmin, audCtrl.listActivityLogs);

// --- SERVICES ---
router.get('/services', servCtrl.listServices);
router.post('/services', requireAdmin, servCtrl.createService);
router.put('/services/:id', requireAdmin, servCtrl.updateService);
router.patch('/services/:id/toggle', requireAdmin, servCtrl.toggleServiceStatus);
router.delete('/services/:id', requireAdmin, servCtrl.deleteService);
// Admin routes for clinic settings and password change
router.put('/admin/clinic-settings', requireAuth, requireAdmin, clinicCtrl.updateClinicSettings);
router.put('/admin/change-password', requireAuth, requireAdmin, adminCtrl.changePassword);

// --- CUSTOMERS ---
router.get('/portal/profile', requireAuth, custCtrl.getPortalProfile);
router.put('/portal/profile', requireAuth, custCtrl.updatePortalProfile);
router.put('/portal/change-password', requireAuth, custCtrl.changePortalPassword);
router.get('/portal/records', requireAuth, custCtrl.getPortalRecords);

router.get('/customers', requireAdmin, custCtrl.listCustomers);
router.post('/customers', requireAdmin, custCtrl.createCustomer);
router.get('/customers/:id', requireAuth, custCtrl.getCustomerById);
router.put('/customers/:id', requireAuth, custCtrl.updateCustomer);

// --- APPOINTMENTS ---
router.get('/appointments', requireAuth, apptCtrl.listAppointments);
router.get('/appointments/check-capacity', apptCtrl.checkDateCapacity);
router.post('/appointments', requireAuth, apptCtrl.createAppointment);
router.patch('/appointments/:id/status', requireAdmin, apptCtrl.updateAppointmentStatus);
router.post('/appointments/:id/reschedule', requireAuth, apptCtrl.requestReschedule);
router.post('/appointments/:id/approve-reschedule', requireAdmin, apptCtrl.approveReschedule);
router.post('/appointments/:id/cancel', requireAuth, apptCtrl.cancelAppointment);

// --- EXAMINATION RECORDS ---
router.get('/examinations', requireAuth, examCtrl.listExaminations);
router.get('/examinations/:id', requireAuth, examCtrl.getExaminationById);
router.post('/examinations', requireAdmin, examCtrl.createExamination);
router.put('/examinations/:id', requireAdmin, examCtrl.updateExamination);

// --- PRESCRIPTIONS ---
router.get('/prescriptions', requireAuth, presCtrl.listPrescriptions);
router.get('/prescriptions/:id', requireAuth, presCtrl.getPrescriptionById);
router.post('/prescriptions', requireAdmin, presCtrl.createPrescription);
router.put('/prescriptions/:id', requireAdmin, presCtrl.updatePrescription);

// --- PRODUCTS & INVENTORY ---
router.get('/categories', prodCtrl.listCategories);
router.post('/categories', requireAdmin, prodCtrl.createCategory);

router.get('/products', prodCtrl.listProducts);
router.get('/products/:id', prodCtrl.getProductById);
router.post('/products', requireAdmin, uploadProductImage.single('image'), prodCtrl.createProduct);
router.put('/products/:id', requireAdmin, uploadProductImage.single('image'), prodCtrl.updateProduct);
router.post('/products/:id/adjust-stock', requireAdmin, prodCtrl.adjustStock);
router.get('/inventory/movements', requireAdmin, prodCtrl.listMovements);

// --- PORTAL PRODUCTS & ORDERS ---
router.get('/portal/products', requireAuth, prodCtrl.listPortalProducts);
router.get('/portal/orders', requireAuth, ordCtrl.listOrders);
router.get('/portal/orders/:id', requireAuth, ordCtrl.getOrderById);
router.post('/portal/orders', requireAuth, ordCtrl.createPortalOrder);
router.put('/admin/orders/:id/status', requireAuth, requireAdmin, ordCtrl.updateOrderStatus);

// --- ORDERS ---
router.get('/orders', requireAuth, ordCtrl.listOrders);
router.get('/orders/:id', requireAuth, ordCtrl.getOrderById);
router.post('/orders', requireAuth, ordCtrl.createOrder);
router.patch('/orders/:id/status', requireAdmin, ordCtrl.updateOrderStatus);

module.exports = router;
