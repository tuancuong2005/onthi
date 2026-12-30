# CHANGE REQUEST: CR_002 — HỌC SINH TỰ NHẬP & QUẢN LÝ DẶN DÒ

**Mã CR:** `CR_002`  
**Trạng thái:** Đã chốt đặc tả (Sẵn sàng triển khai Nhịp 2)  
**Phạm vi ảnh hưởng (dự kiến Nhịp 2):** D1 Schema (`teacher_notes`), Shared Types (`src/shared/types.ts`), Backend API (`src/worker/routes/public.ts`, `src/worker/routes/admin.ts`, `src/worker/db/ensureSchema.ts`), Frontend (`StudentPlannerTab.tsx`, `AdminPlannerTab.tsx`, `src/client/lib/api.ts`), Tài liệu (`docs/SYSTEM_SPEC.md`)  
**Nguyên tắc tương thích:** Additive-only trên D1 (chỉ bổ sung cột mới có giá trị mặc định, không đụng 4 bảng ôn thi cốt lõi `students`, `exams`, `questions`, `attempts`); giữ nguyên Anti-Peek trên `GET /api/exams/:id/take`, cơ chế auto-save `localStorage` của phòng làm bài (`useExamDraft.ts`) và khóa `requireParentAuth` trên toàn bộ `/api/admin/*`.

---

## 1. Bối cảnh, Mục tiêu & Đối tượng áp dụng

### 1.1. Bối cảnh
Sau khi triển khai `CR_001`, học sinh đã có thể xem Thời khóa biểu (TKB), tick hoàn thành Việc mỗi ngày và tick hoàn thành Dặn dò GVCN trong tab **Dặn dò** (`/hoc-sinh/:id`). Tuy nhiên, mọi đầu việc dặn dò hiện chỉ được tạo từ **Góc Phụ huynh** (`/phu-huynh`). Trong thực tế hằng ngày:
1. Học sinh đi học về tự ghi nhớ dặn dò trên bảng hoặc nhận tin nhắn từ nhóm lớp muốn tự thêm ngay vào sổ của mình mà không cần chờ phụ huynh mở máy nhập mã PIN.
2. Cần rèn tính chủ động tự quản lý bài tập cho con, nhưng vẫn phải bảo vệ các dặn dò do phụ huynh nhập để tránh việc con vô tình sửa hoặc xóa nhầm.

### 1.2. Mục tiêu & Phạm vi áp dụng
- **Mở cho tất cả hồ sơ học sinh:** Áp dụng mặc định trên màn hình `/hoc-sinh/:id` (tab **Dặn dò** — `StudentPlannerTab.tsx`) cho mọi học sinh, **không** cần thêm công tắc bật/tắt riêng từng con trong Góc Phụ huynh.
- **Thích ứng đa thiết bị & cấp học:**
  - **Tiểu học (`grade <= 5`):** Nút chạm tối thiểu `56px`, cỡ chữ lớn rõ (`18px–20px`), bố cục 1 cột thoáng để dễ bấm trên điện thoại/tablet.
  - **THCS (`grade >= 6`):** Nút chạm tối thiểu `48px`, cỡ chữ gọn gàng (`16px–17px`), thao tác nhanh trên cả điện thoại lẫn PC.
- **Chuẩn ngôn ngữ & thời gian:** 100% tiếng Việt tự nhiên; ngày nghiệp vụ chuẩn `YYYY-MM-DD` theo múi giờ Việt Nam (`UTC+7`).
- **Tách biệt an toàn:** Không thay đổi luồng làm bài thi (`/lam-bai/:examId`), không lộ đáp án trên `GET /api/exams/:id/take` và không chạm vào dữ liệu bản nháp `localStorage`.

---

## 2. Đặc tả Chức năng Chi tiết

### 2.1. Ba chế độ nhập Dặn dò phía Học sinh
Trong tab **Dặn dò** của màn hình `/hoc-sinh/:id`, bổ sung nút mở khu vực **"+ Thêm dặn dò"** (thu gọn mặc định để không làm rối danh sách việc cần làm). Mọi đầu việc tạo từ đây đều **gắn cứng vào `student_id` của hồ sơ đang mở** (không hiển thị bộ chọn học sinh, không cho ghi chéo sang hồ sơ khác).

