# REPO MAP — onthi (Auto-generated)

- Updated (UTC): 2026-12-30 01:09:25
- Commit: `03eda45`

## 1. Cấu trúc mã nguồn & số dòng (`src/`, `scripts/`)
```text
   62 lines | scripts/cf-build-d1.mjs
  107 lines | src/client/App.tsx
 1421 lines | src/client/components/AdminPlannerTab.tsx
  527 lines | src/client/components/ExamJsonEditor.tsx
  124 lines | src/client/components/ImageZoomModal.tsx
  224 lines | src/client/components/PinModal.tsx
  376 lines | src/client/components/QuestionCard.tsx
  179 lines | src/client/components/QuestionNavDrawer.tsx
  854 lines | src/client/components/StudentPlannerTab.tsx
  424 lines | src/client/hooks/useExamDraft.ts
   37 lines | src/client/index.css
  485 lines | src/client/lib/api.ts
  413 lines | src/client/lib/examValidator.ts
   81 lines | src/client/lib/format.ts
   80 lines | src/client/lib/router.tsx
   10 lines | src/client/main.tsx
 1075 lines | src/client/pages/AdminPage.tsx
  752 lines | src/client/pages/ExamRunnerPage.tsx
  166 lines | src/client/pages/HomePage.tsx
 1050 lines | src/client/pages/ResultPage.tsx
  429 lines | src/client/pages/StudentDashboard.tsx
  336 lines | src/shared/types.ts
  126 lines | src/worker/db/ensureSchema.ts
   85 lines | src/worker/index.ts
  190 lines | src/worker/middleware/auth.ts
 1495 lines | src/worker/routes/admin.ts
   90 lines | src/worker/routes/auth.ts
  953 lines | src/worker/routes/public.ts
  511 lines | src/worker/services/grader.ts
  305 lines | src/worker/services/llmGrader.ts
  465 lines | src/worker/services/noteParser.ts
  578 lines | src/worker/services/validator.ts
   17 lines | src/worker/types.ts
```

## 2. Tài liệu & CR (`docs/`)
```text
docs/CR_001_DanDo_TKB.md
docs/CR_002_HocSinh_TuNhap_DanDo.md
docs/SYSTEM_SPEC.md
```

## 3. Danh sách Migrations (`migrations/`)
```text
migrations/0001_init.sql
migrations/0002_seed.sql
migrations/0003_planner.sql
```

## 4. API Routes (`src/worker/`)
```text
src/worker/index.ts:41:app.get('/api/health', async (c) => {
src/worker/index.ts:65:app.route('/api/auth', authRoutes);
src/worker/index.ts:66:app.route('/api/admin', adminRoutes);
src/worker/index.ts:67:app.route('/api', publicRoutes);
src/worker/routes/admin.ts:86:adminRoutes.get('/students', async (c) => {
src/worker/routes/admin.ts:97:adminRoutes.post('/students', async (c) => {
src/worker/routes/admin.ts:130:adminRoutes.put('/students/:id', async (c) => {
src/worker/routes/admin.ts:175:adminRoutes.delete('/students/:id', async (c) => {
src/worker/routes/admin.ts:209:adminRoutes.get('/exams', async (c) => {
src/worker/routes/admin.ts:261:adminRoutes.post('/exams/import', async (c) => {
src/worker/routes/admin.ts:333:adminRoutes.get('/exams/:id', async (c) => {
src/worker/routes/admin.ts:387:adminRoutes.put('/exams/:id', async (c) => {
src/worker/routes/admin.ts:483:adminRoutes.delete('/exams/:id', async (c) => {
src/worker/routes/admin.ts:510:adminRoutes.get('/attempts', async (c) => {
src/worker/routes/admin.ts:573:adminRoutes.post('/attempts/:id/regrade-ai', async (c) => {
src/worker/routes/admin.ts:654:adminRoutes.patch('/attempts/:id/override', async (c) => {
src/worker/routes/admin.ts:947:adminRoutes.get('/students/:id/timetable', async (c) => {
src/worker/routes/admin.ts:988:adminRoutes.put('/students/:id/timetable', async (c) => {
src/worker/routes/admin.ts:1060:adminRoutes.get('/students/:id/habits', async (c) => {
src/worker/routes/admin.ts:1086:adminRoutes.post('/students/:id/habits', async (c) => {
src/worker/routes/admin.ts:1135:adminRoutes.put('/students/:id/habits/:habitId', async (c) => {
src/worker/routes/admin.ts:1188:adminRoutes.delete('/students/:id/habits/:habitId', async (c) => {
src/worker/routes/admin.ts:1218:adminRoutes.post('/notes/parse-ai', async (c) => {
src/worker/routes/admin.ts:1281:adminRoutes.get('/students/:id/notes', async (c) => {
src/worker/routes/admin.ts:1322:adminRoutes.post('/notes/batch', async (c) => {
src/worker/routes/admin.ts:1377:adminRoutes.put('/notes/:noteId', async (c) => {
src/worker/routes/admin.ts:1476:adminRoutes.delete('/notes/:noteId', async (c) => {
src/worker/routes/auth.ts:23:authRoutes.post('/login', async (c) => {
src/worker/routes/auth.ts:77:authRoutes.post('/logout', (c) => {
src/worker/routes/auth.ts:82:authRoutes.get('/me', async (c) => {
src/worker/routes/public.ts:70:publicRoutes.get('/students', async (c) => {
src/worker/routes/public.ts:82:publicRoutes.get('/students/:id/exams', async (c) => {
src/worker/routes/public.ts:148:publicRoutes.get('/students/:id/attempts', async (c) => {
src/worker/routes/public.ts:193:publicRoutes.get('/exams/:id/take', async (c) => {
src/worker/routes/public.ts:288:publicRoutes.post('/attempts', async (c) => {
src/worker/routes/public.ts:401:publicRoutes.get('/attempts/:id', async (c) => {
src/worker/routes/public.ts:515:publicRoutes.post('/attempts/:id/regrade-ai', async (c) => {
src/worker/routes/public.ts:669:publicRoutes.get('/students/:id/planner', async (c) => {
src/worker/routes/public.ts:815:publicRoutes.post('/students/:id/habits/:habitId/toggle', async (c) => {
src/worker/routes/public.ts:894:publicRoutes.patch('/students/:id/notes/:noteId/toggle', async (c) => {
```
