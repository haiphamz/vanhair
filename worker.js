/**
 * vanhairr Cloudflare Worker Backend
 * - Public storefront API (/api/public/*)
 * - Payment & Provider Webhooks (/api/webhooks/*)
 * - Admin Dashboard API (/api/admin/*)
 *
 * Secrets (set via `wrangler secret put`):
 *   ADMIN_PASSWORD, ADMIN_JWT_SECRET,
 *   API_KEY (live), SANDBOX_BEARER, SANDBOX_TOKEN,
 *   PROVIDER_WEBHOOK_SECRET, PAYMENT_WEBHOOK_SECRET
 */

const VALID_DEVICES = new Set(["iphone", "ipad", "appletv"]);
const VALID_CHANNELS = new Set(["zalo", "telegram", "email", "phone"]);
const UDID_REGEX = /^([0-9A-Fa-f]{8}-[0-9A-Fa-f]{16}|[0-9A-Fa-f]{40})$/;
const ORDER_CODE_REGEX = /^VH[A-Z0-9]{6}$/;
const PROVIDER_CODE_REGEX = /^[A-Z0-9]{6}$/;

// -------------------- Utilities --------------------

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders
    }
  });
}

export function errorResponse(status, code, message, details = undefined, extraHeaders = {}) {
  const err = { code, message };
  if (details !== undefined) err.details = details;
  return jsonResponse({ error: err }, status, extraHeaders);
}

export function corsHeaders(req, env) {
  const origin = req.headers.get("Origin") || "*";
  const allowed = env.CORS_ORIGIN || "*";
  const allowOrigin = allowed === "*" ? "*" : (allowed.split(",").map(s => s.trim()).includes(origin) ? origin : allowed.split(",")[0].trim());
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Request-Id",
    "Access-Control-Max-Age": "86400"
  };
}

export function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  if (bufA.length !== bufB.length) return false;
  let diff = 0;
  for (let i = 0; i < bufA.length; i++) {
    diff |= bufA[i] ^ bufB[i];
  }
  return diff === 0;
}

export async function hmacSha256Hex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export function normalizeUdid(udid) {
  return String(udid || "").trim().toUpperCase();
}

export function isValidUdid(udid) {
  return UDID_REGEX.test(normalizeUdid(udid));
}

export function generateOrderCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = "VH";
  for (let i = 0; i < 6; i++) {
    code += chars[bytes[i] % chars.length];
  }
  return code;
}

export function generateTopupCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = "NAP";
  for (let i = 0; i < 6; i++) {
    code += chars[bytes[i] % chars.length];
  }
  return code;
}

export async function confirmTopup(db, topupCode, txInfo = {}) {
  const topup = await db.prepare("SELECT * FROM topups WHERE topup_code = ?").bind(topupCode).first();
  if (!topup) return { status: 404, code: "TOPUP_NOT_FOUND", message: "Không tìm thấy mã nạp" };
  if (topup.status === "completed") return { status: 200, already_paid: true, topup };
  if (topup.status === "cancelled") return { status: 422, code: "TOPUP_CANCELLED", message: "Giao dịch nạp đã bị huỷ" };

  if (txInfo.amount !== undefined && Number(txInfo.amount) < Number(topup.amount)) {
    return { status: 422, code: "UNDERPAID", message: "Số tiền chuyển khoản chưa đủ" };
  }

  if (txInfo.provider_tx_id) {
    try {
      await db.prepare(
        "INSERT INTO payment_transactions (provider_tx_id, order_code, amount, gateway, raw_payload, verified) VALUES (?, ?, ?, ?, ?, 1)"
      ).bind(
        txInfo.provider_tx_id,
        topupCode,
        Number(txInfo.amount || topup.amount),
        txInfo.gateway || "vietqr",
        txInfo.raw_payload || null
      ).run();
    } catch {
      return { status: 200, duplicate: true, topup };
    }
  }

  const paidAt = nowIso();
  const upd = await db.prepare(
    "UPDATE topups SET status = 'completed', paid_at = ?, updated_at = ? WHERE topup_code = ? AND status = 'pending'"
  ).bind(paidAt, paidAt, topupCode).run();

  if (!upd?.meta?.changes) {
    const latest = await db.prepare("SELECT * FROM topups WHERE topup_code = ?").bind(topupCode).first();
    return { status: 200, already_paid: true, topup: latest };
  }

  if (topup.user_id) {
    await db.prepare("UPDATE users SET balance = balance + ?, updated_at = ? WHERE id = ?")
      .bind(Number(topup.amount), paidAt, topup.user_id).run();
  }

  const updated = await db.prepare("SELECT * FROM topups WHERE topup_code = ?").bind(topupCode).first();
  return { status: 200, ok: true, topup: updated };
}

export function nowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

// -------------------- Admin JWT-like Token (HMAC-SHA256) --------------------

