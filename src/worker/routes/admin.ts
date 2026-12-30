import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../types';
import type {
  AdminAttemptSummary,
  AdminExamDetail,
  AdminExamListItem,
  DailyHabitRecord,
  PublicStudent,
  StudentRecord,
  StudentTimetable,
  TeacherNoteRecord,
  TimetableDayKey,
  TimetableSchedule,
} from '../../shared/types';
import { requireParentAuth } from '../middleware/auth';
import { parseTeacherNoteWithLlm } from '../services/noteParser';
import {
  dbQuestionRowToJson,
  questionToPayloadJson,
  validateExamJsonInput,
  type DbQuestionRow,
} from '../services/validator';
import {
  computeAttemptTotals,
  deriveStatusFromPoints,
  getEffectiveQuestionPoints,
  regradePendingAiForAttempt,
  safeParseAttemptAnswers,
} from '../services/grader';

const adminRoutes = new Hono<AppEnv>();

// Toàn bộ route /api/admin/* bắt buộc xác thực PIN Phụ huynh
adminRoutes.use('*', requireParentAuth);

const studentPayloadSchema = z.object({
  name: z
    .string({ required_error: 'Vui lòng nhập tên học sinh.' })
    .transform((v) => v.trim())
    .refine((v) => v.length >= 1 && v.length <= 60, {
      message: 'Tên học sinh phải có từ 1 đến 60 ký tự.',
    }),
  grade: z
    .union([z.number(), z.string()])
    .transform((v) => Number(v))
    .refine((v) => Number.isInteger(v) && v >= 1 && v <= 12, {
      message: 'Khối lớp phải là số nguyên từ 1 đến 12.',
    }),
});

const overrideScoreSchema = z.object({
  question_id: z
    .union([z.number(), z.string()])
    .transform((v) => Number(v))
    .refine((v) => Number.isInteger(v) && v > 0, {
      message: 'Mã câu hỏi cần sửa điểm không hợp lệ.',
    }),
  parent_score: z
    .union([z.number(), z.string(), z.null()])
    .transform((v) => (v === null ? null : Number(v)))
    .refine((v) => v === null || (Number.isFinite(v) && v >= 0 && v <= 1), {
      message: 'Điểm câu hỏi phải nằm trong khoảng từ 0 đến 1.',
    }),
  note: z
    .union([z.string(), z.null(), z.undefined()])
    .transform((v) => {
      if (typeof v !== 'string') return undefined;
      const trimmed = v.trim();
      return trimmed.length > 0 ? trimmed : null;
    }),
});

function parsePositiveIntId(raw: string): number | null {
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) {
    return null;
  }
  return num;
}

// =========================
// 1. QUẢN LÝ HỒ SƠ HỌC SINH
// =========================

adminRoutes.get('/students', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, name, grade, created_at FROM students ORDER BY grade ASC, id ASC'
  ).all<StudentRecord>();

  return c.json({
    ok: true,
    students: results ?? [],
  });
});

adminRoutes.post('/students', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, error: 'Dữ liệu gửi lên không đúng định dạng.' }, 400);
  }

  const parsed = studentPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Thông tin học sinh chưa hợp lệ.',
      },
      400
    );
  }

  const result = await c.env.DB.prepare('INSERT INTO students (name, grade) VALUES (?, ?)')
    .bind(parsed.data.name, parsed.data.grade)
    .run();

  const newId = Number(result.meta.last_row_id);
  const student = await c.env.DB.prepare(
    'SELECT id, name, grade, created_at FROM students WHERE id = ?'
  )
    .bind(newId)
    .first<StudentRecord>();

  return c.json({ ok: true, student }, 201);
});

adminRoutes.put('/students/:id', async (c) => {
  const studentId = parsePositiveIntId(c.req.param('id'));
  if (!studentId) {
    return c.json({ ok: false, error: 'Mã học sinh không hợp lệ.' }, 400);
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, error: 'Dữ liệu gửi lên không đúng định dạng.' }, 400);
  }

  const parsed = studentPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Thông tin học sinh chưa hợp lệ.',
      },
      400
    );
  }

  const existing = await c.env.DB.prepare('SELECT id FROM students WHERE id = ?')
    .bind(studentId)
    .first<{ id: number }>();

  if (!existing) {
    return c.json({ ok: false, error: 'Không tìm thấy hồ sơ học sinh này.' }, 404);
  }

  await c.env.DB.prepare('UPDATE students SET name = ?, grade = ? WHERE id = ?')
    .bind(parsed.data.name, parsed.data.grade, studentId)
    .run();

  const student = await c.env.DB.prepare(
    'SELECT id, name, grade, created_at FROM students WHERE id = ?'
  )
    .bind(studentId)
    .first<StudentRecord>();

  return c.json({ ok: true, student });
});

adminRoutes.delete('/students/:id', async (c) => {
  const studentId = parsePositiveIntId(c.req.param('id'));
  if (!studentId) {
    return c.json({ ok: false, error: 'Mã học sinh không hợp lệ.' }, 400);
  }

  const existing = await c.env.DB.prepare('SELECT id FROM students WHERE id = ?')
    .bind(studentId)
    .first<{ id: number }>();

  if (!existing) {
    return c.json({ ok: false, error: 'Không tìm thấy hồ sơ học sinh này.' }, 404);
  }

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM daily_habit_logs WHERE student_id = ?').bind(studentId),
    c.env.DB.prepare('DELETE FROM daily_habits WHERE student_id = ?').bind(studentId),
    c.env.DB.prepare('DELETE FROM teacher_notes WHERE student_id = ?').bind(studentId),
    c.env.DB.prepare('DELETE FROM student_timetables WHERE student_id = ?').bind(studentId),
    c.env.DB.prepare('DELETE FROM attempts WHERE student_id = ?').bind(studentId),
    c.env.DB.prepare(
      'DELETE FROM questions WHERE exam_id IN (SELECT id FROM exams WHERE student_id = ?)'
    ).bind(studentId),
    c.env.DB.prepare('DELETE FROM exams WHERE student_id = ?').bind(studentId),
    c.env.DB.prepare('DELETE FROM students WHERE id = ?').bind(studentId),
  ]);

  return c.json({ ok: true });
});

