/**
 * EyeCare Frontend Core Utility
 * API wrapper, currency formatting, date/time formatting, notification polling, modal management
 */

const API = {
  // Base fetch wrapper with session handling and JSON parsing
  async request(endpoint, options = {}) {
    const defaultHeaders = {
      'Accept': 'application/json'
    };

    if (!(options.body instanceof FormData)) {
      defaultHeaders['Content-Type'] = 'application/json';
    }

    const config = {
      ...options,
      headers: {
        ...defaultHeaders,
        ...(options.headers || {})
      }
    };

    try {
      const response = await fetch(endpoint, config);
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || `Request failed with status ${response.status}`);
      }

      return data;
    } catch (err) {
      console.error(`API Error [${endpoint}]:`, err);
      throw err;
    }
  },

  get(endpoint, params = {}) {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') {
        query.append(k, v);
      }
    }
    const qs = query.toString() ? `?${query.toString()}` : '';
    return this.request(`${endpoint}${qs}`, { method: 'GET' });
  },

  post(endpoint, body = {}) {
    const isFormData = body instanceof FormData;
    return this.request(endpoint, {
      method: 'POST',
      body: isFormData ? body : JSON.stringify(body)
    });
  },

  put(endpoint, body = {}) {
    const isFormData = body instanceof FormData;
    return this.request(endpoint, {
      method: 'PUT',
      body: isFormData ? body : JSON.stringify(body)
    });
  },

  patch(endpoint, body = {}) {
    return this.request(endpoint, {
      method: 'PATCH',
      body: JSON.stringify(body)
    });
  },

  delete(endpoint) {
    return this.request(endpoint, { method: 'DELETE' });
  }
};

// Formatting utilities
const Format = {
  currency(amount) {
    const num = parseFloat(amount) || 0;
    return '₱' + num.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  },

  date(dateStr) {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Asia/Manila' });
  },

  time(timeStr) {
    if (!timeStr) return '—';
    // Format HH:MM:SS or HH:MM to 12-hour AM/PM
    const parts = timeStr.split(':');
    if (parts.length >= 2) {
      let hours = parseInt(parts[0], 10);
      const minutes = parts[1];
      const ampm = hours >= 12 ? 'PM' : 'AM';
      hours = hours % 12;
      hours = hours ? hours : 12;
      return `${hours}:${minutes} ${ampm}`;
    }
    return timeStr;
  },

  dateTime(dateTimeStr) {
    if (!dateTimeStr) return '—';
    const d = new Date(dateTimeStr);
    if (isNaN(d.getTime())) return dateTimeStr;
    return d.toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Manila'
    });
  },

  statusBadge(status) {
    const statusMap = {
      'Pending': 'badge-warning',
      'Approved': 'badge-primary',
      'In Progress': 'badge-info',
      'Completed': 'badge-success',
      'Cancelled': 'badge-danger',
      'Rejected': 'badge-danger',
      'No Show': 'badge-secondary',
      'Unpaid': 'badge-warning',
      'Partially Paid': 'badge-info',
      'Paid': 'badge-success',
      'Processing': 'badge-info',
      'Ready for Pickup': 'badge-primary',
      'Active': 'badge-success',
      'Inactive': 'badge-secondary',
      'Archived': 'badge-danger'
    };
    const badgeClass = statusMap[status] || 'badge-secondary';
    return `<span class="badge ${badgeClass}">${status}</span>`;
  },

  escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  },

  PRODUCT_PLACEHOLDER: '/img/product-placeholder.svg',

  productImageUrl(imagePath) {
    if (!imagePath || typeof imagePath !== 'string' || !imagePath.trim()) {
      return '/img/product-placeholder.svg';
    }
    return imagePath.trim();
  },

  productThumb(imagePath, alt = 'Optical product', size = 40) {
    const src = Format.escapeHtml(Format.productImageUrl(imagePath));
    const safeAlt = Format.escapeHtml(alt || 'Optical product');
    return `<img src="${src}" alt="${safeAlt}" width="${size}" height="${size}" style="width:${size}px;height:${size}px;object-fit:cover;border-radius:6px;border:1px solid #E2E8F0;background:#F5F7FA;flex-shrink:0;" onerror="this.onerror=null;this.src='/img/product-placeholder.svg';">`;
  }
};

