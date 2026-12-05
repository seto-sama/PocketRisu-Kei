<p align="center">
  <img src="../../assets/pocketrisu-banner.svg" alt="PocketRisu Kei" width="900" />
</p>

<h1 align="center">PocketRisu Kei</h1>

<p align="center">
  Giao diện trò chuyện nhập vai AI tự lưu trữ dựa trên PocketRisu, được mở rộng với nhiều tính năng và cải tiến khả năng sử dụng
</p>

<p align="center">
  <a href="../../README.md">English</a> | <a href="../ko/README.md">한국어</a> | <a href="../de/README.md">Deutsch</a> | <a href="../cn/README.md">简体中文</a> | <a href="../es/README.md">Español</a> | <strong>Tiếng Việt</strong> | <a href="../zh-Hant/README.md">繁體中文</a>
</p>

> [!NOTE]
> README này được dịch bằng máy. Để có thông tin chính xác nhất, vui lòng xem phiên bản [tiếng Anh](../../README.md) hoặc [tiếng Hàn](../ko/README.md).

> [!CAUTION]
> **Dự án này là bản dựng nightly.** Các tính năng và cấu trúc dữ liệu có thể thay đổi mà không báo trước, và một số chức năng có thể không hoạt động đúng. Hãy luôn tạo bản sao lưu trước khi cập nhật.

PocketRisu Kei là một bản sửa đổi cá nhân dựa trên [PocketRisu](https://github.com/PocketRisu/PocketRisu) `v1.8.1` / `63832a13`. Dự án không hướng tới một bản phát hành ổn định và không cung cấp hỗ trợ chính thức.

Liên kết dự án: [Kho mã nguồn](https://github.com/seto-sama/PocketRisu-Kei) · [Bản phát hành](https://github.com/seto-sama/PocketRisu-Kei/releases) · [Vấn đề](https://github.com/seto-sama/PocketRisu-Kei/issues)

## Tính năng chính

- Hỗ trợ danh sách và bộ lọc `models.dev`, cũng như đăng ký mô hình plugin trong preset mô hình.
- Phân loại preset và module bằng thẻ; mỗi mục có thể có nhiều thẻ.
- Bật module theo persona và liên kết cài đặt prompt preset với HypaMemory.
- Phản hồi được tạo bằng preset mô hình thông thường tiếp tục được tạo trên máy chủ ngay cả khi ngắt kết nối.
- Tùy chọn phát hiện và dừng nội dung lặp lại trong phản hồi streaming.
- Chọn tin nhắn và tóm tắt thủ công trong HypaMemory; tìm kiếm và chỉnh sửa ký ức đã lưu.
- Cửa sổ tạo ảnh riêng hỗ trợ NAI V5, ComfyUI, tự động hoàn thành thẻ, preset phong cách và ảnh tham chiếu, cùng prompt và vị trí theo nhân vật.
- Nhập preset cho module minh họa và SD Studio, đăng ký ảnh tạo ra làm tài nguyên nhân vật, chuyển ảnh cảm xúc thành tài nguyên.
- Cửa sổ dịch nội dung nhập và quản lý bộ nhớ đệm dịch; loại trừ vùng `translate="no"` để tái sử dụng bộ nhớ đệm.
- Server Drive để lưu trữ, xem trước và tải tệp, đồng thời nhập nhân vật, module và preset giữa các thiết bị.
- Privacy Guard ẩn thư mục nhân vật và trò chuyện được chọn, inlay liên quan và thư mục riêng tư trên Server Drive.
- KeiBoard, clipboard nội bộ có lịch sử sao chép và hỗ trợ ghim mục.
- Trình chỉnh sửa popup CBS có tô sáng lồng nhau, tự động hoàn thành và tìm-thay thế; giao diện chỉnh sửa regex và bật/tắt được sắp xếp lại.
- Hiển thị nguồn prompt trong bản xem trước yêu cầu và kiểm tra lorebook đang hoạt động từ thanh bên.
- Cải tiến danh sách nhân vật và màn hình cài đặt; tùy chỉnh hiển thị, thứ tự mục trên thanh bên và thứ tự menu cài đặt.
- Dấu trang giữa nhân vật và cuộc trò chuyện, đổi vai trò tin nhắn và hỗ trợ hiển thị hướng dẫn ban đầu.
- Cải tiến chỉnh sửa một phần tin nhắn và xử lý cuộn, giữ vị trí tốt hơn khi đổi bản dịch hoặc chỉnh sửa phản hồi.
- CSS toàn cục, phông chữ tùy chỉnh lưu trên máy chủ và chỉnh sửa bảng màu.
- Cài đặt bật/tắt từng phím tắt và thao tác chạm nhiều ngón, lắc trên thiết bị di động.
- Hoàn tác một số thao tác xóa và chỉnh sửa cài đặt.
- Giao diện chọn khi lưu bị xung đột giữa nhiều thiết bị, snapshot, sao lưu tự động và khôi phục tài nguyên bị thiếu.
- Sắp xếp lại cấu trúc lưu trữ, xử lý máy chủ và mã UI dùng chung; loại bỏ mô hình cũ, playground và các tính năng không còn dùng.
- Với các tính năng khác, xem [PocketRisu](https://github.com/PocketRisu/PocketRisu).

## Tài liệu

- [Hướng dẫn cài đặt](./install.md)
- [Hướng dẫn di chuyển từ RisuAI](./migration.md)
- [Hướng dẫn truy cập từ xa](./remote.md)
- [Hướng dẫn cài đặt Termux trên Android](./termux.md)

## Tương thích với RisuAI

PocketRisu Kei duy trì khả năng tương thích với hệ sinh thái RisuAI. Có thể nhập hoặc xuất dữ liệu RisuAI hiện có, thẻ nhân vật, module, lorebook, preset và tệp sao lưu. Xem [hướng dẫn di chuyển](./migration.md) để biết chi tiết.

## Giấy phép

[GPL-3.0](../../LICENSE)
