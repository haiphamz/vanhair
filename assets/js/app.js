// Cấu hình API URL: nếu chạy chung domain với Worker thì để "", nếu host riêng thì trỏ tới Worker URL
window.VANHAIRR_API_BASE = window.VANHAIRR_API_BASE ?? (
  location.hostname.includes("workers.dev") ? "" : "https://vanhairr.haigoodboy23082006.workers.dev"
);

const API_BASE = window.VANHAIRR_API_BASE;
const USER_TOKEN_KEY = "vanhairr_user_token";
const USER_INFO_KEY = "vanhairr_user_info";

const state = {
  config: null,
  plans: [],
  files: [],
  user: (() => { try { return JSON.parse(localStorage.getItem(USER_INFO_KEY) || "null"); } catch { return null; } })(),
  activeDeviceFilter: "all",
  pollingTimer: null
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

// -------------------- Theme (Light / Dark) --------------------
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  const btn = $("#theme-toggle-btn");
  if (btn) btn.textContent = theme === "dark" ? "☀️" : "🌙";
}

applyTheme(localStorage.getItem("vanhairr_theme") || "light");
$("#theme-toggle-btn")?.addEventListener("click", () => {
  const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
  localStorage.setItem("vanhairr_theme", next);
  applyTheme(next);
});

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatVnd(amount) {
  return new Intl.NumberFormat("vi-VN").format(Number(amount || 0)) + " đ";
}

function formatDateTime(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
  } catch {
    return iso;
  }
}

function statusLabel(status) {
  const map = {
    pending_payment: ["Chờ thanh toán", "status-pending"],
    paid: ["Đã thanh toán", "status-paid"],
    awaiting_payment: ["Chờ thanh toán", "status-pending"],
    submitting_to_provider: ["Đang gửi hệ thống", "status-pending"],
    provider_sync_pending: ["Đang xử lý đồng bộ", "status-pending"],
    pending: ["Đang chờ duyệt", "status-pending"],
    processing: ["Đang tạo chứng chỉ", "status-pending"],
    completed: ["Hoàn tất", "status-completed"],
    failed: ["Thất bại", "status-failed"],
    cancelled: ["Đã huỷ", "status-cancelled"]
  };
  const [text, cls] = map[status] || [status, "status-pending"];
  return `<span class="status-badge ${cls}">${escapeHtml(text)}</span>`;
}

async function apiFetch(path, options = {}) {
  const userTok = localStorage.getItem(USER_TOKEN_KEY) || "";
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      "Accept": "application/json",
      ...(userTok ? { "Authorization": `Bearer ${userTok}` } : {}),
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    }
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error?.message || `Lỗi HTTP ${res.status}`);
  }
  return json.data;
}

// -------------------- Navigation --------------------

function switchView(viewName) {
  $$(".view-section").forEach(el => el.classList.remove("active"));
  const target = $(`#view-${viewName}`);
  if (target) target.classList.add("active");

  $$(".nav-link[data-nav]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.nav === viewName && !btn.classList.contains("nav-cta"));
  });

  $("#nav-links").classList.remove("open");
  if (viewName === "account") {
    refreshUserDashboard();
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
  if (location.hash !== `#${viewName}`) {
    history.replaceState(null, "", `#${viewName}`);
  }
}

document.addEventListener("click", (e) => {
  const navBtn = e.target.closest("[data-nav]");
  if (navBtn) {
    e.preventDefault();
    switchView(navBtn.dataset.nav);
  }
});

$("#mobile-menu-btn").addEventListener("click", () => {
  $("#nav-links").classList.toggle("open");
});

$("#udid-help-link").addEventListener("click", (e) => {
  e.preventDefault();
  switchView("support");
});

// -------------------- Google Auth --------------------