// SweetAlert2 notification shortcuts
const Alert = {
  success(message, title = 'Success') {
    if (window.Swal) {
      return Swal.fire({
        icon: 'success',
        title,
        text: message,
        timer: 2500,
        showConfirmButton: false,
        confirmButtonColor: '#123B62'
      });
    }
    alert(message);
  },

  error(message, title = 'Error') {
    if (window.Swal) {
      return Swal.fire({
        icon: 'error',
        title,
        text: message,
        confirmButtonColor: '#123B62'
      });
    }
    alert('Error: ' + message);
  },

  confirm(message, title = 'Are you sure?', confirmBtnText = 'Yes, Proceed') {
    if (window.Swal) {
      return Swal.fire({
        title,
        text: message,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#123B62',
        cancelButtonColor: '#7B8794',
        confirmButtonText: confirmBtnText
      });
    }
    return Promise.resolve({ isConfirmed: window.confirm(message) });
  }
};

// Check authentication on protected pages
// Global CSRF token storage
let csrfToken = null;

// Fetch CSRF token from server (if session exists)
async function initCsrf() {
  try {
    const data = await API.get('/api/auth/csrf-token');
    csrfToken = data.csrfToken || null;
  } catch (e) {
    // ignore – may be unauthenticated
    csrfToken = null;
  }
}

// Extend API.request to include CSRF header on unsafe methods
const originalRequest = API.request;
API.request = async function (endpoint, options = {}) {
  const unsafe = ['POST', 'PUT', 'PATCH', 'DELETE'];
  if (options.method && unsafe.includes(options.method.toUpperCase()) && csrfToken) {
    if (!options.headers) options.headers = {};
    options.headers['X-CSRF-Token'] = csrfToken;
  }
  return originalRequest.call(this, endpoint, options);
};

// Initialize CSRF token after authentication check
async function checkAuth(requiredRole = null) {
  try {
    const data = await API.get('/api/auth/me');
    if (!data.user) {
      window.location.href = `/login.html?redirect=${encodeURIComponent(window.location.pathname)}`;
      return null;
    }
    // Load CSRF token now that we have a session
    await initCsrf();
    window.currentUserRole = data.user.role;
    if (requiredRole && data.user.role !== requiredRole) {
      window.location.href = data.user.role === 'ADMIN' ? '/admin/dashboard.html' : '/portal/dashboard.html';
      return null;
    }
    // Populate user display in topbar
    const userNameEls = document.querySelectorAll('.user-display-name');
    userNameEls.forEach(el => el.textContent = data.user.name);
    const userEmailEls = document.querySelectorAll('.user-display-email');
    userEmailEls.forEach(el => el.textContent = data.user.email);
    const userRoleEls = document.querySelectorAll('.user-display-role');
    userRoleEls.forEach(el => el.textContent = data.user.role);
    return data.user;
  } catch (err) {
    console.error('Auth verification error:', err);
    window.location.href = '/login.html';
    return null;
  }
}



// Global Logout function
async function handleLogout() {
  const confirm = await Alert.confirm('Do you want to log out of your session?', 'Confirm Logout', 'Logout');
  if (confirm.isConfirmed) {
    try {
      await API.post('/api/auth/logout');
      window.location.href = '/login.html';
    } catch (err) {
      window.location.href = '/login.html';
    }
  }
}