// ====================
// 2. QUẢN LÝ ĐỀ THI
// ====================

adminRoutes.get('/exams', async (c) => {
  const studentIdParam = c.req.query('student_id');
  const subjectParam = c.req.query('subject')?.trim();

  const conditions: string[] = [];
  const binds: unknown[] = [];

  if (studentIdParam) {
    const parsedStudentId = parsePositiveIntId(studentIdParam);
    if (!parsedStudentId) {
      return c.json({ ok: false, error: 'Mã học sinh cần lọc không hợp lệ.' }, 400);
    }
    conditions.push('e.student_id = ?');
    binds.push(parsedStudentId);
  }

  if (subjectParam) {
    conditions.push('e.subject = ?');
    binds.push(subjectParam);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `
    SELECT
      e.id,
      e.student_id,
      s.name AS student_name,
      s.grade AS student_grade,
      e.subject,
      e.title,
      e.time_limit,
      e.question_count,
      e.created_at,
      e.updated_at
    FROM exams e
    INNER JOIN students s ON s.id = e.student_id
    ${whereClause}
    ORDER BY e.created_at DESC, e.id DESC
  `;

  const stmt = c.env.DB.prepare(sql);
  const { results } =
    binds.length > 0
      ? await stmt.bind(...binds).all<AdminExamListItem>()
      : await stmt.all<AdminExamListItem>();

  return c.json({
    ok: true,
    exams: results ?? [],
  });
});

adminRoutes.post('/exams/import', async (c) => {
  let body: Record<string, unknown>;
  try {
    const raw = await c.req.json();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return c.json({ ok: false, error: 'Dữ liệu gửi lên không đúng định dạng.' }, 400);
    }
    body = raw as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, error: 'Dữ liệu gửi lên không đúng định dạng.' }, 400);
  }

  const studentId = parsePositiveIntId(String(body.student_id ?? ''));
  if (!studentId) {
    return c.json({ ok: false, error: 'Vui lòng chọn học sinh cho đề thi này.' }, 400);
  }

  const student = await c.env.DB.prepare('SELECT id FROM students WHERE id = ?')
    .bind(studentId)
    .first<{ id: number }>();

  if (!student) {
    return c.json({ ok: false, error: 'Hồ sơ học sinh được chọn không tồn tại.' }, 404);
  }

  const validation = validateExamJsonInput(body.exam_json);
  if (!validation.ok) {
    return c.json(
      {
        ok: false,
        error: validation.errors[0] ?? 'Nội dung đề thi chưa hợp lệ.',
        errors: validation.errors,
      },
      400
    );
  }

  const exam = validation.data;

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO exams (student_id, subject, title, time_limit, question_count)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(studentId, exam.subject, exam.title, exam.time_limit, exam.questions.length),
  ];

  exam.questions.forEach((question, index) => {
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO questions (exam_id, order_index, type, content, image_url, payload_json, explain)
         VALUES ((SELECT seq FROM sqlite_sequence WHERE name = 'exams'), ?, ?, ?, ?, ?, ?)`
      ).bind(
        index,
        question.type,
        question.text,
        question.image ?? null,
        questionToPayloadJson(question),
        question.explain ?? null
      )
    );
  });

  const batchResults = await c.env.DB.batch(statements);
  const examId = Number(batchResults[0]?.meta?.last_row_id ?? 0);

  return c.json({
    ok: true,
    exam_id: examId,
    question_count: exam.questions.length,
  });
});

adminRoutes.get('/exams/:id', async (c) => {
  const examId = parsePositiveIntId(c.req.param('id'));
  if (!examId) {
    return c.json({ ok: false, error: 'Mã đề thi không hợp lệ.' }, 400);
  }

  const examRow = await c.env.DB.prepare(
    `SELECT id, student_id, subject, title, time_limit, created_at, updated_at
     FROM exams
     WHERE id = ?`
  )
    .bind(examId)
    .first<{
      id: number;
      student_id: number;
      subject: string;
      title: string;
      time_limit: number;
      created_at: string;
      updated_at: string;
    }>();

  if (!examRow) {
    return c.json({ ok: false, error: 'Không tìm thấy đề thi này.' }, 404);
  }

  const { results: questionRows } = await c.env.DB.prepare(
    `SELECT id, exam_id, order_index, type, content, image_url, payload_json, explain
     FROM questions
     WHERE exam_id = ?
     ORDER BY order_index ASC, id ASC`
  )
    .bind(examId)
    .all<DbQuestionRow>();

  const detail: AdminExamDetail = {
    id: examRow.id,
    student_id: examRow.student_id,
    created_at: examRow.created_at,
    updated_at: examRow.updated_at,
    exam_json: {
      subject: examRow.subject,
      title: examRow.title,
      time_limit: examRow.time_limit,
      questions: (questionRows ?? []).map(dbQuestionRowToJson),
    },
  };

  return c.json({
    ok: true,
    ...detail,
  });
});

adminRoutes.put('/exams/:id', async (c) => {
  const examId = parsePositiveIntId(c.req.param('id'));
  if (!examId) {
    return c.json({ ok: false, error: 'Mã đề thi không hợp lệ.' }, 400);
  }

  let body: Record<string, unknown>;
  try {
    const raw = await c.req.json();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return c.json({ ok: false, error: 'Dữ liệu gửi lên không đúng định dạng.' }, 400);
    }
    body = raw as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, error: 'Dữ liệu gửi lên không đúng định dạng.' }, 400);
  }

  const existingExam = await c.env.DB.prepare('SELECT id, student_id FROM exams WHERE id = ?')
    .bind(examId)
    .first<{ id: number; student_id: number }>();

  if (!existingExam) {
    return c.json({ ok: false, error: 'Không tìm thấy đề thi cần cập nhật.' }, 404);
  }

  let targetStudentId = existingExam.student_id;
  if (body.student_id !== undefined && body.student_id !== null) {
    const parsedStudentId = parsePositiveIntId(String(body.student_id));
    if (!parsedStudentId) {
      return c.json({ ok: false, error: 'Mã học sinh không hợp lệ.' }, 400);
    }
    const studentExists = await c.env.DB.prepare('SELECT id FROM students WHERE id = ?')
      .bind(parsedStudentId)
      .first<{ id: number }>();
    if (!studentExists) {
      return c.json({ ok: false, error: 'Hồ sơ học sinh được chọn không tồn tại.' }, 404);
    }
    targetStudentId = parsedStudentId;
  }

  const validation = validateExamJsonInput(body.exam_json);
  if (!validation.ok) {
    return c.json(
      {
        ok: false,
        error: validation.errors[0] ?? 'Nội dung đề thi chưa hợp lệ.',
        errors: validation.errors,
      },
      400
    );
  }

  const exam = validation.data;

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE exams
       SET student_id = ?, subject = ?, title = ?, time_limit = ?, question_count = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).bind(
      targetStudentId,
      exam.subject,
      exam.title,
      exam.time_limit,
      exam.questions.length,
      examId
    ),
    c.env.DB.prepare('DELETE FROM questions WHERE exam_id = ?').bind(examId),
  ];

  exam.questions.forEach((question, index) => {
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO questions (exam_id, order_index, type, content, image_url, payload_json, explain)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        examId,
        index,
        question.type,
        question.text,
        question.image ?? null,
        questionToPayloadJson(question),
        question.explain ?? null
      )
    );
  });

  await c.env.DB.batch(statements);

  return c.json({
    ok: true,
    exam_id: examId,
    question_count: exam.questions.length,
  });
});

adminRoutes.delete('/exams/:id', async (c) => {
  const examId = parsePositiveIntId(c.req.param('id'));
  if (!examId) {
    return c.json({ ok: false, error: 'Mã đề thi không hợp lệ.' }, 400);
  }

  const existing = await c.env.DB.prepare('SELECT id FROM exams WHERE id = ?')
    .bind(examId)
    .first<{ id: number }>();

  if (!existing) {
    return c.json({ ok: false, error: 'Không tìm thấy đề thi cần xóa.' }, 404);
  }

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM attempts WHERE exam_id = ?').bind(examId),
    c.env.DB.prepare('DELETE FROM questions WHERE exam_id = ?').bind(examId),
    c.env.DB.prepare('DELETE FROM exams WHERE id = ?').bind(examId),
  ]);

  return c.json({ ok: true });
});

// =======================================
// 3. QUẢN LÝ LỊCH SỬ & DUYỆT ĐIỂM TỰ LUẬN
// =======================================

adminRoutes.get('/attempts', async (c) => {
  const studentIdParam = c.req.query('student_id');
  const subjectParam = c.req.query('subject')?.trim();
  const statusParam = c.req.query('status')?.trim();

  const conditions: string[] = [];
  const binds: unknown[] = [];

  if (studentIdParam) {
    const parsedStudentId = parsePositiveIntId(studentIdParam);
    if (!parsedStudentId) {
      return c.json({ ok: false, error: 'Mã học sinh cần lọc không hợp lệ.' }, 400);
    }
    conditions.push('a.student_id = ?');
    binds.push(parsedStudentId);
  }

  if (subjectParam) {
    conditions.push('e.subject = ?');
    binds.push(subjectParam);
  }

  if (statusParam === 'graded' || statusParam === 'pending_ai') {
    conditions.push('a.status = ?');
    binds.push(statusParam);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `
    SELECT
      a.id,
      a.exam_id,
      a.student_id,
      s.name AS student_name,
      s.grade AS student_grade,
      e.title AS exam_title,
      e.subject,
      a.score,
      a.earned_points,
      a.max_points,
      a.duration_sec,
      a.status,
      a.created_at
    FROM attempts a
    INNER JOIN exams e ON e.id = a.exam_id
    INNER JOIN students s ON s.id = a.student_id
    ${whereClause}
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT 200
  `;

  const stmt = c.env.DB.prepare(sql);
  const { results } =
    binds.length > 0
      ? await stmt.bind(...binds).all<AdminAttemptSummary>()
      : await stmt.all<AdminAttemptSummary>();

  return c.json({
    ok: true,
    attempts: results ?? [],
  });
});

adminRoutes.post('/attempts/:id/regrade-ai', async (c) => {
  const attemptId = parsePositiveIntId(c.req.param('id'));
  if (!attemptId) {
    return c.json({ ok: false, error: 'Mã bài làm không hợp lệ.' }, 400);
  }

  const attemptRow = await c.env.DB.prepare(
    `SELECT
       a.id,
       a.exam_id,
       a.answers_json,
       e.subject,
       s.grade AS student_grade
     FROM attempts a
     INNER JOIN exams e ON e.id = a.exam_id
     INNER JOIN students s ON s.id = a.student_id
     WHERE a.id = ?`
  )
    .bind(attemptId)
    .first<{
      id: number;
      exam_id: number;
      answers_json: string;
      subject: string;
      student_grade: number;
    }>();

  if (!attemptRow) {
    return c.json({ ok: false, error: 'Không tìm thấy bài làm cần chấm lại.' }, 404);
  }

  const { results: questionRows } = await c.env.DB.prepare(
    `SELECT id, exam_id, order_index, type, content, image_url, payload_json, explain
     FROM questions
     WHERE exam_id = ?`
  )
    .bind(attemptRow.exam_id)
    .all<DbQuestionRow>();

  const questionById = new Map<number, DbQuestionRow>();
  for (const row of questionRows ?? []) {
    questionById.set(row.id, row);
  }

  const existingResults = safeParseAttemptAnswers(attemptRow.answers_json);
  const regraded = await regradePendingAiForAttempt({
    existingResults,
    questionById,
    studentGrade: attemptRow.student_grade,
    subject: attemptRow.subject,
    llmGateway: c.env.LLM_GATEWAY,
    gatewaySecret: c.env.GATEWAY_SECRET,
  });

  await c.env.DB.prepare(
    `UPDATE attempts
     SET status = ?, score = ?, earned_points = ?, max_points = ?, answers_json = ?
     WHERE id = ?`
  )
    .bind(
      regraded.status,
      regraded.score,
      regraded.earned_points,
      regraded.max_points,
      JSON.stringify(regraded.results),
      attemptId
    )
    .run();

  return c.json({
    ok: true,
    status: regraded.status,
    score: regraded.score,
    earned_points: regraded.earned_points,
    max_points: regraded.max_points,
    regraded_count: regraded.regradedCount,
    regrade_errors: regraded.regradeErrors,
    results: regraded.results,
  });
});

adminRoutes.patch('/attempts/:id/override', async (c) => {
  const attemptId = parsePositiveIntId(c.req.param('id'));
  if (!attemptId) {
    return c.json({ ok: false, error: 'Mã bài làm không hợp lệ.' }, 400);
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, error: 'Dữ liệu gửi lên không đúng định dạng.' }, 400);
  }

  const parsed = overrideScoreSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Thông tin sửa điểm chưa hợp lệ.',
      },
      400
    );
  }

  const attemptRow = await c.env.DB.prepare(
    'SELECT id, answers_json FROM attempts WHERE id = ?'
  )
    .bind(attemptId)
    .first<{ id: number; answers_json: string }>();

  if (!attemptRow) {
    return c.json({ ok: false, error: 'Không tìm thấy bài làm cần sửa điểm.' }, 404);
  }

  const results = safeParseAttemptAnswers(attemptRow.answers_json);
  const target = results.find((item) => item.question_id === parsed.data.question_id);

  if (!target) {
    return c.json({ ok: false, error: 'Không tìm thấy câu hỏi này trong bài làm.' }, 404);
  }

  target.parent_score = parsed.data.parent_score;
  if (parsed.data.note !== undefined) {
    target.parent_note = parsed.data.note;
  }

  if (target.parent_score !== null) {
    target.status = deriveStatusFromPoints(target.parent_score);
  } else if (target.type === 'essay' && target.ai_score === null) {
    const hasAnswer =
      typeof target.student_answer === 'string' && target.student_answer.trim().length > 0;
    target.status = hasAnswer ? 'pending_ai' : 'incorrect';
  } else {
    target.status = deriveStatusFromPoints(getEffectiveQuestionPoints(target));
  }

  const totals = computeAttemptTotals(results);

  await c.env.DB.prepare(
    `UPDATE attempts
     SET status = ?, score = ?, earned_points = ?, max_points = ?, answers_json = ?
     WHERE id = ?`
  )
    .bind(
      totals.status,
      totals.score,
      totals.earned_points,
      totals.max_points,
      JSON.stringify(results),
      attemptId
    )
    .run();

  return c.json({
    ok: true,
    new_total_score: totals.score,
    earned_points: totals.earned_points,
    max_points: totals.max_points,
    status: totals.status,
    results,
  });
});

// ===========================================================
// 4. CR_001: QUẢN LÝ THỜI KHÓA BIỂU, VIỆC MỖI NGÀY & DẶN DÒ
// ===========================================================

const TIMETABLE_DAYS: TimetableDayKey[] = ['2', '3', '4', '5', '6'];

function getVietnamTodayDate(now: Date = new Date()): string {
  const vnMs = now.getTime() + 7 * 60 * 60 * 1000;
  return new Date(vnMs).toISOString().slice(0, 10);
}

function isValidIsoDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function emptyTimetableSchedule(): TimetableSchedule {
  return { '2': [], '3': [], '4': [], '5': [], '6': [] };
}

function normalizeTimetableSchedule(raw: unknown): TimetableSchedule {
  const schedule = emptyTimetableSchedule();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return schedule;
  }
  const record = raw as Record<string, unknown>;
  for (const day of TIMETABLE_DAYS) {
    const list = record[day];
    if (Array.isArray(list)) {
      schedule[day] = list
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
        .slice(0, 15);
    }
  }
  return schedule;
}

function safeParseTimetableSchedule(rawJson: string | null | undefined): TimetableSchedule {
  if (!rawJson) return emptyTimetableSchedule();
  try {
    return normalizeTimetableSchedule(JSON.parse(rawJson));
  } catch {
    return emptyTimetableSchedule();
  }
}

const isoDateStringSchema = z
  .string()
  .transform((v) => v.trim())
  .refine((v) => isValidIsoDate(v), {
    message: 'Ngày phải đúng định dạng YYYY-MM-DD.',
  });

const optionalIsoDateSchema = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((v) => {
    if (typeof v !== 'string') return null;
    const trimmed = v.trim();
    return trimmed.length > 0 ? trimmed : null;
  })
  .refine((v) => v === null || isValidIsoDate(v), {
    message: 'Ngày hạn phải đúng định dạng YYYY-MM-DD.',
  });

const noteCategorySchema = z.enum(['homework', 'exam', 'bring', 'other']);

const timetablePayloadSchema = z.object({
  class_name: z
    .string()
    .optional()
    .default('')
    .transform((v) => v.trim().slice(0, 120)),
  schedule: z.unknown().transform((v) => normalizeTimetableSchedule(v)),
  subject_notes: z
    .string()
    .optional()
    .default('')
    .transform((v) => v.trim().slice(0, 2000)),
});

const habitPayloadSchema = z.object({
  title: z
    .string({ required_error: 'Vui lòng nhập tên việc mỗi ngày.' })
    .transform((v) => v.trim())
    .refine((v) => v.length >= 1 && v.length <= 200, {
      message: 'Tên việc mỗi ngày phải từ 1 đến 200 ký tự.',
    }),
  order_index: z
    .union([z.number(), z.string(), z.undefined()])
    .transform((v) => (v === undefined ? 0 : Number(v)))
    .refine((v) => Number.isInteger(v) && v >= 0 && v <= 999, {
      message: 'Thứ tự hiển thị không hợp lệ.',
    }),
  is_active: z
    .union([z.boolean(), z.number(), z.undefined()])
    .transform((v) => {
      if (v === undefined) return 1;
      if (typeof v === 'boolean') return v ? 1 : 0;
      return v === 0 ? 0 : 1;
    }),
});

const parseNotesAiSchema = z.object({
  student_id: z
    .union([z.number(), z.string()])
    .transform((v) => Number(v))
    .refine((v) => Number.isInteger(v) && v > 0, {
      message: 'Vui lòng chọn học sinh hợp lệ.',
    }),
  assigned_date: z
    .union([z.string(), z.undefined(), z.null()])
    .transform((v) => {
      if (typeof v !== 'string' || v.trim().length === 0) {
        return getVietnamTodayDate();
      }
      return v.trim();
    })
    .refine((v) => isValidIsoDate(v), {
      message: 'Ngày cô nhắn phải đúng định dạng YYYY-MM-DD.',
    }),
  raw_message: z
    .string({ required_error: 'Vui lòng dán nội dung tin nhắn GVCN.' })
    .transform((v) => v.trim())
    .refine((v) => v.length >= 1 && v.length <= 6000, {
      message: 'Nội dung tin nhắn phải từ 1 đến 6000 ký tự.',
    }),
});

const batchNoteItemSchema = z.object({
  assigned_date: optionalIsoDateSchema,
  due_date: optionalIsoDateSchema,
  subject: z
    .union([z.string(), z.null(), z.undefined()])
    .transform((v) => {
      if (typeof v !== 'string') return null;
      const trimmed = v.trim();
      return trimmed.length > 0 ? trimmed.slice(0, 60) : null;
    }),
  category: noteCategorySchema.optional().default('homework'),
  content: z
    .string({ required_error: 'Nội dung dặn dò không được để trống.' })
    .transform((v) => v.trim())
    .refine((v) => v.length >= 1 && v.length <= 500, {
      message: 'Nội dung mỗi đầu việc phải từ 1 đến 500 ký tự.',
    }),
});

const batchNotesPayloadSchema = z.object({
  student_id: z
    .union([z.number(), z.string()])
    .transform((v) => Number(v))
    .refine((v) => Number.isInteger(v) && v > 0, {
      message: 'Vui lòng chọn học sinh hợp lệ.',
    }),
  assigned_date: z
    .union([z.string(), z.undefined(), z.null()])
    .transform((v) => {
      if (typeof v !== 'string' || v.trim().length === 0) {
        return getVietnamTodayDate();
      }
      return v.trim();
    })
    .refine((v) => isValidIsoDate(v), {
      message: 'Ngày cô dặn phải đúng định dạng YYYY-MM-DD.',
    }),
  items: z
    .array(batchNoteItemSchema)
    .min(1, { message: 'Danh sách dặn dò cần có ít nhất 1 đầu việc.' })
    .max(50, { message: 'Chỉ hỗ trợ lưu tối đa 50 đầu việc mỗi lần.' }),
});

const updateNotePayloadSchema = z.object({
  assigned_date: isoDateStringSchema.optional(),
  due_date: optionalIsoDateSchema.optional(),
  subject: z
    .union([z.string(), z.null(), z.undefined()])
    .transform((v) => {
      if (v === undefined) return undefined;
      if (typeof v !== 'string') return null;
      const trimmed = v.trim();
      return trimmed.length > 0 ? trimmed.slice(0, 60) : null;
    }),
  category: noteCategorySchema.optional(),
  content: z
    .string()
    .transform((v) => v.trim())
    .refine((v) => v.length >= 1 && v.length <= 500, {
      message: 'Nội dung dặn dò phải từ 1 đến 500 ký tự.',
    })
    .optional(),
  is_done: z
    .union([z.boolean(), z.number(), z.undefined()])
    .transform((v) => {
      if (v === undefined) return undefined;
      if (typeof v === 'boolean') return v ? 1 : 0;
      return v === 1 ? 1 : 0;
    }),
});

// 4.1. Lấy & Lưu Thời khóa biểu theo học sinh
adminRoutes.get('/students/:id/timetable', async (c) => {
  const studentId = parsePositiveIntId(c.req.param('id'));
  if (!studentId) {
    return c.json({ ok: false, error: 'Mã học sinh không hợp lệ.' }, 400);
  }

  const student = await c.env.DB.prepare(
    'SELECT id, name, grade FROM students WHERE id = ?'
  )
    .bind(studentId)
    .first<PublicStudent>();

  if (!student) {
    return c.json({ ok: false, error: 'Không tìm thấy hồ sơ học sinh này.' }, 404);
  }

  const row = await c.env.DB.prepare(
    `SELECT student_id, class_name, schedule_json, subject_notes, updated_at
     FROM student_timetables
     WHERE student_id = ?`
  )
    .bind(studentId)
    .first<{
      student_id: number;
      class_name: string;
      schedule_json: string;
      subject_notes: string;
      updated_at: string | null;
    }>();

  const timetable: StudentTimetable = {
    student_id: studentId,
    class_name: row?.class_name ?? '',
    schedule: safeParseTimetableSchedule(row?.schedule_json),
    subject_notes: row?.subject_notes ?? '',
    updated_at: row?.updated_at ?? null,
  };

  return c.json({ ok: true, student, timetable });
});

adminRoutes.put('/students/:id/timetable', async (c) => {
  const studentId = parsePositiveIntId(c.req.param('id'));
  if (!studentId) {
    return c.json({ ok: false, error: 'Mã học sinh không hợp lệ.' }, 400);
  }

  const student = await c.env.DB.prepare('SELECT id FROM students WHERE id = ?')
    .bind(studentId)
    .first<{ id: number }>();

  if (!student) {
    return c.json({ ok: false, error: 'Không tìm thấy hồ sơ học sinh này.' }, 404);
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, error: 'Dữ liệu gửi lên không đúng định dạng.' }, 400);
  }

  const parsed = timetablePayloadSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Thông tin thời khóa biểu chưa hợp lệ.',
      },
      400
    );
  }

  const scheduleJson = JSON.stringify(parsed.data.schedule);

  await c.env.DB.prepare(
    `INSERT INTO student_timetables (student_id, class_name, schedule_json, subject_notes, updated_at)
     VALUES (?, ?, ?, ?, datetime('now'))
     ON CONFLICT(student_id) DO UPDATE SET
       class_name = excluded.class_name,
       schedule_json = excluded.schedule_json,
       subject_notes = excluded.subject_notes,
       updated_at = datetime('now')`
  )
    .bind(studentId, parsed.data.class_name, scheduleJson, parsed.data.subject_notes)
    .run();

  const updated = await c.env.DB.prepare(
    `SELECT student_id, class_name, schedule_json, subject_notes, updated_at
     FROM student_timetables
     WHERE student_id = ?`
  )
    .bind(studentId)
    .first<{
      student_id: number;
      class_name: string;
      schedule_json: string;
      subject_notes: string;
      updated_at: string | null;
    }>();

  const timetable: StudentTimetable = {
    student_id: studentId,
    class_name: updated?.class_name ?? parsed.data.class_name,
    schedule: safeParseTimetableSchedule(updated?.schedule_json),
    subject_notes: updated?.subject_notes ?? parsed.data.subject_notes,
    updated_at: updated?.updated_at ?? null,
  };

  return c.json({ ok: true, timetable });
});

// 4.2. Quản lý Việc mỗi ngày (Daily Habits)
adminRoutes.get('/students/:id/habits', async (c) => {
  const studentId = parsePositiveIntId(c.req.param('id'));
  if (!studentId) {
    return c.json({ ok: false, error: 'Mã học sinh không hợp lệ.' }, 400);
  }

  const student = await c.env.DB.prepare('SELECT id FROM students WHERE id = ?')
    .bind(studentId)
    .first<{ id: number }>();

  if (!student) {
    return c.json({ ok: false, error: 'Không tìm thấy hồ sơ học sinh này.' }, 404);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT id, student_id, title, order_index, is_active, created_at
     FROM daily_habits
     WHERE student_id = ?
     ORDER BY order_index ASC, id ASC`
  )
    .bind(studentId)
    .all<DailyHabitRecord>();

  return c.json({ ok: true, habits: results ?? [] });
});