function renderAuthArea() {
  const area = $("#google-auth-area");
  if (!area) return;

  if (state.user) {
    const balText = formatVnd(state.user.balance || 0);
    area.innerHTML = `
      <div class="user-pill" style="cursor:pointer;" id="user-pill-btn" title="Xem Ví & Lịch sử tài khoản">
        ${state.user.avatar_url ? `<img src="${escapeHtml(state.user.avatar_url)}" alt="avatar">` : ""}
        <span>${escapeHtml(state.user.name)}</span>
        <strong style="color:var(--primary);">• ${escapeHtml(balText)}</strong>
      </div>
    `;
    $("#user-pill-btn").addEventListener("click", () => {
      switchView("account");
      refreshUserDashboard();
    });
    if (!$("#order-name").value) $("#order-name").value = state.user.name || "";
    if (!$("#topup-name").value) $("#topup-name").value = state.user.name || "";
    $("#wallet-pay-group").style.display = "block";
    $("#order-wallet-balance").textContent = balText;
    refreshUserDashboard();
    return;
  }

  const clientId = state.config?.google_client_id || "";
  if (!clientId) {
    area.innerHTML = `<button type="button" class="nav-link nav-cta" data-nav="order">Mua chứng chỉ</button>`;
    return;
  }

  area.innerHTML = `<div id="g_id_signin"></div>`;
  const tryInitGoogle = () => {
    if (!window.google?.accounts?.id) {
      setTimeout(tryInitGoogle, 300);
      return;
    }
    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: async (response) => {
        try {
          const data = await apiFetch("/api/public/auth/google", {
            method: "POST",
            body: JSON.stringify({ credential: response.credential })
          });
          localStorage.setItem(USER_TOKEN_KEY, data.token);
          localStorage.setItem(USER_INFO_KEY, JSON.stringify(data.user));
          state.user = data.user;
          renderAuthArea();
        } catch (err) {
          alert("Đăng nhập Google thất bại: " + err.message);
        }
      }
    });
    window.google.accounts.id.renderButton($("#g_id_signin"), {
      theme: "outline",
      size: "medium",
      shape: "pill",
      text: "signin_with"
    });
  };
  tryInitGoogle();
}

function logoutGoogleUser() {
  localStorage.removeItem(USER_TOKEN_KEY);
  localStorage.removeItem(USER_INFO_KEY);
  state.user = null;
  $("#my-orders-panel").style.display = "none";
  $("#my-topups-panel").style.display = "none";
  $("#wallet-pay-group").style.display = "none";
  $("#pay-with-wallet").checked = false;
  renderAuthArea();
  if ($("#view-account").classList.contains("active")) {
    switchView("home");
  }
}

$("#acc-logout-btn")?.addEventListener("click", logoutGoogleUser);

async function refreshUserDashboard() {
  if (!state.user) {
    $("#acc-name").textContent = "Chưa đăng nhập";
    $("#acc-email").textContent = "Vui lòng bấm Đăng nhập Google ở góc trên để xem số dư ví và lịch sử nạp tiền.";
    $("#acc-balance").textContent = "0 đ";
    if ($("#acc-topups-list")) $("#acc-topups-list").innerHTML = `<p style="color:var(--text-muted);">Bạn cần đăng nhập Google để xem lịch sử nạp tiền.</p>`;
    if ($("#acc-orders-list")) $("#acc-orders-list").innerHTML = `<p style="color:var(--text-muted);">Bạn cần đăng nhập Google để xem lịch sử đơn hàng.</p>`;
    return;
  }
  $("#acc-name").textContent = state.user.name || "Khách hàng";
  $("#acc-email").textContent = state.user.email || "";
  if (state.user.avatar_url) $("#acc-avatar").src = state.user.avatar_url;

  await Promise.all([loadMyOrders(), loadMyTopups()]);
}

async function loadMyOrders() {
  if (!state.user) return;
  try {
    const data = await apiFetch("/api/public/my-orders");
    const panel = $("#my-orders-panel");
    const list = $("#my-orders-list");
    const accList = $("#acc-orders-list");
    panel.style.display = "block";
    const orders = data.orders || [];
    const html = orders.length
      ? orders.map(o => `
        <div style="border:1.5px solid var(--pink-pastel);border-radius:12px;padding:10px 12px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <strong>${escapeHtml(o.order_code)}</strong> — ${escapeHtml(o.plan_title)} (${formatVnd(o.sell_price)})<br>
            <small style="color:var(--text-muted);">${escapeHtml(o.udid)} • ${escapeHtml(formatDateTime(o.created_at))}</small>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            ${statusLabel(o.fulfillment_status)}
            <button type="button" class="btn btn-secondary btn-sm" onclick="switchView('order');fetchAndRenderOrder('${escapeHtml(o.order_code)}', true)">Xem</button>
          </div>
        </div>
      `).join("")
      : `<p style="font-size:0.9rem;color:var(--text-muted);">Bạn chưa có đơn hàng nào dưới tài khoản này.</p>`;
    list.innerHTML = html;
    if (accList) accList.innerHTML = html;
  } catch {
    // Token expired or invalid
  }
}

// -------------------- Automatic iPhone UDID --------------------

function checkUrlUdidParams() {
  const params = new URLSearchParams(location.search);
  const udid = params.get("udid");
  const device = params.get("device");
  if (udid) {
    $("#order-udid").value = udid.toUpperCase();
    if (device && ["iphone", "ipad", "appletv"].includes(device)) {
      $("#order-device").value = device;
    }
    switchView("order");
    $("#order-form-alert").innerHTML = `<div class="alert alert-success">Đã tự động điền mã UDID thiết bị của bạn!</div>`;
    history.replaceState(null, "", location.pathname + "#order");
  }
}

