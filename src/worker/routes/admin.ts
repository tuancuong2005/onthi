import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../types';
import type { AdminExamDetail, AdminExamListItem, StudentRecord } from '../../shared/types';
import { requireParentAuth } from '../middleware/auth';
import {
  dbQuestionRowToJson,
  questionToPayloadJson,
  validateExamJsonInput,
  type DbQuestionRow,
} from '../services/validator';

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

export default adminRoutes;
