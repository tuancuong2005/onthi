# ĐẶC TẢ HỆ THỐNG — ÔN TẬP Ở NHÀ (WEB APP ÔN TẬP & LUYỆN THI GIA ĐÌNH)

**Phiên bản hiện tại:** v1.2 (MVP Phase 1–6 + CR_001 Dặn dò & TKB + CR_002 Học sinh tự nhập Dặn dò + CR_003 Mặc định Dặn dò & AI tách)  
**URL Production:** `https://onthi.tuancuong20-05.workers.dev`  
**Đối tượng sử dụng:** Phụ huynh (Quản trị) và Học sinh Tiểu học / THCS  
**Ngôn ngữ giao diện:** 100% tiếng Việt tự nhiên (trừ nội dung học thuật môn Tiếng Anh)

---

## 1. Tổng quan & Mục tiêu sản phẩm

**Ôn Tập Ở Nhà** là ứng dụng web gọn nhẹ giúp gia đình tự ôn tập bám sát đề cương trên trường:
- **Nạp đề siêu tốc:** Phụ huynh dán trực tiếp dữ liệu JSON chuẩn (có kiểm tra lỗi tức thì và Xem trước trực tiếp) thay vì nhập tay từng câu.
- **Truy cập tối giản:** Học sinh chọn tên của mình để vào làm bài ngay (không cần mật khẩu); Phụ huynh mở khóa khu vực quản trị bằng **mã PIN**.
- **Chấm điểm tự động + AI chấm tự luận:** Chấm tức thì trắc nghiệm/điền khuyết; gọi nội bộ `llm-gateway-ketoan` chấm và nhận xét tiếng Việt cho câu tự luận, đồng thời cho phép Phụ huynh ghi đè điểm cuối cùng.
- **Dặn dò GVCN, Thời khóa biểu & Việc mỗi ngày (`CR_001`, `CR_002`):** Quản lý TKB Thứ 2–Thứ 6 (tự động tô nền vàng môn học 1 ngày/tuần), danh sách Việc mỗi ngày reset theo ngày `UTC+7` và sổ Dặn dò dạng checklist hỗ trợ AI bóc tách trực tiếp tin nhắn Zalo của GVCN. Học sinh có thể tự thêm/sửa/xóa dặn dò do chính mình tạo (`created_by = 'student'`) kèm nhãn phân biệt nguồn tạo để Phụ huynh dễ đối soát.
- **Trải nghiệm đa thiết bị (Mobile-First):** Tối ưu cho Điện thoại dọc, Máy tính bảng và PC; tự động phóng to cỡ chữ và nút chạm cho học sinh Tiểu học (`grade <= 5`).

---

## 2. Kiến trúc kỹ thuật & Hạ tầng Cloudflare

Hệ thống vận hành theo mô hình **Full-stack Single Worker** trên Cloudflare Workers.

| Thành phần | Công nghệ / Cấu hình thực tế |
| :--- | :--- |
| **Frontend (SPA)** | React 19 + Vite + TypeScript + Tailwind CSS v4 (Static Assets phục vụ từ `./dist` với fallback SPA) |
| **Backend API** | Cloudflare Workers + Hono (TypeScript) + Zod validation (`run_worker_first = ["/api/*"]`) |
| **Cơ sở dữ liệu** | Cloudflare D1 (`onthi-db`, ID: `22dae8ce-88d0-4534-848a-42f5752182b2`, binding: `DB`) |
| **AI Gateway** | Service Binding `LLM_GATEWAY` -> Worker `llm-gateway-ketoan` (`POST https://internal/generate`) cho chấm tự luận & bóc tách tin nhắn Zalo |
| **Secrets Cloudflare** | `PARENT_PIN` (mã PIN Phụ huynh), `SESSION_SECRET` (khóa ký cookie HMAC-SHA256), `GATEWAY_SECRET` (tùy chọn cho `X-Gateway-Secret`) |
| **Tự động khởi tạo DB** | 2 lớp: `scripts/cf-build-d1.mjs` (build-time) + `src/worker/db/ensureSchema.ts` (runtime auto-init & nâng cấp cột an toàn) |

