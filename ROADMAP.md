# Thiết kế và ưu tiên ban đầu

Tài liệu ghi lại mục tiêu thiết kế. Nhiều tính năng đã được triển khai. Xem [hướng dẫn sử dụng](docs/GUIDE.md) để biết hành vi hiện tại và [kết quả kiểm thử](VERIFICATION.md) để biết phạm vi đã kiểm tra.

## 1. MCP Analytics — Theo dõi hiệu năng

**Ưu tiên P0**

Một màn hình tổng quan theo server, tool và khoảng thời gian.

| Metric | Mục đích |
|---|---|
| Total calls | Tool nào được sử dụng nhiều nhất |
| Success / Error rate | Tool nào thường xuyên lỗi |
| Latency P50, P95, P99 | Phát hiện tool chậm bất thường |
| Request / Response size | Phát hiện payload quá lớn |
| Estimated tokens | Tool nào tiêu tốn nhiều context |
| Duplicate calls | Agent có gọi lặp không cần thiết không |
| Empty results | Tool nào thường xuyên trả về rỗng |
| Calls per conversation | Agent cần bao nhiêu bước để hoàn thành yêu cầu |

Ví dụ minh hoạ:

| Tool | Calls | P95 | Avg. tokens | Error |
|---|---:|---:|---:|---:|
| get_stock_price | 152 | 320 ms | 420 | 0% |
| get_financial_report | 86 | 3.2 s | 18,250 | 4.7% |
| search_news | 64 | 1.8 s | 8,420 | 1.6% |
| get_company_profile | 42 | 210 ms | 680 | 0% |

Click vào một metric để drill down tới các request tương ứng trong Live traffic.

## 2. Tool Inspector & Optimizer — Phân tích chất lượng tool

**Ưu tiên P0**

Mỗi tool có một trang phân tích riêng, gồm:

**Schema & Description**

- Đánh giá tên và mô tả tool có đủ rõ ràng không.
- Kiểm tra parameter thiếu description, example, required hoặc enum.
- Phát hiện các tool có chức năng chồng chéo, dễ khiến LLM chọn nhầm.
- Kiểm tra annotation theo phiên bản MCP đang sử dụng.
- Validate output với `outputSchema` nếu được khai báo.

**Token efficiency**

- Token của tool definition.
- Token của arguments và response.
- Phân bổ token theo từng trường JSON.
- Phát hiện dữ liệu lặp, trường null, metadata dư thừa.
- Phát hiện response bị lặp giữa `content` và `structuredContent`.

Ví dụ một báo cáo:

```text
get_financial_report
─────────────────────────────────────
Response size             184 KB
Estimated tokens          42,560

Token breakdown
data                      54%  ███████████
metadata                  25%  █████
duplicated content        16%  ███
others                     5%  █

Findings
⚠ 38 fields always return null
⚠ 124 repeated metadata objects
⚠ No pagination parameters
⚠ Large result forwarded to model
```

Ước lượng số token dùng cho từng tool và toàn bộ catalog gửi tới model.

## 3. Replay & Compare — Gọi lại và so sánh

**Ưu tiên P0**

Tương tự tính năng Repeat/Edit của Charles hoặc Postman.

Từ một request bất kỳ trong Live traffic:

- **Replay** — gọi lại với arguments cũ.
- **Edit & Replay** — chỉnh arguments rồi gọi lại.
- **Compare** — so sánh hai response bằng JSON diff.
- **Save as test case** — lưu thành kịch bản kiểm thử.
- **Run against another server** — chạy cùng request trên Dev, Staging hoặc Production.

Ví dụ:

| | Dev | Production |
|---|---:|---:|
| Duration | 420 ms | 1,820 ms |
| Response size | 12 KB | 86 KB |
| Estimated tokens | 2,850 | 20,420 |
| Result count | 100 | 100 |

Khi so sánh JSON nên cho phép bỏ qua các trường biến động như timestamp, request ID hoặc trace ID. Replay cũng cần áp dụng policy thực thi của từng tool để tránh vô tình lặp thao tác ghi.

## 4. Agent Evaluation — Đánh giá khả năng lựa chọn tool

**Ưu tiên P1 — Đặc biệt hữu ích cho team phát triển MCP phục vụ AI agent.**