adminRoutes.post('/students/:id/habits', async (c) => {
  const studentId = parsePositiveIntId(c.req.param('id'));
  if (!studentId) {
    return c.json({ ok: false, error: 'Mã học sinh không hợp lệ.' }, 400);
  }

  const student = await c.env.DB.prepare('SELECT id FROM students WHERE id = ?')
    .bind(studentId)
    .first<{ id: number }>();

  if (!student) {
    return c.json({ ok: false, error: 'Không tìm thấy hồ sơ học sinh này.' }, 404);
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, error: 'Dữ liệu gửi lên không đúng định dạng.' }, 400);
  }

  const parsed = habitPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Thông tin việc mỗi ngày chưa hợp lệ.',
      },
      400
    );
  }

  const insertRes = await c.env.DB.prepare(
    `INSERT INTO daily_habits (student_id, title, order_index, is_active)
     VALUES (?, ?, ?, ?)`
  )
    .bind(studentId, parsed.data.title, parsed.data.order_index, parsed.data.is_active)
    .run();

  const habitId = Number(insertRes.meta.last_row_id);
  const habit = await c.env.DB.prepare(
    'SELECT id, student_id, title, order_index, is_active, created_at FROM daily_habits WHERE id = ?'
  )
    .bind(habitId)
    .first<DailyHabitRecord>();

  return c.json({ ok: true, habit }, 201);
});