### Cấu trúc thư mục mã nguồn

```text
├── migrations/
│   ├── 0001_init.sql                 # Khởi tạo 4 bảng ôn thi cốt lõi và 3 chỉ mục
│   ├── 0002_seed.sql                 # Dữ liệu mẫu 2 hồ sơ học sinh (Lớp 2 & Lớp 6)
│   ├── 0003_planner.sql              # CR_001: Khởi tạo 4 bảng TKB, Việc mỗi ngày, Dặn dò & 3 chỉ mục
│   └── 0004_note_created_by.sql      # CR_002: Bổ sung cột created_by ('parent' | 'student') vào teacher_notes
├── scripts/
│   └── cf-build-d1.mjs               # Script chạy migration D1 cho local / CI
├── src/
│   ├── shared/
│   │   └── types.ts                  # Kiểu dữ liệu dùng chung Frontend & Backend
│   ├── worker/
│   │   ├── index.ts                  # Entry Hono app, auto-init D1, mount routes & Static Assets
│   │   ├── types.ts                  # Khai báo Cloudflare Bindings & Variables
│   │   ├── db/ensureSchema.ts        # Đảm bảo đủ 8 bảng D1 và cột created_by ở runtime
│   │   ├── middleware/auth.ts        # Xác thực HttpOnly cookie HMAC-SHA256 (hạn 7 ngày)
│   │   ├── routes/
│   │   │   ├── auth.ts               # /api/auth/*
│   │   │   ├── admin.ts              # /api/admin/* (khóa bởi requireParentAuth)
│   │   │   └── public.ts             # /api/* (học sinh, nộp bài, sổ dặn dò & tự nhập dặn dò)
│   │   └── services/
│   │       ├── validator.ts          # Kiểm tra JSON đề thi bằng Zod + chuyển đổi payload
│   │       ├── grader.ts             # Chấm 4 dạng câu hỏi, làm lại câu sai, quy đổi thang 10
│   │       ├── llmGrader.ts          # Gọi LLM_GATEWAY chấm tự luận (timeout 15s, Promise.allSettled)
│   │       └── noteParser.ts         # CR_001/CR_002: Gọi LLM_GATEWAY bóc tách tin nhắn Zalo GVCN theo TKB
│   └── client/
│       ├── main.tsx, App.tsx, index.css
│       ├── lib/                      # api.ts, router.tsx, format.ts, examValidator.ts
│       ├── hooks/useExamDraft.ts     # Auto-save localStorage, đồng hồ đếm ngược, online/offline
│       ├── components/               # PinModal, ExamJsonEditor, QuestionCard, QuestionNavDrawer, ImageZoomModal, AdminPlannerTab, StudentPlannerTab
│       └── pages/                    # HomePage, StudentDashboard, ExamRunnerPage, ResultPage, AdminPage
└── wrangler.toml
```

---

## 3. Mô hình Cơ sở dữ liệu (Cloudflare D1 — 8 Bảng)

### Nhóm Ôn tập & Luyện thi (4 bảng cốt lõi)
1. **`students`**: `id`, `name`, `grade`, `created_at`
2. **`exams`**: `id`, `student_id`, `subject`, `title`, `time_limit` (phút, `0` = không giới hạn), `question_count`, `created_at`, `updated_at`
3. **`questions`**: `id`, `exam_id`, `order_index`, `type` (`single` | `multi` | `tf` | `essay`), `content`, `image_url`, `payload_json`, `explain`
4. **`attempts`**: `id`, `exam_id`, `student_id`, `status` (`graded` | `pending_ai`), `score` (thang 10), `earned_points`, `max_points`, `duration_sec`, `answers_json`, `created_at`