function getNotifCategoryIcon(category, referenceType) {
  const key = String(referenceType || category || '').toUpperCase();
  if (key.includes('APPOINTMENT') || key === 'RESCHEDULE_REQUEST') return 'bi-calendar2-check';
  if (key.includes('EXAM')) return 'bi-clipboard2-pulse';
  if (key.includes('PRESCRIPTION')) return 'bi-file-earmark-medical';
  if (key.includes('ORDER')) return 'bi-bag-check';
  if (key.includes('PRODUCT') || key === 'LOW_STOCK') return 'bi-exclamation-triangle';
  return 'bi-bell';
}

function initMobileNav() {
  const sidebar = document.querySelector('.app-sidebar');
  const topbarLeft = document.querySelector('.app-topbar .topbar-left');
  if (!sidebar || !topbarLeft || topbarLeft.querySelector('.mobile-menu-btn')) return;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'mobile-menu-btn no-print';
  btn.setAttribute('aria-label', 'Toggle navigation menu');
  btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = '<i class="bi bi-list"></i>';
  topbarLeft.prepend(btn);

  let backdrop = document.querySelector('.sidebar-backdrop');
  if (!backdrop) {
    backdrop = document.createElement('div');
    backdrop.className = 'sidebar-backdrop no-print';
    document.body.appendChild(backdrop);
  }

  const closeDrawer = () => {
    sidebar.classList.remove('mobile-open');
    backdrop.classList.remove('show');
    btn.setAttribute('aria-expanded', 'false');
  };

  btn.addEventListener('click', () => {
    const isOpen = sidebar.classList.toggle('mobile-open');
    backdrop.classList.toggle('show', isOpen);
    btn.setAttribute('aria-expanded', String(isOpen));
  });

  backdrop.addEventListener('click', closeDrawer);
  sidebar.querySelectorAll('.nav-link').forEach((link) => {
    link.addEventListener('click', closeDrawer);
  });
}

document.addEventListener('DOMContentLoaded', initMobileNav);

// Notification bells & drawer polling
async function initNotifications() {
  const bellBtn = document.getElementById('notifDropdownBtn');
  const badgeEl = document.getElementById('notifBadge');
  const listEl = document.getElementById('notifList');

  if (!bellBtn || !badgeEl || !listEl) return;

  async function fetchNotifs() {
    try {
      const data = await API.get('/api/notifications');
      if (data.unread_count > 0) {
        badgeEl.textContent = data.unread_count > 99 ? '99+' : data.unread_count;
        badgeEl.classList.remove('d-none');
      } else {
        badgeEl.classList.add('d-none');
      }

      if (data.data.length === 0) {
        listEl.innerHTML = '<div class="p-3 text-center text-muted small">No notifications</div>';
        return;
      }

      listEl.innerHTML = data.data.slice(0, 7).map(n => `
        <div class="notif-item ${n.is_read ? 'read' : 'unread'}"
             style="cursor: pointer;"
             data-notif-id="${n.id}"
             data-category="${Format.escapeHtml(n.category || '')}"
             data-ref-type="${Format.escapeHtml(n.reference_type || '')}"
             data-ref-id="${Format.escapeHtml(n.reference_id || '')}"
             onclick="handleNotificationClick(this)">
          <div style="display:flex;align-items:flex-start;gap:0.65rem;">
            <span class="notif-cat-icon"><i class="bi ${getNotifCategoryIcon(n.category, n.reference_type)}"></i></span>
            <div style="flex:1;min-width:0;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;">
                <span class="fw-bold small text-navy">${Format.escapeHtml(n.title)}</span>
                <span class="text-muted" style="font-size: 0.7rem;white-space:nowrap;">${Format.dateTime(n.created_at)}</span>
              </div>
              <div class="small text-secondary" style="margin-top:0.15rem;">${Format.escapeHtml(n.message)}</div>
            </div>
          </div>
        </div>
      `).join('');
    } catch (err) {
      // Quietly ignore notification fetch errors
    }
  }

  fetchNotifs();
  setInterval(fetchNotifs, 30000); // Poll every 30 seconds
}

