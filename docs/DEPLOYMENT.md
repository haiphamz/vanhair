# Hướng Dẫn Triển Khai Website & Kiểm Thử

## 1. Triển khai Backend (Cloudflare Worker)

```bash
wrangler deploy
```

Kiểm tra Worker hoạt động:
```bash
curl https://vanhairr.haigoodboy23082006.workers.dev/api/health
```

## 2. Triển khai Frontend (Cloudflare Pages hoặc GitHub Pages)

### Cách A: Cloudflare Pages (Khuyên dùng)
1. Đưa mã nguồn lên GitHub repository `https://github.com/haiphamz/vanhair`.
2. Đảm bảo file `.gitignore` đã loại trừ `.env`, `.dev.vars`, `.wrangler/`.
3. Vào Cloudflare Dashboard -> **Workers & Pages** -> **Create** -> **Pages** -> **Connect to Git**.
4. Chọn repository `haiphamz/vanhair`, để Build command trống và Build output directory là `/`.
5. Trong `assets/js/app.js` và `assets/js/admin.js`, kiểm tra `VANHAIRR_API_BASE` trỏ đúng tới URL Worker của bạn.

### Cách B: GitHub Pages
1. Vào **Settings -> Pages** trên GitHub repository.
2. Chọn nhánh `main`, thư mục `/ (root)` và lưu lại.

## 3. Quy trình kiểm thử trước khi mở bán Live

1. **Chạy unit test tự động**:
   ```bash
   node --test tests/worker.test.js
   ```
2. **Kiểm thử Sandbox End-to-End**:
   - Đặt `API_ENV = "sandbox"`.
   - Vào `admin.html` -> tab **Sản phẩm & Giá** -> bấm **Đồng bộ gói từ NCC**, đặt giá bán VNĐ và tích **Mở bán**.
   - Vào `index.html` -> chọn gói -> nhập UDID test `00008140-000000000000001C` -> tạo đơn.
   - Vào `admin.html` -> tab **Đơn hàng** -> bấm **Xác nhận TT** (hoặc gửi webhook thanh toán giả lập).
   - Chờ ~10 giây -> bấm **Cập nhật** hoặc tra cứu trên `index.html` để xác nhận đơn chuyển sang `completed` và có link tải.
3. **Chuyển sang Live**:
   - Đổi `API_ENV = "live"` trong `wrangler.toml`, chạy `wrangler deploy`.
   - Kiểm tra số dư ví Live trên `admin.html`.