### Nhóm Thời khóa biểu, Việc mỗi ngày & Dặn dò GVCN (`CR_001`, `CR_002` — 4 bảng bổ sung)
5. **`student_timetables`**: `student_id` (PK), `class_name`, `schedule_json` (`{"2": [...], ..., "6": [...]}`), `subject_notes`, `updated_at`
6. **`daily_habits`**: `id`, `student_id`, `title`, `order_index`, `is_active`, `created_at`
7. **`daily_habit_logs`**: `id`, `habit_id`, `student_id`, `log_date` (`YYYY-MM-DD`, giờ Việt Nam `UTC+7`), `completed_at` *(UNIQUE `habit_id, log_date`)*
8. **`teacher_notes`**: `id`, `student_id`, `assigned_date`, `due_date`, `subject`, `category` (`homework` | `exam` | `bring` | `other`), `content`, `is_done`, `done_at`, `created_by` (`parent` | `student`, mặc định `'parent'`), `created_at`, `updated_at`

**Chỉ mục:** `idx_exams_student`, `idx_questions_exam`, `idx_attempts_student_exam`, `idx_daily_habits_student`, `idx_daily_habit_logs_student_date`, `idx_teacher_notes_student_date`.

---

## 4. Quy tắc Nghiệp vụ, Bảo mật & Chấm điểm

### 4.1. Bảo mật, Chống gian lận (Anti-Peek) & Phân quyền Dặn dò
- **Ẩn đáp án tuyệt đối:** `GET /api/exams/:id/take` lọc bỏ hoàn toàn `answer`, `accepted`, `sample_answer`, `keywords`, `explain` trước khi trả về trình duyệt.
- **Bảo vệ API Quản trị:** Toàn bộ `/api/admin/*` yêu cầu cookie `onthi_parent_session` hợp lệ (ký `HMAC-SHA256`, `HttpOnly`, `SameSite=Lax`, hạn 7 ngày). So sánh mã PIN theo thời gian hằng số (băm SHA-256).
- **Phân quyền sở hữu Dặn dò (`CR_002`):** Học sinh chỉ được sửa/xóa bản ghi có `created_by = 'student'` thuộc đúng `student_id` đang mở (trả `403` với bản ghi `'parent'`); endpoint AI phía học sinh giới hạn `<= 2.000` ký tự, lưu tối đa `20` đầu việc/lần, cooldown `10 giây` và tối đa `10` lần/`15 phút` (`429`).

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
- Payload: `{ profile: "text_json", systemPrompt, userPrompt, jsonMode: true, temperature: 0.1, maxTokens: 500 | 1200 }`.
- Xử lý song song qua `Promise.allSettled` với timeout `15 giây`.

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
- `GET /api/students/:id/planner?week_start=YYYY-MM-DD` *(CR_001/CR_002: TKB, việc mỗi ngày hôm nay, dặn dò chưa xong & trong tuần kèm `created_by`)*
- `POST /api/students/:id/habits/:habitId/toggle` *(CR_001: tick/bỏ tick việc mỗi ngày theo ngày `UTC+7`)*
- `PATCH /api/students/:id/notes/:noteId/toggle` *(CR_001: tick/bỏ tick hoàn thành 1 đầu việc dặn dò)*
- `POST /api/students/:id/notes/parse-ai` *(CR_002: học sinh dán tin nhắn `<= 2.000` ký tự nhờ AI bóc tách theo TKB, có rate-limit `429`)*
- `POST /api/students/:id/notes/batch` *(CR_002: học sinh lưu hàng loạt `1..20` đầu việc với `created_by = 'student'`)*
- `PUT / DELETE /api/students/:id/notes/:noteId` *(CR_002: học sinh sửa/xóa bản ghi `created_by = 'student'`, chặn `403` với bản ghi `'parent'`)*

