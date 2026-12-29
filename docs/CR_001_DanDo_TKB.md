# CHANGE REQUEST: CR_001 — QUẢN LÝ DẶN DÒ GVCN & THỜI KHÓA BIỂU

**Mã CR:** `CR_001`  
**Trạng thái:** Đã chốt đặc tả (Sẵn sàng triển khai)  
**Phạm vi ảnh hưởng:** D1 Schema, Backend API (`public.ts`, `admin.ts`, `llm-gateway-ketoan`), Frontend (`StudentDashboard`, `AdminPage`)  
**Nguyên tắc tương thích:** Không thay đổi cấu trúc 4 bảng ôn thi hiện có (`students`, `exams`, `questions`, `attempts`); tự động khởi tạo bảng mới qua `ensureSchema.ts`.

---

## 1. Bối cảnh & Mục tiêu nghiệp vụ

Hiện tại Phụ huynh đang theo dõi **Thời khóa biểu (TKB)**, **Việc mỗi ngày** (VD: *Học K12*) và **Dặn dò hằng ngày của GVCN** bằng bảng Excel thủ công. Cách làm cũ gặp 3 hạn chế:
1. Gộp nhiều đầu việc vào 1 ô chữ nên không thể đánh dấu hoàn thành từng việc.
2. Dễ bỏ sót các dặn dò có hạn lùi sang tuần sau (VD: Thứ 6 cô dặn *"Tiết học tuần sau KT Mỹ thuật, Công Nghệ, GDCD"* hoặc *"Thứ 2 KT LSĐL"*).
3. Tốn công gõ tay lại từ tin nhắn Zalo GVCN mỗi ngày và dễ nhầm ngày tháng.

**Mục tiêu CR_001:** Đưa trọn vẹn **Thời khóa biểu + Việc mỗi ngày + Sổ Dặn dò dạng Checklist** vào Web App `Ôn Tập Ở Nhà` theo từng hồ sơ học sinh, kết hợp AI (`llm-gateway-ketoan`) để bóc tách nhanh tin nhắn Zalo của GVCN.

---

## 2. Đặc tả Chức năng Chi tiết

### 2.1. Vị trí tích hợp
- **Màn hình Học sinh (`/hoc-sinh/:id`):** Bổ sung tab **`Dặn dò`** bên cạnh *Bài cần làm* và *Lịch sử làm bài*.
- **Góc Phụ huynh (`/phu-huynh`):** Bổ sung tab **`Dặn dò & TKB`** để cấu hình TKB, danh sách việc mỗi ngày và nạp nhanh dặn dò từ GVCN.

### 2.2. Thời khóa biểu (TKB) thông minh
- Lưu thông tin lớp/trường (VD: `Lớp 6/2 — THCS Trần Hưng Đạo`), bảng môn học **Thứ 2 – Thứ 6** và **Ghi chú môn viết tắt** (VD: *HĐTN: Hoạt động trải nghiệm; AVTC: Anh văn tăng cường; LSĐL: Lịch sử địa lý...*).
- **Tự động nhận diện môn học 1 ngày/tuần:** Hệ thống tự đếm số ngày xuất hiện của từng môn trong tuần và tự tô nền vàng nổi bật cho các môn chỉ học 1 ngày/tuần (giúp con và phụ huynh biết ngay *"tiết học tuần sau"* rơi vào thứ mấy).

### 2.3. Việc mỗi ngày (Daily Habits Checklist)
- Quản lý danh sách đầu việc cố định hằng ngày theo từng con (VD: *"Học K12 — lên mỗi ngày xem có bài mới thì học"*).
- Tự động reset trạng thái chưa tích vào đầu mỗi ngày mới (lưu lịch sử theo `YYYY-MM-DD` múi giờ Việt Nam `UTC+7`).

### 2.4. Sổ Dặn dò dạng Checklist
Mỗi đầu việc dặn dò bao gồm:
- `assigned_date`: Ngày cô dặn (`YYYY-MM-DD`).
- `due_date`: Ngày hạn hoàn thành / ngày kiểm tra (`YYYY-MM-DD`, tùy chọn).
- `subject`: Môn học liên quan (VD: `Toán`, `KHTN`, `AVTC`, tùy chọn).
- `category`: Phân loại trực quan:
  - `exam`: **Kiểm tra / Khảo bài** *(tô viền đỏ/cam nổi bật, ưu tiên hiển thị trên cùng)*
  - `homework`: **Bài tập / Ôn bài** *(màu xanh dương)*
  - `bring`: **Chuẩn bị / Mang đồ dùng** *(màu tím/vàng)*
  - `other`: **Thông báo khác** *(màu xám)*
- `content`: Nội dung dặn dò ngắn gọn.
- `is_done`: Trạng thái hoàn thành (`0` = chưa xong, `1` = đã xong).