$("#auto-udid-btn").addEventListener("click", () => {
  const token = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const returnUrl = location.origin + location.pathname;
  const profileUrl = `${API_BASE}/api/public/udid/profile?token=${encodeURIComponent(token)}&return_url=${encodeURIComponent(returnUrl)}`;
  window.location.href = profileUrl;
});

// -------------------- Render Plans & Files --------------------

function renderPlanCard(plan) {
  const devicesHtml = (plan.supported_devices || ["iphone"]).map(d =>
    `<span class="device-tag">${escapeHtml(d)}</span>`
  ).join("");

  return `
    <div class="card plan-card ${plan.is_featured ? "featured" : ""}">
      ${plan.is_featured ? `<span class="plan-badge">Phổ biến</span>` : ""}
      <div>
        <div class="device-tags">${devicesHtml}</div>
        <h3>${escapeHtml(plan.title)}</h3>
        <div class="plan-price">${formatVnd(plan.sell_price)}</div>
        <ul class="plan-meta">
          <li>⏱️ <span><strong>Thời gian nhận:</strong> ${escapeHtml(plan.receive_time || "Theo hệ thống")}</span></li>
          <li>📅 <span><strong>Thời hạn:</strong> ${escapeHtml(plan.validity || "1 năm")}</span></li>
          <li>🛡️ <span><strong>Bảo hành:</strong> ${escapeHtml(plan.warranty || "Theo chính sách gói")}</span></li>
        </ul>
      </div>
      <div class="plan-actions">
        <button class="btn btn-secondary btn-sm" onclick="openPlanModal(${plan.id})">Chi tiết</button>
        <button class="btn btn-primary btn-sm" onclick="selectPlanAndOrder(${plan.id})">Đặt hàng</button>
      </div>
    </div>
  `;
}

function renderPlans() {
  const featured = state.plans.filter(p => p.is_featured).slice(0, 3);
  const homeList = featured.length ? featured : state.plans.slice(0, 3);
  $("#featured-plans-grid").innerHTML = homeList.length
    ? homeList.map(renderPlanCard).join("")
    : `<div class="card"><p>Chưa có gói chứng chỉ nào được mở bán.</p></div>`;

  const filtered = state.activeDeviceFilter === "all"
    ? state.plans
    : state.plans.filter(p => (p.supported_devices || []).includes(state.activeDeviceFilter));

  $("#all-plans-grid").innerHTML = filtered.length
    ? filtered.map(renderPlanCard).join("")
    : `<div class="card"><p>Không có gói nào phù hợp với thiết bị đã chọn.</p></div>`;

  const select = $("#order-plan");
  const prevVal = select.value;
  select.innerHTML = state.plans.length
    ? state.plans.map(p => `<option value="${p.id}">${escapeHtml(p.title)} — ${formatVnd(p.sell_price)}</option>`).join("")
    : `<option value="">Chưa có gói khả dụng</option>`;
  if (prevVal && state.plans.some(p => String(p.id) === prevVal)) {
    select.value = prevVal;
  }
  syncDeviceOptionsForSelectedPlan();
}

function renderFiles() {
  const grid = $("#files-grid");
  if (!grid) return;
  grid.innerHTML = state.files.length
    ? state.files.map(f => `
      <div class="card plan-card">
        <div>
          <div class="device-tags">
            <span class="device-tag">${escapeHtml(f.category || "File")}</span>
            ${f.version ? `<span class="device-tag">v${escapeHtml(f.version)}</span>` : ""}
            ${f.file_size ? `<span class="device-tag">${escapeHtml(f.file_size)}</span>` : ""}
          </div>
          <h3>${escapeHtml(f.title)}</h3>
          <p style="margin:10px 0 18px;">${escapeHtml(f.description || "File chia sẻ chính thức từ vanhairr.")}</p>
        </div>
        <a href="${escapeHtml(f.file_url)}" target="_blank" rel="noopener" class="btn btn-primary btn-sm">⬇️ Tải file</a>
      </div>
    `).join("")
    : `<div class="card"><p>Chưa có file nào được chia sẻ.</p></div>`;
}

function syncDeviceOptionsForSelectedPlan() {
  const planId = Number($("#order-plan").value);
  const plan = state.plans.find(p => p.id === planId);
  const deviceSelect = $("#order-device");
  const udidGroup = $("#udid-group");
  if (!plan) return;

  const supported = plan.supported_devices || ["iphone", "ipad"];
  const labels = { iphone: "iPhone", ipad: "iPad", appletv: "Apple TV" };
  deviceSelect.innerHTML = supported.map(d => `<option value="${d}">${labels[d] || d}</option>`).join("");
  udidGroup.style.display = plan.requires_udid ? "block" : "none";
}