async function markNotifRead(id) {
  try {
    await API.patch(`/api/notifications/${id}/read`);
    const badgeEl = document.getElementById('notifBadge');
    if (badgeEl) {
      let count = parseInt(badgeEl.textContent, 10) || 1;
      count = Math.max(0, count - 1);
      if (count > 0) {
        badgeEl.textContent = count;
      } else {
        badgeEl.classList.add('d-none');
      }
    }
  } catch (err) { }
}

function resolveNotificationTarget(role, category, referenceType, referenceId) {
  const r = String(role || window.currentUserRole || '').toUpperCase();
  const refType = String(referenceType || '').trim().toUpperCase();
  const cat = String(category || '').trim().toUpperCase();
  const refId = referenceId !== null && referenceId !== undefined && String(referenceId).trim() !== ''
    ? String(referenceId).trim()
    : '';
  const key = refType || cat;
  const idQuery = refId ? `?id=${encodeURIComponent(refId)}` : '';

  if (r === 'ADMIN') {
    if (key.includes('APPOINTMENT') || key === 'RESCHEDULE_REQUEST') {
      return `/admin/appointments.html${idQuery}`;
    }
    if (key.includes('EXAM')) {
      return `/admin/examinations.html${idQuery}`;
    }
    if (key.includes('PRESCRIPTION')) {
      return `/admin/prescriptions.html${idQuery}`;
    }
    if (key.includes('ORDER')) {
      return `/admin/orders.html${idQuery}`;
    }
    if (key.includes('PRODUCT') || key === 'LOW_STOCK') {
      return `/admin/inventory.html${idQuery}`;
    }
    return '/admin/dashboard.html';
  }

  if (key.includes('APPOINTMENT') || key === 'RESCHEDULE_REQUEST') {
    return `/portal/appointments.html${idQuery}`;
  }
  if (key.includes('EXAM')) {
    return `/portal/records.html${refId ? `?type=examination&id=${encodeURIComponent(refId)}` : ''}`;
  }
  if (key.includes('PRESCRIPTION')) {
    return `/portal/records.html${refId ? `?type=prescription&id=${encodeURIComponent(refId)}` : ''}`;
  }
  if (key.includes('ORDER')) {
    return `/portal/orders.html${idQuery}`;
  }
  return '/portal/dashboard.html';
}

async function handleNotificationClick(el) {
  if (!el) return;
  const id = el.dataset.notifId;
  const category = el.dataset.category;
  const referenceType = el.dataset.refType;
  const referenceId = el.dataset.refId;

  if (id && el.classList.contains('unread')) {
    el.classList.remove('unread', 'bg-light');
    el.classList.add('read');
    await markNotifRead(id);
  }

  const targetUrl = resolveNotificationTarget(window.currentUserRole, category, referenceType, referenceId);
  window.location.href = targetUrl;
}

async function markAllNotificationsRead() {
  try {
    await API.post('/api/notifications/mark-all-read');
    const badgeEl = document.getElementById('notifBadge');
    if (badgeEl) badgeEl.classList.add('d-none');
    Alert.success('All notifications marked as read.');
  } catch (err) {
    Alert.error('Could not update notifications.');
  }
}