adminRoutes.put('/students/:id/habits/:habitId', async (c) => {
  const studentId = parsePositiveIntId(c.req.param('id'));
  const habitId = parsePositiveIntId(c.req.param('habitId'));

  if (!studentId || !habitId) {
    return c.json({ ok: false, error: 'Mã học sinh hoặc mã việc mỗi ngày không hợp lệ.' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT id FROM daily_habits WHERE id = ? AND student_id = ?'
  )
    .bind(habitId, studentId)
    .first<{ id: number }>();

  if (!existing) {
    return c.json({ ok: false, error: 'Không tìm thấy đầu việc mỗi ngày cần sửa.' }, 404);
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, error: 'Dữ liệu gửi lên không đúng định dạng.' }, 400);
  }

  const parsed = habitPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Thông tin việc mỗi ngày chưa hợp lệ.',
      },
      400
    );
  }

  await c.env.DB.prepare(
    `UPDATE daily_habits
     SET title = ?, order_index = ?, is_active = ?
     WHERE id = ? AND student_id = ?`
  )
    .bind(parsed.data.title, parsed.data.order_index, parsed.data.is_active, habitId, studentId)
    .run();

  const habit = await c.env.DB.prepare(
    'SELECT id, student_id, title, order_index, is_active, created_at FROM daily_habits WHERE id = ?'
  )
    .bind(habitId)
    .first<DailyHabitRecord>();

  return c.json({ ok: true, habit });
});