### Nhóm Quản trị Phụ huynh (`/api/admin/*`)
- `GET / POST /api/admin/students`, `PUT / DELETE /api/admin/students/:id`
- `GET /api/admin/exams`, `POST /api/admin/exams/import`, `GET / PUT / DELETE /api/admin/exams/:id`
- `GET /api/admin/attempts`, `POST /api/admin/attempts/:id/regrade-ai`, `PATCH /api/admin/attempts/:id/override`
- `GET / PUT /api/admin/students/:id/timetable` *(CR_001: lấy & lưu TKB T2–T6, tên lớp, ghi chú viết tắt)*
- `GET / POST /api/admin/students/:id/habits`, `PUT / DELETE /api/admin/students/:id/habits/:habitId` *(CR_001: CRUD Việc mỗi ngày)*
- `POST /api/admin/notes/parse-ai` *(CR_001: AI bóc tách tin nhắn Zalo GVCN kết hợp TKB, chưa lưu DB)*
- `GET /api/admin/students/:id/notes?is_done=`, `POST /api/admin/notes/batch` *(CR_001/CR_002: xem kèm `created_by` & lưu hàng loạt dặn dò với `created_by = 'parent'`)*
- `PUT / DELETE /api/admin/notes/:noteId` *(CR_001/CR_002: Phụ huynh toàn quyền sửa/xóa mọi bản ghi)*

---

## 6. Sơ đồ 6 Màn hình & Trải nghiệm Đa thiết bị

| Mã | Route | Màn hình | Điểm nhấn UX |
| :---: | :--- | :--- | :--- |
| **M1** | `/` | Chọn người học | Thẻ chọn con to rõ + nút mở **Góc Phụ huynh**. |
| **M2** | `/hoc-sinh/:id` | Danh sách bài, Dặn dò & Lịch sử | 3 tab theo thứ tự: *Dặn dò* (vị trí đầu tiên & mở mặc định; chấm đỏ/số đếm việc chưa xong; 2 góc nhìn *Hôm nay & Sắp tới* và *Xem theo tuần* T2–T6 tô vàng môn 1 buổi/tuần; khu vực **+ Thêm dặn dò** 3 chế độ với **AI tách tin nhắn** đặt đầu tiên & chọn mặc định, kế tiếp Nhập tay và Dán nhiều dòng; nhãn *Con tự thêm* / *Phụ huynh thêm*; chỉ sửa/xóa mục *Con tự thêm*), *Bài cần làm* (lọc môn, nhận diện bản nháp `localStorage`), *Lịch sử làm bài*. |
| **M3** | `/lam-bai/:examId` | Phòng làm bài | Auto-save (`onChange` / debounce 500ms), đồng hồ đếm ngược, cảnh báo offline, Zoom ảnh, Bottom Sheet (Mobile) / Sidebar 2 cột (PC/Tablet ngang). |
| **M4** | `/ket-qua/:attemptId` | Kết quả & Lời giải | Thang điểm 10, lọc *Chỉ xem câu sai*, nút *Làm lại các câu sai*, nhận xét AI, nút *Nhờ chấm lại* & *Sửa điểm* cho Phụ huynh. |
| **M5** | *(Modal)* | Nhập mã PIN Phụ huynh | Bàn phím số lớn cho Mobile/Tablet + hỗ trợ gõ bàn phím cứng & `Enter` trên PC. |
| **M6** | `/phu-huynh` | Góc Phụ huynh | 4 tab: *Đề thi (dán JSON + Xem trước 50/50)*, *Lịch sử & Chấm điểm*, *Dặn dò & TKB (nhập TKB tô vàng môn 1 buổi/tuần, quản lý Việc mỗi ngày, dán tin Zalo AI bóc tách & nhập tay tách dòng, hiển thị nhãn đối soát Con tự thêm / Phụ huynh thêm)*, *Hồ sơ các con*. |

**Thích ứng cỡ chữ theo cấp học:**
- **Tiểu học (`grade <= 5`):** Câu hỏi `20px–22px`, đáp án `18px–20px`, nút chạm tối thiểu `56px`.
- **THCS (`grade >= 6`):** Câu hỏi `17px–18px`, đáp án `16px`, nút chạm tối thiểu `48px`.
