<p align="center">
  <img src="docs/mcp-lens.png" alt="MCP Lens" width="112" height="112">
</p>

# MCP Lens

[English](README.md) · **Tiếng Việt**

**MCP Lens giống như Wireshark hoặc Charles dành cho MCP.** Bạn có thể bắt traffic qua stdio hoặc HTTP, xem request và response JSON, rồi gọi lại để so sánh kết quả.

Lens chạy trên máy cá nhân và mở bằng trình duyệt. Bạn có thể kết nối trực tiếp tới server, đặt Lens giữa client và server có sẵn, hoặc theo dõi cách agent chọn và gọi tool từ một câu hỏi.

## Chạy thử trong hai terminal

Cần Git hỗ trợ SHA-256 và Node.js kèm npm. Thay `<URL_REPO>` bằng URL tại **Code** trên GitHub. Bản đã kiểm thử trên macOS dùng **Node.js 22.23.1**. Nếu dùng nvm, chạy `nvm install` trong thư mục repo để lấy phiên bản ghi ở `.nvmrc`.

```sh
git clone "<URL_REPO>" mcp-lens
cd mcp-lens
npm ci
npm start
```

Mở [Live traffic](http://127.0.0.1:4318). Trong terminal thứ hai, mở cùng thư mục `mcp-lens` và chạy lệnh sau.

```sh
npm run demo
```

Chọn một dòng `search_documents` để xem **Request** và **Response**. Tìm `Atlantis` để thử đọc một lỗi có chủ đích. Demo dùng server mẫu trong repo, không cần API key hay thay đổi cấu hình Codex.

![Live traffic hiển thị các lời gọi của demo-server và phản hồi search_documents](docs/live-traffic.png)

## Chọn cách dùng

| Mục tiêu | Bắt đầu từ |
| --- | --- |
| Gọi một tool thủ công | **Direct client → Add server**. Kết nối, chọn tool, nhập JSON và bấm **Run tool**. |
| Xem traffic thật từ Codex hoặc client khác | **Connection guide**. Đặt Lens giữa client và server theo [hướng dẫn proxy](docs/SETUP.md#proxy). |
| Xem model chọn tool và đọc kết quả | **Settings → LLM providers**, sau đó **Agent Playground**. Quản lý quyền ở **Direct client → Manage server → Permissions**. |
| Điều tra một phiên cũ | **History** để lọc, tìm và xuất phiên. **Replay & compare** để chạy lại và so sánh JSON. |
| Tối ưu và kiểm thử | **Tool explorer**, **Analytics**, **Protocol validator**, **Evaluations** và **Benchmarks**. |

## Dữ liệu và chi phí

Lens lắng nghe trên `127.0.0.1`. Trên macOS, thông tin đăng nhập được lưu qua Keychain. History dùng SQLite cục bộ **không mã hoá payload**. Dùng `npm start -- --ephemeral` cho phiên tạm. Kiểm tra dữ liệu nghiệp vụ trong file export trước khi chia sẻ.

Khi dùng LLM, nội dung chat, mô tả tool và kết quả liên quan có thể được gửi tới provider đã chọn và phát sinh phí. Replay và benchmark có thể gọi server thật. Nên thử trên môi trường phát triển với quyền tối thiểu.

## Tài liệu

- [Cài đặt, demo, kết nối Codex và xử lý lỗi](docs/SETUP.md)
- [Hướng dẫn theo tính năng](docs/GUIDE.md)
- [Phát triển, kiểm thử và gửi pull request](CONTRIBUTING.md)
- [Phạm vi đã kiểm thử](VERIFICATION.md) và [mục tiêu thiết kế ban đầu](ROADMAP.md)

## Giấy phép và bảo mật

[Apache-2.0](LICENSE) · [Các thành phần bên thứ ba](NOTICE) · [Báo cáo vấn đề bảo mật](SECURITY.md)
