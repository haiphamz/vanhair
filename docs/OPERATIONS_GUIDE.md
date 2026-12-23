# Tài Liệu Hướng Dẫn Vận Hành Cho Chủ Shop

## 1. Đăng nhập trang quản trị
- Truy cập `admin.html` trên trình duyệt.
- Nhập mật khẩu quản trị (`ADMIN_PASSWORD`). Phiên đăng nhập có hiệu lực 12 giờ.

## 2. Quản lý sản phẩm & giá bán
1. Mở tab **Sản phẩm & Giá** -> bấm **Đồng bộ gói từ NCC** để lấy danh sách gói mới nhất và giá nhập từ `chungchi.store`.
2. Nhập **Giá bán (VNĐ)** cho từng gói, chọn thiết bị hỗ trợ (`iPhone`, `iPad`, `Apple TV`), tích **Mở bán** (và **Nổi bật** nếu muốn hiện ở trang chủ), rồi bấm **Lưu**.
3. Khách hàng chỉ thấy **Giá bán (VNĐ)**, tuyệt đối không thấy giá nhập.

## 3. Xử lý đơn hàng hàng ngày
- **Thanh toán tự động**: Khi khách chuyển khoản đúng nội dung `VHxxxxxx` và số tiền, hệ thống tự động xác nhận và gửi đơn sang `chungchi.store`.
- **Xác nhận thủ công**: Nếu khách chuyển khoản thiếu nội dung hoặc webhook chậm, vào tab **Đơn hàng**, đối chiếu sao kê ngân hàng rồi bấm **Xác nhận TT**.
- **Đơn ở trạng thái `provider_sync_pending`**: Xảy ra khi ví `chungchi.store` hết tiền hoặc mạng bị timeout. Hãy nạp thêm tiền vào ví `chungchi.store` (kiểm tra số dư ở tab **Tổng quan**), sau đó bấm **Đẩy NCC**.

## 4. Duyệt đánh giá khách hàng
- Chỉ khách hàng có đơn hàng đã **Hoàn tất** mới gửi được đánh giá.
- Vào tab **Đánh giá**, kiểm tra nội dung và tích chọn **Hiển thị** để đưa lên trang chủ.