$("#order-plan").addEventListener("change", syncDeviceOptionsForSelectedPlan);

window.openPlanModal = (planId) => {
  const plan = state.plans.find(p => p.id === planId);
  if (!plan) return;
  $("#modal-plan-title").textContent = plan.title;
  $("#modal-plan-body").innerHTML = `
    <div class="plan-price">${formatVnd(plan.sell_price)}</div>
    <p style="margin-bottom:14px;color:var(--text-muted);">${escapeHtml(plan.description || "Gói chứng chỉ Apple đăng ký theo UDID thiết bị.")}</p>
    <ul class="plan-meta">
      <li>📱 <span><strong>Thiết bị hỗ trợ:</strong> ${(plan.supported_devices || []).join(", ").toUpperCase()}</span></li>
      <li>⏱️ <span><strong>Thời gian nhận:</strong> ${escapeHtml(plan.receive_time || "Theo hệ thống")}</span></li>
      <li>📅 <span><strong>Thời hạn:</strong> ${escapeHtml(plan.validity || "1 năm")}</span></li>
      <li>🛡️ <span><strong>Bảo hành:</strong> ${escapeHtml(plan.warranty || "Theo chính sách")}</span></li>
      ${plan.conditions ? `<li>📋 <span><strong>Điều kiện sử dụng:</strong> ${escapeHtml(plan.conditions)}</span></li>` : ""}
    </ul>
    <button class="btn btn-primary" style="width:100%;" onclick="closePlanModal();selectPlanAndOrder(${plan.id});">Đặt gói này ngay</button>
  `;
  $("#plan-modal").classList.add("open");
};

window.closePlanModal = () => {
  $("#plan-modal").classList.remove("open");
};

$("#modal-close-btn").addEventListener("click", window.closePlanModal);
$("#plan-modal").addEventListener("click", (e) => {
  if (e.target === $("#plan-modal")) window.closePlanModal();
});

window.selectPlanAndOrder = (planId) => {
  $("#order-plan").value = String(planId);
  syncDeviceOptionsForSelectedPlan();
  switchView("order");
};

$$("#device-filters .filter-pill").forEach(btn => {
  btn.addEventListener("click", () => {
    $$("#device-filters .filter-pill").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    state.activeDeviceFilter = btn.dataset.device;
    renderPlans();
  });
});

// -------------------- Order Creation & Tracking --------------------

$("#order-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const alertBox = $("#order-form-alert");
  const btn = $("#order-submit-btn");
  alertBox.innerHTML = "";
  btn.disabled = true;
  btn.textContent = "Đang tạo đơn...";

  try {
    const payload = {
      plan_id: Number($("#order-plan").value),
      device: $("#order-device").value,
      udid: $("#order-udid").value.trim().toUpperCase(),
      contact_name: $("#order-name").value.trim(),
      contact_channel: $("#order-channel").value,
      contact_value: $("#order-contact").value.trim(),
      pay_with_wallet: Boolean($("#pay-with-wallet")?.checked)
    };

    const data = await apiFetch("/api/public/orders", {
      method: "POST",
      body: JSON.stringify(payload)
    });

    $("#lookup-code").value = data.order.order_code;
    renderOrderStatus(data.order, data.payment);
    if (data.order.payment_status === "pending_payment") {
      startPaymentPolling(data.order.order_code);
    }
    if (state.user) {
      if (data.wallet_balance !== undefined) {
        state.user.balance = data.wallet_balance;
        localStorage.setItem(USER_INFO_KEY, JSON.stringify(state.user));
        renderAuthArea();
      } else {
        refreshUserDashboard();
      }
    }
    alertBox.innerHTML = `<div class="alert alert-success">Tạo đơn thành công! Mã đơn của bạn là <strong>${escapeHtml(data.order.order_code)}</strong>.</div>`;
  } catch (err) {
    alertBox.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Tạo đơn & Lấy mã thanh toán";
  }
});

$("#lookup-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = $("#lookup-code").value.trim().toUpperCase();
  if (!code) return;
  await fetchAndRenderOrder(code, true);
});

async function fetchAndRenderOrder(orderCode, refresh = false) {
  const panel = $("#order-status-panel");
  panel.innerHTML = `<div class="alert alert-info">Đang tải thông tin đơn <strong>${escapeHtml(orderCode)}</strong>...</div>`;
  try {
    const data = await apiFetch(`/api/public/orders/${encodeURIComponent(orderCode)}${refresh ? "?refresh=1" : ""}`);
    renderOrderStatus(data.order, data.payment);
    if (data.order.payment_status === "pending_payment") {
      startPaymentPolling(orderCode);
    } else {
      stopPaymentPolling();
    }
  } catch (err) {
    stopPaymentPolling();
    panel.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
  }
}

