# Hướng Dẫn Cấu Hình API Nhà Cung Cấp & Thanh Toán

## 1. Cấu hình API `chungchi.store`

### Môi trường Sandbox (Kiểm thử)
1. Đăng nhập vào `https://chungchi.store/api/`.
2. Chuyển chế độ sang **Sandbox**, lấy `SANDBOX_BEARER` và `SANDBOX_TOKEN`.
3. Lưu 2 giá trị này bằng `wrangler secret put`.
4. Trong `wrangler.toml`, đặt `API_ENV = "sandbox"`.
5. Dùng các UDID test trong `apidocs.md`:
   - `00008140-000000000000001C`: Hoàn tất sau ~10 giây.
   - `00008140-000000000000002C`: Thất bại.
   - `00008140-000000000000003C`: Giữ `pending`.
   - `00008140-000000000000004C`: Huỷ.

### Môi trường Live (Bán thật)
1. Tạo Live API Key tại `https://chungchi.store/api/` (định dạng `ccs_live_...`).
2. Lưu vào Cloudflare Secret `API_KEY`.
3. Đổi `API_ENV = "live"` trong `wrangler.toml` và deploy lại Worker.

### Đăng ký Webhook nhận kết quả chứng chỉ tự động
1. Đăng nhập vào `admin.html` -> tab **Cấu hình & Webhook**.
2. Nhập URL: `https://<worker-cua-ban>.workers.dev/api/webhooks/provider`.
3. Bấm **Đăng ký / Cập nhật Webhook**.
4. Sao chép `secret` (`whsec_...`) hiển thị 1 lần và lưu ngay vào Cloudflare Secret:
   ```bash
   wrangler secret put PROVIDER_WEBHOOK_SECRET
   ```

## 2. Cấu hình Thanh Toán Tự Động (VietQR + SePay / Casso)

Worker cung cấp endpoint nhận webhook thanh toán:
`POST https://<worker-cua-ban>.workers.dev/api/webhooks/payment`

- **Xác thực**: Worker kiểm tra header `Authorization: Apikey <PAYMENT_WEBHOOK_SECRET>` (chuẩn SePay) hoặc `X-Payment-Signature` (HMAC-SHA256 của raw body).
- **Khớp đơn**: Hệ thống tự động tìm mã đơn `VHxxxxxx` trong nội dung chuyển khoản (`content` / `description`) và kiểm tra số tiền `transferAmount >= sell_price`.
- **Chống trùng lặp**: Mã giao dịch `provider_tx_id` được lưu với ràng buộc `UNIQUE` trong bảng `payment_transactions`. Nếu webhook gửi lặp lại, hệ thống trả `200 OK` và **không** tạo đơn trùng sang `chungchi.store`.