Hỗ trợ đầy đủ **3 phương thức nhập** tương đồng Góc Phụ huynh:
1. **Nhập tay từng đầu việc:**
   - Các trường: `content` (bắt buộc), `assigned_date` (mặc định hôm nay `UTC+7`), `due_date` (tùy chọn), `subject` (tùy chọn), `category` (`homework` | `exam` | `bring` | `other`, mặc định `homework`).
   - Lưu trực tiếp qua API tạo hàng loạt (mảng 1 phần tử).
2. **Dán nhiều dòng tách nhanh:**
   - Con dán nhiều dòng (mỗi dòng hoặc dòng bắt đầu bằng `-`, `*`, `•` được tự động tách thành 1 đầu việc checklist).
   - Hiển thị danh sách xem trước cho phép sửa nhanh nội dung, phân loại (`category`), môn học (`subject`), ngày hạn (`due_date`) hoặc xóa bớt dòng thừa rồi bấm **Lưu tất cả**.
3. **Dán tin nhắn nhờ AI bóc tách (`LLM_GATEWAY`):**
   - Con dán tin nhắn dặn dò + chọn ngày cô dặn (`assigned_date`, mặc định hôm nay `UTC+7`) rồi bấm **Nhờ AI tách việc**.
   - Backend tái sử dụng hoàn toàn `parseTeacherNoteWithLlm` (`src/worker/services/noteParser.ts`), tự động nạp **TKB hiện tại của đúng `student_id`** để gọi `LLM_GATEWAY` (`POST https://internal/generate`, `profile: "text_json"`, `jsonMode: true`, timeout `15 giây`).
   - Trả về danh sách gợi ý (chưa lưu DB) để con xem trước, chỉnh sửa lại nếu cần rồi mới bấm **Lưu tất cả**.
   - **Xử lý lỗi êm (Fallback):** Nếu `LLM_GATEWAY` lỗi, quá thời gian `15 giây` hoặc dính giới hạn tần suất, hiển thị thông báo tiếng Việt thân thiện và giữ nguyên đoạn chữ con đã dán để con bấm chuyển sang chế độ **Tách dòng thủ công / Nhập tay** ngay lập tức mà không mất nội dung.

### 2.2. Cơ chế chống lạm dụng AI trên route Public (Không yêu cầu PIN)
Vì học sinh truy cập không cần mật khẩu/PIN, endpoint AI phía học sinh (`POST /api/students/:id/notes/parse-ai`) và lưu hàng loạt (`POST /api/students/:id/notes/batch`) bắt buộc áp dụng 4 lớp bảo vệ tối thiểu:
1. **Giới hạn độ dài đầu vào AI:** `raw_message` tối đa **`2.000` ký tự** (chặt hơn mức `6.000` ký tự của Phụ huynh).
2. **Giới hạn số lượng lưu mỗi lần:** `items` trên `/api/students/:id/notes/batch` tối đa **`20` đầu việc / lần gửi** (chặt hơn mức `50` của Phụ huynh).
3. **Chống bấm đúp phía UI:** Vô hiệu hóa nút gửi trong suốt thời gian chờ phản hồi, hiển thị trạng thái đang xử lý rõ ràng và áp dụng thời gian chờ ngắn trên nút sau khi bấm.
4. **Cooldown / Rate-limit nhẹ phía Worker cho `parse-ai`:**
   - Theo dõi trong bộ nhớ Worker isolate theo khóa `student_id + IP` (`CF-Connecting-IP` hoặc fallback `'unknown'`):
     - **Cooldown tối thiểu:** `10 giây` giữa 2 lần gọi liên tiếp.
     - **Hạn mức cửa sổ trượt:** Tối đa `10` lần gọi / `15 phút` cho mỗi cặp `student_id + IP`.
   - Khi vượt ngưỡng, trả về `HTTP 429 Too Many Requests` với thông báo tiếng Việt nhẹ nhàng (VD: *"Con vừa nhờ AI tách xong, đợi vài giây rồi thử lại hoặc dùng nút Tách dòng thủ công nhé!"*) để không làm gián đoạn việc ghi chép.