adminRoutes.delete('/students/:id/habits/:habitId', async (c) => {
  const studentId = parsePositiveIntId(c.req.param('id'));
  const habitId = parsePositiveIntId(c.req.param('habitId'));

  if (!studentId || !habitId) {
    return c.json({ ok: false, error: 'Mã học sinh hoặc mã việc mỗi ngày không hợp lệ.' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT id FROM daily_habits WHERE id = ? AND student_id = ?'
  )
    .bind(habitId, studentId)
    .first<{ id: number }>();

  if (!existing) {
    return c.json({ ok: false, error: 'Không tìm thấy đầu việc mỗi ngày cần xóa.' }, 404);
  }

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM daily_habit_logs WHERE habit_id = ?').bind(habitId),
    c.env.DB.prepare('DELETE FROM daily_habits WHERE id = ? AND student_id = ?').bind(
      habitId,
      studentId
    ),
  ]);

  return c.json({ ok: true });
});

// 4.3. AI bóc tách tin nhắn Zalo GVCN kết hợp Thời khóa biểu (chưa lưu DB)
adminRoutes.post('/notes/parse-ai', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, error: 'Dữ liệu gửi lên không đúng định dạng.' }, 400);
  }

  const parsed = parseNotesAiSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Thông tin bóc tách dặn dò chưa hợp lệ.',
      },
      400
    );
  }

  const { student_id: studentId, assigned_date: assignedDate, raw_message: rawMessage } = parsed.data;

  const student = await c.env.DB.prepare(
    'SELECT id, name, grade FROM students WHERE id = ?'
  )
    .bind(studentId)
    .first<PublicStudent>();

  if (!student) {
    return c.json({ ok: false, error: 'Không tìm thấy hồ sơ học sinh được chọn.' }, 404);
  }

  const timetableRow = await c.env.DB.prepare(
    'SELECT schedule_json, subject_notes FROM student_timetables WHERE student_id = ?'
  )
    .bind(studentId)
    .first<{ schedule_json: string; subject_notes: string }>();

  const aiResult = await parseTeacherNoteWithLlm(
    c.env.LLM_GATEWAY,
    {
      rawMessage,
      assignedDate,
      studentGrade: student.grade,
      timetable: timetableRow ? safeParseTimetableSchedule(timetableRow.schedule_json) : null,
      subjectNotes: timetableRow?.subject_notes ?? '',
    },
    {
      gatewaySecret: c.env.GATEWAY_SECRET,
    }
  );

  if (!aiResult.ok) {
    return c.json({ ok: false, error: aiResult.reason }, 502);
  }

  return c.json({
    ok: true,
    assigned_date: assignedDate,
    items: aiResult.items,
  });
});

