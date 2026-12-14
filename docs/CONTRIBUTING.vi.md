# Phát triển MCP Lens

Đọc [hướng dẫn cài đặt](SETUP.md) để chuẩn bị Node và npm. Tạo nhánh riêng từ `main` cho mỗi thay đổi. Có thể dùng `npm start -- --ephemeral --port 4328` khi đang mở Lens cá nhân ở cổng 4318.

## Mã nguồn

| Khu vực | Trách nhiệm |
| --- | --- |
| `src/server.js`, `src/cli.js`, `src/store.js` | HTTP server local, proxy HTTP và stdio, ghép request với response và bộ đệm Live |
| `src/client.js`, `src/servers.js`, `src/vault.js` | Kết nối MCP, nhiều server, OAuth và lưu profile |
| `src/playground.js`, `src/llm.js`, `src/providers.js` | Vòng lặp agent, gọi model, xử lý phê duyệt và provider |
| `src/history.js`, `src/collections.js` | SQLite, retention, truy vấn phiên, collection |
| `src/evaluations.js`, `src/benchmarks.js`, `src/protocol.js` | Đánh giá, so sánh server và kiểm tra protocol |
| `public/`, `ui/lens.css` | HTML, JavaScript và CSS dùng Tailwind CSS, Remix Icon và Inter |
| `examples/`, `test/`, `scripts/` | Demo, fixture cục bộ, kiểm thử và đo hiệu năng |

## Kiểm tra trước khi gửi pull request

```sh
npm ci
npm run build:ui
npm test
npx playwright install chromium
npm run test:ui
git diff --check
```

Nếu đã cài Chrome trên macOS, có thể bỏ qua bước tải Chromium và dùng `CHROME_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' npm run test:ui`. Playwright tự mở Lens tạm trên cổng 4319. Để cổng này trống. Không cần MCP, Keychain hoặc API key thật để chạy test.

- Sửa CSS ở `ui/lens.css` và `ui/components.css` và commit cả `public/style.css` sau khi build. Khi thay đổi dependency, cập nhật cả `package-lock.json`.
- Bổ sung test cho thay đổi hành vi. Với giao diện, kiểm tra cả desktop và màn hình hẹp. Dùng dữ liệu giả lập để quay màn hình, chụp ảnh và tạo fixture.
- Không đưa secret, cấu hình cá nhân, capture thật, thông tin khách hàng hoặc SQLite vào Git. Kiểm tra `git diff --cached`. Nếu có Gitleaks, chạy `gitleaks git --staged --redact` trước khi commit.
- Trong pull request, ghi rõ thay đổi, cách kiểm tra và tác động tới dữ liệu hiện có. [Workflow regression](../.github/workflows/regression.yml) kiểm tra CSS và chạy test trên macOS cho pull request và mỗi lần cập nhật `main`.

Các lệnh `node scripts/benchmark.js` và `node scripts/benchmark-history.js 10000 batch` đo trên dữ liệu tổng hợp. Lệnh `scripts/regression.js` có thể gọi MCP thật. Chỉ chạy sau khi kiểm tra môi trường đích và quyền của collection theo [hướng dẫn CLI](GUIDE.md#cli--ci).