### 2.3. Nguồn tạo (`created_by`), Nhãn đối soát & Phân quyền sở hữu

| Thuộc tính / Hành động | Học sinh (`/hoc-sinh/:id` — Public) | Phụ huynh (`/phu-huynh` — `requireParentAuth`) |
| :--- | :--- | :--- |
| **Tạo dặn dò mới** | Được phép (gắn cứng `student_id` đang mở, `created_by = 'student'`). | Được phép cho mọi học sinh (`created_by = 'parent'`). |
| **Xem & Tick hoàn thành** | Được xem và tick/bỏ tick mọi dặn dò của mình (`'student'` và `'parent'`). | Toàn quyền xem và cập nhật trạng thái mọi dặn dò. |
| **Sửa / Xóa bản ghi `'student'`** | **Được phép** (chỉ khi đúng `student_id` và `created_by = 'student'`). | **Toàn quyền** sửa và xóa. |
| **Sửa / Xóa bản ghi `'parent'`** | **Cấm tuyệt đối** — UI ẩn nút Sửa/Xóa; Backend kiểm tra chặt và trả **`403 Forbidden`**. | **Toàn quyền** sửa và xóa. |

**Nhãn hiển thị trực quan:**
- Mọi bản ghi hiển thị badge nhỏ phân biệt nguồn tạo ở cả **Màn hình Học sinh (`StudentPlannerTab.tsx`)** và **Góc Phụ huynh (`AdminPlannerTab.tsx`)**:
  - `created_by === 'student'` -> Nhãn **"Con tự thêm"** (tông màu xanh ngọc / tím nhạt dễ nhận diện).
  - `created_by === 'parent'` -> Nhãn **"Phụ huynh thêm"** (tông màu xám/xanh dương nhẹ).
- Giúp phụ huynh đối soát nhanh những đầu việc con tự ghi nhận mỗi ngày và kịp thời chỉnh sửa/bổ sung nếu con ghi thiếu ngày hạn hoặc nhầm môn.

---

## 3. Thiết kế Cơ sở dữ liệu & Kiểu dữ liệu dùng chung (Cho Nhịp 2)

### 3.1. D1 Additive-only — Đồng bộ 2 lớp

#### Lớp 1: File migration mới `migrations/0004_note_created_by.sql`
Không sửa/xóa `migrations/0003_planner.sql`. Tạo mới file migration chỉ bổ sung cột `created_by`:

```sql
-- CR_002: Bổ sung cột nguồn tạo dặn dò (Additive-only)
-- Bản ghi hiện có tự động nhận giá trị mặc định 'parent'
ALTER TABLE teacher_notes
  ADD COLUMN created_by TEXT NOT NULL DEFAULT 'parent'
  CHECK (created_by IN ('parent', 'student'));
```

*Lưu ý tương thích Cloudflare D1 / SQLite:* SQLite hỗ trợ `ALTER TABLE ... ADD COLUMN ... NOT NULL DEFAULT 'parent'` khi giá trị mặc định là hằng số. Trong Nhịp 2 cần chạy kiểm chứng `migrations/0004_note_created_by.sql` trên local D1 để chắc chắn mệnh đề `CHECK` tương thích hoàn toàn (nếu phiên bản D1 phát sinh cảnh báo với `CHECK` trong `ALTER TABLE`, giữ `ADD COLUMN created_by TEXT NOT NULL DEFAULT 'parent'` và thực thi ràng buộc giá trị chặt tại tầng Zod/SQL).

#### Lớp 2: Đồng bộ runtime trong `src/worker/db/ensureSchema.ts`
1. Cập nhật câu lệnh `CREATE TABLE IF NOT EXISTS teacher_notes (...)` bổ sung cột:
   `created_by TEXT NOT NULL DEFAULT 'parent' CHECK (created_by IN ('parent', 'student'))` (cho trường hợp khởi tạo DB trắng).
