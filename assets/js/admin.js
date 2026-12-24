window.VANHAIRR_API_BASE = window.VANHAIRR_API_BASE ?? (
  location.hostname.includes("workers.dev") ? "" : "https://vanhairr.haigoodboy23082006.workers.dev"
);

const API_BASE = window.VANHAIRR_API_BASE;
const TOKEN_KEY = "vanhairr_admin_token";

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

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

function esc(str) {
  return String(str ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function formatVnd(n) {
  return new Intl.NumberFormat("vi-VN").format(Number(n || 0)) + " đ";
}

function getToken() {
  return sessionStorage.getItem(TOKEN_KEY) || "";
}

async function adminFetch(path, options = {}) {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      "Accept": "application/json",
      "Authorization": `Bearer ${token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    }
  });
  const json = await res.json().catch(() => ({}));
  if (res.status === 401) {
    sessionStorage.removeItem(TOKEN_KEY);
    showLogin();
    throw new Error("Phiên đăng nhập hết hạn");
  }
  if (!res.ok) throw new Error(json?.error?.message || `HTTP ${res.status}`);
  return json.data;
}

function showLogin() {
  $("#login-screen").style.display = "block";
  $("#dashboard-screen").style.display = "none";
}

function showDashboard() {
  $("#login-screen").style.display = "none";
  $("#dashboard-screen").style.display = "block";
  loadOverview();
}

$("#admin-login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#login-btn");
  const alertBox = $("#login-alert");
  btn.disabled = true;
  alertBox.innerHTML = "";
  try {
    const res = await fetch(`${API_BASE}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: $("#admin-password").value })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json?.error?.message || "Đăng nhập thất bại");
    sessionStorage.setItem(TOKEN_KEY, json.data.token);
    $("#admin-password").value = "";
    showDashboard();
  } catch (err) {
    alertBox.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
  } finally {
    btn.disabled = false;
  }
});

$("#logout-btn").addEventListener("click", () => {
  sessionStorage.removeItem(TOKEN_KEY);
  showLogin();
});

// Tabs
$$("#admin-tabs .tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    $$("#admin-tabs .tab-btn").forEach(b => b.classList.remove("active"));
    $$(".tab-panel").forEach(p => p.classList.remove("active"));
    btn.classList.add("active");
    $(`#tab-${btn.dataset.tab}`).classList.add("active");

    if (btn.dataset.tab === "overview") loadOverview();
    if (btn.dataset.tab === "orders") loadOrders();
    if (btn.dataset.tab === "plans") loadPlans();
    if (btn.dataset.tab === "topups") loadTopups();
    if (btn.dataset.tab === "files") loadFiles();
    if (btn.dataset.tab === "customers") loadCustomers();
    if (btn.dataset.tab === "reviews") loadReviews();
    if (btn.dataset.tab === "settings") loadSettings();
  });
});

// -------------------- Overview --------------------
async function loadOverview() {
  try {
    const data = await adminFetch("/api/admin/dashboard");
    $("#env-badge").textContent = data.api_env.toUpperCase();
    $("#stat-revenue").textContent = formatVnd(data.stats?.total_revenue || 0);
    $("#stat-total-orders").textContent = data.stats?.total_orders || 0;
    $("#stat-completed").textContent = data.stats?.completed_orders || 0;
    $("#stat-balance").textContent = data.balance ? `${data.balance.wallet} ${data.balance.currency}` : "Lỗi";

    if (data.stats?.sync_pending_orders > 0) {
      $("#overview-alert").innerHTML = `<div class="alert alert-warning">Có <strong>${data.stats.sync_pending_orders}</strong> đơn đang chờ đồng bộ/đẩy lại sang nhà cung cấp. Vui lòng kiểm tra tab Đơn hàng.</div>`;
    } else if (data.balance_error) {
      $("#overview-alert").innerHTML = `<div class="alert alert-warning">Không lấy được số dư ví NCC: ${esc(data.balance_error)}</div>`;
    } else {
      $("#overview-alert").innerHTML = "";
    }
  } catch (err) {
    $("#overview-alert").innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
  }
}

