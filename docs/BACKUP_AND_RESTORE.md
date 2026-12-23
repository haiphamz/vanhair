# Hướng Dẫn Sao Lưu & Khôi Phục Dữ Liệu (Cloudflare D1)

## 1. Sao lưu dữ liệu (Backup)

Xuất toàn bộ dữ liệu và cấu trúc bảng từ D1 về máy tính:

```bash
wrangler d1 export vanhairr-db --remote --output=backup-vanhairr-$(date +%Y%m%d).sql
```

Trên Windows PowerShell:
```powershell
$date = Get-Date -Format "yyyyMMdd-HHmm"
wrangler d1 export vanhairr-db --remote --output="backup-vanhairr-$date.sql"
```

Nên thực hiện sao lưu định kỳ hàng tuần hoặc trước khi thay đổi cấu trúc bảng. Không commit file backup chứa thông tin khách hàng lên GitHub công khai.

## 2. Khôi phục dữ liệu (Restore)

Để khôi phục từ file backup `.sql`:

```bash
wrangler d1 execute vanhairr-db --remote --file=./backup-vanhairr-20261224.sql
```

> **Lưu ý**: Nếu khôi phục lên một database mới hoàn toàn, hãy tạo database mới bằng `wrangler d1 create`, cập nhật `database_id` trong `wrangler.toml`, sau đó chạy lệnh `wrangler d1 execute` với file backup.