2. Trong `runBootstrap(db)`, ngay sau khi chạy `SCHEMA_STATEMENTS`, bổ sung bước nâng cấp an toàn cho DB đang chạy (idempotent):
   - Truy vấn `PRAGMA table_info(teacher_notes)` để lấy danh sách tên cột hiện có.
   - Chỉ khi **chưa có** cột `created_by`, mới thực thi `ALTER TABLE teacher_notes ADD COLUMN created_by TEXT NOT NULL DEFAULT 'parent'`.
   - Đảm bảo không bao giờ gặp lỗi `duplicate column name: created_by` khi Worker khởi động lại hoặc khi migration SQL đã chạy trước đó.

### 3.2. Cập nhật `src/shared/types.ts`
Bổ sung kiểu nguồn tạo và mở rộng `TeacherNoteRecord`:

```ts
export type NoteCreator = 'parent' | 'student';

export interface TeacherNoteRecord {
  id: number;
  student_id: number;
  assigned_date: string;
  due_date: string | null;
  subject: string | null;
  category: NoteCategory;
  content: string;
  is_done: number;
  done_at: string | null;
  created_by: NoteCreator;
  created_at: string;
  updated_at: string;
}
```

---

## 4. Thiết kế API Tách biệt (Cho Nhịp 2)

### 4.1. Bốn route Public mới trong `src/worker/routes/public.ts`
Giữ nguyên 100% `requireParentAuth` trên `/api/admin/*`. Bổ sung 4 route gắn với `:id` (mã học sinh đang mở):

| Method | Endpoint | Mục đích & Quy tắc chính |
| :--- | :--- | :--- |
| `POST` | `/api/students/:id/notes/parse-ai` | Học sinh gửi `{ assigned_date?, raw_message }` (`raw_message` 1–2.000 ký tự). Kiểm tra tồn tại `student`, áp dụng cooldown/rate-limit nhẹ (`429`), lấy TKB của `:id`, gọi `parseTeacherNoteWithLlm` (timeout 15s) và trả `{ ok: true, assigned_date, items }` (chưa lưu DB). |
| `POST` | `/api/students/:id/notes/batch` | Học sinh lưu hàng loạt `{ assigned_date?, items }` (`1..20` mục). Luôn gán cứng `student_id = :id` và `created_by = 'student'`. Trả `201` kèm `{ ok: true, inserted_count, notes }`. |
| `PUT` | `/api/students/:id/notes/:noteId` | Học sinh sửa `{ assigned_date?, due_date?, subject?, category?, content? }` của 1 đầu việc. Kiểm tra bản ghi tồn tại thuộc `:id` (`404` nếu không) và **`created_by === 'student'`** (**`403`** nếu là `'parent'`). |
| `DELETE` | `/api/students/:id/notes/:noteId` | Học sinh xóa 1 đầu việc. Kiểm tra bản ghi tồn tại thuộc `:id` (`404` nếu không) và **`created_by === 'student'`** (**`403`** nếu là `'parent'`). |

### 4.2. Quy tắc Validate Zod & Mã lỗi HTTP chuẩn
- **Validate Zod phía Học sinh:**
  - `raw_message`: chuỗi sau `.trim()` dài từ `1` đến `2000` ký tự.
  - `assigned_date`: `YYYY-MM-DD` hợp lệ (nếu bỏ trống tự lấy ngày hôm nay theo `UTC+7`).
  - `due_date`: `YYYY-MM-DD` hợp lệ hoặc `null`.
  - `subject`: chuỗi tối đa `60` ký tự hoặc `null`.
  - `category`: `'homework' | 'exam' | 'bring' | 'other'` (mặc định `'homework'`).
  - `content`: chuỗi sau `.trim()` dài từ `1` đến `500` ký tự.
  - `items` (batch): mảng từ `1` đến `20` phần tử.
