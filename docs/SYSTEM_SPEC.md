# ĐẶC TẢ HỆ THỐNG — ÔN TẬP Ở NHÀ (WEB APP ÔN TẬP & LUYỆN THI GIA ĐÌNH)

**Phiên bản hiện tại:** v1.0 (MVP đã triển khai hoàn chỉnh Phase 1–6)  
**URL Production:** `https://onthi.tuancuong20-05.workers.dev`  
**Đối tượng sử dụng:** Phụ huynh (Quản trị) và Học sinh Tiểu học / THCS  
**Ngôn ngữ giao diện:** 100% tiếng Việt tự nhiên (trừ nội dung học thuật môn Tiếng Anh)

---

## 1. Tổng quan & Mục tiêu sản phẩm

**Ôn Tập Ở Nhà** là ứng dụng web gọn nhẹ giúp gia đình tự ôn tập bám sát đề cương trên trường:
- **Nạp đề siêu tốc:** Phụ huynh dán trực tiếp dữ liệu JSON chuẩn (có kiểm tra lỗi tức thì và Xem trước trực tiếp) thay vì nhập tay từng câu.
- **Truy cập tối giản:** Học sinh chọn tên của mình để vào làm bài ngay (không cần mật khẩu); Phụ huynh mở khóa khu vực quản trị bằng **mã PIN**.
- **Chấm điểm tự động + AI chấm tự luận:** Chấm tức thì trắc nghiệm/điền khuyết; gọi nội bộ `llm-gateway-ketoan` chấm và nhận xét tiếng Việt cho câu tự luận, đồng thời cho phép Phụ huynh ghi đè điểm cuối cùng.
- **Trải nghiệm đa thiết bị (Mobile-First):** Tối ưu cho Điện thoại dọc, Máy tính bảng và PC; tự động phóng to cỡ chữ và nút chạm cho học sinh Tiểu học (`grade <= 5`).

---

## 2. Kiến trúc kỹ thuật & Hạ tầng Cloudflare

Hệ thống vận hành theo mô hình **Full-stack Single Worker** trên Cloudflare Workers.

| Thành phần | Công nghệ / Cấu hình thực tế |
| :--- | :--- |
| **Frontend (SPA)** | React 19 + Vite + TypeScript + Tailwind CSS v4 (Static Assets phục vụ từ `./dist` với fallback SPA) |
| **Backend API** | Cloudflare Workers + Hono (TypeScript) + Zod validation (`run_worker_first = ["/api/*"]`) |
| **Cơ sở dữ liệu** | Cloudflare D1 (`onthi-db`, ID: `22dae8ce-88d0-4534-848a-42f5752182b2`, binding: `DB`) |
| **AI Chấm tự luận** | Service Binding `LLM_GATEWAY` -> Worker `llm-gateway-ketoan` (`POST https://internal/generate`) |
| **Secrets Cloudflare** | `PARENT_PIN` (mã PIN Phụ huynh), `SESSION_SECRET` (khóa ký cookie HMAC-SHA256), `GATEWAY_SECRET` (tùy chọn cho `X-Gateway-Secret`) |
| **Tự động khởi tạo DB** | 2 lớp: `scripts/cf-build-d1.mjs` (build-time) + `src/worker/db/ensureSchema.ts` (runtime auto-init) |

### Cấu trúc thư mục mã nguồn

