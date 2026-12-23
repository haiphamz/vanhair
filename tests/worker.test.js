import test from "node:test";
import assert from "node:assert/strict";
import {
  isValidUdid,
  normalizeUdid,
  signAdminToken,
  verifyAdminToken,
  hmacSha256Hex,
  handleRequest
} from "../worker.js";

// Minimal in-memory mock for Cloudflare D1
function createMockDb() {
  const state = {
    plans: [
      {
        id: 1,
        provider_plan_id: 101,
        title: "Chứng chỉ iPhone 1 Năm",
        description: "Gói phổ biến",
        cost_amount: 120000,
        cost_currency: "VND",
        sell_price: 250000,
        receive_time: "Tức thì",
        validity: "1 năm",
        warranty: "Bảo hành 1 năm",
        supported_devices: '["iphone","ipad"]',
        conditions: "Không jailbreak",
        requires_udid: 1,
        is_featured: 1,
        is_active: 1,
        sort_order: 1
      }
    ],
    customers: [],
    orders: [],
    payment_transactions: [],
    webhook_events: [],
    reviews: [],
    site_settings: [
      { key: "shop_name", value: "vanhairr" },
      { key: "faqs_json", value: "[]" }
    ],
    rate_limits: []
  };

  return {
    state,
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...b) {
          args = b;
          return stmt;
        },
        async first() {
          const allRes = await stmt.all();
          return allRes.results[0] || null;
        },
        async all() {
          if (sql.includes("FROM site_settings")) return { results: state.site_settings };
          if (sql.includes("FROM reviews WHERE is_approved = 1")) return { results: state.reviews.filter(r => r.is_approved === 1) };
          if (sql.includes("FROM plans") && sql.includes("WHERE is_active = 1")) {
            return { results: state.plans.filter(p => p.is_active === 1 && p.sell_price > 0) };
          }
          if (sql.includes("SELECT * FROM plans WHERE id = ?")) {
            return { results: state.plans.filter(p => p.id === args[0] && p.is_active === 1) };
          }
          if (sql.includes("SELECT id FROM customers")) {
            return { results: state.customers.filter(c => c.contact_channel === args[0] && c.contact_value === args[1]) };
          }
          if (sql.includes("SELECT * FROM orders WHERE order_code = ?")) {
            return { results: state.orders.filter(o => o.order_code === args[0]) };
          }
          if (sql.includes("FROM rate_limits WHERE key = ?")) {
            return { results: state.rate_limits.filter(r => r.key === args[0]) };
          }
          return { results: [] };
        },
        async run() {
          if (sql.includes("INSERT INTO rate_limits")) {
            const idx = state.rate_limits.findIndex(r => r.key === args[0]);
            if (idx >= 0) state.rate_limits[idx] = { key: args[0], count: 1, window_start: args[1] };
            else state.rate_limits.push({ key: args[0], count: 1, window_start: args[1] });
            return { meta: { changes: 1 } };
          }
          if (sql.includes("UPDATE rate_limits SET count = count + 1")) {
            const r = state.rate_limits.find(x => x.key === args[0]);
            if (r) r.count++;
            return { meta: { changes: r ? 1 : 0 } };
          }
          if (sql.includes("INSERT INTO customers")) {
            const existing = state.customers.find(c => c.contact_channel === args[1] && c.contact_value === args[2]);
            if (existing) existing.contact_name = args[0];
            else state.customers.push({ id: state.customers.length + 1, contact_name: args[0], contact_channel: args[1], contact_value: args[2] });
            return { meta: { changes: 1 } };
          }
          if (sql.includes("INSERT INTO orders")) {
            state.orders.push({
              id: state.orders.length + 1,
              order_code: args[0],
              plan_id: args[1],
              provider_plan_id: args[2],
              plan_title: args[3],
              udid: args[4],
              device: args[5],
              customer_id: args[6],
              contact_name: args[7],
              contact_channel: args[8],
              contact_value: args[9],
              sell_price: args[10],
              cost_amount: args[11],
              cost_currency: args[12],
              payment_status: "pending_payment",
              fulfillment_status: "awaiting_payment",
              provider_order_code: null,
              download_url: null,
              p12_password: null
            });
            return { meta: { changes: 1 } };
          }
          if (sql.includes("INSERT INTO payment_transactions")) {
            if (state.payment_transactions.some(t => t.provider_tx_id === args[0])) {
              throw new Error("UNIQUE constraint failed: payment_transactions.provider_tx_id");
            }
            state.payment_transactions.push({ provider_tx_id: args[0], order_code: args[1], amount: args[2] });
            return { meta: { changes: 1 } };
          }
          if (sql.includes("SET payment_status = 'paid'")) {
            const o = state.orders.find(x => x.order_code === args[2] && x.payment_status === "pending_payment");
            if (!o) return { meta: { changes: 0 } };
            o.payment_status = "paid";
            o.fulfillment_status = "submitting_to_provider";
            o.paid_at = args[0];
            return { meta: { changes: 1 } };
          }
          if (sql.includes("SET provider_order_code = ?")) {
            const o = state.orders.find(x => x.order_code === args[5]);
            if (o) {
              o.provider_order_code = args[0];
              o.fulfillment_status = args[1];
              o.p12_password = args[2] || o.p12_password;
              o.download_url = args[3] || o.download_url;
            }
            return { meta: { changes: o ? 1 : 0 } };
          }
          if (sql.includes("SET fulfillment_status = 'provider_sync_pending'")) {
            const o = state.orders.find(x => x.order_code === args[2]);
            if (o) {
              o.fulfillment_status = "provider_sync_pending";
              o.provider_error = args[0];
            }
            return { meta: { changes: o ? 1 : 0 } };
          }
          if (sql.includes("INSERT INTO webhook_events")) {
            if (state.webhook_events.some(e => e.event_id === args[0])) {
              throw new Error("UNIQUE constraint failed: webhook_events.event_id");
            }
            state.webhook_events.push({ event_id: args[0], event_type: args[1], order_code: args[2] });
            return { meta: { changes: 1 } };
          }
          if (sql.includes("WHERE provider_order_code = ?")) {
            const o = state.orders.find(x => x.provider_order_code === args[5]);
            if (o) {
              o.fulfillment_status = args[0];
              o.download_url = args[1] || o.download_url;
              o.p12_password = args[2] || o.p12_password;
              o.completed_at = args[3] || o.completed_at;
            }
            return { meta: { changes: o ? 1 : 0 } };
          }
          return { meta: { changes: 0 } };
        }
      };
      return stmt;
    }
  };
}