Cho phép tạo bộ câu hỏi kèm kỳ vọng về tool mà agent nên gọi.

Ví dụ:

| Prompt | Expected tool | Actual tool | Result |
|---|---|---|---|
| Giá FPT hôm nay? | get_stock_price | get_stock_price | ✅ |
| Doanh thu quý gần nhất của VNM? | get_financial_report | search_news | ❌ |
| Danh mục đầu tư của tôi | get_portfolio | get_portfolio | ✅ |
| Xin chào | Không gọi tool | get_profile | ❌ |

Ngoài việc chọn đúng tool, Lens có thể đánh giá:

- Arguments có đúng không.
- Có gọi thừa tool không.
- Thứ tự gọi tool có hợp lý không.
- Tổng latency, token và chi phí.
- Tỷ lệ hoàn thành tác vụ.

So sánh A/B hai phiên bản mô tả tool trên cùng bộ tình huống.

Ví dụ team thay đổi description cho 10 tool, chạy lại 100 câu hỏi trên cùng model để đo hiệu quả trước và sau. Hoặc giữ nguyên MCP server và so sánh nhiều model khác nhau.

## 5. MCP Protocol Validator

**Ưu tiên P1**

Kiểm tra giao tiếp giữa client và server theo phiên bản protocol đã thương lượng.

- Initialize handshake và negotiated protocol version.
- Server capabilities.
- JSON-RPC request/response và correlation ID.
- Tool annotations và giá trị mặc định.
- Input/output schema.
- Pagination và cursor.
- Notifications, progress và cancellation.
- Phân biệt transport error, protocol error và tool execution error.

Mỗi finding cần hiển thị rõ:

- **Error** — vi phạm yêu cầu bắt buộc của protocol.
- **Warning** — chưa đáp ứng khuyến nghị.
- **Suggestion** — đề xuất tối ưu riêng của Lens.

Có đường dẫn tới đúng mục trong đặc tả MCP tương ứng với phiên bản đang dùng. Điều này rất quan trọng để team phân biệt lỗi protocol với nhận định riêng của Lens.

## 6. Capture History & Sharing

**Ưu tiên P0**

Lưu lịch sử trace cục bộ để xem lại sau khi restart và chia sẻ từng phiên khi cần.

- Lưu capture và conversation vào SQLite local.
- Cấu hình retention theo thời gian hoặc dung lượng.
- Pin, bookmark, đặt tên và ghi chú trace.
- Import/export session.
- Tự động redact thông tin nhạy cảm trước khi chia sẻ.
- Mở file capture offline, không cần kết nối MCP server.

Ví dụ tester gặp lỗi, export một file `.mcplens` gửi developer. Developer mở lên có thể xem lại toàn bộ luồng LLM → MCP → LLM, inspect payload và replay request.

## 7. Waterfall Timeline

**Ưu tiên P1**

Hiển thị thời gian thực hiện từng bước trên cùng một trục thời gian.

```text
                         0s     1s     2s     3s     4s
                         │      │      │      │      │
LLM · Round 1            ████████
MCP · get_profile                ██
MCP · get_portfolio                ███████
MCP · get_stock_price                     ███
LLM · Round 2                                ████████
                         │      │      │      │      │
Total                                        4.2s
```

Tách riêng thời gian chờ LLM, time to first token, MCP execution, chờ người dùng duyệt và xử lý nội bộ của Lens. Qua đó có thể nhận diện các lời gọi có khả năng chạy song song.

## 8. Một số tính năng nâng cao khác

| Tính năng | Giá trị | Ưu tiên |
|---|---|---|
| Mock MCP response | Giả lập dữ liệu để debug agent | P2 |
| Breakpoint | Dừng trước khi gọi tool để inspect, chỉnh arguments | P2 |
| Fault injection | Giả lập timeout, lỗi server, response rỗng | P2 |
| Schema version diff | Phát hiện breaking changes giữa các phiên bản | P1 |
| Test collection | Chạy regression test hàng loạt | P1 |
| Environment profiles | Quản lý Dev, Staging, Production | P1 |
| Cost tracking | Theo dõi chi phí LLM theo conversation | P1 |
| CLI & CI integration | Tự động kiểm thử MCP khi tạo PR | P2 |
