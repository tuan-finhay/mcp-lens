# Kiểm thử MCP Lens ngày 14/12/2026

Kiểm tra từ bản source sạch trên macOS với Node 22.23.1, npm 10.9.8 và Chrome. Đã cài bằng `npm ci` với cache trống, build lại CSS trùng với bản trong repo, đạt 77/77 bài test Node và 20/20 bài test Playwright. UI test dùng cổng 4319, dữ liệu tạm và MCP/LLM giả lập. Kết quả CI của từng commit nằm trong GitHub Actions.

| Nhóm trong [roadmap](ROADMAP.md) | Tình huống đã kiểm tra | Bài kiểm thử trong test/ |
|---|---|---|
| Analytics | Percentile, loại trùng bản chat, phân trang, khoảng thời gian, mở call từ RAM hoặc SQLite | history.test.js, ui/z-analytics.spec.js |
| Tool Explorer & Optimizer | Schema, annotation, catalog, phân bổ token và dữ liệu lặp | optimizer.test.js |
| Replay & Compare | Sửa arguments, chọn server có tool trùng tên, chặn sai phiên hoặc thiếu phê duyệt, so sánh kết quả | client.test.js, ui/inspector.spec.js, collections.test.js |
| Agent Evaluations | Chọn tool, đối chiếu arguments và kết quả, so sánh hai cấu hình, lưu và tải lại | evaluations.test.js, ui/zz-eval.spec.js |
| Protocol Validator | Phiên bản, JSON-RPC, schema, cursor, progress, huỷ và phân biệt loại lỗi | protocol.test.js |
| History & Sharing | Mở lại SQLite, retention, bookmark, export che thông tin xác thực, import và di chuyển giữa kết quả ở các trang khác nhau | history.test.js, ui/inspector.spec.js |
| Waterfall | Phân bổ thời gian và hiển thị trong Playground | waterfall.test.js, ui/playground.spec.js |
| Regression và debug | So sánh schema, môi trường, CLI, chi phí, breakpoint, chỉnh arguments và mô phỏng phản hồi | collections.test.js, client.test.js, playground.test.js, ui/playground.spec.js |

## Đo cục bộ

Một lần chạy `node scripts/benchmark-history.js 10000 batch` với 50 tên tool, text 512 byte mỗi phản hồi và 25 cặp request/response mỗi lô. Ghi 10.000 call mất 811 ms, tương đương khoảng 12.333 call/giây. Đọc danh sách phiên mất 1,82 ms, tính báo cáo lần đầu 41,61 ms, đọc lại báo cáo từ cache 0,02 ms. Mở lại SQLite mất 1,1 ms. RSS cao nhất của tiến trình benchmark là 84 MiB. Đây là dữ liệu tổng hợp, chưa tính mạng và trình duyệt.

## Kiểm tra cài đặt

Chạy Lens với `--ephemeral --port 14328`, sau đó chạy `npm run demo -- --port 14328`. API trả 11 bản ghi, gồm 8 lượt gọi tool với 1 lỗi có chủ đích. Không cần Keychain hoặc API key.

## Giới hạn

- Số token trong Optimizer và Analytics là ước lượng. Chi phí dựa trên usage do provider báo và đơn giá người dùng nhập.
- Validator kiểm tra các quy tắc trên dữ liệu ghi được. Kết quả chưa bao phủ toàn bộ đặc tả MCP. Nhận xét về độ rõ của mô tả, trùng chức năng và nguy cơ thay đổi schema cần developer xem xét.
- Mock và breakpoint áp dụng cho Agent Playground. Evaluation dùng kết quả MCP giả lập và có thể phát sinh phí LLM khi người dùng chạy.
- SQLite lưu payload gốc không mã hoá. Lọc khi xuất chỉ che các mẫu nhận diện được. Cần kiểm tra dữ liệu nghiệp vụ trước khi chia sẻ.

## Benchmarks

- `test/benchmarks.test.js` dùng hai MCP stdio độc lập cung cấp get_stock_quote và market_price. Kiểm tra hai lượt AB và BA, cùng prompt, chỉ thấy tool của một server mỗi lượt, chấm giá trị theo đơn vị và ngày, judge không có tool, chi phí, thay đổi quyền, từ chối, dừng, mở lại SQLite và xoá báo cáo.
- `test/ui/zzz-benchmarks.spec.js` kiểm tra hiển thị catalog, lưu bộ đề, xác nhận trước khi chạy, phê duyệt, một ca đạt và một ca trượt, reload báo cáo, xem song song trace, Raw → LLM, tái sử dụng bộ đề, dán hàng loạt và chiều rộng mobile. Provider và giá chứng khoán đều là dữ liệu giả lập.