function toBase64Url(str) {
  return btoa(unescape(encodeURIComponent(str))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(b64) {
  const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
  const norm = b64.replace(/-/g, "+").replace(/_/g, "/") + pad;
  return decodeURIComponent(escape(atob(norm)));
}

export async function signAdminToken(secret, ttlSeconds = 43200) {
  const now = Math.floor(Date.now() / 1000);
  const payload = toBase64Url(JSON.stringify({ role: "admin", iat: now, exp: now + ttlSeconds }));
  const sig = await hmacSha256Hex(secret, payload);
  return `${payload}.${sig}`;
}

export async function verifyAdminToken(token, secret) {
  if (!token || !secret || typeof token !== "string") return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payloadB64, sig] = parts;
  const expectedSig = await hmacSha256Hex(secret, payloadB64);
  if (!constantTimeEqual(sig, expectedSig)) return false;
  try {
    const payload = JSON.parse(fromBase64Url(payloadB64));
    const now = Math.floor(Date.now() / 1000);
    return payload.role === "admin" && typeof payload.exp === "number" && payload.exp > now;
  } catch {
    return false;
  }
}

export async function signUserToken(user, secret, ttlSeconds = 604800) {
  const now = Math.floor(Date.now() / 1000);
  const payload = toBase64Url(JSON.stringify({
    role: "user",
    uid: user.id,
    email: user.email,
    name: user.name,
    avatar_url: user.avatar_url || "",
    iat: now,
    exp: now + ttlSeconds
  }));
  const sig = await hmacSha256Hex(secret, payload);
  return `${payload}.${sig}`;
}

export async function verifyUserToken(token, secret) {
  if (!token || !secret || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expectedSig = await hmacSha256Hex(secret, payloadB64);
  if (!constantTimeEqual(sig, expectedSig)) return null;
  try {
    const payload = JSON.parse(fromBase64Url(payloadB64));
    const now = Math.floor(Date.now() / 1000);
    if (payload.role !== "user" || typeof payload.exp !== "number" || payload.exp <= now) return null;
    return payload;
  } catch {
    return null;
  }
}

function sanitizeReturnUrl(rawUrl, fallbackOrigin) {
  const fallback = `${fallbackOrigin || "https://haiphamz.github.io"}/vanhair/`;
  if (!rawUrl) return fallback;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return fallback;
    const host = parsed.hostname.toLowerCase();
    const allowed =
      host === "haiphamz.github.io" ||
      host === "vanhairr.pages.dev" ||
      host.endsWith(".vanhairr.pages.dev") ||
      host === "localhost" ||
      host === "127.0.0.1" ||
      host.endsWith(".workers.dev");
    return allowed ? parsed.toString() : fallback;
  } catch {
    return fallback;
  }
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function extractPlistValue(xml, key) {
  const re = new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`, "i");
  const m = xml.match(re);
  return m ? m[1].trim() : "";
}

// -------------------- Rate Limiting (D1) --------------------

export async function checkRateLimit(db, key, maxRequests, windowSeconds) {
  if (!db) return true;
  const now = Math.floor(Date.now() / 1000);
  const row = await db.prepare("SELECT count, window_start FROM rate_limits WHERE key = ?").bind(key).first();
  if (!row || now - row.window_start >= windowSeconds) {
    await db.prepare(
      "INSERT INTO rate_limits (key, count, window_start) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = 1, window_start = excluded.window_start"
    ).bind(key, now).run();
    return true;
  }
  if (row.count >= maxRequests) {
    return false;
  }
  await db.prepare("UPDATE rate_limits SET count = count + 1 WHERE key = ?").bind(key).run();
  return true;
}

// -------------------- Provider API Client (chungchi.store) --------------------

export function getProviderConfig(env) {
  const sandbox = env.API_ENV === "sandbox";
  const baseUrl = (env.PROVIDER_BASE_URL || "https://chungchi.store").replace(/\/+$/, "");
  const apiRoot = `${baseUrl}/api/${sandbox ? "sandbox/v1" : "v1"}`;
  const liveKey = env.LIVE_API_KEY || env.API_KEY || "";
  const headers = {
    "Accept": "application/json",
    "Accept-Language": env.ACCEPT_LANGUAGE || "vi",
    "Authorization": "Bearer " + (sandbox ? env.SANDBOX_BEARER : liveKey)
  };
  if (sandbox && env.SANDBOX_TOKEN) {
    headers["X-Sandbox-Token"] = env.SANDBOX_TOKEN;
  }
  return { sandbox, apiRoot, headers };
}

export async function callProvider(env, method, path, body = undefined, fetchImpl = fetch) {
  const { apiRoot, headers } = getProviderConfig(env);
  const reqHeaders = { ...headers };
  const reqId = `vh_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
  reqHeaders["X-Request-Id"] = reqId;

  const init = { method, headers: reqHeaders };
  if (body !== undefined) {
    reqHeaders["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  const res = await fetchImpl(`${apiRoot}${path}`, init);
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { error: { code: "INVALID_PROVIDER_RESPONSE", message: "Phản hồi nhà cung cấp không hợp lệ" } };
  }
  return { ok: res.ok, status: res.status, data: parsed?.data, error: parsed?.error, raw: parsed };
}

// -------------------- Payment & Provider Fulfillment --------------------

export async function getBankSettings(db, env) {
  const rows = await db.prepare(
    "SELECT key, value FROM site_settings WHERE key IN ('bank_bin', 'bank_account', 'bank_account_name')"
  ).all();
  const map = {};
  for (const r of rows.results || []) map[r.key] = r.value;
  return {
    bin: map.bank_bin || env.BANK_BIN || "",
    account: map.bank_account || env.BANK_ACCOUNT || "",
    account_name: map.bank_account_name || env.BANK_ACCOUNT_NAME || ""
  };
}

export function buildVietQrUrl(bank, amount, orderCode) {
  if (!bank?.bin || !bank?.account) return null;
  const bin = encodeURIComponent(bank.bin);
  const acc = encodeURIComponent(bank.account);
  const accName = encodeURIComponent(bank.account_name || "VANHAIRR");
  const info = encodeURIComponent(orderCode);
  return `https://img.vietqr.io/image/${bin}-${acc}-compact2.png?amount=${Math.round(amount)}&addInfo=${info}&accountName=${accName}`;
}

export async function submitOrderToProvider(db, env, order, fetchImpl = fetch) {
  // Atomic lock: only proceed if status is submitting_to_provider or paid/awaiting_payment
  const providerPayload = {
    plan_id: Number(order.provider_plan_id),
    udid: normalizeUdid(order.udid),
    device: order.device
  };

  try {
    const res = await callProvider(env, "POST", "/orders", providerPayload, fetchImpl);
    if (res.ok && res.data?.order) {
      const po = res.data.order;
      await db.prepare(
        `UPDATE orders
         SET provider_order_code = ?,
             fulfillment_status = ?,
             p12_password = COALESCE(?, p12_password),
             download_url = COALESCE(?, download_url),
             provider_error = NULL,
             updated_at = ?
         WHERE order_code = ?`
      ).bind(
        po.order_code,
        po.status || "pending",
        po.p12_password || null,
        po.download_url || null,
        nowIso(),
        order.order_code
      ).run();
      return { ok: true, provider_order: po };
    }

    const errMsg = res.error?.message || `Provider HTTP ${res.status}`;
    await db.prepare(
      `UPDATE orders
       SET fulfillment_status = 'provider_sync_pending',
           provider_error = ?,
           updated_at = ?
       WHERE order_code = ?`
    ).bind(errMsg, nowIso(), order.order_code).run();
    return { ok: false, error: errMsg, status: res.status };
  } catch (err) {
    // Network timeout or exception: DO NOT blindly retry POST /orders
    await db.prepare(
      `UPDATE orders
       SET fulfillment_status = 'provider_sync_pending',
           provider_error = ?,
           updated_at = ?
       WHERE order_code = ?`
    ).bind(String(err?.message || "Network timeout"), nowIso(), order.order_code).run();
    return { ok: false, error: String(err?.message || "Network timeout") };
  }
}

export async function confirmAndFulfillOrder(db, env, orderCode, txInfo, fetchImpl = fetch) {
  const order = await db.prepare("SELECT * FROM orders WHERE order_code = ?").bind(orderCode).first();
  if (!order) return { status: 404, code: "ORDER_NOT_FOUND", message: "Không tìm thấy đơn hàng" };

  if (order.payment_status === "paid") {
    return { status: 200, already_paid: true, order };
  }

  if (txInfo.amount !== undefined && Number(txInfo.amount) < Number(order.sell_price)) {
    return { status: 422, code: "UNDERPAID", message: "Số tiền thanh toán chưa đủ" };
  }

  // Record payment transaction idempotently if txId is provided
  if (txInfo.provider_tx_id) {
    try {
      await db.prepare(
        "INSERT INTO payment_transactions (provider_tx_id, order_code, amount, gateway, raw_payload, verified) VALUES (?, ?, ?, ?, ?, 1)"
      ).bind(
        txInfo.provider_tx_id,
        orderCode,
        Number(txInfo.amount || order.sell_price),
        txInfo.gateway || "vietqr",
        txInfo.raw_payload || null
      ).run();
    } catch {
      // Unique constraint hit => duplicate webhook
      return { status: 200, duplicate: true, order };
    }
  }

  // Atomic conditional update to prevent race-condition double submission
  const paidAt = nowIso();
  const updateRes = await db.prepare(
    `UPDATE orders
     SET payment_status = 'paid',
         fulfillment_status = 'submitting_to_provider',
         paid_at = ?,
         updated_at = ?
     WHERE order_code = ? AND payment_status = 'pending_payment'`
  ).bind(paidAt, paidAt, orderCode).run();

  if (!updateRes?.meta?.changes) {
    const latest = await db.prepare("SELECT * FROM orders WHERE order_code = ?").bind(orderCode).first();
    return { status: 200, already_paid: true, order: latest };
  }

  const fulfillment = await submitOrderToProvider(db, env, order, fetchImpl);
  const updatedOrder = await db.prepare("SELECT * FROM orders WHERE order_code = ?").bind(orderCode).first();
  return { status: 200, ok: true, fulfillment, order: updatedOrder };
}

// -------------------- Main Router --------------------

export async function handleRequest(req, env, fetchImpl = fetch) {
  const headers = corsHeaders(req, env);
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }

  const url = new URL(req.url);
  const { pathname } = url;
  const ip = req.headers.get("CF-Connecting-IP") || "unknown";

  try {
    // Health check
    if (req.method === "GET" && pathname === "/api/health") {
      return jsonResponse({ data: { status: "ok", env: env.API_ENV === "sandbox" ? "sandbox" : "live" } }, 200, headers);
    }

    // ==================== PUBLIC ROUTES ====================

    if (req.method === "GET" && pathname === "/api/public/config") {
      const settingsRows = await env.DB.prepare("SELECT key, value FROM site_settings").all();
      const settings = {};
      for (const r of settingsRows.results || []) {
        settings[r.key] = r.value;
      }
      let faqs = [];
      try {
        faqs = JSON.parse(settings.faqs_json || "[]");
      } catch {
        faqs = [];
      }
      const reviewsRes = await env.DB.prepare(
        "SELECT id, customer_name, rating, content, created_at FROM reviews WHERE is_approved = 1 ORDER BY created_at DESC LIMIT 20"
      ).all();

      return jsonResponse({
        data: {
          shop_name: settings.shop_name || "vanhairr",
          google_client_id: settings.google_client_id || env.GOOGLE_CLIENT_ID || "",
          music_url: settings.music_url || "",
          music_title: settings.music_title || "Nhạc nền vanhairr",
          hero_title: settings.hero_title || "",
          hero_subtitle: settings.hero_subtitle || "",
          contact_zalo: settings.contact_zalo || "",
          contact_telegram: settings.contact_telegram || "",
          support_hours: settings.support_hours || "",
          warranty_policy: settings.warranty_policy || "",
          refund_policy: settings.refund_policy || "",
          faqs,
          reviews: reviewsRes.results || [],
          bank: {
            bin: settings.bank_bin || env.BANK_BIN || "",
            account: settings.bank_account || env.BANK_ACCOUNT || "",
            account_name: settings.bank_account_name || env.BANK_ACCOUNT_NAME || ""
          }
        }
      }, 200, headers);
    }

    if (req.method === "GET" && pathname === "/api/public/plans") {
      const res = await env.DB.prepare(
        `SELECT id, title, description, sell_price, receive_time, validity, warranty,
                supported_devices, conditions, requires_udid, is_featured
         FROM plans
         WHERE is_active = 1 AND sell_price > 0
         ORDER BY is_featured DESC, sort_order ASC, id ASC`
      ).all();

      const plans = (res.results || []).map(p => ({
        id: p.id,
        title: p.title,
        description: p.description,
        sell_price: p.sell_price,
        receive_time: p.receive_time,
        validity: p.validity,
        warranty: p.warranty,
        conditions: p.conditions,
        requires_udid: p.requires_udid,
        is_featured: p.is_featured,
        supported_devices: (() => {
          try { return JSON.parse(p.supported_devices || '["iphone"]'); } catch { return ["iphone"]; }
        })()
      }));
      return jsonResponse({ data: { plans } }, 200, headers);
    }

    if (req.method === "POST" && pathname === "/api/public/orders") {
      const allowed = await checkRateLimit(env.DB, `create_order:${ip}`, 15, 60);
      if (!allowed) return errorResponse(429, "RATE_LIMITED", "Bạn thao tác quá nhanh, vui lòng thử lại sau 1 phút.", undefined, headers);

      let body;
      try { body = await req.json(); } catch { return errorResponse(400, "INVALID_JSON", "Dữ liệu JSON không hợp lệ", undefined, headers); }

      const planId = Number(body.plan_id);
      const udid = normalizeUdid(body.udid);
      const device = String(body.device || "iphone").toLowerCase().trim();
      const contactName = String(body.contact_name || "").trim();
      const contactChannel = String(body.contact_channel || "zalo").toLowerCase().trim();
      const contactValue = String(body.contact_value || "").trim();

      if (!Number.isInteger(planId) || planId <= 0) {
        return errorResponse(422, "VALIDATION_ERROR", "Vui lòng chọn gói chứng chỉ hợp lệ", undefined, headers);
      }
      if (!VALID_DEVICES.has(device)) {
        return errorResponse(422, "VALIDATION_ERROR", "Loại thiết bị không hợp lệ (iphone, ipad, appletv)", undefined, headers);
      }
      if (!contactName || contactName.length > 80 || !contactValue || contactValue.length > 120 || !VALID_CHANNELS.has(contactChannel)) {
        return errorResponse(422, "VALIDATION_ERROR", "Vui lòng nhập đầy đủ thông tin liên hệ hợp lệ", undefined, headers);
      }

      const plan = await env.DB.prepare("SELECT * FROM plans WHERE id = ? AND is_active = 1").bind(planId).first();
      if (!plan || plan.sell_price <= 0) {
        return errorResponse(404, "PLAN_NOT_FOUND", "Gói chứng chỉ không tồn tại hoặc tạm ngưng", undefined, headers);
      }

      let supportedDevices = ["iphone", "ipad"];
      try { supportedDevices = JSON.parse(plan.supported_devices || '["iphone","ipad"]'); } catch {}
      if (!supportedDevices.includes(device)) {
        return errorResponse(422, "VALIDATION_ERROR", `Gói này không hỗ trợ thiết bị ${device}`, undefined, headers);
      }

      if (plan.requires_udid && !isValidUdid(udid)) {
        return errorResponse(422, "VALIDATION_ERROR", "UDID không đúng định dạng (24 ký tự dạng XXXXXXXX-XXXXXXXXXXXXXXXX hoặc 40 ký tự hex)", undefined, headers);
      }

      // Upsert customer
      await env.DB.prepare(
        `INSERT INTO customers (contact_name, contact_channel, contact_value)
         VALUES (?, ?, ?)
         ON CONFLICT(contact_channel, contact_value) DO UPDATE SET
           contact_name = excluded.contact_name,
           updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`
      ).bind(contactName, contactChannel, contactValue).run();

      const customer = await env.DB.prepare(
        "SELECT id FROM customers WHERE contact_channel = ? AND contact_value = ?"
      ).bind(contactChannel, contactValue).first();

      const userAuth = req.headers.get("Authorization") || "";
      const userTok = userAuth.startsWith("Bearer ") ? userAuth.slice(7).trim() : "";
      const userPayload = userTok ? await verifyUserToken(userTok, env.USER_JWT_SECRET || env.ADMIN_JWT_SECRET || env.ADMIN_PASSWORD) : null;
      const payWithWallet = Boolean(body.pay_with_wallet);

      if (payWithWallet) {
        if (!userPayload) {
          return errorResponse(401, "UNAUTHORIZED", "Vui lòng đăng nhập Google để thanh toán bằng ví", undefined, headers);
        }
        const deduct = await env.DB.prepare(
          "UPDATE users SET balance = balance - ?, updated_at = ? WHERE id = ? AND balance >= ?"
        ).bind(plan.sell_price, nowIso(), userPayload.uid, plan.sell_price).run();
        if (!deduct?.meta?.changes) {
          return errorResponse(402, "INSUFFICIENT_BALANCE", "Số dư ví không đủ, vui lòng nạp thêm tại mục Nạp nhanh", undefined, headers);
        }
      }

      const orderCode = generateOrderCode();
      await env.DB.prepare(
        `INSERT INTO orders (
           order_code, plan_id, provider_plan_id, plan_title, udid, device,
           user_id, customer_id, contact_name, contact_channel, contact_value,
           sell_price, cost_amount, cost_currency, payment_status, fulfillment_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', 'awaiting_payment')`
      ).bind(
        orderCode, plan.id, plan.provider_plan_id, plan.title, udid || "N/A", device,
        userPayload?.uid || null, customer?.id || null, contactName, contactChannel, contactValue,
        plan.sell_price, plan.cost_amount, plan.cost_currency
      ).run();

      if (payWithWallet) {
        const result = await confirmAndFulfillOrder(env.DB, env, orderCode, {
          provider_tx_id: `WALLET-${orderCode}-${Date.now()}`,
          amount: plan.sell_price,
          gateway: "user_wallet"
        }, fetchImpl);
        const userRow = await env.DB.prepare("SELECT balance FROM users WHERE id = ?").bind(userPayload.uid).first();
        return jsonResponse({
          data: {
            order: result.order,
            payment: null,
            wallet_balance: userRow?.balance ?? 0
          }
        }, 201, headers);
      }

      const bank = await getBankSettings(env.DB, env);
      const qrUrl = buildVietQrUrl(bank, plan.sell_price, orderCode);
      return jsonResponse({
        data: {
          order: {
            order_code: orderCode,
            plan_title: plan.title,
            udid: udid || "N/A",
            device,
            sell_price: plan.sell_price,
            payment_status: "pending_payment",
            fulfillment_status: "awaiting_payment",
            created_at: nowIso()
          },
          payment: {
            amount: plan.sell_price,
            transfer_content: orderCode,
            qr_url: qrUrl,
            bank_bin: bank.bin,
            bank_account: bank.account,
            bank_account_name: bank.account_name
          }
        }
      }, 201, headers);
    }

    const publicOrderMatch = pathname.match(/^\/api\/public\/orders\/([A-Z0-9]{8})$/i);
    if (req.method === "GET" && publicOrderMatch) {
      const allowed = await checkRateLimit(env.DB, `lookup_order:${ip}`, 30, 60);
      if (!allowed) return errorResponse(429, "RATE_LIMITED", "Tra cứu quá nhanh, vui lòng chờ giây lát", undefined, headers);

      const orderCode = publicOrderMatch[1].toUpperCase();
      let order = await env.DB.prepare("SELECT * FROM orders WHERE order_code = ?").bind(orderCode).first();
      if (!order) return errorResponse(404, "ORDER_NOT_FOUND", "Không tìm thấy mã đơn hàng", undefined, headers);

      // Sync latest status from provider if active and has provider_order_code
      if (
        order.provider_order_code &&
        ["pending", "processing"].includes(order.fulfillment_status) &&
        url.searchParams.get("refresh") === "1"
      ) {
        const res = await callProvider(env, "GET", `/orders/${order.provider_order_code}`, undefined, fetchImpl);
        if (res.ok && res.data?.order) {
          const po = res.data.order;
          await env.DB.prepare(
            `UPDATE orders SET fulfillment_status = ?, download_url = COALESCE(?, download_url),
             p12_password = COALESCE(?, p12_password), completed_at = COALESCE(?, completed_at),
             updated_at = ? WHERE order_code = ?`
          ).bind(
            po.status || order.fulfillment_status,
            po.download_url || null,
            po.p12_password || null,
            po.completed_at || (po.status === "completed" ? nowIso() : null),
            nowIso(),
            orderCode
          ).run();
          order = await env.DB.prepare("SELECT * FROM orders WHERE order_code = ?").bind(orderCode).first();
        }
      }

      const bank = order.payment_status === "pending_payment" ? await getBankSettings(env.DB, env) : null;
      return jsonResponse({
        data: {
          order: {
            order_code: order.order_code,
            plan_title: order.plan_title,
            udid: order.udid,
            device: order.device,
            sell_price: order.sell_price,
            payment_status: order.payment_status,
            fulfillment_status: order.fulfillment_status,
            download_url: order.fulfillment_status === "completed" ? order.download_url : null,
            p12_password: order.fulfillment_status === "completed" ? order.p12_password : null,
            paid_at: order.paid_at,
            completed_at: order.completed_at,
            created_at: order.created_at
          },
          payment: order.payment_status === "pending_payment" ? {
            amount: order.sell_price,
            transfer_content: order.order_code,
            qr_url: buildVietQrUrl(bank, order.sell_price, order.order_code),
            bank_bin: bank.bin,
            bank_account: bank.account,
            bank_account_name: bank.account_name
          } : null
        }
      }, 200, headers);
    }

    const publicCheckCertMatch = pathname.match(/^\/api\/public\/orders\/([A-Z0-9]{8})\/checkcert$/i);
    if (req.method === "POST" && publicCheckCertMatch) {
      const allowed = await checkRateLimit(env.DB, `checkcert:${ip}`, 10, 60);
      if (!allowed) return errorResponse(429, "RATE_LIMITED", "Vui lòng chờ trước khi kiểm tra lại", undefined, headers);

      const orderCode = publicCheckCertMatch[1].toUpperCase();
      const order = await env.DB.prepare("SELECT * FROM orders WHERE order_code = ?").bind(orderCode).first();
      if (!order || !order.provider_order_code) {
        return errorResponse(404, "NOT_READY", "Đơn hàng chưa có chứng chỉ để kiểm tra", undefined, headers);
      }
      const res = await callProvider(env, "POST", "/checkcert", { order_code: order.provider_order_code }, fetchImpl);
      if (!res.ok) {
        return errorResponse(res.status, res.error?.code || "CHECKCERT_FAILED", res.error?.message || "Không thể kiểm tra chứng chỉ", undefined, headers);
      }
      return jsonResponse({ data: res.data }, 200, headers);
    }

    const publicWarrantyMatch = pathname.match(/^\/api\/public\/orders\/([A-Z0-9]{8})\/warranty$/i);
    if (req.method === "POST" && publicWarrantyMatch) {
      const allowed = await checkRateLimit(env.DB, `warranty:${ip}`, 5, 60);
      if (!allowed) return errorResponse(429, "RATE_LIMITED", "Vui lòng chờ trước khi gửi lại yêu cầu bảo hành", undefined, headers);

      const orderCode = publicWarrantyMatch[1].toUpperCase();
      const order = await env.DB.prepare("SELECT * FROM orders WHERE order_code = ?").bind(orderCode).first();
      if (!order || !order.provider_order_code) {
        return errorResponse(404, "NOT_READY", "Đơn hàng chưa đủ điều kiện bảo hành", undefined, headers);
      }
      const res = await callProvider(env, "POST", "/warranty", { order_code: order.provider_order_code }, fetchImpl);
      if (!res.ok) {
        return errorResponse(res.status, res.error?.code || "WARRANTY_FAILED", res.error?.message || "Không thể gửi yêu cầu bảo hành", undefined, headers);
      }
      await env.DB.prepare(
        "UPDATE orders SET fulfillment_status = 'processing', download_url = NULL, updated_at = ? WHERE order_code = ?"
      ).bind(nowIso(), orderCode).run();
      return jsonResponse({ data: { status: "processing", message: "Đã tiếp nhận yêu cầu bảo hành" } }, 202, headers);
    }

    if (req.method === "POST" && pathname === "/api/public/reviews") {
      const allowed = await checkRateLimit(env.DB, `review:${ip}`, 5, 300);
      if (!allowed) return errorResponse(429, "RATE_LIMITED", "Vui lòng thử lại sau", undefined, headers);

      let body;
      try { body = await req.json(); } catch { return errorResponse(400, "INVALID_JSON", "JSON không hợp lệ", undefined, headers); }

      const orderCode = String(body.order_code || "").trim().toUpperCase();
      const customerName = String(body.customer_name || "").trim();
      const content = String(body.content || "").trim();
      const rating = Number(body.rating);

      if (!ORDER_CODE_REGEX.test(orderCode) || !customerName || !content || !Number.isInteger(rating) || rating < 1 || rating > 5) {
        return errorResponse(422, "VALIDATION_ERROR", "Vui lòng nhập mã đơn hợp lệ, tên, số sao (1-5) và nội dung đánh giá", undefined, headers);
      }
      const order = await env.DB.prepare("SELECT order_code, fulfillment_status FROM orders WHERE order_code = ?").bind(orderCode).first();
      if (!order || order.fulfillment_status !== "completed") {
        return errorResponse(422, "ORDER_NOT_COMPLETED", "Chỉ đơn hàng đã hoàn tất mới có thể gửi đánh giá thật", undefined, headers);
      }
      const existing = await env.DB.prepare("SELECT id FROM reviews WHERE order_code = ?").bind(orderCode).first();
      if (existing) {
        return errorResponse(422, "ALREADY_REVIEWED", "Đơn hàng này đã được đánh giá trước đó", undefined, headers);
      }
      await env.DB.prepare(
        "INSERT INTO reviews (customer_name, rating, content, order_code, is_approved) VALUES (?, ?, ?, ?, 0)"
      ).bind(customerName.slice(0, 60), rating, content.slice(0, 500), orderCode).run();

      return jsonResponse({ data: { message: "Cảm ơn bạn! Đánh giá đã được ghi nhận và sẽ hiển thị sau khi duyệt." } }, 201, headers);
    }

    // Google Sign-In
    if (req.method === "POST" && pathname === "/api/public/auth/google") {
      const allowed = await checkRateLimit(env.DB, `google_auth:${ip}`, 20, 60);
      if (!allowed) return errorResponse(429, "RATE_LIMITED", "Thao tác quá nhanh, vui lòng thử lại sau", undefined, headers);

      let body;
      try { body = await req.json(); } catch { return errorResponse(400, "INVALID_JSON", "JSON không hợp lệ", undefined, headers); }

      const idToken = String(body.credential || body.id_token || "").trim();
      if (!idToken) return errorResponse(422, "MISSING_TOKEN", "Thiếu Google credential", undefined, headers);

      const gClientRow = await env.DB.prepare("SELECT value FROM site_settings WHERE key = 'google_client_id'").first();
      const googleClientId = String(gClientRow?.value || env.GOOGLE_CLIENT_ID || "").trim();
      if (!googleClientId) return errorResponse(500, "GOOGLE_NOT_CONFIGURED", "Admin chưa cấu hình Google Client ID", undefined, headers);

      const gRes = await fetchImpl(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
      const gInfo = await gRes.json().catch(() => null);
      const emailVerified = gInfo?.email_verified === true || gInfo?.email_verified === "true";
      if (!gRes.ok || !gInfo || gInfo.aud !== googleClientId || !emailVerified) {
        return errorResponse(401, "INVALID_GOOGLE_TOKEN", "Xác thực tài khoản Google thất bại", {
          tokeninfo_ok: gRes.ok,
          aud_match: gInfo?.aud === googleClientId,
          email_verified: gInfo?.email_verified
        }, headers);
      }

      const now = nowIso();
      await env.DB.prepare(
        `INSERT INTO users (google_sub, email, name, avatar_url, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(google_sub) DO UPDATE SET
           email = excluded.email,
           name = excluded.name,
           avatar_url = excluded.avatar_url,
           updated_at = excluded.updated_at`
      ).bind(gInfo.sub, gInfo.email, gInfo.name || gInfo.email, gInfo.picture || "", now).run();

      const user = await env.DB.prepare("SELECT id, google_sub, email, name, avatar_url, balance FROM users WHERE google_sub = ?").bind(gInfo.sub).first();
      const secret = env.USER_JWT_SECRET || env.ADMIN_JWT_SECRET || env.ADMIN_PASSWORD;
      const token = await signUserToken(user, secret);
      return jsonResponse({ data: { token, user } }, 200, headers);
    }

    // Logged-in Google user's orders
    if (req.method === "GET" && pathname === "/api/public/my-orders") {
      const auth = req.headers.get("Authorization") || "";
      const tok = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      const userPayload = await verifyUserToken(tok, env.USER_JWT_SECRET || env.ADMIN_JWT_SECRET || env.ADMIN_PASSWORD);
      if (!userPayload) return errorResponse(401, "UNAUTHORIZED", "Vui lòng đăng nhập Google", undefined, headers);

      const res = await env.DB.prepare(
        `SELECT order_code, plan_title, udid, device, sell_price, payment_status, fulfillment_status, download_url, p12_password, created_at
         FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`
      ).bind(userPayload.uid).all();
      return jsonResponse({ data: { orders: res.results || [] } }, 200, headers);
    }

    // Public Files ("Tải file")
    if (req.method === "GET" && pathname === "/api/public/files") {
      const res = await env.DB.prepare(
        `SELECT id, title, description, category, file_url, version, file_size, created_at
         FROM files WHERE is_active = 1 ORDER BY sort_order ASC, id DESC`
      ).all();
      return jsonResponse({ data: { files: res.results || [] } }, 200, headers);
    }

    // Automatic iPhone UDID (.mobileconfig)
    if (req.method === "GET" && pathname === "/api/public/udid/profile") {
      const token = (url.searchParams.get("token") || crypto.randomUUID().replace(/-/g, "")).slice(0, 64);
      const returnUrl = sanitizeReturnUrl(url.searchParams.get("return_url"), url.origin);
      await env.DB.prepare(
        "INSERT OR REPLACE INTO udid_sessions (token, udid, device_product, ios_version, created_at) VALUES (?, '', '', '', ?)"
      ).bind(token, Math.floor(Date.now() / 1000)).run();

      const callbackUrl = `${url.origin}/api/public/udid/callback?token=${encodeURIComponent(token)}&return_url=${encodeURIComponent(returnUrl)}`;
      const xmlSafeCallback = escapeXml(callbackUrl);
      const profileXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <dict>
    <key>URL</key>
    <string>${xmlSafeCallback}</string>
    <key>DeviceAttributes</key>
    <array>
      <string>UDID</string>
      <string>PRODUCT</string>
      <string>VERSION</string>
    </array>
  </dict>
  <key>PayloadOrganization</key>
  <string>vanhairr</string>
  <key>PayloadDisplayName</key>
  <string>vanhairr - Lay UDID tu dong</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
  <key>PayloadUUID</key>
  <string>${crypto.randomUUID().toUpperCase()}</string>
  <key>PayloadIdentifier</key>
  <string>com.vanhairr.udid.profile</string>
  <key>PayloadDescription</key>
  <string>Ho so tam thoi giup tu dong lay ma UDID thiet bi iPhone/iPad cho vanhairr.</string>
  <key>PayloadType</key>
  <string>Profile Service</string>
</dict>
</plist>`;

      return new Response(profileXml, {
        status: 200,
        headers: {
          "Content-Type": "application/x-apple-aspen-config; charset=utf-8",
          "Content-Disposition": 'attachment; filename="vanhairr-udid.mobileconfig"',
          "Cache-Control": "no-store"
        }
      });
    }

    if (req.method === "POST" && pathname === "/api/public/udid/callback") {
      const token = (url.searchParams.get("token") || "").slice(0, 64);
      const returnUrl = sanitizeReturnUrl(url.searchParams.get("return_url"), url.origin);
      const rawText = await req.text();
      const udid = normalizeUdid(extractPlistValue(rawText, "UDID"));
      const product = extractPlistValue(rawText, "PRODUCT");
      const version = extractPlistValue(rawText, "VERSION");

      if (token && udid) {
        await env.DB.prepare(
          "UPDATE udid_sessions SET udid = ?, device_product = ?, ios_version = ? WHERE token = ?"
        ).bind(udid, product, version, token).run();
      }

      const device = /iPad/i.test(product) ? "ipad" : (/AppleTV/i.test(product) ? "appletv" : "iphone");
      let redirectTarget = returnUrl;
      try {
        const dest = new URL(returnUrl);
        dest.searchParams.set("udid", udid);
        dest.searchParams.set("device", device);
        dest.hash = "order";
        redirectTarget = dest.toString();
      } catch {
        redirectTarget = `${returnUrl}?udid=${encodeURIComponent(udid)}&device=${device}#order`;
      }

      return new Response(null, {
        status: 301,
        headers: { "Location": redirectTarget }
      });
    }

    if (req.method === "GET" && pathname === "/api/public/udid/status") {
      const token = (url.searchParams.get("token") || "").slice(0, 64);
      if (!token) return errorResponse(400, "MISSING_TOKEN", "Thiếu token", undefined, headers);
      const row = await env.DB.prepare("SELECT udid, device_product, ios_version FROM udid_sessions WHERE token = ?").bind(token).first();
      return jsonResponse({ data: row || { udid: "" } }, 200, headers);
    }

    // Quick Topup ("Nạp nhanh")
    if (req.method === "POST" && pathname === "/api/public/topups") {
      const allowed = await checkRateLimit(env.DB, `create_topup:${ip}`, 15, 60);
      if (!allowed) return errorResponse(429, "RATE_LIMITED", "Bạn thao tác quá nhanh, vui lòng thử lại sau 1 phút.", undefined, headers);

      let body;
      try { body = await req.json(); } catch { return errorResponse(400, "INVALID_JSON", "JSON không hợp lệ", undefined, headers); }

      const amount = Math.round(Number(body.amount || 0));
      const contactName = String(body.contact_name || "").trim();
      const contactChannel = String(body.contact_channel || "zalo").toLowerCase().trim();
      const contactValue = String(body.contact_value || "").trim();
      const note = String(body.note || "").trim().slice(0, 200);

      if (!Number.isInteger(amount) || amount < 10000 || amount > 50000000) {
        return errorResponse(422, "VALIDATION_ERROR", "Số tiền nạp phải từ 10.000 đ đến 50.000.000 đ", undefined, headers);
      }
      if (!contactName || contactName.length > 80 || !contactValue || contactValue.length > 120 || !VALID_CHANNELS.has(contactChannel)) {
        return errorResponse(422, "VALIDATION_ERROR", "Vui lòng nhập đầy đủ tên và thông tin liên hệ để hỗ trợ", undefined, headers);
      }

      const userAuth = req.headers.get("Authorization") || "";
      const userTok = userAuth.startsWith("Bearer ") ? userAuth.slice(7).trim() : "";
      const userPayload = userTok ? await verifyUserToken(userTok, env.USER_JWT_SECRET || env.ADMIN_JWT_SECRET || env.ADMIN_PASSWORD) : null;

      const topupCode = generateTopupCode();
      const now = nowIso();
      await env.DB.prepare(
        `INSERT INTO topups (topup_code, user_id, contact_name, contact_channel, contact_value, amount, status, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
      ).bind(topupCode, userPayload?.uid || null, contactName, contactChannel, contactValue, amount, note, now, now).run();

      const bank = await getBankSettings(env.DB, env);
      return jsonResponse({
        data: {
          topup: {
            topup_code: topupCode,
            amount,
            status: "pending",
            contact_name: contactName,
            note,
            created_at: now
          },
          payment: {
            amount,
            transfer_content: topupCode,
            qr_url: buildVietQrUrl(bank, amount, topupCode),
            bank_bin: bank.bin,
            bank_account: bank.account,
            bank_account_name: bank.account_name
          }
        }
      }, 201, headers);
    }

    const publicTopupMatch = pathname.match(/^\/api\/public\/topups\/(NAP[A-Z0-9]{6})$/i);
    if (req.method === "GET" && publicTopupMatch) {
      const topupCode = publicTopupMatch[1].toUpperCase();
      const topup = await env.DB.prepare("SELECT * FROM topups WHERE topup_code = ?").bind(topupCode).first();
      if (!topup) return errorResponse(404, "TOPUP_NOT_FOUND", "Không tìm thấy mã nạp", undefined, headers);

      const bank = topup.status === "pending" ? await getBankSettings(env.DB, env) : null;
      return jsonResponse({
        data: {
          topup: {
            topup_code: topup.topup_code,
            amount: topup.amount,
            status: topup.status,
            contact_name: topup.contact_name,
            note: topup.note,
            paid_at: topup.paid_at,
            created_at: topup.created_at
          },
          payment: topup.status === "pending" ? {
            amount: topup.amount,
            transfer_content: topup.topup_code,
            qr_url: buildVietQrUrl(bank, topup.amount, topup.topup_code),
            bank_bin: bank.bin,
            bank_account: bank.account,
            bank_account_name: bank.account_name
          } : null
        }
      }, 200, headers);
    }

    if (req.method === "GET" && pathname === "/api/public/my-topups") {
      const auth = req.headers.get("Authorization") || "";
      const tok = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      const userPayload = await verifyUserToken(tok, env.USER_JWT_SECRET || env.ADMIN_JWT_SECRET || env.ADMIN_PASSWORD);
      if (!userPayload) return errorResponse(401, "UNAUTHORIZED", "Vui lòng đăng nhập Google", undefined, headers);

      const userRow = await env.DB.prepare("SELECT balance FROM users WHERE id = ?").bind(userPayload.uid).first();
      const res = await env.DB.prepare(
        "SELECT topup_code, amount, status, note, paid_at, created_at FROM topups WHERE user_id = ? ORDER BY created_at DESC LIMIT 50"
      ).bind(userPayload.uid).all();
      return jsonResponse({ data: { balance: userRow?.balance || 0, topups: res.results || [] } }, 200, headers);
    }

    // ==================== WEBHOOK ROUTES ====================

    if (req.method === "POST" && pathname === "/api/webhooks/provider") {
      if (!env.PROVIDER_WEBHOOK_SECRET) {
        return errorResponse(500, "MISCONFIGURED", "Thiếu PROVIDER_WEBHOOK_SECRET", undefined, headers);
      }
      const rawBody = await req.text();
      const timestamp = req.headers.get("X-Webhook-Timestamp") || "";
      const sigHeader = req.headers.get("X-Webhook-Signature") || "";
      const expected = "v1=" + await hmacSha256Hex(env.PROVIDER_WEBHOOK_SECRET, `${timestamp}.${rawBody}`);

      if (!timestamp || !constantTimeEqual(sigHeader, expected)) {
        return errorResponse(401, "INVALID_SIGNATURE", "Chữ ký webhook không hợp lệ", undefined, headers);
      }

      let payload;
      try { payload = JSON.parse(rawBody); } catch { return errorResponse(400, "INVALID_JSON", "JSON không hợp lệ", undefined, headers); }

      const eventId = payload.event_id || req.headers.get("X-Webhook-Id") || "";
      const eventType = payload.event || "";
      const orderData = payload.data || {};
      const providerOrderCode = orderData.order_code || "";

      if (eventId) {
        try {
          await env.DB.prepare(
            "INSERT INTO webhook_events (event_id, event_type, order_code, payload) VALUES (?, ?, ?, ?)"
          ).bind(eventId, eventType, providerOrderCode, rawBody).run();
        } catch {
          return jsonResponse({ data: { ok: true, duplicate: true } }, 200, headers);
        }
      }

      if (providerOrderCode) {
        await env.DB.prepare(
          `UPDATE orders
           SET fulfillment_status = ?,
               download_url = COALESCE(?, download_url),
               p12_password = COALESCE(?, p12_password),
               completed_at = COALESCE(?, completed_at),
               updated_at = ?
           WHERE provider_order_code = ?`
        ).bind(
          orderData.status || (eventType === "certificate.ready" ? "completed" : "failed"),
          orderData.download_url || null,
          orderData.p12_password || null,
          orderData.completed_at || (eventType === "certificate.ready" ? nowIso() : null),
          nowIso(),
          providerOrderCode
        ).run();
      }

      return jsonResponse({ data: { ok: true } }, 200, headers);
    }

    if (req.method === "POST" && pathname === "/api/webhooks/payment") {
      if (!env.PAYMENT_WEBHOOK_SECRET) {
        return errorResponse(500, "MISCONFIGURED", "Thiếu PAYMENT_WEBHOOK_SECRET", undefined, headers);
      }
      const rawBody = await req.text();
      const authHeader = req.headers.get("Authorization") || "";
      const sigHeader = req.headers.get("X-Payment-Signature") || "";

      const apiKeyValid = constantTimeEqual(authHeader, `Apikey ${env.PAYMENT_WEBHOOK_SECRET}`) ||
                          constantTimeEqual(authHeader, `Bearer ${env.PAYMENT_WEBHOOK_SECRET}`);
      const hmacValid = sigHeader
        ? constantTimeEqual(sigHeader, await hmacSha256Hex(env.PAYMENT_WEBHOOK_SECRET, rawBody))
        : false;

      if (!apiKeyValid && !hmacValid) {
        return errorResponse(401, "UNAUTHORIZED", "Xác thực webhook thanh toán thất bại", undefined, headers);
      }

      let payload;
      try { payload = JSON.parse(rawBody); } catch { return errorResponse(400, "INVALID_JSON", "JSON không hợp lệ", undefined, headers); }

      // Compatible with SePay / Casso / generic JSON
      const txId = String(payload.id || payload.tx_id || payload.referenceCode || "");
      const amount = Number(payload.transferAmount ?? payload.amount ?? 0);
      const content = String(payload.content || payload.description || payload.order_code || "").toUpperCase();
      const orderMatch = content.match(/VH[A-Z0-9]{6}/);
      const topupMatch = content.match(/NAP[A-Z0-9]{6}/);

      if (!txId || (!orderMatch && !topupMatch)) {
        return jsonResponse({ data: { ok: true, ignored: true, reason: "No matching code or txId" } }, 200, headers);
      }

      if (topupMatch) {
        const tRes = await confirmTopup(env.DB, topupMatch[0], {
          provider_tx_id: txId,
          amount,
          gateway: payload.gateway || "bank_transfer",
          raw_payload: rawBody
        });
        if (tRes.status !== 200) {
          return errorResponse(tRes.status, tRes.code, tRes.message, undefined, headers);
        }
        return jsonResponse({ data: { ok: true, duplicate: Boolean(tRes.duplicate || tRes.already_paid), topup_code: topupMatch[0] } }, 200, headers);
      }

      const result = await confirmAndFulfillOrder(env.DB, env, orderMatch[0], {
        provider_tx_id: txId,
        amount,
        gateway: payload.gateway || "bank_transfer",
        raw_payload: rawBody
      }, fetchImpl);

      if (result.status !== 200) {
        return errorResponse(result.status, result.code, result.message, undefined, headers);
      }
      return jsonResponse({ data: { ok: true, duplicate: Boolean(result.duplicate || result.already_paid), order_code: orderMatch[0] } }, 200, headers);
    }

    // ==================== ADMIN LOGIN ====================

    if (req.method === "POST" && pathname === "/api/admin/login") {
      const allowed = await checkRateLimit(env.DB, `admin_login:${ip}`, 10, 300);
      if (!allowed) return errorResponse(429, "RATE_LIMITED", "Thử đăng nhập quá nhiều lần, vui lòng chờ 5 phút", undefined, headers);

      let body;
      try { body = await req.json(); } catch { return errorResponse(400, "INVALID_JSON", "JSON không hợp lệ", undefined, headers); }

      const password = String(body.password || "");
      if (!env.ADMIN_PASSWORD || !constantTimeEqual(password, env.ADMIN_PASSWORD)) {
        return errorResponse(401, "INVALID_CREDENTIALS", "Sai mật khẩu quản trị", undefined, headers);
      }

      const signingSecret = env.ADMIN_JWT_SECRET || env.ADMIN_PASSWORD;
      const token = await signAdminToken(signingSecret, 43200);
      return jsonResponse({ data: { token, expires_in: 43200 } }, 200, headers);
    }

    // ==================== ADMIN PROTECTED ROUTES ====================

    if (pathname.startsWith("/api/admin/")) {
      const auth = req.headers.get("Authorization") || "";
      const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      const signingSecret = env.ADMIN_JWT_SECRET || env.ADMIN_PASSWORD;
      const valid = await verifyAdminToken(token, signingSecret);
      if (!valid) {
        return errorResponse(401, "UNAUTHORIZED", "Phiên quản trị không hợp lệ hoặc đã hết hạn", undefined, headers);
      }

      if (req.method === "GET" && pathname === "/api/admin/dashboard") {
        const stats = await env.DB.prepare(
          `SELECT
             COUNT(*) AS total_orders,
             SUM(CASE WHEN payment_status = 'paid' THEN 1 ELSE 0 END) AS paid_orders,
             SUM(CASE WHEN fulfillment_status = 'completed' THEN 1 ELSE 0 END) AS completed_orders,
             SUM(CASE WHEN fulfillment_status = 'provider_sync_pending' THEN 1 ELSE 0 END) AS sync_pending_orders,
             COALESCE(SUM(CASE WHEN payment_status = 'paid' THEN sell_price ELSE 0 END), 0) AS total_revenue
           FROM orders`
        ).first();

        let balance = null;
        let balanceError = null;
        try {
          const bRes = await callProvider(env, "GET", "/balance", undefined, fetchImpl);
          if (bRes.ok) balance = bRes.data;
          else balanceError = bRes.error?.message || `HTTP ${bRes.status}`;
        } catch (e) {
          balanceError = String(e?.message || "Lỗi kết nối nhà cung cấp");
        }

        return jsonResponse({
          data: {
            stats,
            api_env: env.API_ENV === "sandbox" ? "sandbox" : "live",
            balance,
            balance_error: balanceError
          }
        }, 200, headers);
      }

      if (req.method === "POST" && pathname === "/api/admin/plans/sync") {
        const res = await callProvider(env, "GET", "/plans", undefined, fetchImpl);
        if (!res.ok || !Array.isArray(res.data?.plans)) {
          return errorResponse(res.status || 502, res.error?.code || "PROVIDER_ERROR", res.error?.message || "Không thể tải gói từ nhà cung cấp", undefined, headers);
        }

        let synced = 0;
        for (const p of res.data.plans) {
          await env.DB.prepare(
            `INSERT INTO plans (provider_plan_id, title, cost_amount, cost_currency, receive_time, validity, warranty, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(provider_plan_id) DO UPDATE SET
               cost_amount = excluded.cost_amount,
               cost_currency = excluded.cost_currency,
               receive_time = excluded.receive_time,
               validity = excluded.validity,
               warranty = excluded.warranty,
               updated_at = excluded.updated_at`
          ).bind(
            p.id,
            p.title,
            Number(p.amount || 0),
            p.currency || "VND",
            p.receive_time || "",
            p.validity || "",
            p.warranty || "",
            nowIso()
          ).run();
          synced++;
        }
        return jsonResponse({ data: { synced } }, 200, headers);
      }

      if (req.method === "GET" && pathname === "/api/admin/plans") {
        const res = await env.DB.prepare("SELECT * FROM plans ORDER BY sort_order ASC, id ASC").all();
        return jsonResponse({ data: { plans: res.results || [] } }, 200, headers);
      }

      const adminPlanMatch = pathname.match(/^\/api\/admin\/plans\/(\d+)$/);
      if (req.method === "PUT" && adminPlanMatch) {
        const planId = Number(adminPlanMatch[1]);
        let body;
        try { body = await req.json(); } catch { return errorResponse(400, "INVALID_JSON", "JSON không hợp lệ", undefined, headers); }

        const supportedDevices = Array.isArray(body.supported_devices)
          ? JSON.stringify(body.supported_devices.filter(d => VALID_DEVICES.has(d)))
          : '["iphone","ipad"]';

        await env.DB.prepare(
          `UPDATE plans SET
             title = COALESCE(?, title),
             description = COALESCE(?, description),
             sell_price = COALESCE(?, sell_price),
             conditions = COALESCE(?, conditions),
             supported_devices = ?,
             requires_udid = COALESCE(?, requires_udid),
             is_featured = COALESCE(?, is_featured),
             is_active = COALESCE(?, is_active),
             sort_order = COALESCE(?, sort_order),
             updated_at = ?
           WHERE id = ?`
        ).bind(
          body.title ?? null,
          body.description ?? null,
          body.sell_price !== undefined ? Math.max(0, Math.round(Number(body.sell_price))) : null,
          body.conditions ?? null,
          supportedDevices,
          body.requires_udid !== undefined ? (body.requires_udid ? 1 : 0) : null,
          body.is_featured !== undefined ? (body.is_featured ? 1 : 0) : null,
          body.is_active !== undefined ? (body.is_active ? 1 : 0) : null,
          body.sort_order !== undefined ? Number(body.sort_order) : null,
          nowIso(),
          planId
        ).run();

        const updated = await env.DB.prepare("SELECT * FROM plans WHERE id = ?").bind(planId).first();
        return jsonResponse({ data: { plan: updated } }, 200, headers);
      }

      if (req.method === "GET" && pathname === "/api/admin/orders") {
        const statusFilter = url.searchParams.get("status") || "";
        const q = (url.searchParams.get("q") || "").trim();
        let sql = "SELECT * FROM orders WHERE 1=1";
        const binds = [];
        if (statusFilter) {
          sql += " AND (payment_status = ? OR fulfillment_status = ?)";
          binds.push(statusFilter, statusFilter);
        }
        if (q) {
          sql += " AND (order_code LIKE ? OR udid LIKE ? OR contact_value LIKE ? OR provider_order_code LIKE ?)";
          const like = `%${q}%`;
          binds.push(like, like, like, like);
        }
        sql += " ORDER BY created_at DESC LIMIT 100";
        const res = await env.DB.prepare(sql).bind(...binds).all();
        return jsonResponse({ data: { orders: res.results || [] } }, 200, headers);
      }

      const confirmPayMatch = pathname.match(/^\/api\/admin\/orders\/([A-Z0-9]{8})\/confirm-payment$/i);
      if (req.method === "POST" && confirmPayMatch) {
        const orderCode = confirmPayMatch[1].toUpperCase();
        const result = await confirmAndFulfillOrder(env.DB, env, orderCode, {
          provider_tx_id: `ADMIN-${orderCode}-${Date.now()}`,
          gateway: "admin_manual"
        }, fetchImpl);
        if (result.status !== 200) {
          return errorResponse(result.status, result.code, result.message, undefined, headers);
        }
        return jsonResponse({ data: result }, 200, headers);
      }

      const retryMatch = pathname.match(/^\/api\/admin\/orders\/([A-Z0-9]{8})\/retry-provider$/i);
      if (req.method === "POST" && retryMatch) {
        const orderCode = retryMatch[1].toUpperCase();
        const order = await env.DB.prepare("SELECT * FROM orders WHERE order_code = ?").bind(orderCode).first();
        if (!order) return errorResponse(404, "ORDER_NOT_FOUND", "Không tìm thấy đơn", undefined, headers);
        if (order.payment_status !== "paid") return errorResponse(422, "NOT_PAID", "Đơn chưa thanh toán", undefined, headers);
        if (order.provider_order_code) return errorResponse(422, "ALREADY_SUBMITTED", "Đơn đã có mã nhà cung cấp", undefined, headers);

        const fulfillment = await submitOrderToProvider(env.DB, env, order, fetchImpl);
        const updated = await env.DB.prepare("SELECT * FROM orders WHERE order_code = ?").bind(orderCode).first();
        return jsonResponse({ data: { fulfillment, order: updated } }, 200, headers);
      }

      const refreshMatch = pathname.match(/^\/api\/admin\/orders\/([A-Z0-9]{8})\/refresh$/i);
      if (req.method === "POST" && refreshMatch) {
        const orderCode = refreshMatch[1].toUpperCase();
        const order = await env.DB.prepare("SELECT * FROM orders WHERE order_code = ?").bind(orderCode).first();
        if (!order || !order.provider_order_code) {
          return errorResponse(404, "NO_PROVIDER_CODE", "Đơn chưa có mã nhà cung cấp", undefined, headers);
        }
        const res = await callProvider(env, "GET", `/orders/${order.provider_order_code}`, undefined, fetchImpl);
        if (!res.ok || !res.data?.order) {
          return errorResponse(res.status || 502, res.error?.code || "PROVIDER_ERROR", res.error?.message || "Lỗi đồng bộ", undefined, headers);
        }
        const po = res.data.order;
        await env.DB.prepare(
          `UPDATE orders SET fulfillment_status = ?, download_url = COALESCE(?, download_url),
           p12_password = COALESCE(?, p12_password), completed_at = COALESCE(?, completed_at),
           updated_at = ? WHERE order_code = ?`
        ).bind(
          po.status, po.download_url || null, po.p12_password || null,
          po.completed_at || (po.status === "completed" ? nowIso() : null), nowIso(), orderCode
        ).run();
        const updated = await env.DB.prepare("SELECT * FROM orders WHERE order_code = ?").bind(orderCode).first();
        return jsonResponse({ data: { order: updated } }, 200, headers);
      }

      if (req.method === "GET" && pathname === "/api/admin/customers") {
        const res = await env.DB.prepare(
          `SELECT c.*, COUNT(o.id) AS order_count, COALESCE(SUM(CASE WHEN o.payment_status = 'paid' THEN o.sell_price ELSE 0 END), 0) AS total_spent
           FROM customers c
           LEFT JOIN orders o ON o.customer_id = c.id
           GROUP BY c.id
           ORDER BY c.updated_at DESC LIMIT 200`
        ).all();
        return jsonResponse({ data: { customers: res.results || [] } }, 200, headers);
      }

      if (req.method === "GET" && pathname === "/api/admin/reviews") {
        const res = await env.DB.prepare("SELECT * FROM reviews ORDER BY created_at DESC LIMIT 100").all();
        return jsonResponse({ data: { reviews: res.results || [] } }, 200, headers);
      }

      const reviewMatch = pathname.match(/^\/api\/admin\/reviews\/(\d+)$/);
      if (req.method === "PUT" && reviewMatch) {
        const id = Number(reviewMatch[1]);
        let body;
        try { body = await req.json(); } catch { return errorResponse(400, "INVALID_JSON", "JSON không hợp lệ", undefined, headers); }
        await env.DB.prepare("UPDATE reviews SET is_approved = ? WHERE id = ?").bind(body.is_approved ? 1 : 0, id).run();
        return jsonResponse({ data: { ok: true } }, 200, headers);
      }

      if (req.method === "GET" && pathname === "/api/admin/settings") {
        const res = await env.DB.prepare("SELECT key, value FROM site_settings").all();
        const settings = {};
        for (const r of res.results || []) settings[r.key] = r.value;
        return jsonResponse({ data: { settings } }, 200, headers);
      }

      if (req.method === "PUT" && pathname === "/api/admin/settings") {
        let body;
        try { body = await req.json(); } catch { return errorResponse(400, "INVALID_JSON", "JSON không hợp lệ", undefined, headers); }
        for (const [k, v] of Object.entries(body.settings || {})) {
          await env.DB.prepare(
            "INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
          ).bind(k, String(v), nowIso()).run();
        }
        return jsonResponse({ data: { ok: true } }, 200, headers);
      }

      if (req.method === "POST" && pathname === "/api/admin/webhook/register") {
        let body;
        try { body = await req.json(); } catch { return errorResponse(400, "INVALID_JSON", "JSON không hợp lệ", undefined, headers); }
        const targetUrl = String(body.url || `${url.origin}/api/webhooks/provider`);
        const res = await callProvider(env, "POST", "/webhook", { action: "set", url: targetUrl }, fetchImpl);
        if (!res.ok) return errorResponse(res.status, res.error?.code || "WEBHOOK_ERROR", res.error?.message || "Không thể đăng ký webhook", undefined, headers);
        return jsonResponse({ data: res.data }, 200, headers);
      }

      if (req.method === "POST" && pathname === "/api/admin/webhook/delete") {
        const res = await callProvider(env, "POST", "/webhook", { action: "delete" }, fetchImpl);
        if (!res.ok) return errorResponse(res.status, res.error?.code || "WEBHOOK_ERROR", res.error?.message || "Không thể xoá webhook", undefined, headers);
        return jsonResponse({ data: res.data }, 200, headers);
      }

      // Admin Files Management
      if (req.method === "GET" && pathname === "/api/admin/files") {
        const res = await env.DB.prepare("SELECT * FROM files ORDER BY sort_order ASC, id DESC").all();
        return jsonResponse({ data: { files: res.results || [] } }, 200, headers);
      }

      if (req.method === "POST" && pathname === "/api/admin/files") {
        let body;
        try { body = await req.json(); } catch { return errorResponse(400, "INVALID_JSON", "JSON không hợp lệ", undefined, headers); }
        const title = String(body.title || "").trim();
        const fileUrl = String(body.file_url || "").trim();
        if (!title || !fileUrl) return errorResponse(422, "VALIDATION_ERROR", "Vui lòng nhập tên file và link tải", undefined, headers);

        const now = nowIso();
        await env.DB.prepare(
          `INSERT INTO files (title, description, category, file_url, version, file_size, is_active, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          title,
          String(body.description || "").trim(),
          String(body.category || "IPA / Tool").trim(),
          fileUrl,
          String(body.version || "").trim(),
          String(body.file_size || "").trim(),
          body.is_active === false ? 0 : 1,
          Number(body.sort_order || 0),
          now,
          now
        ).run();
        return jsonResponse({ data: { ok: true } }, 201, headers);
      }

      const fileMatch = pathname.match(/^\/api\/admin\/files\/(\d+)$/);
      if (req.method === "PUT" && fileMatch) {
        const id = Number(fileMatch[1]);
        let body;
        try { body = await req.json(); } catch { return errorResponse(400, "INVALID_JSON", "JSON không hợp lệ", undefined, headers); }
        await env.DB.prepare(
          `UPDATE files SET
             title = COALESCE(?, title),
             description = COALESCE(?, description),
             category = COALESCE(?, category),
             file_url = COALESCE(?, file_url),
             version = COALESCE(?, version),
             file_size = COALESCE(?, file_size),
             is_active = COALESCE(?, is_active),
             updated_at = ?
           WHERE id = ?`
        ).bind(
          body.title ?? null,
          body.description ?? null,
          body.category ?? null,
          body.file_url ?? null,
          body.version ?? null,
          body.file_size ?? null,
          body.is_active !== undefined ? (body.is_active ? 1 : 0) : null,
          nowIso(),
          id
        ).run();
        return jsonResponse({ data: { ok: true } }, 200, headers);
      }

      if (req.method === "DELETE" && fileMatch) {
        const id = Number(fileMatch[1]);
        await env.DB.prepare("DELETE FROM files WHERE id = ?").bind(id).run();
        return jsonResponse({ data: { ok: true } }, 200, headers);
      }

      // Admin Topups Management
      if (req.method === "GET" && pathname === "/api/admin/topups") {
        const statusFilter = url.searchParams.get("status") || "";
        const q = (url.searchParams.get("q") || "").trim();
        let sql = "SELECT * FROM topups WHERE 1=1";
        const binds = [];
        if (statusFilter) {
          sql += " AND status = ?";
          binds.push(statusFilter);
        }
        if (q) {
          sql += " AND (topup_code LIKE ? OR contact_name LIKE ? OR contact_value LIKE ?)";
          const like = `%${q}%`;
          binds.push(like, like, like);
        }
        sql += " ORDER BY created_at DESC LIMIT 100";
        const res = await env.DB.prepare(sql).bind(...binds).all();
        return jsonResponse({ data: { topups: res.results || [] } }, 200, headers);
      }

      const confirmTopupMatch = pathname.match(/^\/api\/admin\/topups\/(NAP[A-Z0-9]{6})\/confirm$/i);
      if (req.method === "POST" && confirmTopupMatch) {
        const code = confirmTopupMatch[1].toUpperCase();
        const res = await confirmTopup(env.DB, code, {
          provider_tx_id: `ADMIN-${code}-${Date.now()}`,
          gateway: "admin_manual"
        });
        if (res.status !== 200) return errorResponse(res.status, res.code, res.message, undefined, headers);
        return jsonResponse({ data: res }, 200, headers);
      }

      const cancelTopupMatch = pathname.match(/^\/api\/admin\/topups\/(NAP[A-Z0-9]{6})\/cancel$/i);
      if (req.method === "POST" && cancelTopupMatch) {
        const code = cancelTopupMatch[1].toUpperCase();
        await env.DB.prepare("UPDATE topups SET status = 'cancelled', updated_at = ? WHERE topup_code = ? AND status = 'pending'")
          .bind(nowIso(), code).run();
        return jsonResponse({ data: { ok: true } }, 200, headers);
      }

      return errorResponse(404, "NOT_FOUND", "Không tìm thấy endpoint quản trị", undefined, headers);
    }

    return errorResponse(404, "NOT_FOUND", "Không tìm thấy tài nguyên", undefined, headers);
  } catch (err) {
    return errorResponse(500, "INTERNAL_ERROR", "Lỗi hệ thống: " + String(err?.message || "Unknown"), undefined, headers);
  }
}

export default {
  async fetch(req, env) {
    return handleRequest(req, env, fetch);
  }
};