function makeEnv(db) {
  return {
    DB: db,
    API_ENV: "sandbox",
    ADMIN_PASSWORD: "super-secret-password",
    ADMIN_JWT_SECRET: "jwt-signing-secret-32-chars-minimum",
    SANDBOX_BEARER: "sb_bearer",
    SANDBOX_TOKEN: "sb_token",
    PROVIDER_WEBHOOK_SECRET: "whsec_test_secret",
    PAYMENT_WEBHOOK_SECRET: "pay_test_secret",
    BANK_BIN: "970422",
    BANK_ACCOUNT: "0123456789",
    BANK_ACCOUNT_NAME: "VANHAIRR"
  };
}

test("UDID validation and normalization", () => {
  assert.equal(normalizeUdid(" 00008140-000000000000001c "), "00008140-000000000000001C");
  assert.equal(isValidUdid("00008140-000000000000001C"), true);
  assert.equal(isValidUdid("a".repeat(40)), true);
  assert.equal(isValidUdid("invalid-udid"), false);
  assert.equal(isValidUdid(""), false);
});

test("Admin token sign & verify", async () => {
  const secret = "test-secret-key";
  const token = await signAdminToken(secret, 60);
  assert.equal(await verifyAdminToken(token, secret), true);
  assert.equal(await verifyAdminToken(token, "wrong-secret"), false);
  assert.equal(await verifyAdminToken("tampered.token", secret), false);
});