- **Mã lỗi HTTP thống nhất (`{ ok: false, error: "..." }`):**
  - `400 Bad Request`: ID không hợp lệ, JSON sai định dạng, lỗi validate Zod (vượt 2.000 ký tự, vượt 20 mục, ngày sai định dạng).
  - `403 Forbidden`: Học sinh cố sửa hoặc xóa dặn dò có `created_by = 'parent'` (thông báo: *"Đầu việc này do Phụ huynh tạo nên con không thể sửa hoặc xóa."*).
  - `404 Not Found`: Không tìm thấy `student_id` hoặc `noteId` không thuộc `student_id` đó.
  - `429 Too Many Requests`: Vượt cooldown/rate-limit trên `POST /api/students/:id/notes/parse-ai`.
  - `502 Bad Gateway`: `LLM_GATEWAY` lỗi kết nối, timeout 15s hoặc không tách được JSON hợp lệ (UI hiển thị lỗi mềm và cho phép chuyển sang tách dòng thủ công).

### 4.3. Cập nhật tương thích các API hiện có
- **`GET /api/students/:id/planner` (`public.ts`):** Bổ sung cột `created_by` trong câu truy vấn `SELECT ... FROM teacher_notes` (mặc định fallback `'parent'` nếu dữ liệu cũ null).
- **`PATCH /api/students/:id/notes/:noteId/toggle` (`public.ts`):** Bổ sung cột `created_by` vào `SELECT` trả về sau khi toggle.
- **`GET /api/admin/students/:id/notes`, `POST /api/admin/notes/batch`, `PUT /api/admin/notes/:noteId` (`admin.ts`):**
  - Bổ sung cột `created_by` trong câu `SELECT` trả về cho Góc Phụ huynh hiển thị nhãn đối soát.
  - `POST /api/admin/notes/batch` ghi tường minh `created_by = 'parent'`.
  - Giữ nguyên quyền sửa/xóa toàn bộ bản ghi (cả `'parent'` và `'student'`) trên `PUT /api/admin/notes/:noteId` và `DELETE /api/admin/notes/:noteId`.

---

## 5. Kế hoạch Triển khai Nhịp 2 (Chia 2 bước gọn)

> **CẢNH BÁO BẮT BUỘC TRƯỚC KHI MERGE NHỊP 2:** Do Nhịp 2 có bổ sung cột mới vào bảng `teacher_notes` trên môi trường production duy nhất (`onthi-db`), **BẮT BUỘC ghi mốc D1 Time Travel / Backup `onthi-db` TRƯỚC KHI merge PR Nhịp 2**.

### Bước 1 — DB 2 lớp, Shared Types & Backend API
1. Tạo `migrations/0004_note_created_by.sql` và cập nhật `src/worker/db/ensureSchema.ts` (thêm cột vào `CREATE TABLE` + kiểm tra `PRAGMA table_info(teacher_notes)` chạy `ALTER TABLE` có điều kiện).
2. Cập nhật `src/shared/types.ts` (`NoteCreator`, bổ sung `created_by` vào `TeacherNoteRecord`).
3. Cập nhật `src/worker/routes/public.ts` (bổ sung `created_by` vào `planner` & `toggle`, thêm 4 route Public mới cùng rate-limit nhẹ cho `parse-ai`) và `src/worker/routes/admin.ts` (bổ sung `created_by` vào các câu truy vấn `notes`).
4. Bổ sung unit test kiểm tra: quyền `403` khi học sinh sửa/xóa note `'parent'`, giới hạn `2.000` ký tự / `20` mục và cơ chế rate-limit `429`.
5. Chạy sạch `npm run typecheck`, `npx vite build`, `npm run test`.

