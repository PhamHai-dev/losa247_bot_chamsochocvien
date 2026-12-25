# losa247_bot_chamsochocvien

## APA.AI — Chatbot AI Chăm Sóc & Hỗ Trợ Học Viên (Facebook + Zalo Cá Nhân)

Hệ thống Chatbot AI nội bộ cho trung tâm đào tạo **APA**, hỗ trợ:
1. **Giải đáp Q&A trong nhóm Messenger lớp & nhóm Zalo bộ môn / nhóm hỗ trợ Plugin–Tool** (trigger `@APA.ai`, từ khóa hoặc reply; gom cụm tin nhắn rời rạc 15–60s; truy xuất RAG có kiểm duyệt theo đúng khóa/lớp; không bịa đáp án).
2. **Chuyển tiếp Giảng viên / Trợ giảng / CTV (Human Handoff)**: tự động tạo Ticket đúng lớp, khóa AI khi nhân sự tiếp nhận, chặn công khai thông tin nhạy cảm (học phí, điểm số, SĐT) trong nhóm.
3. **Chăm sóc & Khảo sát Feedback tự động**: chạy theo mốc học trên kênh Zalo riêng đã được học viên đồng ý (consent/opt-out), giãn cách chống spam, AI trích xuất JSON có cấu trúc (`explicit_rating = null` nếu học viên không tự chấm điểm) và cảnh báo đỏ tức thì qua Telegram khi có phản hồi tiêu cực.

## Kiến trúc hệ thống

```text
[Facebook Cá nhân] ──► fb-connector (Python + fbchat-muqit + Proxy VN) ──┐
                                                                          ├──► [BOT Core (Python/FastAPI)]
[Zalo Cá nhân]     ──► zalo-connector (Node.js/TS + zca-js)             ──┘       ├── Redis (Dedupe + Debounce + Queue)
                                                                                  ├── Celery Worker + Beat (Flush + Care)
                                                                                  ├── PostgreSQL + pgvector (23 bảng + RAG)
                                                                                  ├── LLM Gateway (Gemini / OpenAI / OpenRouter)
                                                                                  └── Telegram Alert + Admin Web (Next.js)
```

## Cấu trúc thư mục

- `contracts/events.schema.json` — Hợp đồng sự kiện JSON dùng chung (ARC-14) giữa 2 Connector và BOT Core.
- `services/bot-core/` — Trái tim hệ thống: FastAPI, SQLAlchemy 2.0 (23 bảng), Redis idempotency & debounce buffer, Intent Router, Sensitive Data Guard, RAG pgvector, LLM Gateway, Human Handoff, Care Scheduler & Feedback Extractor.
- `services/fb-connector/` — Adapter Facebook cá nhân (`togashigreat/fbchat-muqit`), hỗ trợ Proxy VN tĩnh, `MOCK_MODE` để test POC, chặn DM E2EE mặc định cho đến khi POC xác nhận.
- `services/zalo-connector/` — Adapter Zalo cá nhân (`RFS-ADRENO/zca-js`), hỗ trợ Cookie+IMEI+UA, phát hiện xung đột phiên web, `MOCK_MODE` để test POC.
- `services/admin-web/` — Giao diện quản trị (Next.js + TypeScript): trạng thái 2 kênh, Kill Switch từng tài khoản/nhóm, Ticket Inbox và thống kê Feedback.
- `docker-compose.yml` — Khởi chạy toàn bộ stack (PostgreSQL/pgvector, Redis, BOT Core, Celery Worker/Beat, 2 Connector, Admin Web).

## Chạy nhanh giai đoạn POC (Chế độ Mock không cần Cookie/Key thật)

1. Sao chép file cấu hình mẫu:
   ```bash
   cp .env.example .env
   ```
2. Khởi chạy bằng Docker Compose:
   ```bash
   docker compose up --build
   ```
3. Kiểm tra sức khỏe dịch vụ:
   - BOT Core API Docs: `http://localhost:8000/docs`
   - FB Connector Health: `http://localhost:8001/health`
   - Zalo Connector Health: `http://localhost:8002/health`
   - Admin Dashboard: `http://localhost:3000`

4. Gửi thử sự kiện giả lập qua `POST http://localhost:8000/events/messages` (kèm header `X-Service-Token`).

## Nguyên tắc bảo mật bắt buộc

- **KHÔNG** commit `.env`, API key, Cookie Facebook (`fb_cookies.json`) hoặc Cookie/IMEI Zalo (`zalo_session.json`) lên Git.
- **TUYỆT ĐỐI KHÔNG** gắn bot vào tài khoản Facebook chính `APA Học viên`.
- Không bật gửi tin tự động trên bất kỳ capability nào chưa đạt kiểm chứng POC (`capabilities.can_send_dm = false` mặc định trên Facebook).
