<p align="center">
  <a href="../en/remote.md">English</a> | <a href="../ko/remote.md">한국어</a> | <a href="../de/remote.md">Deutsch</a> | <a href="../cn/remote.md">简体中文</a> | <a href="../es/remote.md">Español</a> | <strong>Tiếng Việt</strong> | <a href="../zh-Hant/remote.md">繁體中文</a>
</p>

# Hướng dẫn truy cập từ xa

> 🌐 Hướng dẫn này được dịch bằng máy. Để có thông tin chính xác nhất, vui lòng tham khảo phiên bản [tiếng Anh](../en/remote.md) hoặc [tiếng Hàn](../ko/remote.md).

Có hai cách để truy cập PocketKei đang chạy trên PC từ thiết bị khác (điện thoại thông minh, máy tính bảng hoặc PC khác).

- [1. Quick Tunnel](#1-quick-tunnel) — Không cần ứng dụng bổ sung. URL thay đổi mỗi khi khởi động.
- [2. Tailscale](#2-tailscale) — Dựa trên mạng riêng (VPN). URL cố định.


## 1. Quick Tunnel

Tính năng tích hợp của PocketKei để cấp URL truy cập từ xa tạm thời.

1. Trên PC, trong PocketKei: Cài đặt > Remote Access > Open Remote Access
2. Quét mã QR hiển thị bằng camera điện thoại hoặc nhập URL trực tiếp vào trình duyệt trên thiết bị khác.

> URL thay đổi mỗi lần mở truy cập từ xa. Nếu cần URL cố định, hãy dùng [Tailscale](#2-tailscale).


---

## 2. Tailscale

Tạo mạng riêng (VPN) chỉ cho phép các thiết bị đăng nhập cùng tài khoản truy cập. URL vẫn giữ nguyên sau khi khởi động lại máy chủ.

### Bước 1: Cài đặt Tailscale

- PC: [tailscale.com](https://tailscale.com/)
- Điện thoại thông minh: tìm "Tailscale" trong App Store / Google Play

### Bước 2: Đăng nhập bằng cùng tài khoản

Đăng nhập ứng dụng Tailscale bằng cùng một tài khoản trên PC dùng làm máy chủ và mọi thiết bị cần truy cập.

### Bước 3: Bật chia sẻ HTTPS trên PC

Chạy một lần trong terminal trên PC đang chạy PocketKei:

```bash
tailscale serve --bg http://localhost:6001
```

### Bước 4: Truy cập từ thiết bị khác

Mở địa chỉ theo định dạng sau trong trình duyệt:

```
https://tênPCcủatôi.tailabc.ts.net
```

Có thể xem địa chỉ chính xác theo tên PC trong danh sách thiết bị của ứng dụng Tailscale. Thêm địa chỉ vào dấu trang trình duyệt để lần sau chỉ cần khởi động máy chủ trên PC.


---

← [Quay lại README](./README.md)