// -------------------- Orders --------------------
async function loadOrders() {
  const q = encodeURIComponent($("#order-search").value.trim());
  const status = encodeURIComponent($("#order-filter").value);
  const data = await adminFetch(`/api/admin/orders?q=${q}&status=${status}`);
  $("#orders-tbody").innerHTML = (data.orders || []).map(o => `
    <tr>
      <td><strong>${esc(o.order_code)}</strong><br><small>${esc(o.provider_order_code || "-")}</small></td>
      <td>${esc(o.plan_title)}<br><small>${esc(o.device)}</small></td>
      <td><code>${esc(o.udid)}</code></td>
      <td>${esc(o.contact_name)}<br><small>${esc(o.contact_channel)}: ${esc(o.contact_value)}</small></td>
      <td>${formatVnd(o.sell_price)}</td>
      <td><span class="status-badge ${o.payment_status === "paid" ? "status-paid" : "status-pending"}">${esc(o.payment_status)}</span></td>
      <td><span class="status-badge ${o.fulfillment_status === "completed" ? "status-completed" : "status-pending"}">${esc(o.fulfillment_status)}</span>
        ${o.provider_error ? `<br><small style="color:var(--danger);">${esc(o.provider_error)}</small>` : ""}
      </td>
      <td style="white-space:nowrap;">
        ${o.payment_status === "pending_payment" ? `<button class="btn btn-primary btn-sm" onclick="confirmOrderPay('${esc(o.order_code)}')">Xác nhận TT</button>` : ""}
        ${o.payment_status === "paid" && !o.provider_order_code ? `<button class="btn btn-secondary btn-sm" onclick="retryOrderProvider('${esc(o.order_code)}')">Đẩy NCC</button>` : ""}
        ${o.provider_order_code ? `<button class="btn btn-secondary btn-sm" onclick="refreshOrder('${esc(o.order_code)}')">Cập nhật</button>` : ""}
      </td>
    </tr>
  `).join("") || `<tr><td colspan="8">Không có đơn hàng nào.</td></tr>`;
}

$("#reload-orders-btn").addEventListener("click", loadOrders);

window.confirmOrderPay = async (code) => {
  if (!confirm(`Xác nhận đã nhận tiền cho đơn ${code} và đẩy sang nhà cung cấp?`)) return;
  await adminFetch(`/api/admin/orders/${code}/confirm-payment`, { method: "POST" });
  loadOrders();
};

window.retryOrderProvider = async (code) => {
  await adminFetch(`/api/admin/orders/${code}/retry-provider`, { method: "POST" });
  loadOrders();
};

window.refreshOrder = async (code) => {
  await adminFetch(`/api/admin/orders/${code}/refresh`, { method: "POST" });
  loadOrders();
};

// -------------------- Plans --------------------
async function loadPlans() {
  const data = await adminFetch("/api/admin/plans");
  $("#plans-tbody").innerHTML = (data.plans || []).map(p => {
    const devs = (() => { try { return JSON.parse(p.supported_devices || '["iphone"]'); } catch { return ["iphone"]; } })();
    return `
      <tr data-plan-id="${p.id}">
        <td>#${p.provider_plan_id}</td>
        <td><input class="mini-input" style="width:180px;" data-field="title" value="${esc(p.title)}"></td>
        <td><strong>${p.cost_amount} ${esc(p.cost_currency)}</strong></td>
        <td><input class="mini-input" type="number" data-field="sell_price" value="${p.sell_price}"></td>
        <td>
          <label><input type="checkbox" data-dev="iphone" ${devs.includes("iphone") ? "checked" : ""}> iPhone</label>
          <label><input type="checkbox" data-dev="ipad" ${devs.includes("ipad") ? "checked" : ""}> iPad</label>
          <label><input type="checkbox" data-dev="appletv" ${devs.includes("appletv") ? "checked" : ""}> TV</label>
        </td>
        <td><input type="checkbox" data-field="is_featured" ${p.is_featured ? "checked" : ""}></td>
        <td><input type="checkbox" data-field="is_active" ${p.is_active ? "checked" : ""}></td>
        <td><button class="btn btn-primary btn-sm" onclick="savePlan(${p.id})">Lưu</button></td>
      </tr>
    `;
  }).join("") || `<tr><td colspan="8">Chưa có gói nào. Hãy bấm Đồng bộ gói từ NCC.</td></tr>`;
}

$("#sync-plans-btn").addEventListener("click", async () => {
  $("#plans-alert").innerHTML = `<div class="alert alert-info">Đang đồng bộ từ chungchi.store...</div>`;
  try {
    const res = await adminFetch("/api/admin/plans/sync", { method: "POST" });
    $("#plans-alert").innerHTML = `<div class="alert alert-success">Đã đồng bộ ${res.synced} gói chứng chỉ!</div>`;
    loadPlans();
  } catch (err) {
    $("#plans-alert").innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
  }
});

window.savePlan = async (id) => {
  const row = document.querySelector(`tr[data-plan-id="${id}"]`);
  const supported_devices = [...row.querySelectorAll("input[data-dev]:checked")].map(cb => cb.dataset.dev);
  const body = {
    title: row.querySelector('[data-field="title"]').value.trim(),
    sell_price: Number(row.querySelector('[data-field="sell_price"]').value),
    is_featured: row.querySelector('[data-field="is_featured"]').checked,
    is_active: row.querySelector('[data-field="is_active"]').checked,
    supported_devices
  };
  await adminFetch(`/api/admin/plans/${id}`, { method: "PUT", body: JSON.stringify(body) });
  $("#plans-alert").innerHTML = `<div class="alert alert-success">Đã lưu gói #${id}</div>`;
};

