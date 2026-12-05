<p align="center">
  <a href="../en/termux.md">English</a> | <a href="../ko/termux.md">한국어</a> | <a href="../de/termux.md">Deutsch</a> | <a href="../cn/termux.md">简体中文</a> | <a href="../es/termux.md">Español</a> | <strong>Tiếng Việt</strong> | <a href="../zh-Hant/termux.md">繁體中文</a>
</p>

# Hướng dẫn cài đặt Termux

> 🌐 Hướng dẫn này được dịch bằng máy. Để có thông tin chính xác nhất, vui lòng tham khảo phiên bản [tiếng Anh](../en/termux.md) hoặc [tiếng Hàn](../ko/termux.md).

Hướng dẫn này giải thích cách build và chạy PocketKei trực tiếp trên điện thoại Android bằng Termux. Cách sử dụng được hướng đến là mở `http://localhost:6001` trong trình duyệt trên chính điện thoại.

- [1. Điều kiện tiên quyết](#1-điều-kiện-tiên-quyết) — Termux từ F-Droid và yêu cầu hệ thống
- [2. Cài đặt và xây dựng](#2-cài-đặt-và-xây-dựng) — tự động bằng một lệnh
- [3. Chạy và kết nối](#3-chạy-và-kết-nối) — dùng trình duyệt trên điện thoại
- [4. Duy trì hoạt động](#4-duy-trì-hoạt-động) — giữ máy chủ chạy khi tắt màn hình
- [5. Cập nhật](#5-cập-nhật) — lấy phiên bản mới nhất
- [6. Hạn chế](#6-hạn-chế) — các tính năng không hoạt động trong Termux


## Yêu cầu hệ thống

| Mục              | Tối thiểu       | Khuyến nghị                    |
| ---------------- | --------------- | ------------------------------ |
| **Android**      | 7.0 (API 24)    | 10 trở lên                     |
| **Kiến trúc CPU**| ARM64           | ARM64                          |
| **RAM**          | 2 GB            | 4 GB trở lên                   |
| **Dung lượng trống** | 2 GB        | 4 GB trở lên (gồm sản phẩm build) |

PocketKei build ứng dụng trực tiếp trên điện thoại, vì vậy thời gian build tùy thuộc vào hiệu năng của điện thoại.


---

## 1. Điều kiện tiên quyết

Hướng dẫn này sử dụng phiên bản Termux từ F-Droid hoặc GitHub Releases. Xem [hướng dẫn cài đặt chính thức của Termux](https://github.com/termux/termux-app#installation) để biết khác biệt giữa các nguồn cài đặt.

Tải Termux từ một trong hai nguồn sau:

- **F-Droid (khuyến nghị)**: https://f-droid.org/packages/com.termux/
- **GitHub Releases**: https://github.com/termux/termux-app/releases

---

## 2. Cài đặt và xây dựng

Mở ứng dụng Termux và chạy lệnh sau:

```bash
pkg install -y git && \
  git clone https://github.com/seto-sama/PocketRisu-Kei.git && \
  cd PocketRisu-Kei && \
  bash scripts/termux/build.sh
```

Lệnh này tự động thực hiện:

1. Cài đặt `git`
2. Tải mã nguồn PocketKei
3. Cài đặt các phụ thuộc build (`nodejs-lts`, `python`, `make`, `clang`, `pnpm`, v.v.)
4. `pnpm install` — cài phụ thuộc JavaScript và các mô-đun tăng tốc native tùy chọn
5. `pnpm build` — đóng gói frontend

Khi build hoàn tất, thông báo sau sẽ xuất hiện:

```
Build OK. Start the server with:
  node server/server.js

Then open this address in the phone's own browser:
  http://localhost:6001
```


---

## 3. Chạy và kết nối

Chạy máy chủ trong thư mục vừa build:

```bash
node server/server.js
```

Sau khi nhật ký khởi động máy chủ xuất hiện, mở địa chỉ sau trong trình duyệt trên điện thoại (Chrome, Firefox, v.v.):

```
http://localhost:6001
```

Lần đầu chạy, hãy mở liên kết dùng một lần `http://localhost:6001/#setup=…` được in trong nhật ký máy chủ để đặt mật khẩu.

Khi giao diện PocketKei xuất hiện, quá trình đã hoàn tất. Trình duyệt tự xem `localhost` là secure context, nên clipboard, `crypto.subtle` và các tính năng yêu cầu secure context khác đều dùng được.

Dừng máy chủ: nhấn `Ctrl + C` trong terminal.


---

## 4. Duy trì hoạt động

Để máy chủ tiếp tục chạy khi màn hình tắt hoặc khi chuyển sang ứng dụng khác, hãy bật khóa đánh thức:

```bash
termux-wake-lock
```

Khu vực thông báo của Termux sẽ hiển thị trạng thái khóa đánh thức; tiến trình máy chủ vẫn chạy khi màn hình điện thoại tắt.

Tắt khóa: `termux-wake-unlock`

> Android có thể buộc Termux dừng khi thiếu bộ nhớ. Để máy chủ chạy ổn định lâu dài, nên loại Termux khỏi cài đặt tối ưu hóa pin của điện thoại.


---

## 5. Cập nhật

Dừng máy chủ đang chạy bằng `Ctrl + C`, sau đó chạy:

```bash
cd ~/PocketRisu-Kei && \
  git pull --ff-only && \
  GYP_DEFINES="android_ndk_path=''" pnpm install --frozen-lockfile && \
  NODE_OPTIONS="--max-old-space-size=2048" pnpm build
```

Mỗi bước chỉ chạy khi bước trước thành công. Nếu `git pull` thất bại, lệnh sẽ dừng trước khi cài phụ thuộc hoặc build, tránh build lại mã nguồn cũ. Cần chạy rõ ràng `pnpm install`; lệnh này không tự chạy trong `pnpm build`. Hãy chạy mỗi lần cập nhật. `GYP_DEFINES` là cấu hình Termux mà script build sử dụng, cần thiết khi biên dịch mô-đun native như `msgpackr-extract`. Sau khi build xong, khởi động lại máy chủ bằng `node server/server.js`.

### Nếu `git pull` thất bại

Kiểm tra các thay đổi cục bộ:

```bash
cd ~/PocketRisu-Kei
git status
git diff
git diff --cached
```

Để giữ lại thay đổi chưa commit, hãy commit chúng hoặc chạy `git stash push` trước lệnh cập nhật ở trên. Nếu dùng stash, sau khi cập nhật hãy khôi phục bằng `git stash pop` và kiểm tra xung đột. Nếu gặp lỗi `Not possible to fast-forward`, trước tiên cần giải quyết trạng thái phân nhánh của branch cục bộ. Stash không thể giải quyết lịch sử commit đã phân nhánh.


---

## 6. Hạn chế

**Quick Tunnel hiện chưa được hỗ trợ trên Termux.**

Giao diện PocketKei tự phát hiện môi trường Termux, hiển thị cảnh báo trong mục này và ẩn nút khởi động.


---

← [Quay lại README](./README.md)
