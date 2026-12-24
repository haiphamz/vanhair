-- vanhairr D1 Database Schema (SQLite)

-- 1. Gói chứng chỉ (đồng bộ từ chungchi.store + cấu hình giá bán bởi admin)
CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_plan_id INTEGER NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  cost_amount REAL NOT NULL DEFAULT 0,
  cost_currency TEXT NOT NULL DEFAULT 'VND',
  sell_price INTEGER NOT NULL DEFAULT 0,
  receive_time TEXT DEFAULT '',
  validity TEXT DEFAULT '',
  warranty TEXT DEFAULT '',
  supported_devices TEXT NOT NULL DEFAULT '["iphone","ipad"]',
  conditions TEXT DEFAULT '',
  requires_udid INTEGER NOT NULL DEFAULT 1,
  is_featured INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 2. Tài khoản người dùng (đăng nhập Google)
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  avatar_url TEXT DEFAULT '',
  balance INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 3. Khách hàng (thông tin liên hệ đơn hàng)
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_name TEXT NOT NULL,
  contact_channel TEXT NOT NULL,
  contact_value TEXT NOT NULL,
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE(contact_channel, contact_value)
);

-- 4. Đơn hàng
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_code TEXT NOT NULL UNIQUE,
  provider_order_code TEXT UNIQUE,
  plan_id INTEGER NOT NULL,
  provider_plan_id INTEGER NOT NULL,
  plan_title TEXT NOT NULL,
  udid TEXT NOT NULL,
  device TEXT NOT NULL CHECK(device IN ('iphone', 'ipad', 'appletv')),
  user_id INTEGER,
  customer_id INTEGER,
  contact_name TEXT NOT NULL,
  contact_channel TEXT NOT NULL,
  contact_value TEXT NOT NULL,
  sell_price INTEGER NOT NULL,
  cost_amount REAL DEFAULT 0,
  cost_currency TEXT DEFAULT 'VND',
  payment_status TEXT NOT NULL DEFAULT 'pending_payment'
    CHECK(payment_status IN ('pending_payment', 'paid', 'refunded', 'cancelled')),
  fulfillment_status TEXT NOT NULL DEFAULT 'awaiting_payment'
    CHECK(fulfillment_status IN (
      'awaiting_payment',
      'submitting_to_provider',
      'provider_sync_pending',
      'pending',
      'processing',
      'completed',
      'failed',
      'cancelled'
    )),
  download_url TEXT,
  p12_password TEXT,
  provider_error TEXT,
  paid_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  FOREIGN KEY (plan_id) REFERENCES plans(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (customer_id) REFERENCES customers(id)
);

CREATE INDEX IF NOT EXISTS idx_orders_udid ON orders(udid);
CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_payment_status ON orders(payment_status);
CREATE INDEX IF NOT EXISTS idx_orders_fulfillment_status ON orders(fulfillment_status);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC);

-- 5. Giao dịch thanh toán (chống xử lý trùng webhook)
CREATE TABLE IF NOT EXISTS payment_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_tx_id TEXT NOT NULL UNIQUE,
  order_code TEXT NOT NULL,
  amount INTEGER NOT NULL,
  gateway TEXT NOT NULL DEFAULT 'vietqr',
  raw_payload TEXT,
  verified INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 6. Nhật ký webhook nhà cung cấp
CREATE TABLE IF NOT EXISTS webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  order_code TEXT,
  payload TEXT,
  processed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 7. Đánh giá thật từ khách hàng
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_name TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
  content TEXT NOT NULL,
  order_code TEXT,
  is_approved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 8. Mục Tải file (quản lý link file qua Admin)
CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  category TEXT NOT NULL DEFAULT 'IPA / Tool',
  file_url TEXT NOT NULL,
  version TEXT DEFAULT '',
  file_size TEXT DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 9. Nạp nhanh (lưu mã nạp, số tiền, thời gian nạp để hỗ trợ & đối soát)
CREATE TABLE IF NOT EXISTS topups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  topup_code TEXT NOT NULL UNIQUE,
  user_id INTEGER,
  contact_name TEXT NOT NULL,
  contact_channel TEXT NOT NULL,
  contact_value TEXT NOT NULL,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'completed', 'cancelled')),
  note TEXT DEFAULT '',
  paid_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_topups_user_id ON topups(user_id);
CREATE INDEX IF NOT EXISTS idx_topups_status ON topups(status);
CREATE INDEX IF NOT EXISTS idx_topups_created_at ON topups(created_at DESC);

-- 10. Phiên lấy UDID tự động qua mobileconfig
CREATE TABLE IF NOT EXISTS udid_sessions (
  token TEXT PRIMARY KEY,
  udid TEXT DEFAULT '',
  device_product TEXT DEFAULT '',
  ios_version TEXT DEFAULT '',
  created_at INTEGER NOT NULL
);

-- 10. Cấu hình nội dung website
CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 11. Rate limit đơn giản theo IP + route
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 1,
  window_start INTEGER NOT NULL
);

INSERT OR IGNORE INTO site_settings (key, value) VALUES
  ('shop_name', 'vanhairr'),
  ('google_client_id', ''),
  ('music_url', ''),
  ('music_title', 'Nhạc nền vanhairr'),
  ('bank_bin', '970422'),
  ('bank_account', ''),
  ('bank_account_name', 'VANHAIRR'),
  ('hero_title', 'Chứng chỉ iOS & Tiện ích cài App cho iPhone'),
  ('hero_subtitle', 'Đăng ký chứng chỉ Apple theo UDID nhanh chóng, bảo hành rõ ràng, hỗ trợ ký và cài đặt IPA từng bước.'),
  ('contact_zalo', 'https://zalo.me/'),
  ('contact_telegram', 'https://t.me/'),
  ('support_hours', '08:00 - 23:00 hàng ngày'),
  ('warranty_policy', 'Bảo hành 1 đổi 1 theo thời hạn từng gói nếu chứng chỉ bị Apple thu hồi (revoke) trong thời gian bảo hành.'),
  ('refund_policy', 'Hoàn tiền 100% nếu hệ thống không thể cấp chứng chỉ cho thiết bị của bạn hoặc đơn bị huỷ từ nhà cung cấp trước khi hoàn tất.'),
  ('faqs_json', '[{"q":"iOS nào dùng được chứng chỉ vanhairr?","a":"Hỗ trợ hầu hết các phiên bản iOS/iPadOS/tvOS hiện hành mà không cần jailbreak máy."},{"q":"Có cần cung cấp mật khẩu Apple ID không?","a":"Không. vanhairr chỉ cần mã UDID thiết bị của bạn để đăng ký chứng chỉ, tuyệt đối không hỏi mật khẩu Apple ID."},{"q":"Chứng chỉ bị thu hồi (revoke) thì xử lý thế nào?","a":"Bạn có thể kiểm tra tình trạng chứng chỉ và gửi yêu cầu bảo hành trực tiếp trên trang Tra cứu đơn nếu gói còn trong thời hạn bảo hành."},{"q":"Bao lâu thì nhận được chứng chỉ sau khi thanh toán?","a":"Tùy gói chứng chỉ (thường từ tức thì đến vài chục phút hoặc 24-72h với gói chờ duyệt). Thời gian dự kiến được ghi rõ ở từng gói."}]');
