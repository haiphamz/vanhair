# Tài liệu cấu hình API v1

## 1. Quy ước bắt buộc

### API root

```text
BASE_URL=https://chungchi.store
```

Các endpoint dùng:

```text
Live:    https://chungchi.store/api/v1
Sandbox: https://chungchi.store/api/sandbox/v1
```

### HTTP và JSON

- Chỉ dùng HTTPS.
- Gửi `Accept: application/json`.
- Với request có body, gửi `Content-Type: application/json`.
- Body phải là một JSON object. Field lạ sẽ bị từ chối với `422`.
- Thời gian trong response dùng UTC ISO 8601, ví dụ `2026-01-15T08:30:00Z`.
- Có thể gửi `X-Request-Id` dài 8–80 ký tự (`A-Z`, `a-z`, số, `.`, `_`, `-`) để đối soát. Server trả lại giá trị này trong response header.

### Ngôn ngữ và tiền tệ

Gửi một trong các header sau:

```http
Accept-Language: vi
```

hoặc:

```http
Accept-Language: en
```

Mặc định là `vi`. Với `vi`, số tiền trả về bằng `VND`; với `en`, số tiền trả về bằng `USD` theo tỷ giá cấu hình của domain. Không tự suy ra tiền tệ từ tên gói.

## 2. Xác thực

### Live

Tất cả endpoint live cần:

```http
Authorization: Bearer <LIVE_API_KEY>
```

API key live được tạo sau khi user đăng nhập tại trang `/api/` của chính domain. Key chỉ hiển thị đầy đủ khi tạo; lưu trong secret manager hoặc biến môi trường, không commit vào Git, không ghi vào log. Khi revoke key, key cũ mất hiệu lực ngay.

Định dạng key live là `ccs_live_<12 ký tự>.<secret>`. Client không cần tự tạo hoặc tự kiểm tra secret; chỉ truyền nguyên chuỗi key nhận được.

### Sandbox

Sandbox dùng hai thông tin tách biệt:

```http
Authorization: Bearer <SANDBOX_BEARER>
X-Sandbox-Token: <SANDBOX_TOKEN>
```

`SANDBOX_BEARER` và `SANDBOX_TOKEN` phải lấy từ giao diện tài liệu API của domain hiện tại; không ghi giá trị thật vào tài liệu, mã nguồn hoặc log. Session sandbox có thời hạn ngắn (mặc định 24 giờ), sau đó cần tạo session mới.

## 3. Quy ước response

Thành công:

```json
{
  "data": {}
}
```