### 2.5. Hai chế độ hiển thị cho Học sinh (Đa thiết bị)
1. **Góc nhìn "Hôm nay & Sắp tới" (Mặc định — tối ưu Điện thoại & Tablet):**
   - Khối **Việc mỗi ngày** (bấm tick hoàn thành ngay).
   - Khối **Lịch kiểm tra / Khảo bài sắp tới** (ưu tiên các mục `category = 'exam'` chưa xong).
   - Khối **Bài tập & Dặn dò chưa xong** (gom theo ngày hạn / ngày dặn, có bộ lọc *Chưa xong* | *Đã xong*).
   - Khối **Thời khóa biểu ngày mai** (tự động hiển thị các môn của ngày học kế tiếp để con soạn sách vở).
2. **Góc nhìn "Xem theo tuần" (Lịch 5 ngày Thứ 2 – Thứ 6):**
   - Bố cục bảng 5 cột giống file Excel truyền thống (TKB ở trên + Dặn dò theo từng ngày trong tuần bên dưới + nút chuyển Tuần trước / Tuần này / Tuần sau).
   - Trên Điện thoại cho phép vuốt ngang hoặc chọn nhanh từng Thứ trong tuần.

### 2.6. Nạp Dặn dò siêu tốc trong Góc Phụ huynh
Hỗ trợ song song **2 phương thức**:
1. **Nhập tay / Dán nhiều dòng:** Chọn *Ngày dặn*, dán danh sách nhiều dòng (mỗi dòng bắt đầu bằng `-` hoặc xuống dòng tự tách thành 1 đầu việc checklist), chỉnh nhanh phân loại & ngày hạn rồi lưu.
2. **Dán tin nhắn Zalo nhờ AI bóc tách (`llm-gateway-ketoan`):**
   - Phụ huynh dán nguyên văn tin nhắn dặn dò của GVCN + chọn *Ngày cô nhắn* (mặc định hôm nay).
   - Backend gửi tin nhắn + **TKB hiện tại của con** sang `LLM_GATEWAY` (`POST https://internal/generate`, `profile: "text_json"`, `jsonMode: true`).
   - AI trả về danh sách các đầu việc đã tách sẵn: `content`, `subject`, `category`, và **tự suy luận `due_date`** dựa vào TKB (VD: Thứ 6 11/12 cô dặn *"Thứ 2 KT LSĐL"* -> `2026-12-14`; *"Tiết học tuần sau KT Mỹ thuật"* -> đối chiếu TKB thấy Mỹ thuật học Thứ 6 -> `2026-12-18`).
   - Phụ huynh xem trước danh sách AI tách, sửa nếu cần rồi bấm **Lưu toàn bộ**.

---

## 3. Thiết kế Cơ sở dữ liệu (Bổ sung vào `onthi-db`)

```sql
-- 5. Thời khóa biểu theo học sinh (1 bản ghi / học sinh)
CREATE TABLE IF NOT EXISTS student_timetables (
  student_id INTEGER PRIMARY KEY,
  class_name TEXT NOT NULL DEFAULT '',     -- VD: "Lớp 6/2 - THCS Trần Hưng Đạo"
  schedule_json TEXT NOT NULL DEFAULT '{}',-- { "2": ["IC3", "VĂN", ...], "3": [...], ..., "6": [...] }
  subject_notes TEXT NOT NULL DEFAULT '',  -- Ghi chú các môn viết tắt
  updated_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

-- 6. Danh sách Việc mỗi ngày (cố định)
CREATE TABLE IF NOT EXISTS daily_habits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  title TEXT NOT NULL,                     -- VD: "Học K12 (lên mỗi ngày xem có bài mới thì học)"
  order_index INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

-- 7. Nhật ký tick Việc mỗi ngày theo ngày (YYYY-MM-DD)
CREATE TABLE IF NOT EXISTS daily_habit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  habit_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  log_date TEXT NOT NULL,                  -- YYYY-MM-DD (giờ Việt Nam UTC+7)
  completed_at TEXT DEFAULT (datetime('now')),
  UNIQUE (habit_id, log_date),
  FOREIGN KEY (habit_id) REFERENCES daily_habits(id) ON DELETE CASCADE,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

-- 8. Sổ Dặn dò của GVCN (từng đầu việc checklist)
CREATE TABLE IF NOT EXISTS teacher_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  assigned_date TEXT NOT NULL,             -- Ngày cô dặn (YYYY-MM-DD)
  due_date TEXT,                           -- Ngày hạn / ngày kiểm tra (YYYY-MM-DD, tùy chọn)
  subject TEXT,                            -- Môn học (tùy chọn)
  category TEXT NOT NULL DEFAULT 'homework'
    CHECK (category IN ('homework', 'exam', 'bring', 'other')),
  content TEXT NOT NULL,
  is_done INTEGER NOT NULL DEFAULT 0,
  done_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_daily_habits_student ON daily_habits(student_id, order_index);
CREATE INDEX IF NOT EXISTS idx_daily_habit_logs_student_date ON daily_habit_logs(student_id, log_date);
CREATE INDEX IF NOT EXISTS idx_teacher_notes_student_date ON teacher_notes(student_id, assigned_date DESC, is_done);
```