function startPaymentPolling(orderCode) {
  stopPaymentPolling();
  state.pollingTimer = setInterval(async () => {
    try {
      const data = await apiFetch(`/api/public/orders/${encodeURIComponent(orderCode)}`);
      if (data.order.payment_status !== "pending_payment") {
        stopPaymentPolling();
        renderOrderStatus(data.order, data.payment);
      }
    } catch {
      // ignore transient polling error
    }
  }, 5000);
}

function stopPaymentPolling() {
  if (state.pollingTimer) {
    clearInterval(state.pollingTimer);
    state.pollingTimer = null;
  }
}

function renderOrderStatus(order, payment) {
  const panel = $("#order-status-panel");
  let paymentHtml = "";

  if (order.payment_status === "pending_payment" && payment) {
    paymentHtml = `
      <div class="qr-box">
        <p style="font-weight:700;color:var(--primary);margin-bottom:8px;">Quét mã VietQR để thanh toán</p>
        ${payment.qr_url ? `<img src="${escapeHtml(payment.qr_url)}" alt="Mã QR thanh toán">` : `<p class="alert alert-warning">Chưa cấu hình số tài khoản ngân hàng.</p>`}
        <div style="text-align:left;background:#fff;padding:12px;border-radius:12px;font-size:0.9rem;">
          <div><strong>Ngân hàng (BIN):</strong> ${escapeHtml(payment.bank_bin)}</div>
          <div><strong>Số tài khoản:</strong> ${escapeHtml(payment.bank_account)} (${escapeHtml(payment.bank_account_name)})</div>
          <div><strong>Số tiền:</strong> <span style="color:var(--primary);font-weight:700;">${formatVnd(payment.amount)}</span></div>
          <div><strong>Nội dung CK:</strong> <code style="font-weight:700;font-size:1rem;">${escapeHtml(payment.transfer_content)}</code></div>
        </div>
        <button class="btn btn-secondary btn-sm" style="margin-top:12px;" onclick="fetchAndRenderOrder('${escapeHtml(order.order_code)}', true)">
          Tôi đã chuyển khoản — Kiểm tra ngay
        </button>
      </div>
    `;
  }

  let certHtml = "";
  if (order.fulfillment_status === "completed") {
    certHtml = `
      <div class="alert alert-success" style="margin-top:14px;">
        <strong>🎉 Chứng chỉ đã sẵn sàng!</strong><br>
        ${order.p12_password ? `Mật khẩu P12: <code>${escapeHtml(order.p12_password)}</code><br>` : ""}
        ${order.download_url ? `<a href="${escapeHtml(order.download_url)}" target="_blank" rel="noopener" class="btn btn-primary btn-sm" style="margin-top:10px;">⬇️ Tải chứng chỉ (.zip)</a>` : ""}
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:10px;">
        <button class="btn btn-secondary btn-sm" onclick="checkOrderCert('${escapeHtml(order.order_code)}')">Kiểm tra tình trạng chứng chỉ</button>
        <button class="btn btn-secondary btn-sm" onclick="requestOrderWarranty('${escapeHtml(order.order_code)}')">Yêu cầu bảo hành</button>
      </div>
      <div id="cert-action-result" style="margin-top:12px;"></div>
    `;
  }

  panel.innerHTML = `
    <div style="border:1.5px solid var(--pink-pastel);border-radius:16px;padding:16px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px;">
        <strong style="font-size:1.1rem;">Đơn #${escapeHtml(order.order_code)}</strong>
        <div>${statusLabel(order.payment_status)} ${statusLabel(order.fulfillment_status)}</div>
      </div>
      <div style="font-size:0.92rem;color:var(--text-muted);display:grid;gap:4px;">
        <div><strong>Gói:</strong> ${escapeHtml(order.plan_title)} (${formatVnd(order.sell_price)})</div>
        <div><strong>Thiết bị:</strong> ${escapeHtml(order.device.toUpperCase())} — <strong>UDID:</strong> <code>${escapeHtml(order.udid)}</code></div>
      </div>
      ${paymentHtml}
      ${certHtml}
      <div style="margin-top:12px;text-align:right;">
        <button class="btn btn-secondary btn-sm" onclick="fetchAndRenderOrder('${escapeHtml(order.order_code)}', true)">🔄 Cập nhật trạng thái</button>
      </div>
    </div>
  `;
}

window.fetchAndRenderOrder = fetchAndRenderOrder;

