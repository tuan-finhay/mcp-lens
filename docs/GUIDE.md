# Hướng dẫn sử dụng MCP Lens

[README](../README.md) · [Cài đặt và xử lý lỗi](SETUP.md) · [Phát triển và kiểm thử](../CONTRIBUTING.md)

## Agent Playground — chat và trace LLM ↔ MCP

Mở **Agent Playground** trên sidebar hoặc `http://127.0.0.1:4318/?playground=1`.

1. Kết nối MCP trong **Direct client** theo [hướng dẫn kết nối server mẫu](SETUP.md).
2. Trong [Settings](http://127.0.0.1:4318/?settings=1) → **LLM providers → Add provider**, chọn OpenAI hoặc Anthropic và nhập API key. Lens tự điền URL. Trong Settings, Playground, Evaluations và Benchmarks, bấm vào ô model để xem gợi ý theo provider, gõ để lọc hoặc nhập ID riêng. Dùng ↑/↓ và Enter để chọn, Esc để đóng. Chọn **Default** trong từng tính năng để bỏ lựa chọn riêng và dùng lại mặc định. **Default test model** dùng cho Playground, Evaluations A/B và Test trong Benchmarks. **Default judge model** dùng cho phần chấm điểm trong Benchmarks. Hai model dùng chung tài khoản. Với **Other**, nhập Base URL tương thích OpenAI rồi nhập ID hoặc dùng **Fetch models** nếu nhà cung cấp hỗ trợ.

   **Advanced settings** mặc định thu gọn. **Use recommended** đặt 6 vòng, 2.048 token đầu ra mỗi vòng, tham số token và reasoning tự động, bật thống kê token. Nút này giữ nguyên đơn giá. Bấm **Save settings** để lưu thay đổi.
3. **Save settings** lưu vào macOS Keychain (khi bật persistence), không gọi model. **Save & test connection** gửi một prompt nhỏ `Reply with OK.` đến model đã chọn, có thể phát sinh phí; test có gửi kèm một function-tool schema với `tool_choice: none` để kiểm tra khả năng nhận tham số tools, nhưng không chạy MCP tool; vẫn cần một lượt chat gọi tool để kiểm tra end-to-end.
   Provider đầu tiên là mặc định của Lens. Bấm **Make default** để đổi. Playground, Evaluations và Benchmarks dùng mặc định này khi chưa chọn riêng. Chọn provider cụ thể và để trống model để dùng model mặc định của provider đó. Đổi provider hoặc model trong Playground bắt đầu ngữ cảnh mới, vẫn giữ trace cũ. Suite lưu lựa chọn theo ID, không lưu API key.
4. Trong **Direct client**, chọn server → **Manage server → Permissions** để bật/tắt server, chọn tool và đặt policy. **Bulk actions** áp dụng cho tất cả tool khớp ô tìm kiếm và nhóm hiện tại; **Save permissions** lưu cả cấu hình vào profile của server. Playground đọc profile khi bắt đầu mỗi lượt chat. Lens lấy ngữ nghĩa và giá trị mặc định từ [MCP ToolAnnotations](https://modelcontextprotocol.io/specification/2025-11-25/schema#toolannotations). Chỉ mặc định chọn và cho tự chạy khi server khai báo rõ `readOnlyHint: true`, `openWorldHint: false` và không khai báo mâu thuẫn `destructiveHint: true`. Bỏ qua `openWorldHint` có nghĩa là `true`, nên tool cần duyệt từng lần. Có thể chọn none để chat thuần.
5. Nhập yêu cầu tự nhiên. Lens stream câu trả lời, ghép các tool-call delta, gửi `tools/call` sang MCP rồi đưa kết quả về model cho đến khi có câu trả lời cuối hoặc đạt giới hạn.
6. Bấm từng bước trong **Trace timeline** để xem request/response, HTTP status, latency, token usage (nếu provider trả), và raw MCP capture liên kết bởi `traceId`/`stepId`. **Export trace** xuất lượt đang chọn, gồm các bước và bản copy capture MCP trong giới hạn bên dưới.

**Tiết kiệm token trong Playground**. Trước khi gửi kết quả cho model, Lens loại các block text JSON trùng toàn bộ `structuredContent` hoặc mảng `structuredContent.items`. Lens giữ nguyên text bổ sung, block có metadata riêng, hình ảnh và raw response trong trace theo giới hạn capture hiện có. Bấm bước MCP để xem **Raw → model**. Trong Step Inspector, **Raw result** hiển thị kết quả MCP gốc và **To LLM** lấy nội dung của tin nhắn tool khớp `tool_call_id` trong request LLM kế tiếp, theo chính sách che key của trace. **Copy JSON** ở To LLM sao chép chuỗi content đã ghi. **Expand inspector** cho phép chuyển giữa hai bản, tìm kiếm và xem JSON. Nếu không có request tiếp theo, Lens báo thiếu dữ liệu. Nếu kết quả quá lớn, To LLM hiển thị thông báo thay thế đã gửi. Tab **Response** vẫn chứa bản ghi MCP khi có. Giới hạn chuyển tiếp 512 KiB áp dụng sau khi loại trùng.

**Compare** ở Step Inspector mở Raw result và To LLM cạnh nhau khi có đủ hai payload. Màu đỏ đánh dấu dữ liệu bị bỏ hoặc thay thế, màu xanh đánh dấu dữ liệu mới. Khi một block text bị bỏ, Lens căn các block còn lại theo nội dung để tránh báo thay đổi do dịch chỉ số. **Changes only** ẩn phần giống nhau. **Expand JSON in text** định dạng JSON lồng trong text để đọc, còn **Copy JSON** sao chép toàn bộ bản tương ứng theo cấu trúc gốc dù đang lọc hoặc thu gọn.

**Tokens saved** là chênh lệch kích thước JSON trước và sau khi loại trùng, ước tính 4 byte UTF-8 mỗi token. Lens tính một lần cho mỗi kết quả đưa vào request kế tiếp, kể cả kết quả mock. Không cộng lại khi gửi lịch sử hội thoại. Trace hiển thị theo call, lượt và cuộc chat. Usage và chi phí do provider báo được tính riêng. Các phiên cũ giữ nguyên.

Lens gọi **Chat Completions** với streaming và function tools. Anthropic dùng [API tương thích OpenAI](https://platform.claude.com/docs/en/api/openai-sdk) tại `https://api.anthropic.com/v1`. Các gợi ý lấy từ [danh sách OpenAI](https://developers.openai.com/api/docs/models) và [Claude](https://platform.claude.com/docs/en/about-claude/models/overview). Quyền truy cập tùy tài khoản. Auto dùng `max_completion_tokens` cho GPT-5/6 và `max_tokens` cho các model khác. GPT-6 Luna và Sol dùng `reasoning_effort: none` để gọi tool qua Chat Completions. Có thể đổi trong Advanced settings. Lens không tự retry lỗi 401/429/5xx.

**Credentials và dữ liệu:** API key và cấu hình provider được lưu bằng native macOS Keychain API, không localStorage hoặc file plaintext; không xuất Authorization header trong trace. Ô key trống giữ key hiện có nếu base URL không đổi; đổi base URL không mang key cũ theo. **Settings → Edit → Remove provider** xoá profile LLM khỏi Keychain và RAM. Lỗi xoá được báo rõ, không báo thành công giả. OAuth của MCP và API key của LLM độc lập. Prompt, các tool schema được chọn và tool results sẽ được gửi đến LLM provider bạn cấu hình. Trace có thể chứa dữ liệu nghiệp vụ: kiểm tra trước khi export/chia sẻ.

**Quyền và dừng:** tool được server đánh dấu read-only (không destructive/open-world) tự chạy khi nằm trong danh sách bạn chọn. Các tool khác/không có annotation cần **Approve once** hoặc **Deny** với đúng arguments; đây là gợi ý từ server, không phải bằng chứng tool không có tác dụng phụ. Nút **Stop** huỷ LLM request và yêu cầu huỷ tool đang chạy; không hoàn tác thay đổi tool đã thực hiện. Trong lúc chạy, Lens khoá phiên Direct client để không đổi nhầm server hoặc xen lời gọi thủ công. Chờ approval tối đa 5 phút.

**Giới hạn mỗi lượt chat**

Lens chạy một tác vụ tại một thời điểm. Mặc định mỗi lượt chat có 6 vòng LLM. Bạn có thể chọn từ 1 đến 100 vòng trong **Advanced settings**. Với 1–12 vòng, mỗi lượt chat có tối đa 24 lần gọi tool. Từ 13 vòng trở lên, giới hạn gọi tool bằng 2 lần số vòng đã chọn. Giới hạn này áp dụng chung cho mọi phản hồi trong cùng lượt chat. Nếu một phản hồi yêu cầu nhiều lần gọi hơn số còn lại, Lens dừng trước khi chạy bất kỳ tool nào trong phản hồi đó. Tăng số vòng có thể tăng chi phí.

Giới hạn đầu ra từ 16 đến 8192 token áp dụng cho từng vòng và do provider thực thi. Đây không phải hạn mức tổng input tokens hay chi phí. LLM request timeout 120 giây, MCP call 60 giây. Không ước tính chi phí khi chưa có bảng giá. Chỉ giữ history các lượt chat hoàn thành, tối đa 1 MiB; đổi server/provider/model hoặc New chat bắt đầu context mới.

**Bộ nhớ trace**

Lens giữ tối đa 12 trace trong Live và loại dần trace cũ khi tổng vượt 16 MiB. Mỗi lượt có ngân sách 16 MiB cho payload phản hồi MCP, bản ghi giao tiếp và request/response LLM. Nếu kết quả trong bản ghi giao tiếp trùng với phản hồi MCP, Lens lưu một bản và khôi phục cả hai khi đọc. Khi payload không còn vừa ngân sách, Lens đánh dấu `captureOmitted`, giữ số byte và tiếp tục chạy. LLM request tối đa 2 MiB, response tối đa 4 MiB; từng trường MCP result/raw capture sau khi loại bản trùng trên 1 MiB được thay bằng thông báo `captureOmitted` với số byte. Tool result trên 512 KiB không được đưa vào context model; thay bằng lỗi yêu cầu kết quả nhỏ hơn. Trace ghi request và response LLM được ghép từ stream, không giữ từng SSE frame hoặc suy nghĩ nội bộ. UI chỉ poll summary khi chạy, payload chi tiết tải khi chọn bước.

**Kiểm thử:** fixture OpenAI-compatible có streaming tool-call bị chia chunk + MCP stdio thật; kiểm tra vòng lặp đầy đủ, history, xác nhận/từ chối, callback approval cũ, tool không được phép, arguments sai, lỗi provider, stream đứt, Stop, giới hạn vòng lặp và cô lập key. Kiểm thử UI đi qua cấu hình → chat → approve → MCP → câu trả lời → export → Stop trên desktop/mobile. Cần cấu hình provider/key thật trong UI để kiểm tra model của anh.

## Client độc lập — không sửa cấu hình agent

Mở **Direct client** trên sidebar (hoặc `http://127.0.0.1:4318/?client=1`). Chế độ này tạo phiên MCP riêng của Lens:

1. Chọn **Streamable HTTP**, nhập URL server.
2. Chọn **OAuth**, **Bearer token** hoặc **None**, rồi **Connect server**.
3. Với OAuth, bấm **Sign in to continue**, đăng nhập trên website của server. Callback đưa trình duyệt về Lens và tự hoàn thành `initialize`, `notifications/initialized`, `tools/list` (có phân trang).
4. Chọn tool trong **Tool explorer**, xem **Input schema**, nhập arguments là JSON object rồi bấm **Run tool**.
5. Request, response, lỗi và latency hiện trong **Live traffic**. Tool chỉ chạy khi bạn bấm Run; Lens không tự chạy tool lúc kết nối.

Cũng hỗ trợ **Local process · stdio**: nhập executable và args dưới dạng JSON array, ví dụ command `node`, args `["/absolute/path/mcp-lens/examples/server.js"]`. Lens khởi chạy process riêng và đóng process khi Disconnect. Cấu hình/env từ Codex không được tự sao chép; giao diện hiện chỉ nhận command và args.

Chọn **Add server** để thêm kết nối đồng thời (tối đa 16). Chọn server trong danh sách để chạy tool thủ công. Quản lý tool cho Agent Playground tại Direct client → Manage server → Permissions trên từng server. Chế độ proxy vẫn hoạt động đồng thời. Client độc lập chỉ ghi các lời gọi do Lens tạo — không tự bắt traffic của agent đang kết nối trực tiếp đến server.

### Ví dụ kết nối

Với server stdio trong repo, chọn `get_weather`, nhập `{"city":"Ho Chi Minh City"}` rồi bấm **Run tool**. Thử lại với `{"city":"Atlantis"}` để xem một lỗi có chủ đích.

Với server HTTP, thay `https://server.example/mcp` bằng URL thật của server. Nếu đăng nhập OAuth hết hạn hoặc bị gián đoạn khi khởi động lại, bấm kết nối để tạo phiên đăng nhập mới.

Client dùng OAuth discovery, dynamic registration, PKCE S256 và callback state dùng một lần. Token, refresh token, issuer, discovery metadata và thông tin đăng ký client được lưu trong Keychain, không đưa vào capture/API status hoặc localStorage. Nonce/state/PKCE verifier và authorization code không được lưu. Khi server trả 401 do access token hết hạn, SDK refresh và lưu token mới. Nếu refresh token bị thu hồi/hết hạn, vẫn cần đăng nhập lại. Các lỗi trước khi xác thực được hiển thị ngay trong UI và capture. Callback phải quay về đúng host/cổng đã khởi tạo kết nối.

## Lưu credentials an toàn trên macOS

Persistence bật mặc định khi chạy `npm start` trên macOS, dùng `@napi-rs/keyring` gọi native Keychain API. **Cả profile lẫn secrets nằm trong Keychain** để tránh lọt token có trong URL/args xuống file cấu hình. Service là `vn.mcp-lens.credentials`, accounts `<port>:llm` và `<port>:mcp` (server đầu tiên), `<port>:mcp-N` (server bổ sung). Các cổng khác nhau có profile riêng. Hỗ trợ nhiều provider LLM và tối đa 16 server MCP trên mỗi cổng.

- **LLM:** Save settings lưu danh sách provider, key và model mặc định. Sau restart Lens khôi phục model, giới hạn, reasoning và API key. Không tự gọi LLM trả phí khi khởi động.
- **MCP:** Connect lưu profile, OAuth đăng nhập/refresh cập nhật credentials. Restart tự tạo **phiên MCP mới** tới từng server đã bật tự kết nối và tải tools; không replay tool calls cũ. Stdio tự khởi chạy command đã lưu. Chỉ tái sử dụng credentials cho đúng server URL/auth; OAuth giữ issuer theo SDK và callback origin cùng cổng.
- **Disconnect** giữ profile và tắt tự reconnect ở lần mở tiếp theo. **Reconnect saved** kết nối lại bằng thông tin đã lưu. **Forget saved login** xoá profile MCP và đóng kết nối; không thu hồi token trên phía nhà cung cấp.
- Keychain khoá/từ chối, lỗi đọc/lưu/xoá đều hiện trong UI. Credentials có thể tiếp tục dùng trong RAM khi lưu thất bại, nhưng **không có fallback file plaintext**. Khi đọc bị lỗi, Lens không tự kết nối bằng profile chưa đọc được.
- macOS có thể hỏi cấp quyền truy cập Keychain cho executable Node. Persistence dựa trên quyền truy cập Keychain của tài khoản macOS; capture và chat được lưu cục bộ trong SQLite.
- `npm start -- --ephemeral` hoặc `MCP_LENS_EPHEMERAL=1 npm start` tắt persistence hoàn toàn. Unit/UI tests dùng vault giả hoặc ephemeral để không đụng vào credentials thật. Một kiểm tra riêng đã xác nhận ghi/đọc/xoá **Keychain thật giữa hai process** bằng dữ liệu test tự tạo rồi xoá sạch.

Sau khi nâng cấp từ bản chỉ lưu RAM, cần Save key và đăng nhập MCP một lần để tạo entries Keychain; các restart sau dùng lại entries này. Dùng lại cùng port (mặc định 4318). Chưa hỗ trợ secure persistence trên Windows/Linux trong bản này.

## Kết nối stdio qua proxy

Thay command của server trong cấu hình MCP client bằng wrapper. Giữ nguyên `env` và đối số của server:

```json
{
  "mcpServers": {
    "my-server": {
      "command": "node",
      "args": [
        "/absolute/path/mcp-lens/src/cli.js",
        "--name", "my-server",
        "--", "npx", "-y", "your-mcp-server"
      ]
    }
  }
}
```

Wrapper chuyển tiếp stdin/stdout theo byte, tôn trọng backpressure và chuyển stderr về client. Capture được gửi riêng đến hub; hub không hoạt động thì server vẫn chạy. Nếu dùng cổng khác, thêm `--hub http://127.0.0.1:PORT` trước `--`. Khởi động lại MCP server trong client sau khi sửa cấu hình.

## Kết nối HTTP / SSE

```sh
npm start -- --upstream https://your-server.example/mcp
```

Đặt URL MCP trong client thành `http://127.0.0.1:4318/mcp`. Giữ cấu hình authentication của client. Proxy chuyển tiếp POST/GET/DELETE, status, authorization, session ID, protocol version và Last-Event-ID; bỏ hop-by-hop headers. JSON và SSE được quan sát song song với stream. Mỗi hub có một HTTP upstream; stdio có thể có nhiều server.

Với remote server yêu cầu OAuth discovery/redirect trên hostname gốc, cấu hình access token sẵn ở client; chế độ proxy chưa triển khai OAuth discovery proxy. Chế độ Direct client có OAuth riêng, không yêu cầu sửa URL ở agent. Không hỗ trợ transport SSE cũ với endpoint POST riêng được quảng bá qua event `endpoint`.

## Giao diện

- Theo dõi lời gọi, phản hồi, notification và request từ server về client.
- Ghép theo session, chiều truyền, ID và kiểu của ID; phản hồi lệch thứ tự vẫn được ghép.
- Phân biệt lỗi JSON-RPC, `result.isError` và lỗi kết nối/status HTTP.
- Tìm theo tool, method, server hoặc nội dung JSON; lọc status và transport.
- Xem request/response, latency, copy JSON, export capture.
- Pause chỉ dừng cập nhật màn hình; capture tiếp tục chạy. Resume tải phần thay đổi.
- Phím `/` đưa focus vào ô tìm kiếm; layout hỗ trợ màn hình nhỏ.

## Tài nguyên và dữ liệu

- Capture trong RAM: tối đa 2.000 entries hoặc khoảng 32 MiB JSON đã serialize. Đây là giới hạn **buffer capture**, không phải tổng RSS của process/browser.
- Observer bỏ qua frame lớn hơn 1 MiB ký tự; wrapper cũng bỏ event serialize lớn hơn 1 MiB byte. Traffic gốc vẫn chuyển tiếp. Frame không hợp lệ không hiện trong bảng.
- Hàng đợi wrapper tối đa 200 events / 4 MiB; khi hub chậm hoặc mất kết nối, có thể bỏ capture để bảo vệ luồng MCP. Số event bỏ được báo qua stderr lúc wrapper kết thúc.
- UI nhận tín hiệu cập nhật tối đa khoảng 7 lần/giây và chỉ tải entries thay đổi. Render tối đa 300 dòng mới nhất khớp bộ lọc; export gồm toàn bộ buffer đang có trên UI.
- Thời gian đo là khoảng thời gian quan sát request/response ở proxy, không phải thời gian CPU của tool.
- HTTP không có session header dùng phạm vi mỗi HTTP exchange; không ghép request từ server với response qua exchange khác khi upstream không có session.
- `stderr` của server được chuyển tiếp nhưng chưa có panel log. Chưa có breakpoint hoặc chỉnh sửa traffic đang chuyển tiếp. Replay & Compare hỗ trợ chỉnh arguments trước khi gọi lại tools/call.
- Lens giữ payload gốc để debug cục bộ. Khi export từ Live traffic, Playground, History hoặc Evaluations, Lens che các trường xác thực phổ biến, thay mã phiên và lọc một số mẫu token trong URL, văn bản và JSON lồng nhau. Dữ liệu nghiệp vụ, thông tin cá nhân và secret ở định dạng riêng vẫn có thể xuất hiện. Hãy rà soát file trước khi chia sẻ.
- Chỉ bind `127.0.0.1`; kiểm tra Host/Origin; API ghi yêu cầu token của phiên hub. Đây là công cụ dùng trên máy cá nhân, không phải dịch vụ để expose ra mạng.

## Phát triển giao diện

MCP Lens dùng Tailwind CSS và JavaScript thuần. Lens phục vụ CSS, Remix Icon và font Inter (bao gồm tiếng Việt) từ máy local. Trình duyệt không cần kết nối CDN.

Khi sửa `ui/lens.css` hoặc `ui/components.css`, chạy `npm run build:ui` để tạo lại `public/style.css` bằng Tailwind CSS. Commit CSS đã build cùng file nguồn.

## Kiểm thử

```sh
npm ci
npm test
npx playwright install chromium
npm run test:ui
node scripts/benchmark.js
node scripts/benchmark-history.js 10000
node scripts/benchmark-history.js 10000 batch
```

Dùng Chrome sẵn trên macOS:

```sh
CHROME_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' npm run test:ui
```

Unit/integration tests kiểm tra client độc lập HTTP/stdio, discovery có phân trang, OAuth/PKCE, callback sai state và replay, cô lập credential, correlation hai chiều, retention, parsing SSE/JSON phân mảnh, chuyển tiếp stdio, HTTP headers/status và bảo vệ local origin. Test trình duyệt kiểm tra chạy tool trực tiếp, JSON arguments sai, disconnect, setup, live capture, JSON có ký tự HTML, filter, pause/resume, export, clear và layout mobile.

Benchmark đầu đo buffer RAM. Hai lệnh sau đo cả SQLite trên dữ liệu tạm, lần lượt ghi từng sự kiện và theo lô 25 cặp request/response. Các phép đo này chưa bao gồm mạng, trình duyệt hoặc độ trễ server. Xem [kết quả kiểm thử](../VERIFICATION.md). Tham chiếu cấu trúc transport: [MCP transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).


## Capture History

Danh sách phiên ở bên trái, chi tiết ở bên phải. Tìm theo tiêu đề, prompt hoặc nội dung payload trên mọi trang. Bộ lọc server và tool khớp trên cùng lời gọi. From và To tính cả hai ngày theo múi giờ máy, dựa trên thời điểm ghi nhận lời gọi hoặc lượt chat. Khi chọn phiên, Lens tô sáng từ khoá và cuộn tới kết quả đầu tiên. Dùng ↑/↓ hoặc Shift+Enter/Enter trong ô tìm kiếm để chuyển kết quả qua các trang. Bấm vào đoạn khớp trong payload để tìm tiếp từng vị trí trong Inspector.

Mở **History** trên thanh điều hướng hoặc truy cập `/?history=1` để xem traffic theo phiên MCP và hội thoại theo lần New chat. Clear live traffic và New chat chỉ dọn màn hình hiện tại. Các bản ghi từ khi bật tính năng được lưu tại `~/.mcp-lens/history-<port>.sqlite` (Node 22.13+), với quyền file 0600, không mã hoá nội dung SQLite. Dữ liệu gốc có thể chứa thông tin cá nhân. Chế độ `--ephemeral` chỉ lưu trong RAM.

Mặc định xoá session sau 30 ngày không có hoạt động, kiểm tra khi mở Lens, mỗi giờ và khi chỉnh retention. Retention cho phép đặt giới hạn ngày và MiB riêng, 0 tắt từng giới hạn. Giới hạn MiB tính theo kích thước JSON của capture và lượt chat, không phải kích thước file SQLite trên đĩa. Lens dọn từ phiên ít hoạt động gần đây nhất, giữ phiên đang chờ và phiên ghim, nên tổng có thể vượt ngưỡng. Dữ liệu test, snapshot và evaluation có vòng đời riêng. Phiên lớn chia thành nhiều phần khoảng 24 MiB để mở và chia sẻ. Các giới hạn capture/trace hiện tại vẫn áp dụng trước khi lưu.

Trong **History**, chọn **Compare** cạnh một bước MCP trong Conversation hoặc một call Traffic có liên kết với Playground. Lens so sánh Raw result với tin nhắn tool trong request LLM tiếp theo theo đúng `tool_call_id`. Thao tác này chỉ đọc bản ghi đã lưu, không chạy lại tool hoặc model. Conversation import có thể so sánh offline khi chứa đủ hai payload. Traffic import độc lập không tự liên kết tới chat cục bộ. Với phiên trước khi bật loại trùng, hai bản có thể giống hệt nhau. Nếu thiếu dữ liệu, Lens báo lý do. **Replay & Compare** là chức năng riêng để chạy lại request.

**Edit session** đổi tên, ghi chú riêng và ghim phiên lên đầu danh sách. Dấu sao đánh dấu từng call hoặc lượt chat. Lọc **Bookmarked** chỉ hiện những mục đánh dấu. Ghim bảo vệ khỏi tự xoá, đánh dấu sao vẫn áp dụng retention. Notes có thể tìm kiếm, chỉ lưu cục bộ như bookmark và trạng thái ghim. Tên phiên có trong bản export.

**Chi phí hội thoại** được cấu hình trong Settings → LLM providers. Nhập cả đơn giá input và output theo USD mỗi triệu token. Lens lưu giá theo từng lượt và hiển thị ước tính cho các lượt có đủ usage, không áp dụng chiết khấu cache. Tổng Playground tính từ New chat gần nhất, không tính test kết nối. History tổng hợp theo từng phiên đã lưu, gồm cả lượt bị ẩn do lọc bookmark. Khi thay model hoặc URL, kiểm tra lại đơn giá.

Export session tạo tệp .mcplens, che một số trường xác thực thông dụng. Rà soát nội dung trước khi gửi. Import session nhận tệp này và JSON capture/agent trace phiên bản cũ, tối đa 64 MiB. Import tạo bản sao độc lập để xem lại, không thực thi tool.

## MCP Analytics

Mở Analytics hoặc `/?performance=1`. Lens lưu số đo vào SQLite khi mỗi tools/call kết thúc, gồm cả replay. Phiên import và bản sao wire trong chat không được tính. Refresh cập nhật báo cáo.

- Bấm Calls hoặc Success để xem danh sách tất cả call hoặc chỉ call thành công. Agent calls, Chats và Calls / chat mở danh sách các call liên kết với hội thoại. Mỗi trang có tối đa 50 call. Bấm thời điểm để inspect.
- P50/P95/P99 theo nearest rank, tính cả call lỗi. Với ít mẫu, P99 có thể bằng giá trị lớn nhất. Chọn số đo để mở mẫu tương ứng trong Live traffic hoặc Inspector nếu mẫu đã rời RAM.
- Kích thước JSON-RPC tính theo byte UTF-8 sau serialize. Token ước tính bằng tổng byte JSON của arguments và result/error chia 4, làm tròn lên mỗi call. Đây là chỉ báo tương đối, không dùng tính phí.
- Repeats đếm các lần lặp cùng server, tool và arguments trong một lượt agent hoặc một phiên traffic. Thứ tự key của object được bỏ qua. Call lặp có thể có chủ đích. Empty results đếm phản hồi thành công rỗng hoặc chỉ có text trắng và không có structuredContent hữu ích.
- Calls/chat chia số call liên kết tới chat đã lưu cho số chat có dùng tool đó trong khoảng đang xem.

Xem [đề xuất roadmap](../ROADMAP.md) để biết cả các hạng mục dự kiến.

## Tool explorer

Mở `/?optimizer=1` để xem các tool từ Direct client. Catalog đầy đủ giả định bật tất cả tool. Ngân sách Agent dùng chính hàm tạo function definitions của Playground, tính theo danh sách đã bật, gồm alias và mô tả server. Mỗi 4 byte JSON UTF-8 tương đương khoảng 1 token. Các số liệu này không bao gồm prompt, lịch sử hoặc phần định dạng riêng của nhà cung cấp model.

Lens phân tích khi chọn tool. Gợi ý về tên, mô tả, parameter và từ khoá trùng là heuristic. Chúng không phải kết luận vi phạm giao thức. Tham khảo [MCP tool annotations](https://modelcontextprotocol.io/specification/2025-03-26/changelog) và [structured content](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#structured-content).

Lens lấy tối đa 30 mẫu gần nhất theo tên server ghi trong traffic và tên tool. Các endpoint cùng hostname hoặc lệnh stdio trùng tên có thể dùng chung tập mẫu. Schema dùng kiểm tra là bản hiện tại, có thể khác lúc capture. Trường null và dữ liệu trùng được thống kê riêng cho mẫu đang chọn. Mỗi bảng hiển thị tối đa 50 trường lớn nhất. Phân tích giá trị lồng nhau gộp các phần tử mảng theo đường dẫn, tối đa 50.000 node và 30 cấp. Không cộng các bảng với nhau vì chúng mô tả cùng payload.

## Agent evaluations

Mở **Evaluations** hoặc `/?eval=1`. Tạo bộ tối đa 200 prompt. Với mỗi prompt, để trống tool nếu kỳ vọng model trả lời trực tiếp hoặc thêm chuỗi tool theo đúng thứ tự. Arguments trống nghĩa là bỏ qua so sánh arguments. JSON được so sánh toàn bộ, không phụ thuộc thứ tự key. Có thể yêu cầu câu trả lời chứa một chuỗi cụ thể (phân biệt hoa thường).

- Tool definitions lấy từ danh sách được phép của Playground. Agent chạy trong chat riêng với tool giả lập. Trong **Answer check & mock data**, dùng **Insert expected tool IDs** rồi điền kết quả JSON cho từng tool. Mỗi tool nhận cùng một kết quả cho mọi lần gọi trong case, mặc định `{"ok":true}`.
- **Compare A/B & pricing** cho phép chọn provider và model riêng cho A và B. B mặc định dùng A. B có thể thay model ID và/hoặc mô tả theo tool ID. Thay đổi chỉ có hiệu lực trong lần đánh giá đó. Mỗi case chạy lần lượt A rồi B. **Improved** là A trượt, B đạt. **Regressed** là A đạt, B trượt.
- **Review run** hiển thị số request tối đa. Chỉ xác nhận khi sẵn sàng gửi prompt, định nghĩa tool và dữ liệu giả lập tới LLM. Có thể phát sinh phí. Chi phí ước tính dùng đơn giá USD mỗi triệu token nhập vào và usage do provider báo cáo. Không cộng phần giảm giá cache. Thời gian gồm các lượt gọi LLM và xử lý mock, không đo thời gian server thật.
- **Save suite** lưu bộ câu hỏi theo tên trong SQLite. Giữ 30 lần chạy gần nhất độc lập với retention của Capture History. Giới hạn 1 MiB mỗi suite và 12 MiB kết quả mỗi lần chạy. Phần trả lời trong báo cáo giới hạn 8.000 ký tự. JSON export có thể chứa dữ liệu nhạy cảm.

## Agent Run Insights

Trong Agent Playground, chọn lượt đã kết thúc và bấm **Insights** cạnh **Waterfall**. Trong History, bấm **Insights** tại từng lượt chat. Bộ phân tích đọc trace cục bộ khi mở, không chạy lại tool hay gọi LLM. Bấm nhận định để mở bước chính hoặc chọn một bước liên quan trong danh sách. Các bước giữ nguyên số thứ tự của trace gốc.

- **Critical** gồm lỗi model, hết hạn session, rate limit và lỗi thực thi. **Warning** gồm tham số không hợp lệ, nhóm từ 10 lần gọi, phản hồi lớn, gọi trùng, context tăng mạnh và các payload bị cắt. **Info** gồm tỷ lệ token được cache khi đủ số liệu.
- Dung lượng gửi sang LLM ước tính theo 4 byte/token, mỗi kết quả tool chỉ tính một lần. Kiểm tra trường tài chính chỉ đối chiếu tên chỉ số trong prompt với key cấp đầu trong ít nhất 5 kết quả cùng tool. Kiểm tra tên khác và trường lồng nhau trước khi kết luận.
- Các nhận định là gợi ý điều tra. Lens không tự chấm tính đúng của câu trả lời, chặn tool hay gửi lại yêu cầu.

## Waterfall Timeline

Trong Agent Playground, chọn trace đã kết thúc rồi mở **Waterfall**. Trong History, mỗi lượt chat có nút Waterfall riêng. Các thanh dùng chung một trục thời gian, bấm từng dòng để mở payload. TTFT tính từ lúc gửi yêu cầu đến khi Lens nhận delta streaming đầu tiên chứa văn bản, tên hàm hoặc arguments. Response không streaming và trace cũ thiếu mốc này được giữ nguyên dưới dạng LLM unsplit. MCP là khoảng thời gian giữa request và response quan sát được. Lens / overhead là phần dư theo đồng hồ thực, gồm khoảng trống giữa các bước và chi phí xử lý cục bộ. Không dùng số này làm thời gian CPU. Với các bước chồng lấn, tổng thời lượng từng nhóm có thể lớn hơn thời gian toàn trace.

## MCP Protocol Validator

Chọn một call trong Live traffic hoặc mở một phiên traffic trong History, rồi bấm **Validate session**. Việc kiểm tra chạy cục bộ khi có yêu cầu, kể cả với phiên import. Bấm tên method ở từng dòng để xem JSON. Phiên bản dùng cho liên kết đặc tả được lấy từ kết quả initialize. Nếu thiếu handshake, báo cáo chỉ cung cấp kiểm tra chung và không suy đoán phiên bản.

- **Error** cho quy tắc bắt buộc, **Warning** cho khuyến nghị và **Suggestion** cho nhận xét của Lens. Transport, JSON-RPC và Tool là các lỗi quan sát được trong cuộc gọi, được đếm riêng.
- Các kiểm tra bao gồm [lifecycle](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle), [JSON-RPC](https://modelcontextprotocol.io/specification/2025-11-25/basic), [tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools), [progress](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/progress), [cancellation](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/cancellation) và [pagination](https://modelcontextprotocol.io/specification/2025-11-25/server/utilities/pagination). Schema đối chiếu theo tools/list trong phiên, không tải schema tham chiếu từ mạng.
- Đây là kiểm tra một phần trên các JSON message đã ghi nhận. Không kiểm tra raw frame lỗi, HTTP header, hoặc chứng nhận tuân thủ toàn bộ đặc tả. Session có thể bị chia do giới hạn lưu trữ, HTTP exchange hoặc retention. Báo cáo tối đa 500 dòng chi tiết và dừng sau 8 giây.

## Replay, Collections & Schema versions

Trong Live traffic hoặc History, chọn `tools/call` → **Replay & Compare**. Có thể sửa arguments, chọn server khác có cùng tên tool, xem thời gian, dung lượng, token ước tính và số phần tử nếu nhận diện được danh sách. **Ignore keys or JSON paths** chấp nhận tên key toàn cục hoặc đường dẫn đúng như diff hiển thị, cách nhau bằng dấu phẩy. Ví dụ `timestamp, requestId, $.meta.traceId`. Diff cũng mở JSON nhúng trong chuỗi text.

**Save as test case** lưu result gốc hoặc mẫu After cùng arguments của mẫu đó. Có thể chỉnh arguments trước khi lưu, result kỳ vọng vẫn giữ nguyên. SQLite lưu dữ liệu thô đến khi xoá case, tách khỏi retention của capture. Mỗi collection tối đa 24 MiB.

Trong **Collections** chọn server đã kết nối qua Direct client. **Name environment** gắn tên như Dev hoặc Staging với slot và dấu vân tay của cấu hình kết nối. Tên không lưu lại credential. Đổi endpoint hoặc command làm profile cũ không khả dụng. Khi đổi tài khoản trên cùng endpoint cần tự xác nhận lại môi trường. **Run selected** gọi thật lần lượt theo policy từng tool, Stop dừng sau call hiện tại. Một kết quả lỗi chỉ có thể pass nếu baseline cũng là lỗi và diff khớp. Kết quả batch hiển thị tạm thời, từng call vẫn được lưu trong History.

Trong **Schema versions** chụp snapshot các tool đang kết nối rồi so với snapshot khác hoặc catalog hiện tại. Nên refresh tools trước khi chụp. Lens đánh dấu rủi ro mất tool, trường bị xoá, thay đổi type, required, enum và một số ràng buộc object. Đây là kiểm tra heuristic, cần xem diff cho các schema phức tạp.

### CLI / CI

Workflow [MCP Lens regression](../.github/workflows/regression.yml) chạy các bộ test Node và Playwright trên macOS cho pull request và khi đẩy lên main bằng server giả lập cục bộ. Workflow không truy cập Keychain cá nhân hoặc chạy collection trên môi trường thật.

Với Lens đã chạy trên cùng máy, tạo collection và profile dành riêng cho test trước. Lệnh sau thực thi các call thật được phép tự chạy trên môi trường Dev.

```sh
node scripts/regression.js "Regression" "Dev" 4318
```

CLI xuất JSON tóm tắt, không in payload. Exit 0 khi tất cả pass, 1 nếu có fail, lỗi hoặc bỏ qua vì cần duyệt, 2 nếu lỗi cấu hình. Không tự cấp quyền hoặc tự kết nối server.

## Debug trong Agent Playground

Bật **Break before each tool** trước khi gửi prompt. Lens sẽ dừng ở từng tool được model chọn, kể cả tool được phép tự chạy. **Minimize** đóng hộp thoại nhưng vẫn giữ breakpoint. Chọn **Inspect paused call** để mở lại. Sau 5 phút không có quyết định, Lens dừng lượt chạy.

- **Run on the connected server** cho phép sửa arguments JSON và xác nhận bằng **Approve & run once**. Request trong trace lưu cả `originalArguments` lẫn arguments đã gửi. Chỉ bấm khi chấp nhận tác động thật của tool.
- **Mock response** nhận MCP result có mảng `content`. **Empty result** trả mảng rỗng. **Tool error** trả `isError` cùng thông báo tự chọn. **Simulate timeout** đợi rồi gửi lỗi timeout cho model. Các chế độ này không gửi request tới MCP server, có thể cấu hình độ trễ từ 0 đến 60.000 ms.
- Kết quả mô phỏng được gửi tới nhà cung cấp LLM trong lượt hiện tại. Lượt tiếp theo quay về ngữ cảnh trước lượt có mô phỏng. Trace, History và Waterfall đánh dấu bước mô phỏng. **Stop** huỷ được thời gian chờ. Breakpoint áp dụng trong Playground, không can thiệp proxy ngoài Lens.

## Điều hướng

- **Monitor** gồm Overview (24 giờ), Live traffic và History.
- **Develop** gồm Direct client, Tool explorer, Agent Playground và Replay & compare. Có thể mở trực tiếp một phiên traffic đã lưu để replay.
- **Analyze** gồm Analytics, Token usage và Protocol validator. Token usage tổng hợp số liệu do provider báo theo model, bao gồm test kết nối và bỏ qua các bản import, lượt đánh giá. Chi phí chỉ cộng những lượt có đơn giá và usage đầy đủ.
- **Test** gồm Collections và Evaluations. Settings mở lại các trình cấu hình tương ứng, không tạo thêm bản sao của cấu hình.

## Benchmarks cho MCP chứng khoán

Mở [Benchmarks](http://127.0.0.1:4318/?benchmarks=1) trong nhóm Test. Tính năng này chạy cùng bộ prompt trên nhiều MCP thật, kể cả khi tên tool, số tool và schema khác nhau. Evaluations vẫn dùng kết quả mock.

1. Thêm server trong **Direct client** và đặt tên dễ nhận biết. Trong **Manage server → Permissions**, kiểm tra quyền của từng tool. Catalog của server đã kết nối nhưng tắt cho Agent vẫn xem được trong **Capabilities**.
2. Chọn ít nhất hai server. **Capabilities** đối chiếu 14 nhóm nghiệp vụ bằng từ khoá trong tên, tiêu đề và mô tả. Bấm một ứng viên để xem định nghĩa. Đó là gợi ý cần xác nhận, đặc biệt với tool đa năng hoặc mô tả viết tắt. Xem catalog không gọi LLM.
3. Trong **New benchmark**, chọn model dùng chung, số lần lặp và đơn giá nếu có. Test mặc định dùng provider và model từ Settings. Chọn provider khác hoặc nhập ID model để thay đổi riêng cho suite. **Read-only tools only** chỉ chọn những tool Agent được dùng có readOnlyHint bằng true và không khai báo destructiveHint bằng true. Đây là khai báo của server. Kiểm tra kỹ quyền trước khi chạy. Tắt bộ lọc có thể làm phát sinh thao tác ghi. **Ask** vẫn cần duyệt từng lần, **Auto-run** có thể chạy ngay.
4. **Add examples** bổ sung sáu tác vụ mẫu. **Paste prompts** nhận mỗi dòng một câu hỏi. Có thể lưu lại bằng **Save suite**. Kiểm tra tên các server sau khi tải lại vì suite tham chiếu vị trí kết nối. Tối đa 200 câu hỏi, 20 lần lặp và 2.000 lượt thực thi. Số lượt bằng số server nhân số câu hỏi nhân số lần lặp.
5. **Review & run** hiển thị số lượt, tool, số lần gọi judge dự kiến và chi phí tham khảo trước khi chạy. Giá ước tính giả định 2 vòng, khoảng 1.500 token kết quả tool và 500 token đầu ra mỗi lượt, cộng 1.000 token vào và 150 ra mỗi lượt chấm bằng model. Đây không phải giới hạn chi phí. Các request có thể phát sinh phí LLM và phí dịch vụ MCP. **Stop benchmark** dừng các lượt sau. Tool đã gửi có thể đã thực thi.
6. **Reports → Compare traces** cho xem câu trả lời, từng request và response, Waterfall và Raw → LLM cạnh nhau. **Use suite** nạp lại kịch bản để thử bản mới. Kiểm tra dữ liệu trước khi chia sẻ **Export report**. File JSON gồm prompt, tiêu chí, snapshot catalog và số liệu tổng hợp từng lượt, không kèm toàn bộ trace.

**Reports → Performance insights** xếp hạng từng tool theo server. Bảng cộng token trên các lần gọi, ước tính 4 byte/token và chỉ tính mỗi kết quả gửi sang LLM một lần. Tỷ trọng tính riêng trong từng server. Thời gian MCP không gồm thời gian chờ duyệt hay chạy LLM. Dấu gạch ngang cho biết thiếu dữ liệu đo.

Chọn tên tool để xem nhận định và gợi ý cần kiểm chứng. **Open trace** mở đúng case, lần lặp và bước đã chọn. Với chỉ số thời gian, Lens chọn lần gọi chậm nhất. Với token, Lens chọn phản hồi lớn nhất theo cột đang xếp hạng. Report cũ được phân tích từ trace cục bộ, không chạy lại MCP hay LLM.


### Judge Inspector và đánh giá thủ công

Trong **Reports → Test cases**, mở **Judge Inspector** ở ô của server và lượt chạy cần đánh giá. Có thể mở cùng cửa sổ từ **Compare traces**.

- **Review history** lưu từng quyết định. Chọn một lần chấm để xem lý do, **Raw request** và **Raw response** (JSON, SSE hoặc lỗi HTTP). Dùng chế độ Tree để tìm key và value. Report cũ chỉ có điểm và lý do nếu chưa ghi payload.
- **Re-judge** gửi câu hỏi, tiêu chí và câu trả lời đã lưu đến model và endpoint hiển thị. Có thể chỉnh tiêu chí cho riêng lần chấm này. Mỗi lần bấm có thể phát sinh chi phí Judge. Không gọi lại MCP hoặc agent. Các kiểm tra cố định như đơn vị, thời điểm và sai số vẫn áp dụng. Lần chấm không kết luận được sẽ giữ quyết định đã có.
- **Manual review** yêu cầu lý do khi chọn Pass, Fail hoặc Inconclusive. Điểm thủ công được ưu tiên, kể cả sau khi chấm lại. Chọn **Restore automatic verdict** và ghi lý do để dùng lại điểm tự động.
- Payload Judge lưu trong SQLite cùng vòng đời với report, không kèm header xác thực. File export report chứa lý do và lịch sử đánh giá nhưng không kèm raw payload Judge. Hãy kiểm tra nội dung trước khi chia sẻ.

### Cách chấm

Mỗi lượt dùng context LLM mới, cùng system prompt và chỉ cung cấp tool của một server. Lens luân phiên server chạy trước. Kết nối MCP hiện tại và cache phía nhà cung cấp vẫn được sử dụng. Nếu đổi kết nối, catalog hoặc quyền, lượt liên quan bị chặn. Thời gian P50/P95 lấy theo nearest rank trên các lượt có trả lời, trừ thời gian chờ duyệt. Số token của catalog và payload ước tính theo 4 byte UTF-8/token. Token đầu vào, đầu ra và chi phí thực thi dựa trên usage và đơn giá. Phí judge tách riêng.

- Tool-backed answer yêu cầu agent hoàn thành với câu trả lời và có kết quả tool thành công được chuyển sang LLM. Không có kết quả như vậy hoặc lỗi thực thi sẽ bị đánh trượt. Lượt hoàn thành nhưng thiếu tiêu chí được ghi Ungraded. Dùng bộ câu hỏi cần dữ liệu MCP.
- **Answer contains** kiểm tra chuỗi con, không phân biệt hoa thường. Với số liệu, nên dùng **Expected number** kèm đơn vị, sai số tuyệt đối cho phép và ngày chuẩn. Lens yêu cầu JSON cùng đơn vị và kiểm tra giá trị, đơn vị, ngày. Chỉ đơn vị được thêm vào prompt, không tiết lộ đáp án. Ghi rõ mã, kỳ, tiền tệ và cơ sở điều chỉnh giá trong câu hỏi. Lens không tự quy đổi hoặc xác thực nguồn tham chiếu.
- **Judge reference / rubric** dùng khi bật chấm bằng model. Chọn **Test model ID** cho agent và **Judge model ID** cho bước chấm. Mặc định **Use Test provider** dùng chung kết nối. Bỏ chọn để chọn provider khác từ Settings. ID nhập trong suite được ưu tiên, tiếp theo là Default judge model của provider được chọn. Nếu chưa đặt, Judge dùng model Test khi dùng chung kết nối hoặc model mặc định của provider riêng. Đơn giá chỉ dùng chung khi cùng kết nối và cùng model. Nếu khác provider, nhập đơn giá riêng cho từng bên dù ID giống nhau. Model chấm nhận một request riêng không có tool với câu hỏi, câu trả lời và rubric, không kèm tên server riêng. Judge có thể sai hoặc trả kết quả không xác định. Kiểm tra số và chuỗi vẫn áp dụng độc lập.
- Tỷ lệ null tính trên giá trị lá của structuredContent hoặc một block text JSON, duyệt tối đa 50.000 nút, sâu 32 cấp mỗi lượt. Trường thiếu khác với giá trị null. Các finding về độ lớn, lỗi và gọi lặp là gợi ý để xem lại trace.

### Lưu trữ

SQLite local lưu suite và từng báo cáo kèm snapshot, quyền, trace thô cho tới khi xoá báo cáo. **Delete report** không xoá suite và bản ghi Live traffic trong History có retention riêng. Khi restart giữa chừng, báo cáo ghi interrupted và giữ các lượt đã lưu. Không tự động chạy lại. Lưu ý thư mục lưu trữ không mã hoá payload. Chế độ ephemeral chỉ dùng RAM.


### Kết nối model và lọc danh sách

Test và Judge chọn từ danh sách provider chung trong Settings. Lens đọc lại các kết nối cũ của Playground, Test và Judge khi khởi động. Chế độ ephemeral chỉ giữ key trong RAM. Suite lưu lựa chọn dùng chung và model, không lưu API key. Khi nạp lại suite, hãy kiểm tra URL trong **Review & run** vì hồ sơ provider hiện tại có thể đã đổi. Để trống key giữ key cũ cho đúng URL. Xoá provider trong Settings ảnh hưởng tới mọi suite chọn provider đó.

Với provider tùy chỉnh, sau **Fetch models**, các màn chọn model mặc định ẩn một số ID chuyên về ảnh, âm thanh, embedding, moderation, các bản theo ngày khi đã có alias và các model có ngày ngừng hoạt động đã công bố. Trong Settings hoặc Benchmarks, bật **Show all models** để xem đầy đủ danh sách Lens nhận được, tối đa 5.000 ID. Có thể gõ tìm kiếm hoặc nhập ID thủ công. Đây là bộ lọc gợi ý vì [OpenAI List models](https://developers.openai.com/api/reference/resources/models/methods/list) không xác nhận khả năng gọi tool.
