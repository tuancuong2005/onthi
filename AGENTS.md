# AGENTS.md — Hướng dẫn cho Antigravity & Gemini Web (Ôn Tập Ở Nhà / onthi)

## 1. Stack & Source of Truth
- **Stack thực tế:**
  - **Backend:** Cloudflare Workers + Hono (`^4.7.0`) + Zod (`^3.24.0`), TypeScript (`src/worker/`)
  - **Frontend:** React 19 + Vite 6 + Tailwind CSS 4 (`src/client/`), Static Assets `./dist`
  - **Shared:** Kiểu dữ liệu dùng chung (`src/shared/types.ts`)
  - **Database & Bindings (`wrangler.toml`):** D1 binding `DB` (`onthi-db`), Service Binding `LLM_GATEWAY` (`llm-gateway-ketoan`).
  - **Khởi tạo & Migration DB (2 lớp đồng bộ):** File SQL trong `migrations/` (chạy qua `scripts/cf-build-d1.mjs`) **và** tự khởi tạo runtime trong `src/worker/db/ensureSchema.ts`.
- **Source of Truth (luôn đối chiếu, không suy đoán nghiệp vụ):**
  - Đặc tả hệ thống: `docs/SYSTEM_SPEC.md`
  - Change Requests: `docs/CR_001_DanDo_TKB.md` và các file `docs/CR_xxx_*.md`
  - Bản đồ repo: `docs/REPO_MAP.md`
- **Lệnh kiểm tra (sandbox / PR CI):** `npm run typecheck` · `npx vite build`
  *(Không chạy `npm run build` hoặc `npm run deploy` trong sandbox/PR vì có bước gọi `scripts/cf-build-d1.mjs` đụng D1).*

## 2. Execution Gate (5 bước bắt buộc)
1. Chỉ đọc file/thư mục trong phạm vi prompt và các file import trực tiếp.
2. Trình bày **Plan dưới 15 dòng** (Root Cause / Mục tiêu, file sẽ sửa, ảnh hưởng DB/API/UI, lệnh kiểm tra) rồi **STOP & WAIT** chờ duyệt.
3. Tạo nhánh `fix/<slug>` hoặc `cr/<slug>` từ `main` và mở PR vào `main` (**không push thẳng `main`**).
4. Chạy sạch `npm run typecheck` và `npx vite build` (cùng `npm run test` nếu repo có test) trước khi mở PR.
5. Cập nhật ngược `docs/SYSTEM_SPEC.md` nếu có thay đổi bảng D1, API hoặc màn hình.

## 3. Quy tắc vận hành 1 môi trường (Không Staging)
- Repo chỉ có **1 môi trường duy nhất** tại `https://onthi.tuancuong20-05.workers.dev`: merge PR là deploy thẳng production để test UAT; có lỗi thì rollback nhanh.
- **Bắt buộc cảnh báo backup:** Khi PR có bảng/cột D1 mới, sửa logic chấm điểm hoặc thao tác xóa dữ liệu học sinh/đề thi/lịch sử, phải đặt dòng cảnh báo **Ghi mốc D1 Time Travel / Backup `onthi-db` TRƯỚC KHI merge** ngay đầu mô tả PR.
- **Cấu trúc mô tả PR bắt buộc (4 mục):**
  1. *Root Cause / Mục tiêu*
  2. *Thay đổi chính*
  3. *Kết quả kiểm tra (`typecheck` / `vite build`)*
  4. *Checklist test UAT sau merge & cách Rollback:* lùi Worker tại Cloudflare Deployments hoặc `git revert` commit merge (lưu ý D1 không tự lùi theo code Worker).

## 4. Guardrails
- **Cấm** sửa `wrangler.toml` / `wrangler.jsonc` hoặc chạy bất kỳ lệnh `wrangler ... --remote` / `db:migrate:remote` nào.
- **Cấm** log `PARENT_PIN`, `SESSION_SECRET`, `GATEWAY_SECRET` hoặc cookie phiên vào console/response/commit.
- **Bảo mật Anti-Peek & Admin Auth:**
  - `GET /api/exams/:id/take` tuyệt đối không trả về `answer`, `accepted`, `sample_answer`, `keywords`, `explain`.
  - 100% route `/api/admin/*` bắt buộc đi qua middleware `requireParentAuth`.
- **D1 Additive-only & Đồng bộ 2 lớp:** Không sửa/xóa migration SQL cũ đã chạy; không `DROP` cột/bảng đang dùng (`students`, `exams`, `questions`, `attempts`). Mọi bảng/cột mới phải có cả trong `migrations/00xx_*.sql` lẫn `src/worker/db/ensureSchema.ts`.
- **AI Gateway (`LLM_GATEWAY`):** Gọi `POST https://internal/generate` (kèm `X-Gateway-Secret` nếu có), đặt timeout 15 giây, xử lý lỗi êm (fallback/pending, không làm treo thao tác của học sinh/phụ huynh).
- **UI/UX chuẩn gia đình VN:** 100% tiếng Việt tự nhiên (trừ nội dung học thuật môn Tiếng Anh); ngày nghiệp vụ `YYYY-MM-DD` theo múi giờ Việt Nam (`UTC+7`); giữ cơ chế phóng to cỡ chữ & nút chạm cho Tiểu học (`grade <= 5`) và THCS (`grade >= 6`).