window.checkOrderCert = async (orderCode) => {
  const box = $("#cert-action-result");
  box.innerHTML = `<div class="alert alert-info">Đang kiểm tra chứng chỉ với Apple...</div>`;
  try {
    const data = await apiFetch(`/api/public/orders/${encodeURIComponent(orderCode)}/checkcert`, { method: "POST" });
    const c = data.certificate || {};
    box.innerHTML = `<div class="alert ${c.valid ? "alert-success" : "alert-warning"}">
      <strong>${escapeHtml(c.message || c.status || "Kết quả kiểm tra")}</strong><br>
      OCSP: ${escapeHtml(c.ocsp_status || "N/A")} | Thu hồi: ${c.revoked ? "Có" : "Không"} | Hết hạn: ${c.expired ? "Có" : "Không"}
    </div>`;
  } catch (err) {
    box.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
  }
};

window.requestOrderWarranty = async (orderCode) => {
  if (!confirm("Bạn xác nhận chứng chỉ đã bị thu hồi và muốn gửi yêu cầu bảo hành?")) return;
  const box = $("#cert-action-result");
  box.innerHTML = `<div class="alert alert-info">Đang gửi yêu cầu bảo hành...</div>`;
  try {
    const data = await apiFetch(`/api/public/orders/${encodeURIComponent(orderCode)}/warranty`, { method: "POST" });
    box.innerHTML = `<div class="alert alert-success">${escapeHtml(data.message)}</div>`;
    await fetchAndRenderOrder(orderCode, false);
  } catch (err) {
    box.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
  }
};

// -------------------- Quick Topup ("Nạp nhanh") --------------------

$$(".topup-preset").forEach(btn => {
  btn.addEventListener("click", () => {
    $("#topup-amount").value = btn.dataset.amount;
  });
});

$("#topup-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const alertBox = $("#topup-form-alert");
  const btn = $("#topup-submit-btn");
  alertBox.innerHTML = "";
  btn.disabled = true;
  btn.textContent = "Đang tạo mã nạp...";
  try {
    const data = await apiFetch("/api/public/topups", {
      method: "POST",
      body: JSON.stringify({
        amount: Number($("#topup-amount").value),
        contact_name: $("#topup-name").value.trim(),
        contact_channel: $("#topup-channel").value,
        contact_value: $("#topup-contact").value.trim(),
        note: $("#topup-note").value.trim()
      })
    });
    $("#topup-lookup-code").value = data.topup.topup_code;
    renderTopupStatus(data.topup, data.payment);
    if (state.user) loadMyTopups();
    alertBox.innerHTML = `<div class="alert alert-success">Đã tạo mã nạp <strong>${escapeHtml(data.topup.topup_code)}</strong>! Vui lòng chuyển khoản đúng nội dung để hệ thống ghi nhận.</div>`;
  } catch (err) {
    alertBox.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Tạo mã nạp & Lấy QR";
  }
});

$("#topup-lookup-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = $("#topup-lookup-code").value.trim().toUpperCase();
  if (!code) return;
  await fetchAndRenderTopup(code);
});

async function fetchAndRenderTopup(code) {
  const panel = $("#topup-status-panel");
  panel.innerHTML = `<div class="alert alert-info">Đang tải thông tin mã nạp <strong>${escapeHtml(code)}</strong>...</div>`;
  try {
    const data = await apiFetch(`/api/public/topups/${encodeURIComponent(code)}`);
    renderTopupStatus(data.topup, data.payment);
  } catch (err) {
    panel.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
  }
}
window.fetchAndRenderTopup = fetchAndRenderTopup;

function renderTopupStatus(topup, payment) {
  const panel = $("#topup-status-panel");
  let qrHtml = "";
  if (topup.status === "pending" && payment) {
    qrHtml = `
      <div class="qr-box">
        <p style="font-weight:700;color:var(--primary);margin-bottom:8px;">Quét mã VietQR để nạp tiền</p>
        ${payment.qr_url ? `<img src="${escapeHtml(payment.qr_url)}" alt="QR nạp tiền">` : `<p class="alert alert-warning">Admin chưa cấu hình tài khoản ngân hàng.</p>`}
        <div style="text-align:left;background:#fff;padding:12px;border-radius:12px;font-size:0.9rem;">
          <div><strong>Ngân hàng (BIN):</strong> ${escapeHtml(payment.bank_bin)}</div>
          <div><strong>Số tài khoản:</strong> ${escapeHtml(payment.bank_account)} (${escapeHtml(payment.bank_account_name)})</div>
          <div><strong>Số tiền:</strong> <span style="color:var(--primary);font-weight:700;">${formatVnd(payment.amount)}</span></div>
          <div><strong>Nội dung CK:</strong> <code style="font-weight:700;font-size:1rem;">${escapeHtml(payment.transfer_content)}</code></div>
        </div>
        <button class="btn btn-secondary btn-sm" style="margin-top:12px;" onclick="fetchAndRenderTopup('${escapeHtml(topup.topup_code)}')">
          Tôi đã chuyển khoản — Kiểm tra ngay
        </button>
      </div>
    `;
  }

  panel.innerHTML = `
    <div style="border:1.5px solid var(--pink-pastel);border-radius:16px;padding:16px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px;">
        <strong style="font-size:1.1rem;">Mã nạp #${escapeHtml(topup.topup_code)}</strong>
        <div>${statusLabel(topup.status)}</div>
      </div>
      <div style="font-size:0.92rem;color:var(--text-muted);display:grid;gap:4px;">
        <div><strong>Số tiền:</strong> <span style="color:var(--primary);font-weight:700;">${formatVnd(topup.amount)}</span></div>
        <div><strong>Người nạp:</strong> ${escapeHtml(topup.contact_name)}</div>
        <div><strong>Thời gian tạo:</strong> ${escapeHtml(formatDateTime(topup.created_at))}</div>
        ${topup.paid_at ? `<div><strong>Thời gian xác nhận:</strong> ${escapeHtml(formatDateTime(topup.paid_at))}</div>` : ""}
        ${topup.note ? `<div><strong>Ghi chú:</strong> ${escapeHtml(topup.note)}</div>` : ""}
      </div>
      ${qrHtml}
    </div>
  `;
}

