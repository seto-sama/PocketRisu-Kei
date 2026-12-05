<p align="center">
  <a href="../en/install.md">English</a> | <a href="../ko/install.md">한국어</a> | <a href="../de/install.md">Deutsch</a> | <a href="../cn/install.md">简体中文</a> | <a href="../es/install.md">Español</a> | <strong>Tiếng Việt</strong> | <a href="../zh-Hant/install.md">繁體中文</a>
</p>

# Hướng dẫn cài đặt

> 🌐 Hướng dẫn này được dịch bằng máy. Để có thông tin chính xác nhất, vui lòng tham khảo phiên bản [tiếng Anh](../en/install.md) hoặc [tiếng Hàn](../ko/install.md).

Có hai cách để cài đặt PocketKei.

- [1. Docker](#1-docker) — môi trường container.
- [2. Git Clone](#2-git-clone) — tải mã nguồn và tự build.


## Yêu cầu hệ thống

| Mục          | Tối thiểu                | Khuyến nghị                              |
| ------------ | ------------------------ | ---------------------------------------- |
| **CPU**      | 1 nhân                   | 2 nhân trở lên                           |
| **RAM**      | 1 GB (chỉ chạy)          | 4 GB trở lên (bao gồm build)              |
| **Đĩa**      | 1 GB                     | 2 GB trở lên                             |
| **Node.js**  | 24.22.1+ (24.x) / 26.12.1+ (26.x) | (không cần cho Docker)          |

Docker không cần bước build và có thể chạy với 1 GB RAM. Build trực tiếp (Git Clone) tiêu tốn nhiều bộ nhớ, vì vậy khuyến nghị 4 GB trở lên.


---

## 1. Docker

Chạy trên hệ thống đã cài Docker hoặc Docker Desktop.

### Cài đặt Docker

- **Windows / macOS**: Tải và cài đặt [Docker Desktop](https://www.docker.com/products/docker-desktop/).
- **Linux**:
  ```bash
  curl -fsSL https://get.docker.com | sh
  ```

### Chạy

```bash
curl -L https://raw.githubusercontent.com/seto-sama/PocketRisu-Kei/main/docker-compose.yml -o docker-compose.yml
docker compose up -d
```

Mở `http://localhost:6001` trong trình duyệt.

Lần đầu chạy, máy chủ chưa có mật khẩu. Hãy mở liên kết dùng một lần `http://localhost:6001/#setup=…` được in trong `docker compose logs` rồi đặt mật khẩu.

### Cập nhật

```bash
docker compose pull && docker compose up -d
```

### Vị trí dữ liệu

Mọi dữ liệu như cuộc trò chuyện và nhân vật được lưu trong Docker volume `pocketrisu-kei_save`. Dữ liệu vẫn được giữ sau khi cập nhật.


---

## 2. Git Clone

Tải mã nguồn và tự build.

Cần Node.js 24.x (24.22.1 trở lên) hoặc 26.x (26.12.1 trở lên):

```bash
node --version
# v24.22.1 trở lên (24.x) hoặc v26.12.1 trở lên (26.x)
```

Nếu chưa có Node.js, hãy cài đặt từ [trang web chính thức của Node.js](https://nodejs.org/).

```bash
git clone https://github.com/seto-sama/PocketRisu-Kei.git
cd PocketRisu-Kei
pnpm install
pnpm build
pnpm runserver
```

Mở `http://localhost:6001` trong trình duyệt.

Lần đầu chạy, máy chủ chưa có mật khẩu. Hãy mở liên kết dùng một lần `http://localhost:6001/#setup=…` được in trong nhật ký máy chủ rồi đặt mật khẩu.

### Cập nhật

```bash
git pull
pnpm install
pnpm build
# Khởi động lại máy chủ
pnpm runserver
```

### Nhật ký gỡ lỗi

Chạy `pnpm debug` thay cho `pnpm runserver` để bật chẩn đoán máy chủ, nhật ký debug trình duyệt và chẩn đoán chi tiết việc lưu cuộc trò chuyện. Sau khi khởi động lại máy chủ, hãy tải lại trình duyệt. Trong công cụ dành cho nhà phát triển của trình duyệt, đặt mức Console thành **Verbose** để xem nhật ký. Thông điệp debug không được lưu trong cơ sở dữ liệu nhật ký hệ thống.

Chạy chế độ phát triển bằng `pnpm dev`; để xem cả nhật ký debug, chạy `pnpm debug dev`. Chế độ phát triển tự nó không bật nhật ký debug.

Các lệnh debug bật cấu hình Node `NODE_DEBUG=pocketrisu`. Có thể bật nhật ký cho ứng dụng đã build mà không cần build lại bằng lệnh `NODE_DEBUG=pocketrisu pnpm runserver`.

Bảng điều khiển dành cho nhà phát triển được bật riêng. Chạy lệnh sau trong console của trình duyệt:

```js
localStorage.setItem('risu-dev-panel', '1')
location.reload()
```

### Phông chữ cục bộ

Kho mã nguồn không kèm tệp phông chữ. Để thêm phông chữ mà bạn có quyền sử dụng:

1. Đặt tệp `.woff2`, `.woff`, `.ttf` hoặc `.otf` vào `public/assets/fonts/`.
2. Chạy lại `pnpm build`.
3. Trong cài đặt phông chữ, chọn **Custom**, rồi chọn family được phát hiện trong danh sách gợi ý. Với phông chữ Weight variable, thêm số weight ở cuối tên, ví dụ `SUIT Variable 700`.

Phông chữ Weight variable dùng tên family gốc và dải weight trong tệp, nên cũng có thể dùng giá trị trung gian như `SUIT Variable 475`. Với phông chữ Static, chọn tên family gốc kèm hậu tố như `Regular` hoặc `Thin`. Git bỏ qua các tệp phông chữ trong `public/assets/fonts/`, nên chúng chỉ có trong môi trường build đó.


---

← [Quay lại README](./README.md)