Lỗi:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Mô tả lỗi",
    "details": {}
  }
}
```

`details` có thể không xuất hiện. Luôn xử lý cả HTTP status và `error.code`, không chỉ kiểm tra chuỗi `message`.

Các status thường gặp:

| HTTP | Ý nghĩa |
| --- | --- |
| `200` | Thành công |
| `201` | Tạo đơn thành công |
| `202` | Đã tiếp nhận xử lý bất đồng bộ |
| `401` | Thiếu, sai hoặc hết hạn credential |
| `402` | Số dư không đủ |
| `403` | Không có quyền hoặc sandbox chưa được cấp quyền |
| `404` | Không tìm thấy tài nguyên |
| `405` | Sai HTTP method |
| `422` | Dữ liệu không hợp lệ hoặc nghiệp vụ không thể thực hiện |
| `429` | Vượt giới hạn request; chờ số giây trong `Retry-After` |
| `500` | Lỗi xử lý phía server |

Live API giới hạn mặc định 60 request/phút cho mỗi API key. Khi nhận `429`, không retry liên tục; tôn trọng `Retry-After`.

## 4. Endpoint live và sandbox

Sandbox dùng cùng route và schema với live, chỉ thay prefix `/api/v1` bằng `/api/sandbox/v1` và thêm `X-Sandbox-Token`. Các ví dụ dưới đây dùng:

```text
API_ROOT=https://chungchi.store/api/v1
```

### 4.1. Danh sách gói

```http
GET ${API_ROOT}/plans
```

Quyền live: `plans:read`.

Response mẫu:

```json
{
  "data": {
    "plans": [
      {
        "id": 101,
        "title": "Tên gói",
        "amount": 12.5,
        "currency": "USD",
        "receive_time": "Mô tả thời gian nhận",
        "validity": "Mô tả thời hạn",
        "warranty": "Mô tả bảo hành"
      }
    ]
  }
}
```

`id` là giá trị cần dùng khi tạo đơn. Giá và nội dung gói phụ thuộc domain và tài khoản.

### 4.2. Kiểm tra số dư

```http
GET ${API_ROOT}/balance
```

Quyền live: `balance:read`.

Response:

```json
{
  "data": {
    "wallet": 100.0,
    "currency": "USD",
    "updated_at": "2026-01-15T08:30:00Z"
  }
}
```

### 4.3. Lịch sử giao dịch

```http
GET ${API_ROOT}/transactions
```

Quyền live: `transactions:read`.

Response:

```json
{
  "data": {
    "transactions": [
      {
        "id": 125,
        "amount": 10.0,
        "wallet": 90.0,
        "currency": "USD",
        "description": "Mô tả giao dịch",
        "transactionDate": "2026-01-15T08:30:00Z",
        "type": "OUT"
      }
    ]
  }
}
```

`type` là `IN` hoặc `OUT`. Danh sách được trả theo giao dịch mới nhất trước.

### 4.4. Tạo đơn

```http
POST ${API_ROOT}/orders
Content-Type: application/json
```

Quyền live: `orders:write`.

Body:

```json
{
  "plan_id": 101,
  "udid": "00008140-000000000000001C",
  "device": "iphone",
  "p12_password": "<MAT_KHAU_P12>"
}
```

Quy tắc:

- `plan_id` là số nguyên dương lấy từ `/plans`.
- `udid` phải là UDID hợp lệ; hệ thống chuẩn hóa thành chữ in hoa.
- `device` nhận `iphone`, `ipad` hoặc `appletv`. Khi bỏ trường này, API dùng `appletv` cho gói Apple TV và `iphone` cho gói iPhone/iPad. Gửi UDID của thiết bị cần cấp chứng chỉ. Cặp gói và thiết bị gửi rõ nhưng không khớp trả `422 VALIDATION_ERROR` trước khi trừ ví.
- `p12_password` là tùy chọn. Nếu bỏ qua, server dùng giá trị mặc định của hệ thống.
- Nếu gửi `p12_password`, tối đa 12 ký tự ASCII; không dùng khoảng trắng, chữ có dấu hoặc emoji.
- Không gửi thêm field ngoài bốn field trên.
- Đơn được trừ vào wallet. Số dư không đủ trả `402 INSUFFICIENT_BALANCE`.

Response thành công là `201`:

```json
{
  "data": {
    "order": {
      "order_code": "A1B2C3",
      "plan_id": 101,
      "title": "Tên gói",
      "amount": 10.0,
      "currency": "USD",
      "udid": "00008140-000000000000001C",
      "device": "iphone",
      "p12_password": "<MAT_KHAU_P12>",
      "status": "pending",
      "created_at": "2026-01-15T08:30:00Z"
    }
  }
}
```

`p12_password` là dữ liệu nhạy cảm của đơn. Không ghi response này vào log công khai.

### 4.5. Xem một đơn

```http
GET ${API_ROOT}/orders/{order_code}
```

Quyền live: `orders:read`.

`order_code` phải là mã 6 ký tự chữ in hoa hoặc số, thuộc tài khoản hiện tại.

Các trạng thái có thể gặp: `pending`, `processing`, `completed`, `failed`, `cancelled`. Khi `completed`, response có thể có `download_url`; khi chưa hoàn tất, trường này là `null` hoặc chưa có.

### 4.6. Xem các đơn theo UDID

```http
GET ${API_ROOT}/devices/{udid}/orders?limit=20&cursor=0
```

Quyền live: `orders:read`.

- `limit` tùy chọn, từ `1` đến `50`, mặc định `20`.
- `cursor` tùy chọn, là số nguyên; dùng `next_cursor` của response trước.
- Khi không còn dữ liệu, `next_cursor` là `null`.
- URL-encode `udid` nếu client/router yêu cầu.

Response:

```json
{
  "data": {
    "orders": [],
    "next_cursor": null
  }
}
```

### 4.7. Kiểm tra chứng chỉ

Route khuyến nghị:

```http
POST ${API_ROOT}/checkcert
Content-Type: application/json
```

Quyền live: `orders:read`.

Body:

```json
{
  "order_code": "A1B2C3"
}
```

Các alias hiện được hỗ trợ (`certificate`, `certificates`, `check-certificate`, `certificate/check`, `certificates/check`), nhưng client mới nên dùng `/checkcert`.

Endpoint chỉ kiểm tra đơn thuộc tài khoản hiện tại và đã có file chứng chỉ. Nếu chưa có file, trả `404` hoặc `CERTIFICATE_CHECK_FAILED`.

Response thành công có dạng:

```json
{
  "data": {
    "order_code": "A1B2C3",
    "certificate": {
      "valid": true,
      "message": "Chứng chỉ hợp lệ và sẵn sàng sử dụng.",
      "subject": "Apple Development: <SUBJECT>",
      "status": "valid",
      "expired": false,
      "revoked": false,
      "ocsp_status": "good",
      "matches_provision": true,
      "not_before": "<TIME>",
      "not_after": "<TIME>",
      "profile_name": "<PROFILE_NAME>",
      "profile_uuid": "<UUID>",
      "profile_type": "Development",
      "application_identifier": "<TEAM_ID>.<BUNDLE_ID>",
      "certificate_type": "Development"
    }
  }
}
```

### 4.8. Yêu cầu bảo hành

```http
POST ${API_ROOT}/warranty
Content-Type: application/json
```

Quyền live: `orders:write`.

Body:

```json
{
  "order_code": "A1B2C3"
}
```

Yêu cầu chỉ được tiếp nhận khi đơn thuộc tài khoản, file chứng chỉ còn tồn tại, còn trong phạm vi bảo hành và chứng chỉ đã bị revoke. Yêu cầu trùng hoặc ngoài phạm vi trả `422`. Khi được tiếp nhận, server trả `202`:

```json
{
  "data": {
    "order": {
      "order_code": "A1B2C3",
      "plan_id": 12,
      "title": "Tên gói",
      "amount": 100000,
      "currency": "VND",
      "udid": "...",
      "device": "iphone",
      "p12_password": "...",
      "status": "processing",
      "created_at": "2026-10-26T10:00:00Z",
      "completed_at": null,
      "download_url": null
    }
  }
}
```

Việc bảo hành được xử lý bất đồng bộ. Nên dùng webhook để nhận thông báo khi hoàn tất; nếu không dùng webhook, có thể polling `GET ${API_ROOT}/orders/{order_code}` để kiểm tra trạng thái đơn.

### 4.9. Tạo hoặc thay webhook

```http
POST ${API_ROOT}/webhook
Content-Type: application/json
```

Quyền live: `webhooks:write`.

Body:

```json
{
  "action": "set",
  "url": "https://<public-domain>/webhooks/certificate"
}
```

URL phải là HTTPS công khai, không dùng `localhost`, domain nội bộ, IP private hoặc URL có user/password.

Response:

```json
{
  "data": {
    "url": "https://<public-domain>/webhooks/certificate",
    "secret": "whsec_<CHI_HIEN_THI_MOT_LAN>",
    "events": [
      "certificate.ready",
      "order.failed",
      "order.cancelled"
    ]
  }
}
```

Secret chỉ hiển thị trong response tạo/thay webhook. Lưu secret trong secret manager; nếu mất secret, gọi lại với `action: set` để tạo secret mới. Không ghi secret vào Git hoặc log.

### 4.10. Vô hiệu hóa webhook

```http
POST ${API_ROOT}/webhook
Content-Type: application/json
```

Quyền live: `webhooks:write`.

Body:

```json
{
  "action": "delete"
}
```

```json
{
  "data": {
    "deleted": true
  }
}
```

Các client cũ vẫn có thể dùng `PUT` để tạo/thay và `DELETE` để vô hiệu hóa webhook.

## 5. Nhận và xác minh webhook

Server gửi `POST` đến URL đã đăng ký khi có event:

```http
Content-Type: application/json
X-Webhook-Id: <EVENT_ID>
X-Webhook-Timestamp: 2026-01-15T08:30:00Z
X-Webhook-Signature: v1=<HMAC_SHA256_HEX>
```

Payload:

```json
{
  "event_id": "<EVENT_ID>",
  "event": "certificate.ready",
  "occurred_at": "2026-01-15T08:30:00Z",
  "data": {
    "order_code": "A1B2C3",
    "plan_id": 101,
    "title": "Tên gói",
    "amount": 10.0,
    "currency": "USD",
    "udid": "00008140-000000000000001C",
    "device": "iphone",
    "p12_password": "<MAT_KHAU_P12>",
    "status": "completed",
    "created_at": "2026-01-15T08:20:00Z",
    "completed_at": "2026-01-15T08:30:00Z",
    "download_url": "https://chungchi.store/search/cert/<FILE_NAME>.zip"
  }
}
```

Chuỗi cần ký chính xác là:

```text
<X-Webhook-Timestamp>.<raw-request-body>
```

Tạo HMAC-SHA256 bằng webhook secret, mã hóa hex thường, rồi so sánh:

```text
expected = "v1=" + HMAC_SHA256(secret, timestamp + "." + raw_body)
```

Phải đọc **raw body trước khi parse JSON**. So sánh chữ ký bằng hàm constant-time (`hash_equals`, `timingSafeEqual`, `hmac.compare_digest`...). Chỉ trả HTTP `2xx` sau khi xác minh thành công. Server chờ tối đa khoảng 30 giây và mỗi event được gửi một lần, không tự retry.

## 6. Cấu hình Sandbox

1. Mở `/api/` trên domain cần test.
2. Chuyển môi trường sang `Sandbox`.
3. Lấy `SANDBOX_BEARER` và tạo/khôi phục `SANDBOX_TOKEN` từ giao diện.
4. Gọi cùng route như live nhưng đổi `API_ROOT`:

```text
API_ROOT=https://chungchi.store/api/sandbox/v1
```

Ví dụ:

```bash
curl --fail-with-body "https://chungchi.store/api/sandbox/v1/plans" \
  -H "Accept: application/json" \
  -H "Accept-Language: vi" \
  -H "Authorization: Bearer ${SANDBOX_BEARER}" \
  -H "X-Sandbox-Token: ${SANDBOX_TOKEN}"