// -------------------- Topups --------------------
async function loadTopups() {
  const q = encodeURIComponent($("#topup-search").value.trim());
  const status = encodeURIComponent($("#topup-filter").value);
  const data = await adminFetch(`/api/admin/topups?q=${q}&status=${status}`);
  const fmtTime = (iso) => iso ? new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "-";
  $("#topups-tbody").innerHTML = (data.topups || []).map(t => `
    <tr>
      <td><strong>${esc(t.topup_code)}</strong>${t.note ? `<br><small>${esc(t.note)}</small>` : ""}</td>
      <td>${esc(t.contact_name)}<br><small>${esc(t.contact_channel)}: ${esc(t.contact_value)}</small></td>
      <td><strong>${formatVnd(t.amount)}</strong></td>
      <td><small>${esc(fmtTime(t.created_at))}</small></td>
      <td><small>${esc(fmtTime(t.paid_at))}</small></td>
      <td><span class="status-badge ${t.status === "completed" ? "status-completed" : (t.status === "cancelled" ? "status-cancelled" : "status-pending")}">${esc(t.status)}</span></td>
      <td style="white-space:nowrap;">
        ${t.status === "pending" ? `
          <button class="btn btn-primary btn-sm" onclick="confirmAdminTopup('${esc(t.topup_code)}')">Xác nhận</button>
          <button class="btn btn-secondary btn-sm" onclick="cancelAdminTopup('${esc(t.topup_code)}')">Huỷ</button>
        ` : "-"}
      </td>
    </tr>
  `).join("") || `<tr><td colspan="7">Chưa có giao dịch nạp nhanh nào.</td></tr>`;
}

$("#reload-topups-btn")?.addEventListener("click", loadTopups);

window.confirmAdminTopup = async (code) => {
  if (!confirm(`Xác nhận đã nhận tiền cho mã nạp ${code}?`)) return;
  await adminFetch(`/api/admin/topups/${code}/confirm`, { method: "POST" });
  loadTopups();
};

window.cancelAdminTopup = async (code) => {
  if (!confirm(`Huỷ mã nạp ${code}?`)) return;
  await adminFetch(`/api/admin/topups/${code}/cancel`, { method: "POST" });
  loadTopups();
};

// -------------------- Files --------------------
async function loadFiles() {
  const data = await adminFetch("/api/admin/files");
  $("#files-tbody").innerHTML = (data.files || []).map(f => `
    <tr>
      <td>
        <strong>${esc(f.title)}</strong><br>
        <small><a href="${esc(f.file_url)}" target="_blank" rel="noopener">${esc(f.file_url.slice(0, 42))}...</a></small>
      </td>
      <td>${esc(f.category)}<br><small>${esc(f.version || "")} ${esc(f.file_size || "")}</small></td>
      <td><input type="checkbox" ${f.is_active ? "checked" : ""} onchange="toggleFile(${f.id}, this.checked)"></td>
      <td><button class="btn btn-secondary btn-sm" onclick="deleteFile(${f.id})">Xoá</button></td>
    </tr>
  `).join("") || `<tr><td colspan="4">Chưa có file nào.</td></tr>`;
}

$("#add-file-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const box = $("#files-alert");
  try {
    await adminFetch("/api/admin/files", {
      method: "POST",
      body: JSON.stringify({
        title: $("#file-title").value.trim(),
        file_url: $("#file-url").value.trim(),
        category: $("#file-category").value.trim(),
        version: $("#file-version").value.trim(),
        file_size: $("#file-size").value.trim(),
        description: $("#file-desc").value.trim()
      })
    });
    $("#add-file-form").reset();
    $("#file-category").value = "IPA / Tool";
    box.innerHTML = `<div class="alert alert-success">Đã thêm file thành công!</div>`;
    loadFiles();
  } catch (err) {
    box.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
  }
});

window.toggleFile = async (id, active) => {
  await adminFetch(`/api/admin/files/${id}`, {
    method: "PUT",
    body: JSON.stringify({ is_active: active })
  });
};

window.deleteFile = async (id) => {
  if (!confirm("Bạn chắc chắn muốn xoá file này?")) return;
  await adminFetch(`/api/admin/files/${id}`, { method: "DELETE" });
  loadFiles();
};