async function loadMyTopups() {
  if (!state.user) return;
  try {
    const data = await apiFetch("/api/public/my-topups");
    const bal = Number(data.balance || 0);
    state.user.balance = bal;
    localStorage.setItem(USER_INFO_KEY, JSON.stringify(state.user));

    const panel = $("#my-topups-panel");
    const list = $("#my-topups-list");
    const accList = $("#acc-topups-list");
    panel.style.display = "block";
    $("#my-balance").textContent = formatVnd(bal);
    if ($("#acc-balance")) $("#acc-balance").textContent = formatVnd(bal);
    if ($("#order-wallet-balance")) $("#order-wallet-balance").textContent = formatVnd(bal);
    const pillStrong = $("#user-pill-btn strong");
    if (pillStrong) pillStrong.textContent = "• " + formatVnd(bal);

    const items = data.topups || [];
    const html = items.length
      ? items.map(t => `
        <div style="border:1.5px solid var(--pink-pastel);border-radius:12px;padding:10px 12px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <strong>${escapeHtml(t.topup_code)}</strong> — ${formatVnd(t.amount)}<br>
            <small style="color:var(--text-muted);">Tạo: ${escapeHtml(formatDateTime(t.created_at))}${t.paid_at ? ` • XN: ${escapeHtml(formatDateTime(t.paid_at))}` : ""}</small>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            ${statusLabel(t.status)}
            <button type="button" class="btn btn-secondary btn-sm" onclick="switchView('topup');fetchAndRenderTopup('${escapeHtml(t.topup_code)}')">Xem</button>
          </div>
        </div>
      `).join("")
      : `<p style="font-size:0.9rem;color:var(--text-muted);">Chưa có lịch sử nạp tiền.</p>`;
    list.innerHTML = html;
    if (accList) accList.innerHTML = html;
  } catch {}
}

window.switchView = switchView;

// -------------------- Init --------------------

async function initApp() {
  const hashView = location.hash.replace("#", "");
  if (["home", "products", "downloads", "topup", "order", "account", "support"].includes(hashView)) {
    switchView(hashView);
  }
  checkUrlUdidParams();

  try {
    const [cfg, plansData, filesData] = await Promise.all([
      apiFetch("/api/public/config"),
      apiFetch("/api/public/plans"),
      apiFetch("/api/public/files")
    ]);

    state.config = cfg;
    state.plans = plansData.plans || [];
    state.files = filesData.files || [];

    if (cfg.shop_name) $("#brand-name").textContent = cfg.shop_name;
    if (cfg.hero_title) $("#hero-title").textContent = cfg.hero_title;
    if (cfg.hero_subtitle) $("#hero-subtitle").textContent = cfg.hero_subtitle;
    if (cfg.support_hours) $("#support-hours-text").textContent = cfg.support_hours;
    if (cfg.warranty_policy) $("#support-warranty-policy").textContent = cfg.warranty_policy;
    if (cfg.refund_policy) $("#support-refund-policy").textContent = cfg.refund_policy;

    if (cfg.contact_zalo) {
      $("#support-zalo-btn").href = cfg.contact_zalo;
      $("#footer-zalo").href = cfg.contact_zalo;
    }
    if (cfg.contact_telegram) {
      $("#support-tele-btn").href = cfg.contact_telegram;
      $("#footer-tele").href = cfg.contact_telegram;
    }

    const faqs = Array.isArray(cfg.faqs) ? cfg.faqs : [];
    $("#home-faq-list").innerHTML = faqs.map(f => `
      <details class="faq-item">
        <summary>${escapeHtml(f.q)}</summary>
        <p>${escapeHtml(f.a)}</p>
      </details>
    `).join("");

    const reviews = Array.isArray(cfg.reviews) ? cfg.reviews : [];
    if (reviews.length > 0) {
      $("#reviews-section").style.display = "block";
      $("#reviews-grid").innerHTML = reviews.map(r => `
        <div class="card">
          <div style="color:#E67E22;margin-bottom:6px;">${"★".repeat(r.rating)}${"☆".repeat(5 - r.rating)}</div>
          <p style="margin-bottom:10px;">"${escapeHtml(r.content)}"</p>
          <strong style="font-size:0.9rem;">— ${escapeHtml(r.customer_name)}</strong>
        </div>
      `).join("");
    }

    renderAuthArea();
    renderPlans();
    renderFiles();
    initMusicPlayer(cfg);
  } catch (err) {
    $("#featured-plans-grid").innerHTML = `<div class="card"><p>Không thể kết nối máy chủ: ${escapeHtml(err.message)}</p></div>`;
    $("#all-plans-grid").innerHTML = `<div class="card"><p>Không thể tải gói chứng chỉ.</p></div>`;
  }
}