```text
├── migrations/
│   ├── 0001_init.sql                 # Khởi tạo 4 bảng D1 và 3 chỉ mục
│   └── 0002_seed.sql                 # Dữ liệu mẫu 2 hồ sơ học sinh (Lớp 2 & Lớp 6)
├── scripts/
│   └── cf-build-d1.mjs               # Script chạy migration D1 cho local / CI
├── src/
│   ├── shared/
│   │   └── types.ts                  # Kiểu dữ liệu dùng chung Frontend & Backend
│   ├── worker/
│   │   ├── index.ts                  # Entry Hono app, auto-init D1, mount routes & Static Assets
│   │   ├── types.ts                  # Khai báo Cloudflare Bindings & Variables
│   │   ├── db/ensureSchema.ts        # Đảm bảo đủ bảng D1 ở runtime
│   │   ├── middleware/auth.ts        # Xác thực HttpOnly cookie HMAC-SHA256 (hạn 7 ngày)
│   │   ├── routes/
│   │   │   ├── auth.ts               # /api/auth/*
│   │   │   ├── admin.ts              # /api/admin/* (khóa bởi requireParentAuth)
│   │   │   └── public.ts             # /api/* (học sinh & nộp bài)
│   │   └── services/
│   │       ├── validator.ts          # Kiểm tra JSON đề thi bằng Zod + chuyển đổi payload
│   │       ├── grader.ts             # Chấm 4 dạng câu hỏi, làm lại câu sai, quy đổi thang 10
│   │       └── llmGrader.ts          # Gọi LLM_GATEWAY chấm tự luận (timeout 15s, Promise.allSettled)
│   └── client/
│       ├── main.tsx, App.tsx, index.css
│       ├── lib/                      # api.ts, router.tsx, format.ts, examValidator.ts
│       ├── hooks/useExamDraft.ts     # Auto-save localStorage, đồng hồ đếm ngược, online/offline
│       ├── components/               # PinModal, ExamJsonEditor, QuestionCard, QuestionNavDrawer, ImageZoomModal
│       └── pages/                    # HomePage, StudentDashboard, ExamRunnerPage, ResultPage, AdminPage
└── wrangler.toml
```

---

## 3. Mô hình Cơ sở dữ liệu (Cloudflare D1 — 4 Bảng cốt lõi)

1. **`students`**: `id`, `name`, `grade`, `created_at`
2. **`exams`**: `id`, `student_id`, `subject`, `title`, `time_limit` (phút, `0` = không giới hạn), `question_count`, `created_at`, `updated_at`
3. **`questions`**: `id`, `exam_id`, `order_index`, `type` (`single` | `multi` | `tf` | `essay`), `content`, `image_url`, `payload_json`, `explain`
4. **`attempts`**: `id`, `exam_id`, `student_id`, `status` (`graded` | `pending_ai`), `score` (thang 10), `earned_points`, `max_points`, `duration_sec`, `answers_json`, `created_at`

**Chỉ mục:** `idx_exams_student`, `idx_questions_exam`, `idx_attempts_student_exam`.

---

## 4. Quy tắc Nghiệp vụ, Bảo mật & Chấm điểm

### 4.1. Bảo mật & Chống gian lận (Anti-Peek)
- **Ẩn đáp án tuyệt đối:** `GET /api/exams/:id/take` lọc bỏ hoàn toàn `answer`, `accepted`, `sample_answer`, `keywords`, `explain` trước khi trả về trình duyệt.
- **Bảo vệ API Quản trị:** Toàn bộ `/api/admin/*` yêu cầu cookie `onthi_parent_session` hợp lệ (ký `HMAC-SHA256`, `HttpOnly`, `SameSite=Lax`, hạn 7 ngày). So sánh mã PIN theo thời gian hằng số (băm SHA-256).

### 4.2. Quy tắc chấm 4 dạng câu hỏi
| Mã loại | Dạng câu hỏi | Quy tắc tính điểm |
| :--- | :--- | :--- |
| `single` | Trắc nghiệm 1 đáp án | Đúng = `1.0`; sai/bỏ trống = `0`. |
| `multi` | Trắc nghiệm nhiều đáp án | Chọn đúng và đủ toàn bộ ý = `1.0`; thiếu hoặc dư = `0`. |
| `tf` | Đúng / Sai (1 ý hoặc nhiều ý) | Chia đều điểm theo số ý (VD: 4 ý thì mỗi ý đúng = `0.25`). |
| `essay` (`exact: true`) | Điền khuyết / Trả lời ngắn | So khớp sau khi chuẩn hóa `normalizeText()` (bỏ khoảng trắng thừa, không phân biệt hoa/thường, chuẩn hóa dấu phẩy/chấm thập phân). |
| `essay` (`exact: false`) | Tự luận dài (AI chấm) | Bỏ trống = `0` điểm (không gọi AI). Có nội dung -> gọi `LLM_GATEWAY` chấm mốc `0 | 0.25 | 0.5 | 0.75 | 1` kèm nhận xét tiếng Việt. Lỗi/timeout -> `pending_ai` (không chặn nộp bài). |