---

## 4. Thiết kế API Bổ sung

### 4.1. Nhóm Học sinh (Public)
| Method | Endpoint | Mục đích |
| :--- | :--- | :--- |
| `GET` | `/api/students/:id/planner?week_start=YYYY-MM-DD` | Trả về trọn bộ: TKB (`timetable`), việc mỗi ngày kèm trạng thái hôm nay (`habits`), danh sách dặn dò chưa xong & trong tuần (`notes`). |
| `POST` | `/api/students/:id/habits/:habitId/toggle` | Đánh dấu / bỏ đánh dấu hoàn thành 1 việc mỗi ngày cho ngày hôm nay (`log_date`). |
| `PATCH` | `/api/students/:id/notes/:noteId/toggle` | Đánh dấu / bỏ đánh dấu hoàn thành (`is_done`) cho 1 đầu việc dặn dò. |

### 4.2. Nhóm Quản trị Phụ huynh (`/api/admin/*`)
| Method | Endpoint | Mục đích |
| :--- | :--- | :--- |
| `GET` / `PUT` | `/api/admin/students/:id/timetable` | Lấy và lưu TKB (Thứ 2–Thứ 6), tên lớp và ghi chú viết tắt. |
| `POST` / `PUT` / `DELETE` | `/api/admin/students/:id/habits` (`/:habitId`) | Thêm, sửa, xóa đầu việc cố định hằng ngày. |
| `POST` | `/api/admin/notes/parse-ai` | Gửi tin nhắn Zalo thô + `student_id` + `assigned_date` -> gọi `LLM_GATEWAY` bóc tách thành mảng dặn dò gợi ý (chưa lưu DB). |
| `POST` | `/api/admin/notes/batch` | Lưu hàng loạt danh sách đầu việc dặn dò cho 1 học sinh. |
| `PUT` / `DELETE` | `/api/admin/notes/:noteId` | Sửa nội dung, môn, loại, ngày hạn hoặc xóa 1 đầu việc dặn dò. |

---

## 5. Quy ước Mặc định MVP (Có thể tùy chỉnh trước khi code)

1. **Cách nhập dặn dò:** Bật cả 2 chế độ (dán text tách dòng nhanh + nút *Nhờ AI bóc tách tin nhắn Zalo* qua `llm-gateway-ketoan`).
2. **Quyền tick hoàn thành:** Học sinh tự bấm tick *Đã làm xong* ngay trên màn hình của con (1 nấc gọn nhẹ; Phụ huynh theo dõi được tiến độ tổng hợp).
3. **Liên kết với Đề ôn tập:** Giữ tách biệt trong phạm vi `CR_001` để giao diện gọn nhẹ.
4. **Thứ tự Tab màn hình Học sinh:** Hiển thị 3 tab: **Bài cần làm** | **Dặn dò** | **Lịch sử làm bài** (có chấm đỏ/số đếm việc chưa xong trên tab *Dặn dò*).

---

## 6. Kế hoạch Triển khai & Tiêu chí Smoke Test

1. **Bước 1 (DB & Backend):** Cập nhật `ensureSchema.ts`, tạo migration `0003_planner.sql`, triển khai service AI bóc tách tin nhắn (`src/worker/services/noteParser.ts`) và các route trong `public.ts` / `admin.ts`.
2. **Bước 2 (Frontend Phụ huynh):** Bổ sung tab **Dặn dò & TKB** trong `AdminPage.tsx` (nhập TKB 5 ngày tự tô màu môn 1 buổi/tuần, quản lý Việc mỗi ngày, dán tin nhắn Zalo -> AI tách -> Xem trước -> Lưu).
3. **Bước 3 (Frontend Học sinh):** Bổ sung tab **Dặn dò** trong `StudentDashboard.tsx` với 2 góc nhìn (*Hôm nay & Sắp tới* và *Xem theo tuần*), tương thích Mobile/Tablet/PC và cỡ chữ lớn cho Tiểu học (`grade <= 5`).

**Tiêu chí nghiệm thu (Smoke Test):**
- Nạp TKB mẫu lớp 6/2 -> Các môn học 1 buổi/tuần (`IC3`, `NHẠC`, `GDTC`, `TIN HỌC`, `AI`, `STEM`, `CN`, `GDCD`, `KNS`, `GDĐP`, `MĨ THUẬT`) tự động tô nền vàng.
- Dán đoạn dặn dò mẫu ngày Thứ 6 (*"- Học hết đề cương Công Nghệ. - Tiết học tuần sau KT Mĩ thuật, Công Nghệ và GDCD. - Thứ 2 KT LSĐL"*) -> AI tách đúng từng đầu việc, gắn đúng nhãn **Kiểm tra** và tính đúng ngày hạn tuần sau.
- Mở trên Điện thoại bằng hồ sơ Học sinh -> Bấm tick hoàn thành *Học K12* và 1 việc dặn dò -> Tải lại trang vẫn giữ nguyên trạng thái đã hoàn thành.