// Unified Patient Record & Printable/Downloadable Summary helper
const PatientSummary = {
  renderRxLines(rec) {
    return `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:0.5rem;font-size:0.8rem;background:#FFFFFF;padding:0.5rem 0.65rem;border-radius:4px;border:1px solid #E2E8F0;">
        <div><strong>OD (Right):</strong> SPH ${Format.escapeHtml(rec.od_sph || '0.00')} | CYL ${Format.escapeHtml(rec.od_cyl || '—')} | AX ${Format.escapeHtml(rec.od_axis || '—')}</div>
        <div><strong>OS (Left):</strong> SPH ${Format.escapeHtml(rec.os_sph || '0.00')} | CYL ${Format.escapeHtml(rec.os_cyl || '—')} | AX ${Format.escapeHtml(rec.os_axis || '—')}</div>
        <div><strong>ADD / PD:</strong> ${Format.escapeHtml(rec.add_power || '—')} / ${Format.escapeHtml(rec.pd_mm || '—')}mm</div>
      </div>
    `;
  },

  renderHtml(bundle) {
    const profile = bundle.profile || {};
    const visits = bundle.unified_visits || [];
    const unlinkedExams = bundle.unlinked_examinations || [];
    const unlinkedRx = bundle.unlinked_prescriptions || [];
    const orders = bundle.orders || [];
    const fullName = `${profile.first_name || ''} ${profile.middle_name ? profile.middle_name + ' ' : ''}${profile.last_name || ''}`.trim();

    const visitsHtml = visits.length === 0
      ? '<div class="text-muted small" style="padding:0.75rem;border:1px dashed #E2E8F0;border-radius:6px;">No appointments recorded yet.</div>'
      : visits.map(v => {
        const servicesText = (v.services || []).map(s => Format.escapeHtml(s.service_name)).join(', ') || 'General Consultation';
        const examsHtml = (v.examinations || []).length === 0
          ? '<div class="small text-muted" style="margin-top:0.5rem;"><em>No examination record linked to this appointment yet.</em></div>'
          : v.examinations.map(ex => `
                <div style="margin-top:0.65rem;padding:0.65rem;background:#F5F7FA;border-left:3px solid #20A6A1;border-radius:4px;">
                  <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:0.5rem;margin-bottom:0.4rem;">
                    <span class="small"><strong>Exam ${Format.escapeHtml(ex.examination_code)}</strong> • ${Format.date(ex.examination_date)}</span>
                    <span class="small text-muted">Optometrist: ${Format.escapeHtml(ex.optometrist_name)}</span>
                  </div>
                  ${PatientSummary.renderRxLines(ex)}
                  ${ex.notes ? `<div class="small text-muted" style="margin-top:0.35rem;">Notes: ${Format.escapeHtml(ex.notes)}</div>` : ''}
                  ${(ex.prescriptions || []).map(rx => `
                    <div style="margin-top:0.5rem;padding:0.5rem;background:#ebf8fa;border:1px solid #b2e5e7;border-radius:4px;font-size:0.8rem;">
                      <strong>Issued Prescription ${Format.escapeHtml(rx.prescription_code)}</strong> (${Format.date(rx.prescription_date)})
                      ${rx.notes ? ` — ${Format.escapeHtml(rx.notes)}` : ''}
                    </div>
                  `).join('')}
                </div>
              `).join('');

        return `
            <div style="border:1px solid #E2E8F0;border-radius:6px;padding:0.85rem;margin-bottom:0.75rem;background:#FFFFFF;">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.5rem;">
                <div>
                  <strong style="color:#123B62;">${Format.escapeHtml(v.appointment_code)}</strong>
                  <span class="small text-muted"> • ${Format.date(v.appointment_date)} at ${Format.time(v.appointment_time)}</span>
                </div>
                <div>${Format.statusBadge(v.status)}</div>
              </div>
              <div class="small" style="margin-top:0.35rem;"><strong>Services:</strong> ${servicesText}</div>
              ${v.notes ? `<div class="small text-muted"><strong>Visit Notes:</strong> ${Format.escapeHtml(v.notes)}</div>` : ''}
              ${examsHtml}
            </div>
          `;
      }).join('');

    const standaloneExamsHtml = unlinkedExams.length === 0 ? '' : `
      <div style="margin-top:1rem;">
        <h5 style="font-size:0.9rem;margin-bottom:0.5rem;color:#123B62;"><i class="bi bi-clipboard2-pulse"></i> Additional / Walk-In Examination Records (${unlinkedExams.length})</h5>
        ${unlinkedExams.map(ex => `
          <div style="border:1px solid #E2E8F0;border-left:3px solid #123B62;border-radius:6px;padding:0.75rem;margin-bottom:0.6rem;background:#F5F7FA;">
            <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:0.5rem;margin-bottom:0.4rem;">
              <strong class="small">${Format.escapeHtml(ex.examination_code)} • ${Format.date(ex.examination_date)}</strong>
              <span class="small text-muted">Optometrist: ${Format.escapeHtml(ex.optometrist_name)}</span>
            </div>
            ${PatientSummary.renderRxLines(ex)}
            ${(ex.prescriptions || []).map(rx => `
              <div style="margin-top:0.45rem;padding:0.45rem;background:#ebf8fa;border:1px solid #b2e5e7;border-radius:4px;font-size:0.8rem;">
                <strong>Linked Prescription ${Format.escapeHtml(rx.prescription_code)}</strong> (${Format.date(rx.prescription_date)})
              </div>
            `).join('')}
          </div>
        `).join('')}
      </div>
    `;

    const standaloneRxHtml = unlinkedRx.length === 0 ? '' : `
      <div style="margin-top:1rem;">
        <h5 style="font-size:0.9rem;margin-bottom:0.5rem;color:#123B62;"><i class="bi bi-file-earmark-medical"></i> Direct Prescriptions (${unlinkedRx.length})</h5>
        ${unlinkedRx.map(rx => `
          <div style="border:1px solid #E2E8F0;border-radius:6px;padding:0.75rem;margin-bottom:0.6rem;">
            <div style="display:flex;justify-content:space-between;margin-bottom:0.4rem;">
              <strong class="small">${Format.escapeHtml(rx.prescription_code)} • ${Format.date(rx.prescription_date)}</strong>
              <span class="small text-muted">Optometrist: ${Format.escapeHtml(rx.optometrist_name)}</span>
            </div>
            ${PatientSummary.renderRxLines(rx)}
          </div>
        `).join('')}
      </div>
    `;

    const ordersHtml = orders.length === 0
      ? '<div class="text-muted small" style="padding:0.75rem;border:1px dashed #E2E8F0;border-radius:6px;">No optical orders recorded.</div>'
      : orders.map(o => `
          <div style="border:1px solid #E2E8F0;border-radius:6px;padding:0.75rem;margin-bottom:0.6rem;background:#FFFFFF;">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.5rem;margin-bottom:0.5rem;">
              <div>
                <strong style="color:#123B62;">${Format.escapeHtml(o.order_code)}</strong>
                <span class="small text-muted"> • ${Format.date(o.order_date)}${o.prescription_code ? ` • Rx: ${Format.escapeHtml(o.prescription_code)}` : ''}</span>
              </div>
              <div style="display:flex;gap:0.4rem;align-items:center;">
                ${Format.statusBadge(o.payment_status)}
                ${Format.statusBadge(o.order_status)}
                <strong style="color:#123B62;">${Format.currency(o.total_amount)}</strong>
              </div>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:0.6rem;">
              ${(o.items || []).map(it => `
                <div style="display:flex;align-items:center;gap:0.5rem;background:#F5F7FA;padding:0.35rem 0.6rem;border-radius:6px;border:1px solid #E2E8F0;font-size:0.8rem;">
                  ${Format.productThumb(it.image_path, it.product_name, 32)}
                  <div>
                    <div style="font-weight:600;">${Format.escapeHtml(it.product_name)}</div>
                    <div class="text-muted">Qty ${it.quantity} &times; ${Format.currency(it.unit_price)}</div>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        `).join('');

    return `
      <div id="printablePatientSummary" style="background:#FFFFFF;">
        <div style="background:#F5F7FA;padding:1rem;border-radius:6px;margin-bottom:1.1rem;border:1px solid #E2E8F0;">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:0.75rem;">
            <div>
              <div style="font-size:0.75rem;text-transform:uppercase;letter-spacing:0.6px;color:#20A6A1;font-weight:700;">EyeCare Optical Patient Summary</div>
              <h4 style="margin:0.15rem 0 0.25rem 0;color:#123B62;">${Format.escapeHtml(fullName)}</h4>
              <div class="small text-muted">Patient Code: <strong>${Format.escapeHtml(profile.customer_code)}</strong> • Contact: ${Format.escapeHtml(profile.contact_number)} • Email: ${Format.escapeHtml(profile.email)}</div>
              <div class="small text-muted">Address: ${Format.escapeHtml([profile.address_line, profile.city, profile.province, profile.postal_code].filter(Boolean).join(', '))}</div>
            </div>
            <div style="text-align:right;">
              <span class="badge badge-primary">${Format.date(profile.date_of_birth)} (${Format.escapeHtml(profile.gender)})</span>
              <div class="small text-muted" style="margin-top:0.35rem;">Generated: ${Format.date(new Date().toISOString())}</div>
            </div>
          </div>
        </div>

        <h5 style="font-size:0.95rem;margin-bottom:0.6rem;color:#123B62;"><i class="bi bi-calendar2-check"></i> Unified Appointments &amp; Examination Results (${visits.length})</h5>
        ${visitsHtml}
        ${standaloneExamsHtml}
        ${standaloneRxHtml}

        <h5 style="font-size:0.95rem;margin:1.15rem 0 0.6rem 0;color:#123B62;"><i class="bi bi-bag-check"></i> Optical Product Orders (${orders.length})</h5>
        ${ordersHtml}
      </div>
    `;
  },

  downloadHtml(bundle) {
    const profile = bundle.profile || {};
    const code = (profile.customer_code || 'customer').replace(/[^a-zA-Z0-9_-]/g, '');
    const fullName = `${profile.first_name || ''} ${profile.last_name || ''}`.trim();
    const esc = (v) => `"${String(v === null || v === undefined ? '' : v).replace(/"/g, '""')}"`;
    const rows = [
      ['Section', 'Code', 'Date', 'Details', 'Status / Notes']
    ];
    rows.push(['Customer', code, profile.date_of_birth || '', `${fullName} | ${profile.email || ''} | ${profile.contact_number || ''}`, `${profile.address_line || ''}, ${profile.city || ''}, ${profile.province || ''}`]);
    (bundle.appointments || []).forEach(a => {
      rows.push(['Appointment', a.appointment_code, String(a.appointment_date || '').slice(0, 10), `${a.appointment_time || ''} | ${(a.services || []).map(s => s.service_name).join('; ')}`, a.status]);
    });
    (bundle.examinations || []).forEach(ex => {
      rows.push(['Examination', ex.examination_code, String(ex.examination_date || '').slice(0, 10), `OD: ${ex.od_sph || '0.00'}/${ex.od_cyl || '-'}/${ex.od_axis || '-'} | OS: ${ex.os_sph || '0.00'}/${ex.os_cyl || '-'}/${ex.os_axis || '-'} | PD: ${ex.pd_mm || '-'}mm`, ex.optometrist_name || '']);
    });
    (bundle.prescriptions || []).forEach(rx => {
      rows.push(['Prescription', rx.prescription_code, String(rx.prescription_date || '').slice(0, 10), `OD: ${rx.od_sph || '0.00'} | OS: ${rx.os_sph || '0.00'} | ADD: ${rx.add_power || '-'}`, rx.notes || '']);
    });
    (bundle.orders || []).forEach(o => {
      rows.push(['Order', o.order_code, String(o.order_date || '').slice(0, 10), `Total: PHP ${Number(o.total_amount || 0).toFixed(2)}`, `${o.order_status} / ${o.payment_status}`]);
    });
    const csvContent = '\uFEFF' + rows.map(r => r.map(esc).join(',')).join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `EyeCare-Customer-Summary-${code}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
};
