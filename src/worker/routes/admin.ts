import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../types';
import type {
  AdminAttemptSummary,
  AdminExamDetail,
  AdminExamListItem,
  StudentRecord,
} from '../../shared/types';
import { requireParentAuth } from '../middleware/auth';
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

  // Ghi nguyên tử bảng exams và toàn bộ bảng questions trong cùng 1 db.batch()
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

  // Cập nhật đề và thay thế danh sách câu hỏi nguyên tử trong cùng 1 db.batch()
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

export default adminRoutes;
