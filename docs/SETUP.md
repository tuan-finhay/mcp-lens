# Cài đặt MCP Lens

[README](../README.md) · [Sử dụng từng tính năng](GUIDE.md) · [Phát triển](../CONTRIBUTING.md)

## 1. Cài từ GitHub

Repo dùng Git SHA-256. Dùng Git hỗ trợ SHA-256 (đã thử với Git 2.48.1), Node.js và npm. Nên clone trực tiếp để Git nhận đúng định dạng repo. Sao chép URL HTTPS hoặc SSH trong mục **Code** trên GitHub và thay `<URL_REPO>` bên dưới. Bản đã thử trên macOS dùng Node 22.23.1. Dự án cần `node:sqlite`, hãy dùng bản trong `.nvmrc` để đồng nhất với CI.

```sh
git clone "<URL_REPO>" mcp-lens
cd mcp-lens
```

Nếu dùng nvm, chạy `nvm install` và `nvm use` tại đây.

```sh
node --version
npm --version
npm ci
npm start
```

Lần cài đầu cần truy cập npm registry. Giao diện và font được phục vụ từ máy local. Không cần cài database, tạo file `.env` hay chạy build riêng. Giữ terminal đang chạy và mở [http://127.0.0.1:4318](http://127.0.0.1:4318). Dừng bằng Ctrl+C.

**Windows hoặc Linux** chưa được kiểm thử đầy đủ. Cơ chế lưu thông tin đăng nhập hiện phụ thuộc macOS Keychain. Để thử mà không đọc hoặc ghi Keychain và History trên đĩa, dùng `npm start -- --ephemeral` thay cho `npm start`.

## 2. Xác nhận Lens hoạt động

Trong terminal thứ hai, mở thư mục repo và chạy `npm run demo`. Trên một phiên trống, **Live traffic** nhận 11 bản ghi từ `demo-server`, gồm 8 lượt gọi tool. Một lượt `get_weather` cố tình trả lỗi với thành phố `Atlantis`. Chọn dòng đó, xem **Response** và tìm `isError`.

Nếu cổng mặc định đang bận, chạy hai lệnh sau ở hai terminal riêng và mở [http://127.0.0.1:4328](http://127.0.0.1:4328).

```sh
npm start -- --port 4328 --ephemeral
```

```sh
npm run demo -- --port 4328
```

## 3. Kết nối server đầu tiên

### Gọi trực tiếp từ Lens

1. Mở **Direct client → Add server**. Điền tên gợi nhớ nếu cần.
2. Với **Streamable HTTP**, nhập URL do đội vận hành cung cấp và chọn phương thức xác thực. Với **Local process · stdio**, dùng đường dẫn executable và mảng đối số JSON. Chỉ chạy chương trình đáng tin cậy.
3. Bấm **Save & connect**. Hoàn tất đăng nhập OAuth trong trình duyệt nếu được yêu cầu.
4. Chọn tool trong **Available tools**, đọc **Input schema**, nhập JSON vào **Arguments** và bấm **Run tool**. Kiểm tra call vừa tạo trong **Live traffic**.

Để thử stdio với server mẫu, chạy lệnh sau ở thư mục repo. Hai dòng in ra lần lượt là command và arguments để dán vào Lens.

```sh
node -e "console.log(process.execPath); console.log(JSON.stringify([require('node:path').resolve('examples/server.js')]))"
```

Chọn `get_weather` và nhập `{"city":"Ho Chi Minh City"}`. Demo này chạy độc lập với `npm run demo`.

### Chat với tool

- Trong **Direct client → Manage server → Permissions**, bật server cho agent, chọn các tool được dùng và lưu. Giữ chế độ hỏi trước với thao tác có tác dụng phụ.
- Mở **Settings → LLM providers → Add provider**, nhập key cá nhân và chọn model hỗ trợ tool calling. Chọn URL của provider nếu dùng endpoint tuỳ chỉnh. Lưu cấu hình.
- Trong **Agent Playground**, kiểm tra danh sách tool khả dụng, gửi câu hỏi và xem **Trace → Step Inspector**. Với server mẫu, thử “Dùng get_weather để tra thời tiết ở Ho Chi Minh City”.
- Không gửi thông tin nhạy cảm tới provider chưa được phép dùng. Lượt gọi model thật có thể tính phí.

<a id="proxy"></a>
## 4. Bắt traffic từ Codex hoặc client khác

Direct client tạo phiên riêng. Muốn quan sát cuộc gọi xuất phát từ agent, hãy lưu lại cấu hình gốc của server trước khi chuyển kết nối qua Lens. Khi kết thúc, khôi phục cấu hình cũ và kết nối lại client.

### stdio

Mở **Connection guide** để lấy đường dẫn tuyệt đối đến `src/cli.js`. Với Codex, dưới đây là một server mẫu trong `~/.codex/config.toml`. Thay các đường dẫn bằng giá trị trên máy. Nếu đã có mục cho server đó, sửa mục hiện tại để tránh tạo hai kết nối.

```toml
[mcp_servers.lens_demo]
command = "node"
args = [
  "/absolute/path/mcp-lens/src/cli.js",
  "--name", "lens_demo",
  "--", "node", "/absolute/path/mcp-lens/examples/server.js"
]
```

Với server của đội, thay phần sau `"--"` bằng command và các args gốc. Giữ nguyên biến môi trường của server. Nếu client đồ hoạ không tìm thấy Node, thay `node` bằng đường dẫn từ `node -p process.execPath`. Nếu đổi cổng Lens, thêm `"--hub", "http://127.0.0.1:4328",` trước `"--"`.

### Streamable HTTP

Dừng phiên Lens đang dùng cổng 4318 trước khi chạy lệnh sau. Thay URL mẫu bằng endpoint thật.

```sh
npm start -- --upstream https://your-server.example/mcp
```

Đổi URL server trong client thành `http://127.0.0.1:4318/mcp` và giữ cấu hình xác thực thích hợp ở client. Mỗi tiến trình proxy chuyển tới một upstream. Nếu server yêu cầu OAuth discovery trên hostname gốc, dùng Direct client hoặc cấu hình access token hợp lệ ở client. Proxy chưa hỗ trợ chuyển tiếp OAuth discovery.

Kết nối lại server trong agent, gọi một tool thử nghiệm và kiểm tra **Live traffic**. Proxy HTTP phải chạy trong suốt phiên kết nối.

## 5. Dữ liệu, cập nhật và xử lý lỗi

- macOS Keychain lưu cấu hình và thông tin xác thực theo cổng. SQLite lưu History tại `~/.mcp-lens/history-4318.sqlite` với cổng mặc định. Dùng lại cùng cổng để khôi phục. **Settings → History storage** cho phép chỉnh retention.
- Trước khi nâng cấp, chờ các lượt chạy kết thúc, lưu lại dữ liệu cần giữ và dừng Lens. Trong repo sạch, chạy `git pull --ff-only`, `npm ci` rồi `npm start`. Nếu bản cập nhật thay đổi `.nvmrc`, chạy lại `nvm install` trước `npm ci`.
- Nếu xoá thư mục repo, dữ liệu ngoài repo vẫn còn. Quản lý profile và đăng nhập đã lưu trong Lens trước khi gỡ. Không chia sẻ SQLite, Keychain, access token hay file export chưa rà soát.

| Dấu hiệu | Cách kiểm tra |
| --- | --- |
| Git báo lỗi hash algorithm | Kiểm tra `git --version`, cập nhật Git và clone vào thư mục mới. Giữ lại thư mục cũ nếu có thay đổi chưa commit. |
| `Permission denied (publickey)` | Kiểm tra quyền repo và SSH key, hoặc dùng HTTPS. |
| `ERR_UNKNOWN_BUILTIN_MODULE` với `node:sqlite` | Kiểm tra `node -v` ngay trong terminal khởi chạy, chuyển sang phiên bản trong `.nvmrc`. |
| `ExperimentalWarning: SQLite` | Trên Node 22 có thể thấy cảnh báo này. Kiểm tra terminal có in URL và trình duyệt mở được Lens. |
| `EADDRINUSE` | Dùng cặp lệnh đổi cổng ở bước 2. |
| Demo in JSON nhưng Live traffic trống | Mở Lens trước, kiểm tra hai tiến trình dùng cùng cổng và xoá bộ lọc. |
| Không thấy tool trong chat | Kiểm tra kết nối, quyền server, lựa chọn tool và model tại bước 3. |
| OAuth lỗi sau khi restart | Bắt đầu lại đăng nhập từ Lens, không dùng lại URL callback cũ. |
| Keychain không lưu | Kiểm tra quyền truy cập Keychain và trạng thái lưu trong Settings. Chế độ tạm mất cấu hình khi dừng tiến trình. |