test("Public plans endpoint never exposes cost_amount", async () => {
  const db = createMockDb();
  const env = makeEnv(db);
  const req = new Request("https://vanhairr.test/api/public/plans");
  const res = await handleRequest(req, env);
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.data.plans.length, 1);
  assert.equal(json.data.plans[0].sell_price, 250000);
  assert.equal(json.data.plans[0].cost_amount, undefined);
});

test("Admin endpoints reject unauthenticated requests", async () => {
  const db = createMockDb();
  const env = makeEnv(db);
  const req = new Request("https://vanhairr.test/api/admin/orders");
  const res = await handleRequest(req, env);
  assert.equal(res.status, 401);
});

test("Order creation, idempotent payment webhook, and provider webhook flow", async () => {
  const db = createMockDb();
  const env = makeEnv(db);
  let providerCalls = 0;

  const mockFetch = async (url, init) => {
    if (url.endsWith("/orders") && init.method === "POST") {
      providerCalls++;
      return new Response(JSON.stringify({
        data: {
          order: {
            order_code: "A1B2C3",
            plan_id: 101,
            status: "pending",
            p12_password: "123"
          }
        }
      }), { status: 201 });
    }
    return new Response("{}", { status: 404 });
  };

  // 1. Customer creates order
  const createReq = new Request("https://vanhairr.test/api/public/orders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      plan_id: 1,
      udid: "00008140-000000000000001c",
      device: "iphone",
      contact_name: "Minh Anh",
      contact_channel: "zalo",
      contact_value: "0909123456"
    })
  });
  const createRes = await handleRequest(createReq, env, mockFetch);
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  const orderCode = created.data.order.order_code;
  assert.match(orderCode, /^VH[A-Z0-9]{6}$/);
  assert.ok(created.data.payment.qr_url.includes(orderCode));

  // 2. Payment webhook arrives (valid)
  const payPayload = JSON.stringify({
    id: "TX999",
    transferAmount: 250000,
    content: `Thanh toan ${orderCode}`
  });
  const payReq1 = new Request("https://vanhairr.test/api/webhooks/payment", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Apikey ${env.PAYMENT_WEBHOOK_SECRET}`
    },
    body: payPayload
  });
  const payRes1 = await handleRequest(payReq1, env, mockFetch);
  assert.equal(payRes1.status, 200);
  assert.equal(providerCalls, 1);

  // 3. Duplicate payment webhook arrives -> must NOT call provider again
  const payReq2 = new Request("https://vanhairr.test/api/webhooks/payment", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Apikey ${env.PAYMENT_WEBHOOK_SECRET}`
    },
    body: payPayload
  });
  const payRes2 = await handleRequest(payReq2, env, mockFetch);
  assert.equal(payRes2.status, 200);
  const payJson2 = await payRes2.json();
  assert.equal(payJson2.data.duplicate, true);
  assert.equal(providerCalls, 1);

  // 4. Provider webhook arrives with HMAC signature
  const ts = "2026-12-24T06:00:00Z";
  const provBody = JSON.stringify({
    event_id: "evt_001",
    event: "certificate.ready",
    data: {
      order_code: "A1B2C3",
      status: "completed",
      download_url: "https://chungchi.store/search/cert/A1B2C3.zip",
      p12_password: "123"
    }
  });
  const sig = "v1=" + await hmacSha256Hex(env.PROVIDER_WEBHOOK_SECRET, `${ts}.${provBody}`);
  const provReq = new Request("https://vanhairr.test/api/webhooks/provider", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Webhook-Timestamp": ts,
      "X-Webhook-Signature": sig
    },
    body: provBody
  });
  const provRes = await handleRequest(provReq, env, mockFetch);
  assert.equal(provRes.status, 200);

  // 5. Public lookup shows completed & download_url
  const lookupRes = await handleRequest(new Request(`https://vanhairr.test/api/public/orders/${orderCode}`), env, mockFetch);
  const lookupJson = await lookupRes.json();
  assert.equal(lookupJson.data.order.fulfillment_status, "completed");
  assert.equal(lookupJson.data.order.download_url, "https://chungchi.store/search/cert/A1B2C3.zip");
});