### Bước 2 — Frontend Học sinh, Nhãn đối soát Phụ huynh & Cập nhật Tài liệu
1. Cập nhật `src/client/lib/api.ts`: thêm client wrapper cho 4 API Public mới (`parseStudentNotesAi`, `batchCreateStudentNotes`, `updateStudentNote`, `deleteStudentNote`).
2. Cập nhật `src/client/components/StudentPlannerTab.tsx`:
   - Bổ sung khu vực **"+ Thêm dặn dò"** hỗ trợ đủ 3 chế độ (Nhập tay, Dán nhiều dòng tách nhanh, Nhờ AI tách việc có xem trước & fallback lỗi êm).
   - Hiển thị nhãn **"Con tự thêm"** / **"Phụ huynh thêm"** trên từng đầu việc.
   - Chỉ hiển thị nút **Sửa / Xóa** (có xác nhận trước khi xóa) cho các đầu việc `created_by === 'student'`; ẩn hoàn toàn trên đầu việc `created_by === 'parent'`.
   - Đảm bảo thích ứng nút chạm `>= 56px` cho Tiểu học (`grade <= 5`) và `>= 48px` cho THCS (`grade >= 6`).
3. Cập nhật `src/client/components/AdminPlannerTab.tsx`: hiển thị nhãn **"Con tự thêm"** / **"Phụ huynh thêm"** trên danh sách dặn dò để phụ huynh dễ đối soát.
4. Cập nhật ngược `docs/SYSTEM_SPEC.md` (bổ sung cột `created_by`, 4 API Public mới và mô tả màn hình M2/M6).
5. Chạy sạch `npm run typecheck`, `npx vite build`, `npm run test` trước khi mở PR.

---

## 6. Tiêu chí Nghiệm thu (Smoke Test UAT sau khi triển khai Nhịp 2)

1. **Tương thích dữ liệu cũ:** Sau khi deploy, mọi đầu việc dặn dò đã tạo từ `CR_001` đều hiển thị bình thường với nhãn **"Phụ huynh thêm"** (`created_by = 'parent'`), không lỗi SQL hay mất dữ liệu.
2. **Học sinh tự nhập đủ 3 chế độ (Điện thoại & PC):**
   - Nhập tay 1 đầu việc -> xuất hiện ngay trong danh sách kèm nhãn **"Con tự thêm"**, tải lại trang vẫn còn.
   - Dán 3 dòng có gạch đầu dòng `-` -> tách đúng 3 mục xem trước -> lưu thành công cả 3 mục.
   - Dán tin nhắn Zalo mẫu (VD: *"- Thứ 2 KT LSĐL. - Tiết học tuần sau KT Mĩ thuật"*) -> AI tách đúng đầu việc, tự tính `due_date` theo TKB của đúng học sinh đang mở -> con chỉnh sửa trước khi lưu -> lưu thành công.
3. **Phân quyền sở hữu chặt chẽ:**
   - Trên màn hình Học sinh: đầu việc **"Phụ huynh thêm"** chỉ có nút tick hoàn thành (không hiện nút Sửa/Xóa); nếu gọi thẳng API `PUT`/`DELETE /api/students/:id/notes/:noteId` vào bản ghi `'parent'` -> hệ thống trả **`403 Forbidden`**.
   - Trên màn hình Học sinh: đầu việc **"Con tự thêm"** cho phép con Sửa nội dung/ngày hạn và Xóa thành công.
   - Trong Góc Phụ huynh (`/phu-huynh`): nhìn thấy rõ nhãn **"Con tự thêm"** và sửa/xóa được bình thường cả bản ghi của con lẫn của phụ huynh.
4. **Chống lạm dụng & Fallback êm:**
   - Bấm gọi AI liên tiếp trong vòng 10 giây -> trả `429` kèm thông báo tiếng Việt thân thiện, giữ nguyên văn bản đã dán để con chuyển sang tách dòng thủ công.
   - Dán quá 2.000 ký tự -> báo lỗi validate rõ ràng, không gửi sang `LLM_GATEWAY`.
5. **Kiểm tra hồi quy (Regression):**
   - Học sinh Tiểu học (`grade <= 5`) và THCS (`grade >= 6`) hiển thị đúng cỡ chữ và nút chạm trên điện thoại dọc.
   - Phòng làm bài (`/lam-bai/:examId`) vẫn giữ Anti-Peek trên `GET /api/exams/:id/take` và auto-save `localStorage` bình thường.