// 4.4. Lấy danh sách & Lưu hàng loạt đầu việc dặn dò cho 1 học sinh
adminRoutes.get('/students/:id/notes', async (c) => {
  const studentId = parsePositiveIntId(c.req.param('id'));
  if (!studentId) {
    return c.json({ ok: false, error: 'Mã học sinh không hợp lệ.' }, 400);
  }

  const student = await c.env.DB.prepare('SELECT id FROM students WHERE id = ?')
    .bind(studentId)
    .first<{ id: number }>();

  if (!student) {
    return c.json({ ok: false, error: 'Không tìm thấy hồ sơ học sinh này.' }, 404);
  }

  const isDoneParam = c.req.query('is_done');
  const binds: unknown[] = [studentId];
  let doneClause = '';

  if (isDoneParam === '0' || isDoneParam === '1') {
    doneClause = 'AND is_done = ?';
    binds.push(Number(isDoneParam));
  }

  const { results } = await c.env.DB.prepare(
    `SELECT
       id, student_id, assigned_date, due_date, subject, category,
       content, is_done, done_at, created_by, created_at, updated_at
     FROM teacher_notes
     WHERE student_id = ? ${doneClause}
     ORDER BY is_done ASC, assigned_date DESC, id DESC
     LIMIT 200`
  )
    .bind(...binds)
    .all<TeacherNoteRecord>();

  return c.json({
    ok: true,
    notes: (results ?? []).map((row) => ({
      ...row,
      is_done: Number(row.is_done ?? 0),
      created_by: row.created_by === 'student' ? 'student' : 'parent',
    })),
  });
});