```

Sandbox có số dư mô phỏng, tối đa 10 đơn trong một session và không trừ tiền live. Session sandbox có thời hạn; không dùng token sandbox trong production.

Fixture UDID để kiểm tra trạng thái:

| UDID | Kịch bản |
| --- | --- |
| `00008140-000000000000001C` | Hoàn tất sau một khoảng trễ mô phỏng |
| `00008140-000000000000002C` | Thất bại |
| `00008140-000000000000003C` | Giữ `pending` |
| `00008140-000000000000004C` | Hủy |

Với fixture hoàn tất/thất bại/hủy, sandbox mô phỏng chuyển trạng thái sau khoảng 10 giây. Đây là dữ liệu test, không phải dữ liệu live.

## 7. Mẫu cấu hình cho ứng dụng hoặc AI agent

Chỉ lưu placeholder trong file cấu hình mẫu:

```dotenv
BASE_URL=https://chungchi.store
API_ENV=live
LIVE_API_KEY=<LAY_TU_TRANG_API>
SANDBOX_BEARER=<LAY_TU_TRANG_API>
SANDBOX_TOKEN=<TAO_TU_TRANG_API>
ACCEPT_LANGUAGE=vi
```

Logic chọn root:

```text
if API_ENV == "sandbox":
    API_ROOT = BASE_URL + "/api/sandbox/v1"
    headers["Authorization"] = "Bearer " + SANDBOX_BEARER
    headers["X-Sandbox-Token"] = SANDBOX_TOKEN
else:
    API_ROOT = BASE_URL + "/api/v1"
    headers["Authorization"] = "Bearer " + LIVE_API_KEY
```

AI agent nên:

- đọc `BASE_URL` từ cấu hình môi trường hiện tại;
- giữ `LIVE_API_KEY`, `SANDBOX_BEARER`, `SANDBOX_TOKEN`, webhook secret ngoài prompt, source code và log;
- dùng `/plans` để lấy `plan_id` thay vì đoán ID;
- kiểm tra `data`/`error`, HTTP status và `X-Request-Id`;
- retry có backoff cho lỗi tạm thời, nhưng không retry `401`, `403`, `404`, `422`;
- không in hoặc gửi lại `p12_password`, API key, sandbox token hay webhook secret trong báo cáo.

