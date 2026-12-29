# REPO MAP — onthi (Auto-generated)

- Updated (UTC): 2026-12-29 13:05:40
- Commit: `f907022`

## 1. Cấu trúc mã nguồn & số dòng (`src/`, `scripts/`)
```text
   62 lines | scripts/cf-build-d1.mjs
  107 lines | src/client/App.tsx
  527 lines | src/client/components/ExamJsonEditor.tsx
  124 lines | src/client/components/ImageZoomModal.tsx
  224 lines | src/client/components/PinModal.tsx
  376 lines | src/client/components/QuestionCard.tsx
  179 lines | src/client/components/QuestionNavDrawer.tsx
  424 lines | src/client/hooks/useExamDraft.ts
   37 lines | src/client/index.css
  288 lines | src/client/lib/api.ts
  413 lines | src/client/lib/examValidator.ts
   81 lines | src/client/lib/format.ts
   80 lines | src/client/lib/router.tsx
   10 lines | src/client/main.tsx
 1050 lines | src/client/pages/AdminPage.tsx
  752 lines | src/client/pages/ExamRunnerPage.tsx
  166 lines | src/client/pages/HomePage.tsx
 1050 lines | src/client/pages/ResultPage.tsx
  359 lines | src/client/pages/StudentDashboard.tsx
  271 lines | src/shared/types.ts
   82 lines | src/worker/db/ensureSchema.ts
   85 lines | src/worker/index.ts
  190 lines | src/worker/middleware/auth.ts
  726 lines | src/worker/routes/admin.ts
   90 lines | src/worker/routes/auth.ts
  590 lines | src/worker/routes/public.ts
  511 lines | src/worker/services/grader.ts
  305 lines | src/worker/services/llmGrader.ts
  578 lines | src/worker/services/validator.ts
   17 lines | src/worker/types.ts
```

## 2. Tài liệu & CR (`docs/`)
```text
docs/CR_001_DanDo_TKB.md
docs/SYSTEM_SPEC.md
```

## 3. Danh sách Migrations (`migrations/`)
```text
migrations/0001_init.sql
migrations/0002_seed.sql
```

## 4. API Routes (`src/worker/`)
```text
src/worker/index.ts:41:app.get('/api/health', async (c) => {
src/worker/index.ts:65:app.route('/api/auth', authRoutes);
src/worker/index.ts:66:app.route('/api/admin', adminRoutes);
src/worker/index.ts:67:app.route('/api', publicRoutes);
src/worker/routes/admin.ts:79:adminRoutes.get('/students', async (c) => {
src/worker/routes/admin.ts:90:adminRoutes.post('/students', async (c) => {
src/worker/routes/admin.ts:123:adminRoutes.put('/students/:id', async (c) => {
src/worker/routes/admin.ts:168:adminRoutes.delete('/students/:id', async (c) => {
src/worker/routes/admin.ts:198:adminRoutes.get('/exams', async (c) => {
src/worker/routes/admin.ts:250:adminRoutes.post('/exams/import', async (c) => {
src/worker/routes/admin.ts:322:adminRoutes.get('/exams/:id', async (c) => {
src/worker/routes/admin.ts:376:adminRoutes.put('/exams/:id', async (c) => {
src/worker/routes/admin.ts:472:adminRoutes.delete('/exams/:id', async (c) => {
src/worker/routes/admin.ts:499:adminRoutes.get('/attempts', async (c) => {
src/worker/routes/admin.ts:562:adminRoutes.post('/attempts/:id/regrade-ai', async (c) => {
src/worker/routes/admin.ts:643:adminRoutes.patch('/attempts/:id/override', async (c) => {
src/worker/routes/auth.ts:23:authRoutes.post('/login', async (c) => {
src/worker/routes/auth.ts:77:authRoutes.post('/logout', (c) => {
src/worker/routes/auth.ts:82:authRoutes.get('/me', async (c) => {
src/worker/routes/public.ts:64:publicRoutes.get('/students', async (c) => {
src/worker/routes/public.ts:76:publicRoutes.get('/students/:id/exams', async (c) => {
src/worker/routes/public.ts:142:publicRoutes.get('/students/:id/attempts', async (c) => {
src/worker/routes/public.ts:187:publicRoutes.get('/exams/:id/take', async (c) => {
src/worker/routes/public.ts:282:publicRoutes.post('/attempts', async (c) => {
src/worker/routes/public.ts:395:publicRoutes.get('/attempts/:id', async (c) => {
src/worker/routes/public.ts:509:publicRoutes.post('/attempts/:id/regrade-ai', async (c) => {
```
