# vanhairr — Website Kinh Doanh Chứng Chỉ iOS & Tiện Ích iPhone

Website bán chứng chỉ Apple iOS theo UDID, tích hợp API nhà cung cấp `chungchi.store`, thanh toán chuyển khoản VietQR tự động xác minh qua webhook, cơ sở dữ liệu Cloudflare D1 và trang quản trị riêng cho chủ shop.

## Cấu trúc thư mục

```text
├── index.html                  # Giao diện trang chủ, sản phẩm, đặt hàng & tra cứu, hỗ trợ
├── admin.html                  # Trang quản trị dành cho chủ shop
├── assets/
│   ├── css/styles.css          # Giao diện tông hồng pastel (#FFF7F9 / #F9C9D6 / #B83260)
│   └── js/
│       ├── app.js              # Logic trang bán hàng & tra cứu đơn
│       └── admin.js            # Logic trang quản trị
├── worker.js                   # Cloudflare Worker (Public API, Webhooks, Admin API)
├── schema.sql                  # Cấu trúc cơ sở dữ liệu Cloudflare D1 (SQLite)
├── wrangler.toml               # Cấu hình Cloudflare Worker & D1
├── apidocs.md                  # Tài liệu API nhà cung cấp chungchi.store
├── tests/
│   └── worker.test.js          # Bộ kiểm thử tự động (node:test)
└── docs/
    ├── CLOUDFLARE_SETUP.md     # Hướng dẫn cấu hình Cloudflare Worker, D1 & Secrets
    ├── API_AND_PAYMENT_SETUP.md# Hướng dẫn cấu hình API chungchi.store & Thanh toán
    ├── DEPLOYMENT.md           # Hướng dẫn triển khai GitHub & Cloudflare Pages + Kiểm thử Sandbox
    ├── BACKUP_AND_RESTORE.md   # Hướng dẫn sao lưu & khôi phục dữ liệu D1
    └── OPERATIONS_GUIDE.md     # Hướng dẫn vận hành hàng ngày cho chủ shop
```

## Chạy kiểm thử cục bộ

```bash
node --test tests/worker.test.js
```