adminRoutes.post('/notes/batch', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, error: 'Dữ liệu gửi lên không đúng định dạng.' }, 400);
  }

  const parsed = batchNotesPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Danh sách dặn dò chưa hợp lệ.',
      },
      400
    );
  }

  const { student_id: studentId, assigned_date: defaultAssignedDate, items } = parsed.data;

  const student = await c.env.DB.prepare('SELECT id FROM students WHERE id = ?')
    .bind(studentId)
    .first<{ id: number }>();

  if (!student) {
    return c.json({ ok: false, error: 'Không tìm thấy hồ sơ học sinh được chọn.' }, 404);
  }

  const statements = items.map((item) =>
    c.env.DB.prepare(
      `INSERT INTO teacher_notes (student_id, assigned_date, due_date, subject, category, content, created_by)
       VALUES (?, ?, ?, ?, ?, ?, 'parent')`
    ).bind(
      studentId,
      item.assigned_date ?? defaultAssignedDate,
      item.due_date,
      item.subject,
      item.category,
      item.content
    )
  );

  await c.env.DB.batch(statements);

  return c.json(
    {
      ok: true,
      inserted_count: items.length,
    },
    201
  );
});

// 4.5. Sửa & Xóa từng đầu việc dặn dò
adminRoutes.put('/notes/:noteId', async (c) => {
  const noteId = parsePositiveIntId(c.req.param('noteId'));
  if (!noteId) {
    return c.json({ ok: false, error: 'Mã đầu việc dặn dò không hợp lệ.' }, 400);
  }

  const existing = await c.env.DB.prepare(
    `SELECT id, assigned_date, due_date, subject, category, content, is_done
     FROM teacher_notes
     WHERE id = ?`
  )
    .bind(noteId)
    .first<{
      id: number;
      assigned_date: string;
      due_date: string | null;
      subject: string | null;
      category: string;
      content: string;
      is_done: number;
    }>();

  if (!existing) {
    return c.json({ ok: false, error: 'Không tìm thấy đầu việc dặn dò cần sửa.' }, 404);
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, error: 'Dữ liệu gửi lên không đúng định dạng.' }, 400);
  }

  const parsed = updateNotePayloadSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Thông tin cập nhật dặn dò chưa hợp lệ.',
      },
      400
    );
  }

  const nextAssignedDate = parsed.data.assigned_date ?? existing.assigned_date;
  const nextDueDate =
    parsed.data.due_date !== undefined ? parsed.data.due_date : existing.due_date;
  const nextSubject =
    parsed.data.subject !== undefined ? parsed.data.subject : existing.subject;
  const nextCategory = parsed.data.category ?? existing.category;
  const nextContent = parsed.data.content ?? existing.content;
  const nextIsDone =
    parsed.data.is_done !== undefined ? parsed.data.is_done : Number(existing.is_done ?? 0);

  await c.env.DB.prepare(
    `UPDATE teacher_notes
     SET assigned_date = ?,
         due_date = ?,
         subject = ?,
         category = ?,
         content = ?,
         is_done = ?,
         done_at = CASE
           WHEN ? = 1 AND is_done = 0 THEN datetime('now')
           WHEN ? = 0 THEN NULL
           ELSE done_at
         END,
         updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(
      nextAssignedDate,
      nextDueDate,
      nextSubject,
      nextCategory,
      nextContent,
      nextIsDone,
      nextIsDone,
      nextIsDone,
      noteId
    )
    .run();

  const updated = await c.env.DB.prepare(
    `SELECT
       id, student_id, assigned_date, due_date, subject, category,
       content, is_done, done_at, created_by, created_at, updated_at
     FROM teacher_notes
     WHERE id = ?`
  )
    .bind(noteId)
    .first<TeacherNoteRecord>();

  return c.json({
    ok: true,
    note: updated
      ? {
          ...updated,
          is_done: Number(updated.is_done ?? 0),
          created_by: updated.created_by === 'student' ? 'student' : 'parent',
        }
      : null,
  });
});

adminRoutes.delete('/notes/:noteId', async (c) => {
  const noteId = parsePositiveIntId(c.req.param('noteId'));
  if (!noteId) {
    return c.json({ ok: false, error: 'Mã đầu việc dặn dò không hợp lệ.' }, 400);
  }

  const existing = await c.env.DB.prepare('SELECT id FROM teacher_notes WHERE id = ?')
    .bind(noteId)
    .first<{ id: number }>();

  if (!existing) {
    return c.json({ ok: false, error: 'Không tìm thấy đầu việc dặn dò cần xóa.' }, 404);
  }

  await c.env.DB.prepare('DELETE FROM teacher_notes WHERE id = ?').bind(noteId).run();

  return c.json({ ok: true });
});

export default adminRoutes;
