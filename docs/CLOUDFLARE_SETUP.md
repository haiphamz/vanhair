# Hướng Dẫn Cấu Hình Cloudflare (Worker, D1 & Secrets)

## 1. Cài đặt Wrangler CLI & Đăng nhập

```bash
npm install -g wrangler
wrangler login
```

## 2. Tạo cơ sở dữ liệu Cloudflare D1

```bash
wrangler d1 create vanhairr-db
```

Sau khi chạy lệnh trên, sao chép `database_id` trong kết quả trả về và dán vào file `wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "vanhairr-db"
database_id = "<DAN_DATABASE_ID_CUA_BAN>"
```

Khởi tạo các bảng dữ liệu từ `schema.sql`:

```bash
# Chạy lên D1 production trên Cloudflare
wrangler d1 execute vanhairr-db --remote --file=./schema.sql
```

## 3. Cấu hình biến công khai trong `wrangler.toml`

Mở `wrangler.toml` và điền thông tin tài khoản nhận chuyển khoản VietQR (không chứa mật khẩu/key):

```toml
[vars]
API_ENV = "sandbox"        # Đổi thành "live" khi chạy thật
CORS_ORIGIN = "*"          # Nên đặt thành domain website thật, VD: "https://vanhairr.pages.dev"
BANK_BIN = "970422"        # Mã BIN ngân hàng (VD: 970422 = MBBank, 970436 = Vietcombank)
BANK_ACCOUNT = "0123456789"
BANK_ACCOUNT_NAME = "NGUYEN VAN A"
```

## 4. Thiết lập Cloudflare Secrets (Tuyệt đối không đưa vào Git)

Chạy từng lệnh sau để lưu bí mật vào Cloudflare Secrets:

```bash
# Mật khẩu đăng nhập trang admin.html
wrangler secret put ADMIN_PASSWORD

# Chuỗi ngẫu nhiên >= 32 ký tự để ký token đăng nhập admin
wrangler secret put ADMIN_JWT_SECRET

# API Key Live từ chungchi.store (ccs_live_...)
wrangler secret put API_KEY

# Token Sandbox (chỉ cần khi API_ENV = "sandbox")
wrangler secret put SANDBOX_BEARER
wrangler secret put SANDBOX_TOKEN

# Secret xác thực webhook từ chungchi.store (nhận được khi đăng ký webhook)
wrangler secret put PROVIDER_WEBHOOK_SECRET

# Secret xác thực webhook thanh toán (SePay / Casso / cổng thanh toán)
wrangler secret put PAYMENT_WEBHOOK_SECRET
```