function initMusicPlayer(cfg) {
  const url = (cfg.music_url || "").trim();
  if (!url) return;

  const isSoundCloud = /soundcloud\.com/i.test(url);
  const title = (cfg.music_title || "Nhạc nền vanhairr").trim();
  const audio = $("#bg-music-player");
  const scIframe = $("#sc-music-iframe");
  const pill = $("#music-floating-pill");
  const toggleBtn = $("#music-toggle-btn");
  const modal = $("#music-consent-modal");

  let scWidget = null;
  let isPlaying = false;

  $("#music-pill-title").textContent = title;
  $("#music-consent-name").textContent = `Bài hát: ${title}`;
  pill.classList.add("visible");

  const updateBtn = () => {
    toggleBtn.textContent = isPlaying ? "⏸️" : "▶️";
  };

  if (isSoundCloud) {
    const embedUrl = `https://w.soundcloud.com/player/?url=${encodeURIComponent(url)}&color=%23B83260&auto_play=false&hide_related=true&show_comments=false&show_user=false&show_reposts=false&show_teaser=false`;
    scIframe.src = embedUrl;
    const attachWidget = () => {
      if (!window.SC?.Widget) {
        setTimeout(attachWidget, 250);
        return;
      }
      scWidget = window.SC.Widget(scIframe);
      scWidget.bind(window.SC.Widget.Events.PLAY, () => { isPlaying = true; updateBtn(); });
      scWidget.bind(window.SC.Widget.Events.PAUSE, () => { isPlaying = false; updateBtn(); });
      scWidget.bind(window.SC.Widget.Events.FINISH, () => { scWidget.seekTo(0); scWidget.play(); });
    };
    attachWidget();
  } else {
    audio.src = url;
    audio.addEventListener("play", () => { isPlaying = true; updateBtn(); });
    audio.addEventListener("pause", () => { isPlaying = false; updateBtn(); });
  }

  const playMusic = async () => {
    if (isSoundCloud) {
      if (scWidget) {
        scWidget.play();
        isPlaying = true;
        updateBtn();
      } else {
        scIframe.src = `https://w.soundcloud.com/player/?url=${encodeURIComponent(url)}&color=%23B83260&auto_play=true&hide_related=true&show_comments=false&show_user=false&show_reposts=false&show_teaser=false`;
        isPlaying = true;
        updateBtn();
      }
    } else {
      try {
        await audio.play();
        isPlaying = true;
        updateBtn();
      } catch {
        isPlaying = false;
        updateBtn();
      }
    }
  };

  const pauseMusic = () => {
    if (isSoundCloud && scWidget) {
      scWidget.pause();
    } else if (!isSoundCloud) {
      audio.pause();
    }
    isPlaying = false;
    updateBtn();
  };

  toggleBtn.addEventListener("click", () => {
    if (!isPlaying) playMusic();
    else pauseMusic();
  });

  const savedConsent = sessionStorage.getItem("vanhairr_music_consent");
  if (!savedConsent) {
    modal.classList.add("open");
  }

  $("#music-accept-btn").addEventListener("click", () => {
    sessionStorage.setItem("vanhairr_music_consent", "yes");
    modal.classList.remove("open");
    playMusic();
  });

  $("#music-decline-btn").addEventListener("click", () => {
    sessionStorage.setItem("vanhairr_music_consent", "no");
    modal.classList.remove("open");
    updateBtn();
  });
}

initApp();
