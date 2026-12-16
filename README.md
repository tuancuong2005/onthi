# Ôn Tập Ở Nhà — Web App Ôn tập & Luyện thi Trực tuyến Gia đình

Ứng dụng web gọn nhẹ giúp Phụ huynh nạp nhanh đề cương ôn tập từ JSON và Học sinh (Tiểu học & THCS) luyện thi trực tuyến mượt mà trên Điện thoại, Máy tính bảng và Máy tính.

## Kiến trúc & Công nghệ

- **Mô hình:** Full-stack Single Worker trên Cloudflare Workers.
- **Frontend:** React 19 + Vite + TypeScript + Tailwind CSS (Mobile-First, tự động phóng to cỡ chữ và nút chạm cho học sinh Tiểu học `grade <= 5`).
- **Backend API:** Hono (TypeScript) + Zod validation + Anti-Peek payload filtering.
- **Cơ sở dữ liệu:** Cloudflare D1 (`onthi-db`) gồm 4 bảng: `students`, `exams`, `questions`, `attempts`.
- **Chấm tự luận AI:** Tích hợp nội bộ qua Cloudflare Service Binding `LLM_GATEWAY` trỏ tới Worker `llm-gateway-ketoan`.

## Cấu hình Hạ tầng & Biến môi trường

1. **Bindings trong `wrangler.toml`:**
   - `DB`: D1 database `onthi-db` (`22dae8ce-88d0-4534-848a-42f5752182b2`)
   - `LLM_GATEWAY`: Service Binding tới `llm-gateway-ketoan`
   - `ASSETS`: Phục vụ SPA từ `./dist`

2. **Secrets bắt buộc trên Cloudflare Worker:**
   ```bash
   npx wrangler secret put PARENT_PIN
   npx wrangler secret put SESSION_SECRET