- **Điểm tổng thang 10:** `Math.round((earned_points / max_points) * 100) / 10`.
- **Phụ huynh ghi đè điểm:** Nếu có `parent_score`, hệ thống ưu tiên dùng `parent_score` thay `ai_score` và tự tính lại điểm tổng.

### 4.3. Tích hợp `llm-gateway-ketoan`
- Endpoint nội bộ: `POST https://internal/generate` (qua Service Binding `LLM_GATEWAY`, có gửi `X-Gateway-Secret` nếu cấu hình `GATEWAY_SECRET`).
- Payload: `{ profile: "text_json", systemPrompt, userPrompt, jsonMode: true, temperature: 0.1, maxTokens: 500 }`.
- Xử lý song song qua `Promise.allSettled` với timeout `15 giây/câu`.

---

## 5. Danh sách API chính

### Nhóm Hệ thống & Xác thực
- `GET /api/health` — Kiểm tra kết nối D1 và số lượng hồ sơ học sinh.
- `POST /api/auth/login` | `POST /api/auth/logout` | `GET /api/auth/me`

### Nhóm Học sinh (Public)
- `GET /api/students`
- `GET /api/students/:id/exams?subject=`
- `GET /api/students/:id/attempts`
- `GET /api/exams/:id/take` *(Anti-Peek)*
- `POST /api/attempts` *(hỗ trợ `retry_question_ids` cho chế độ làm lại câu sai)*
- `GET /api/attempts/:id`
- `POST /api/attempts/:id/regrade-ai`

### Nhóm Quản trị Phụ huynh (`/api/admin/*`)
- `GET / POST /api/admin/students`, `PUT / DELETE /api/admin/students/:id`
- `GET /api/admin/exams`, `POST /api/admin/exams/import`, `GET / PUT / DELETE /api/admin/exams/:id`
- `GET /api/admin/attempts`, `POST /api/admin/attempts/:id/regrade-ai`, `PATCH /api/admin/attempts/:id/override`

---

## 6. Sơ đồ 6 Màn hình & Trải nghiệm Đa thiết bị

| Mã | Route | Màn hình | Điểm nhấn UX |
| :---: | :--- | :--- | :--- |
| **M1** | `/` | Chọn người học | Thẻ chọn con to rõ + nút mở **Góc Phụ huynh**. |
| **M2** | `/hoc-sinh/:id` | Danh sách bài & Lịch sử | Lọc môn dạng pill, tự nhận diện bản nháp `localStorage` để hiện nút **Tiếp tục làm bài**. |
| **M3** | `/lam-bai/:examId` | Phòng làm bài | Auto-save (`onChange` / debounce 500ms), đồng hồ đếm ngược, cảnh báo offline, Zoom ảnh, Bottom Sheet (Mobile) / Sidebar 2 cột (PC/Tablet ngang). |
| **M4** | `/ket-qua/:attemptId` | Kết quả & Lời giải | Thang điểm 10, lọc *Chỉ xem câu sai*, nút *Làm lại các câu sai*, nhận xét AI, nút *Nhờ chấm lại* & *Sửa điểm* cho Phụ huynh. |
| **M5** | *(Modal)* | Nhập mã PIN Phụ huynh | Bàn phím số lớn cho Mobile/Tablet + hỗ trợ gõ bàn phím cứng & `Enter` trên PC. |
| **M6** | `/phu-huynh` | Góc Phụ huynh | 3 tab: *Đề thi (dán JSON + Xem trước 50/50)*, *Lịch sử & Chấm điểm*, *Hồ sơ các con*. |

**Thích ứng cỡ chữ theo cấp học:**
- **Tiểu học (`grade <= 5`):** Câu hỏi `20px–22px`, đáp án `18px–20px`, nút chạm tối thiểu `56px`.
- **THCS (`grade >= 6`):** Câu hỏi `17px–18px`, đáp án `16px`, nút chạm tối thiểu `48px`.