// -------------------- Customers --------------------
async function loadCustomers() {
  const data = await adminFetch("/api/admin/customers");
  $("#customers-tbody").innerHTML = (data.customers || []).map(c => `
    <tr>
      <td>${esc(c.contact_name)}</td>
      <td>${esc(c.contact_channel)}</td>
      <td>${esc(c.contact_value)}</td>
      <td>${c.order_count}</td>
      <td>${formatVnd(c.total_spent)}</td>
    </tr>
  `).join("") || `<tr><td colspan="5">Chưa có khách hàng nào.</td></tr>`;
}

// -------------------- Reviews --------------------
async function loadReviews() {
  const data = await adminFetch("/api/admin/reviews");
  $("#reviews-tbody").innerHTML = (data.reviews || []).map(r => `
    <tr>
      <td>${esc(r.order_code || "-")}</td>
      <td>${esc(r.customer_name)}</td>
      <td>${"★".repeat(r.rating)}</td>
      <td>${esc(r.content)}</td>
      <td>
        <input type="checkbox" ${r.is_approved ? "checked" : ""} onchange="toggleReview(${r.id}, this.checked)">
      </td>
    </tr>
  `).join("") || `<tr><td colspan="5">Chưa có đánh giá nào.</td></tr>`;
}

window.toggleReview = async (id, approved) => {
  await adminFetch(`/api/admin/reviews/${id}`, {
    method: "PUT",
    body: JSON.stringify({ is_approved: approved })
  });
};

// -------------------- Settings & Webhook --------------------
async function loadSettings() {
  const data = await adminFetch("/api/admin/settings");
  const s = data.settings || {};
  if (s.bank_bin) $("#set-bank-bin").value = s.bank_bin;
  $("#set-bank-account").value = s.bank_account || "";
  $("#set-bank-name").value = s.bank_account_name || "";
  $("#set-google-client-id").value = s.google_client_id || "";
  $("#set-music-url").value = s.music_url || "";
  $("#set-music-title").value = s.music_title || "";
  $("#set-hero-title").value = s.hero_title || "";
  $("#set-hero-subtitle").value = s.hero_subtitle || "";
  $("#set-zalo").value = s.contact_zalo || "";
  $("#set-tele").value = s.contact_telegram || "";
  $("#set-hours").value = s.support_hours || "";
  $("#set-warranty").value = s.warranty_policy || "";
  $("#set-refund").value = s.refund_policy || "";
  if (!$("#webhook-url-input").value && API_BASE) {
    $("#webhook-url-input").value = `${API_BASE}/api/webhooks/provider`;
  }
  if (API_BASE) {
    $("#payment-webhook-url").textContent = `${API_BASE}/api/webhooks/payment`;
  }
}

$("#settings-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  await adminFetch("/api/admin/settings", {
    method: "PUT",
    body: JSON.stringify({
      settings: {
        bank_bin: $("#set-bank-bin").value,
        bank_account: $("#set-bank-account").value.trim(),
        bank_account_name: $("#set-bank-name").value.trim().toUpperCase(),
        google_client_id: $("#set-google-client-id").value.trim(),
        music_url: $("#set-music-url").value.trim(),
        music_title: $("#set-music-title").value.trim(),
        hero_title: $("#set-hero-title").value,
        hero_subtitle: $("#set-hero-subtitle").value,
        contact_zalo: $("#set-zalo").value,
        contact_telegram: $("#set-tele").value,
        support_hours: $("#set-hours").value,
        warranty_policy: $("#set-warranty").value,
        refund_policy: $("#set-refund").value
      }
    })
  });
  $("#settings-alert").innerHTML = `<div class="alert alert-success">Đã lưu cấu hình ngân hàng, Google và nội dung website!</div>`;
});

$("#reg-webhook-btn").addEventListener("click", async () => {
  const box = $("#webhook-alert");
  try {
    const data = await adminFetch("/api/admin/webhook/register", {
      method: "POST",
      body: JSON.stringify({ url: $("#webhook-url-input").value.trim() })
    });
    box.innerHTML = `<div class="alert alert-success">Đăng ký thành công! Hãy lưu secret sau vào Cloudflare Secret <code>PROVIDER_WEBHOOK_SECRET</code> (chỉ hiện 1 lần):<br><code>${esc(data.secret)}</code></div>`;
  } catch (err) {
    box.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
  }
});

$("#del-webhook-btn").addEventListener("click", async () => {
  const box = $("#webhook-alert");
  try {
    await adminFetch("/api/admin/webhook/delete", { method: "POST" });
    box.innerHTML = `<div class="alert alert-success">Đã xoá webhook trên nhà cung cấp.</div>`;
  } catch (err) {
    box.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
  }
});

if (getToken()) {
  showDashboard();
} else {
  showLogin();
}
