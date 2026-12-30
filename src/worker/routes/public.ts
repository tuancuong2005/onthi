import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../types';
import type {
  AttemptDetailQuestion,
  AttemptDetailResponse,
  AttemptStatus,
  DailyHabitWithStatus,
  EssayAiPayload,
  EssayExactPayload,
  MultiPayload,
  NoteCreator,
  PublicStudent,
  QuestionPayload,
  SinglePayload,
  StudentAttemptSummary,
  StudentExamSummary,
  StudentPlannerResponse,
  StudentTimetable,
  TakeExamMeta,
  TakeExamQuestion,
  TeacherNoteRecord,
  TimetableDayKey,
  TimetableSchedule,
  TrueFalsePayload,
} from '../../shared/types';
import type { DbQuestionRow } from '../services/validator';
import {
  gradeAttemptQuestions,
  regradePendingAiForAttempt,
  safeParseAttemptAnswers,
} from '../services/grader';
import { parseTeacherNoteWithLlm } from '../services/noteParser';

const publicRoutes = new Hono<AppEnv>();

function parsePositiveIntId(raw: string): number | null {
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) {
    return null;
  }
  return num;
}

const submitAttemptSchema = z.object({
  exam_id: z
    .union([z.number(), z.string()])
    .transform((v) => Number(v))
    .refine((v) => Number.isInteger(v) && v > 0, {
      message: 'Mã đề thi không hợp lệ.',
    }),
  student_id: z
    .union([z.number(), z.string()])
    .transform((v) => Number(v))
    .refine((v) => Number.isInteger(v) && v > 0, {
      message: 'Mã học sinh không hợp lệ.',
    }),
  duration_sec: z
    .union([z.number(), z.string(), z.undefined(), z.null()])
    .transform((v) => (v === undefined || v === null ? 0 : Number(v)))
    .refine((v) => Number.isFinite(v) && v >= 0, {
      message: 'Thời gian làm bài không hợp lệ.',
    })
    .transform((v) => Math.round(v)),
  answers: z.record(z.unknown()).default({}),
  retry_question_ids: z
    .array(z.number().int().positive())
    .optional(),
});

// 1. Lấy danh sách các con ở màn hình chọn hồ sơ
publicRoutes.get('/students', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, name, grade FROM students ORDER BY grade ASC, id ASC'
  ).all<PublicStudent>();

  return c.json({
    ok: true,
    students: results ?? [],
  });
});

// 2. Lấy danh sách đề theo từng con (hỗ trợ lọc ?subject=)
publicRoutes.get('/students/:id/exams', async (c) => {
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

  const subjectParam = c.req.query('subject')?.trim();
  const binds: unknown[] = [studentId];
  let subjectClause = '';

  if (subjectParam) {
    subjectClause = 'AND e.subject = ?';
    binds.push(subjectParam);
  }

  const sql = `
    SELECT
      e.id,
      e.subject,
      e.title,
      e.time_limit,
      e.question_count,
      e.created_at,
      (
        SELECT a.score
        FROM attempts a
        WHERE a.exam_id = e.id AND a.student_id = e.student_id
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT 1
      ) AS last_score,
      (
        SELECT COUNT(*)
        FROM attempts a
        WHERE a.exam_id = e.id AND a.student_id = e.student_id
      ) AS attempt_count
    FROM exams e
    WHERE e.student_id = ? ${subjectClause}
    ORDER BY e.created_at DESC, e.id DESC
  `;

  const { results } = await c.env.DB.prepare(sql)
    .bind(...binds)
    .all<StudentExamSummary>();

  return c.json({
    ok: true,
    student,
    exams: (results ?? []).map((row) => ({
      ...row,
      last_score: row.last_score !== null && row.last_score !== undefined ? Number(row.last_score) : null,
      attempt_count: Number(row.attempt_count ?? 0),
    })),
  });
});

// 3. Xem lịch sử các lần làm bài của con
publicRoutes.get('/students/:id/attempts', async (c) => {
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

  const { results } = await c.env.DB.prepare(
    `SELECT
       a.id,
       a.exam_id,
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
     WHERE a.student_id = ?
     ORDER BY a.created_at DESC, a.id DESC`
  )
    .bind(studentId)
    .all<StudentAttemptSummary>();

  return c.json({
    ok: true,
    student,
    attempts: results ?? [],
  });
});

// 4. Tải đề để học sinh làm bài — QUY TẮC ANTI-PEEK NGHIÊM NGẶT
// TUYỆT ĐỐI KHÔNG trả về answer, accepted, sample_answer, keywords, explain
publicRoutes.get('/exams/:id/take', async (c) => {
  const examId = parsePositiveIntId(c.req.param('id'));
  if (!examId) {
    return c.json({ ok: false, error: 'Mã đề thi không hợp lệ.' }, 400);
  }

  const examRow = await c.env.DB.prepare(
    `SELECT
       e.id,
       e.student_id,
       s.name AS student_name,
       s.grade AS student_grade,
       e.subject,
       e.title,
       e.time_limit,
       e.question_count
     FROM exams e
     INNER JOIN students s ON s.id = e.student_id
     WHERE e.id = ?`
  )
    .bind(examId)
    .first<TakeExamMeta>();

  if (!examRow) {
    return c.json({ ok: false, error: 'Không tìm thấy đề thi này.' }, 404);
  }

  const { results: questionRows } = await c.env.DB.prepare(
    `SELECT id, exam_id, order_index, type, content, image_url, payload_json
     FROM questions
     WHERE exam_id = ?
     ORDER BY order_index ASC, id ASC`
  )
    .bind(examId)
    .all<Omit<DbQuestionRow, 'explain'>>();

  const safeQuestions: TakeExamQuestion[] = (questionRows ?? []).map((row) => {
    const payload = JSON.parse(row.payload_json) as QuestionPayload;

    switch (row.type) {
      case 'single': {
        const p = payload as SinglePayload;
        return {
          id: row.id,
          order_index: row.order_index,
          type: 'single',
          content: row.content,
          image_url: row.image_url,
          options: [...p.options],
        };
      }
      case 'multi': {
        const p = payload as MultiPayload;
        return {
          id: row.id,
          order_index: row.order_index,
          type: 'multi',
          content: row.content,
          image_url: row.image_url,
          options: [...p.options],
        };
      }
      case 'tf': {
        const p = payload as TrueFalsePayload;
        return {
          id: row.id,
          order_index: row.order_index,
          type: 'tf',
          content: row.content,
          image_url: row.image_url,
          items: p.items.map((item) => ({ text: item.text })),
        };
      }
      case 'essay': {
        const p = payload as EssayExactPayload | EssayAiPayload;
        return {
          id: row.id,
          order_index: row.order_index,
          type: 'essay',
          content: row.content,
          image_url: row.image_url,
          exact: Boolean(p.exact),
        };
      }
    }
  });

  return c.json({
    ok: true,
    exam: examRow,
    questions: safeQuestions,
  });
});

// 5. Nộp bài, chấm tự động 4 dạng + gọi AI chấm tự luận song song
publicRoutes.post('/attempts', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, error: 'Dữ liệu nộp bài không đúng định dạng.' }, 400);
  }

  const parsed = submitAttemptSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Thông tin nộp bài chưa hợp lệ.',
      },
      400
    );
  }

  const { exam_id, student_id, duration_sec, answers, retry_question_ids } = parsed.data;

  const examRow = await c.env.DB.prepare(
    'SELECT id, student_id, subject, title, time_limit, question_count FROM exams WHERE id = ?'
  )
    .bind(exam_id)
    .first<{
      id: number;
      student_id: number;
      subject: string;
      title: string;
      time_limit: number;
      question_count: number;
    }>();

  if (!examRow) {
    return c.json({ ok: false, error: 'Không tìm thấy đề thi cần nộp bài.' }, 404);
  }

  const studentRow = await c.env.DB.prepare(
    'SELECT id, name, grade FROM students WHERE id = ?'
  )
    .bind(student_id)
    .first<PublicStudent>();

  if (!studentRow) {
    return c.json({ ok: false, error: 'Không tìm thấy hồ sơ học sinh.' }, 404);
  }

  const { results: allQuestionRows } = await c.env.DB.prepare(
    `SELECT id, exam_id, order_index, type, content, image_url, payload_json, explain
     FROM questions
     WHERE exam_id = ?
     ORDER BY order_index ASC, id ASC`
  )
    .bind(exam_id)
    .all<DbQuestionRow>();

  const allQuestions = allQuestionRows ?? [];
  if (allQuestions.length === 0) {
    return c.json({ ok: false, error: 'Đề thi này chưa có câu hỏi nào.' }, 400);
  }

  let questionsToGrade = allQuestions;
  if (retry_question_ids && retry_question_ids.length > 0) {
    const retrySet = new Set(retry_question_ids);
    questionsToGrade = allQuestions.filter((q) => retrySet.has(q.id));
    if (questionsToGrade.length === 0) {
      return c.json(
        { ok: false, error: 'Danh sách câu hỏi làm lại không khớp với đề thi.' },
        400
      );
    }
  }

  const graded = await gradeAttemptQuestions({
    questions: questionsToGrade,
    rawAnswers: answers,
    studentGrade: studentRow.grade,
    subject: examRow.subject,
    llmGateway: c.env.LLM_GATEWAY,
    gatewaySecret: c.env.GATEWAY_SECRET,
  });

  const insertRes = await c.env.DB.prepare(
    `INSERT INTO attempts (exam_id, student_id, status, score, earned_points, max_points, duration_sec, answers_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      examRow.id,
      studentRow.id,
      graded.status,
      graded.score,
      graded.earned_points,
      graded.max_points,
      duration_sec,
      JSON.stringify(graded.results)
    )
    .run();

  const attemptId = Number(insertRes.meta.last_row_id);

  return c.json({
    ok: true,
    attempt_id: attemptId,
    status: graded.status,
    score: graded.score,
    earned_points: graded.earned_points,
    max_points: graded.max_points,
    results: graded.results,
  });
});

// 6. Xem chi tiết bài làm, đáp án đúng & lời giải
publicRoutes.get('/attempts/:id', async (c) => {
  const attemptId = parsePositiveIntId(c.req.param('id'));
  if (!attemptId) {
    return c.json({ ok: false, error: 'Mã bài làm không hợp lệ.' }, 400);
  }

  const attemptRow = await c.env.DB.prepare(
    `SELECT
       a.id,
       a.exam_id,
       a.student_id,
       a.status,
       a.score,
       a.earned_points,
       a.max_points,
       a.duration_sec,
       a.answers_json,
       a.created_at,
       e.subject AS exam_subject,
       e.title AS exam_title,
       e.time_limit AS exam_time_limit,
       e.question_count AS exam_question_count,
       s.name AS student_name,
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
      student_id: number;
      status: AttemptStatus;
      score: number;
      earned_points: number;
      max_points: number;
      duration_sec: number;
      answers_json: string;
      created_at: string;
      exam_subject: string;
      exam_title: string;
      exam_time_limit: number;
      exam_question_count: number;
      student_name: string;
      student_grade: number;
    }>();

  if (!attemptRow) {
    return c.json({ ok: false, error: 'Không tìm thấy kết quả bài làm này.' }, 404);
  }

  const { results: questionRows } = await c.env.DB.prepare(
    `SELECT id, exam_id, order_index, type, content, image_url, payload_json, explain
     FROM questions
     WHERE exam_id = ?
     ORDER BY order_index ASC, id ASC`
  )
    .bind(attemptRow.exam_id)
    .all<DbQuestionRow>();

  const questionMap = new Map<number, DbQuestionRow>();
  for (const row of questionRows ?? []) {
    questionMap.set(row.id, row);
  }

  const answerResults = safeParseAttemptAnswers(attemptRow.answers_json);
  const detailQuestions: AttemptDetailQuestion[] = answerResults.map((res, idx) => {
    const q = questionMap.get(res.question_id);
    return {
      question_id: res.question_id,
      order_index: q ? q.order_index : idx,
      type: q ? q.type : res.type,
      content: q ? q.content : '(Câu hỏi đã được cập nhật hoặc xóa khỏi đề)',
      image_url: q ? q.image_url : null,
      explain: q ? q.explain : null,
      payload: q ? (JSON.parse(q.payload_json) as QuestionPayload) : null,
      result: res,
    };
  });

  const response: AttemptDetailResponse = {
    ok: true,
    attempt: {
      id: attemptRow.id,
      exam_id: attemptRow.exam_id,
      student_id: attemptRow.student_id,
      status: attemptRow.status,
      score: Number(attemptRow.score),
      earned_points: Number(attemptRow.earned_points),
      max_points: Number(attemptRow.max_points),
      duration_sec: Number(attemptRow.duration_sec ?? 0),
      created_at: attemptRow.created_at,
    },
    exam: {
      id: attemptRow.exam_id,
      subject: attemptRow.exam_subject,
      title: attemptRow.exam_title,
      time_limit: attemptRow.exam_time_limit,
      question_count: attemptRow.exam_question_count,
    },
    student: {
      id: attemptRow.student_id,
      name: attemptRow.student_name,
      grade: attemptRow.student_grade,
    },
    detail_questions: detailQuestions,
  };

  return c.json(response);
});

// 7. Cho phép bấm "Nhờ chấm lại" trên màn hình Kết quả khi câu tự luận bị pending_ai
publicRoutes.post('/attempts/:id/regrade-ai', async (c) => {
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

// ===========================================================
// CR_001: THỜI KHÓA BIỂU, VIỆC MỖI NGÀY & DẶN DÒ (HỌC SINH)
// ===========================================================

const TIMETABLE_DAYS: TimetableDayKey[] = ['2', '3', '4', '5', '6'];

function getVietnamTodayDate(now: Date = new Date()): string {
  const vnMs = now.getTime() + 7 * 60 * 60 * 1000;
  return new Date(vnMs).toISOString().slice(0, 10);
}

function parseIsoDateUtc(dateStr: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return null;
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return dt;
}

function getMondayOfDate(dateStr: string): string {
  const dt = parseIsoDateUtc(dateStr);
  if (!dt) return dateStr;
  const day = dt.getUTCDay(); // 0=CN, 1=T2, ..., 6=T7
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

function addDaysToIsoDate(dateStr: string, days: number): string {
  const dt = parseIsoDateUtc(dateStr);
  if (!dt) return dateStr;
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function emptyTimetableSchedule(): TimetableSchedule {
  return { '2': [], '3': [], '4': [], '5': [], '6': [] };
}

function safeParseTimetableSchedule(rawJson: string | null | undefined): TimetableSchedule {
  const schedule = emptyTimetableSchedule();
  if (!rawJson) return schedule;

  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      for (const day of TIMETABLE_DAYS) {
        const list = record[day];
        if (Array.isArray(list)) {
          schedule[day] = list
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.trim())
            .filter((item) => item.length > 0);
        }
      }
    }
  } catch {
    return schedule;
  }

  return schedule;
}

// 8. Lấy trọn bộ Thời khóa biểu, Việc mỗi ngày hôm nay và Dặn dò theo tuần
publicRoutes.get('/students/:id/planner', async (c) => {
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

  const today = getVietnamTodayDate();
  const weekStartParam = c.req.query('week_start')?.trim();
  let weekStart = getMondayOfDate(today);

  if (weekStartParam) {
    if (!parseIsoDateUtc(weekStartParam)) {
      return c.json(
        { ok: false, error: 'Tham số week_start phải đúng định dạng YYYY-MM-DD.' },
        400
      );
    }
    weekStart = weekStartParam;
  }

  const weekEnd = addDaysToIsoDate(weekStart, 6);

  const [timetableRow, habitsRes, notesRes] = await Promise.all([
    c.env.DB.prepare(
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
      }>(),
    c.env.DB.prepare(
      `SELECT
         h.id,
         h.student_id,
         h.title,
         h.order_index,
         h.is_active,
         h.created_at,
         l.completed_at
       FROM daily_habits h
       LEFT JOIN daily_habit_logs l
         ON l.habit_id = h.id AND l.log_date = ?
       WHERE h.student_id = ? AND h.is_active = 1
       ORDER BY h.order_index ASC, h.id ASC`
    )
      .bind(today, studentId)
      .all<{
        id: number;
        student_id: number;
        title: string;
        order_index: number;
        is_active: number;
        created_at: string;
        completed_at: string | null;
      }>(),
    c.env.DB.prepare(
      `SELECT
         id,
         student_id,
         assigned_date,
         due_date,
         subject,
         category,
         content,
         is_done,
         done_at,
         created_by,
         created_at,
         updated_at
       FROM teacher_notes
       WHERE student_id = ?
         AND (
           is_done = 0
           OR (assigned_date >= ? AND assigned_date <= ?)
           OR (due_date IS NOT NULL AND due_date >= ? AND due_date <= ?)
         )
       ORDER BY
         is_done ASC,
         CASE WHEN category = 'exam' THEN 0 ELSE 1 END ASC,
         COALESCE(due_date, assigned_date) ASC,
         assigned_date DESC,
         id DESC`
    )
      .bind(studentId, weekStart, weekEnd, weekStart, weekEnd)
      .all<TeacherNoteRecord>(),
  ]);

  const timetable: StudentTimetable = {
    student_id: studentId,
    class_name: timetableRow?.class_name ?? '',
    schedule: safeParseTimetableSchedule(timetableRow?.schedule_json),
    subject_notes: timetableRow?.subject_notes ?? '',
    updated_at: timetableRow?.updated_at ?? null,
  };

  const habits: DailyHabitWithStatus[] = (habitsRes.results ?? []).map((row) => ({
    id: row.id,
    student_id: row.student_id,
    title: row.title,
    order_index: Number(row.order_index ?? 0),
    is_active: Number(row.is_active ?? 1),
    created_at: row.created_at,
    completed_today: Boolean(row.completed_at),
    completed_at: row.completed_at ?? null,
  }));

  const notes: TeacherNoteRecord[] = (notesRes.results ?? []).map(mapTeacherNoteRow);

  const pendingCount =
    habits.filter((h) => !h.completed_today).length +
    notes.filter((n) => n.is_done === 0).length;

  const response: StudentPlannerResponse = {
    ok: true,
    student,
    today,
    week_start: weekStart,
    week_end: weekEnd,
    timetable,
    habits,
    notes,
    pending_count: pendingCount,
  };

  return c.json(response);
});

// 9. Đánh dấu / bỏ đánh dấu hoàn thành 1 việc mỗi ngày cho ngày hôm nay (UTC+7)
publicRoutes.post('/students/:id/habits/:habitId/toggle', async (c) => {
  const studentId = parsePositiveIntId(c.req.param('id'));
  const habitId = parsePositiveIntId(c.req.param('habitId'));

  if (!studentId || !habitId) {
    return c.json({ ok: false, error: 'Mã học sinh hoặc mã đầu việc không hợp lệ.' }, 400);
  }

  let logDate = getVietnamTodayDate();
  try {
    const raw = await c.req.json();
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const candidate = (raw as Record<string, unknown>).log_date;
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        if (!parseIsoDateUtc(candidate.trim())) {
          return c.json(
            { ok: false, error: 'Ngày log_date phải đúng định dạng YYYY-MM-DD.' },
            400
          );
        }
        logDate = candidate.trim();
      }
    }
  } catch {
    // Cho phép gọi POST không kèm body -> mặc định hôm nay theo giờ Việt Nam UTC+7
  }

  const habit = await c.env.DB.prepare(
    'SELECT id FROM daily_habits WHERE id = ? AND student_id = ? AND is_active = 1'
  )
    .bind(habitId, studentId)
    .first<{ id: number }>();

  if (!habit) {
    return c.json({ ok: false, error: 'Không tìm thấy đầu việc mỗi ngày này.' }, 404);
  }

  const existingLog = await c.env.DB.prepare(
    'SELECT id FROM daily_habit_logs WHERE habit_id = ? AND log_date = ?'
  )
    .bind(habitId, logDate)
    .first<{ id: number }>();

  if (existingLog) {
    await c.env.DB.prepare('DELETE FROM daily_habit_logs WHERE id = ?')
      .bind(existingLog.id)
      .run();

    return c.json({
      ok: true,
      habit_id: habitId,
      log_date: logDate,
      completed: false,
      completed_at: null,
    });
  }

  await c.env.DB.prepare(
    'INSERT INTO daily_habit_logs (habit_id, student_id, log_date) VALUES (?, ?, ?)'
  )
    .bind(habitId, studentId, logDate)
    .run();

  const inserted = await c.env.DB.prepare(
    'SELECT completed_at FROM daily_habit_logs WHERE habit_id = ? AND log_date = ?'
  )
    .bind(habitId, logDate)
    .first<{ completed_at: string }>();

  return c.json({
    ok: true,
    habit_id: habitId,
    log_date: logDate,
    completed: true,
    completed_at: inserted?.completed_at ?? null,
  });
});

// 10. Đánh dấu / bỏ đánh dấu hoàn thành 1 đầu việc dặn dò của GVCN
publicRoutes.patch('/students/:id/notes/:noteId/toggle', async (c) => {
  const studentId = parsePositiveIntId(c.req.param('id'));
  const noteId = parsePositiveIntId(c.req.param('noteId'));

  if (!studentId || !noteId) {
    return c.json({ ok: false, error: 'Mã học sinh hoặc mã dặn dò không hợp lệ.' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT id, is_done FROM teacher_notes WHERE id = ? AND student_id = ?'
  )
    .bind(noteId, studentId)
    .first<{ id: number; is_done: number }>();

  if (!existing) {
    return c.json({ ok: false, error: 'Không tìm thấy đầu việc dặn dò này.' }, 404);
  }

  let nextDone = Number(existing.is_done) === 1 ? 0 : 1;
  try {
    const raw = await c.req.json();
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const requested = (raw as Record<string, unknown>).is_done;
      if (typeof requested === 'boolean') {
        nextDone = requested ? 1 : 0;
      } else if (requested === 0 || requested === 1) {
        nextDone = requested;
      }
    }
  } catch {
    // Cho phép gọi PATCH không kèm body để tự đảo trạng thái
  }

  await c.env.DB.prepare(
    `UPDATE teacher_notes
     SET is_done = ?,
         done_at = CASE WHEN ? = 1 THEN datetime('now') ELSE NULL END,
         updated_at = datetime('now')
     WHERE id = ? AND student_id = ?`
  )
    .bind(nextDone, nextDone, noteId, studentId)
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
    note: updated ? mapTeacherNoteRow(updated) : null,
  });
});

// ===========================================================
// CR_002: HỌC SINH TỰ NHẬP & QUẢN LÝ DẶN DÒ (PUBLIC ROUTES)
// ===========================================================

const STUDENT_AI_COOLDOWN_MS = 10_000;
const STUDENT_AI_WINDOW_MS = 15 * 60 * 1000;
const STUDENT_AI_MAX_PER_WINDOW = 10;
const STUDENT_AI_MAX_KEYS = 1000;

const studentAiRateLimitStore = new Map<string, number[]>();

export function resetStudentAiRateLimitForTests(): void {
  studentAiRateLimitStore.clear();
}

function checkStudentAiRateLimit(
  studentId: number,
  clientIp: string,
  nowMs: number = Date.now()
): { allowed: true } | { allowed: false; error: string } {
  const key = `${studentId}:${clientIp || 'unknown'}`;

  if (studentAiRateLimitStore.size > STUDENT_AI_MAX_KEYS) {
    for (const [k, timestamps] of studentAiRateLimitStore.entries()) {
      const active = timestamps.filter((ts) => nowMs - ts < STUDENT_AI_WINDOW_MS);
      if (active.length === 0) {
        studentAiRateLimitStore.delete(k);
      } else {
        studentAiRateLimitStore.set(k, active);
      }
    }
  }

  const recent = (studentAiRateLimitStore.get(key) ?? []).filter(
    (ts) => nowMs - ts < STUDENT_AI_WINDOW_MS
  );

  if (recent.length > 0) {
    const lastTs = recent[recent.length - 1];
    if (nowMs - lastTs < STUDENT_AI_COOLDOWN_MS) {
      studentAiRateLimitStore.set(key, recent);
      return {
        allowed: false,
        error:
          'Con vừa nhờ AI tách xong, đợi vài giây rồi thử lại hoặc dùng nút Tách dòng thủ công nhé!',
      };
    }
  }

  if (recent.length >= STUDENT_AI_MAX_PER_WINDOW) {
    studentAiRateLimitStore.set(key, recent);
    return {
      allowed: false,
      error:
        'Con đã nhờ AI tách quá số lần cho phép trong 15 phút qua. Đợi một lát hoặc dùng nút Tách dòng thủ công nhé!',
    };
  }

  recent.push(nowMs);
  studentAiRateLimitStore.set(key, recent);
  return { allowed: true };
}

function normalizeNoteCreator(raw: unknown): NoteCreator {
  return raw === 'student' ? 'student' : 'parent';
}

function mapTeacherNoteRow(row: TeacherNoteRecord): TeacherNoteRecord {
  return {
    ...row,
    is_done: Number(row.is_done ?? 0),
    created_by: normalizeNoteCreator(row.created_by),
  };
}

const studentNoteCategorySchema = z.enum(['homework', 'exam', 'bring', 'other']);

const studentIsoDateSchema = z
  .string()
  .transform((v) => v.trim())
  .refine((v) => parseIsoDateUtc(v) !== null, {
    message: 'Ngày phải đúng định dạng YYYY-MM-DD.',
  });

const studentOptionalIsoDateSchema = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((v) => {
    if (typeof v !== 'string') return null;
    const trimmed = v.trim();
    return trimmed.length > 0 ? trimmed : null;
  })
  .refine((v) => v === null || parseIsoDateUtc(v) !== null, {
    message: 'Ngày hạn phải đúng định dạng YYYY-MM-DD.',
  });

const studentParseNotesAiSchema = z.object({
  assigned_date: z
    .union([z.string(), z.undefined(), z.null()])
    .transform((v) => {
      if (typeof v !== 'string' || v.trim().length === 0) {
        return getVietnamTodayDate();
      }
      return v.trim();
    })
    .refine((v) => parseIsoDateUtc(v) !== null, {
      message: 'Ngày cô nhắn phải đúng định dạng YYYY-MM-DD.',
    }),
  raw_message: z
    .string({ required_error: 'Vui lòng dán nội dung tin nhắn dặn dò.' })
    .transform((v) => v.trim())
    .refine((v) => v.length >= 1 && v.length <= 2000, {
      message: 'Nội dung tin nhắn phải từ 1 đến 2.000 ký tự.',
    }),
});

const studentBatchNoteItemSchema = z.object({
  assigned_date: studentOptionalIsoDateSchema,
  due_date: studentOptionalIsoDateSchema,
  subject: z
    .union([z.string(), z.null(), z.undefined()])
    .transform((v) => {
      if (typeof v !== 'string') return null;
      const trimmed = v.trim();
      return trimmed.length > 0 ? trimmed.slice(0, 60) : null;
    }),
  category: studentNoteCategorySchema.optional().default('homework'),
  content: z
    .string({ required_error: 'Nội dung dặn dò không được để trống.' })
    .transform((v) => v.trim())
    .refine((v) => v.length >= 1 && v.length <= 500, {
      message: 'Nội dung mỗi đầu việc phải từ 1 đến 500 ký tự.',
    }),
});

const studentBatchNotesSchema = z.object({
  assigned_date: z
    .union([z.string(), z.undefined(), z.null()])
    .transform((v) => {
      if (typeof v !== 'string' || v.trim().length === 0) {
        return getVietnamTodayDate();
      }
      return v.trim();
    })
    .refine((v) => parseIsoDateUtc(v) !== null, {
      message: 'Ngày cô dặn phải đúng định dạng YYYY-MM-DD.',
    }),
  items: z
    .array(studentBatchNoteItemSchema)
    .min(1, { message: 'Danh sách dặn dò cần có ít nhất 1 đầu việc.' })
    .max(20, { message: 'Con chỉ có thể lưu tối đa 20 đầu việc mỗi lần.' }),
});

const studentUpdateNoteSchema = z.object({
  assigned_date: studentIsoDateSchema.optional(),
  due_date: z
    .union([z.string(), z.null(), z.undefined()])
    .transform((v) => {
      if (v === undefined) return undefined;
      if (typeof v !== 'string') return null;
      const trimmed = v.trim();
      return trimmed.length > 0 ? trimmed : null;
    })
    .refine((v) => v === undefined || v === null || parseIsoDateUtc(v) !== null, {
      message: 'Ngày hạn phải đúng định dạng YYYY-MM-DD.',
    }),
  subject: z
    .union([z.string(), z.null(), z.undefined()])
    .transform((v) => {
      if (v === undefined) return undefined;
      if (typeof v !== 'string') return null;
      const trimmed = v.trim();
      return trimmed.length > 0 ? trimmed.slice(0, 60) : null;
    }),
  category: studentNoteCategorySchema.optional(),
  content: z
    .string()
    .transform((v) => v.trim())
    .refine((v) => v.length >= 1 && v.length <= 500, {
      message: 'Nội dung dặn dò phải từ 1 đến 500 ký tự.',
    })
    .optional(),
});

// 11. Học sinh dán tin nhắn nhờ AI bóc tách theo TKB của đúng hồ sơ đang mở (chưa lưu DB)
publicRoutes.post('/students/:id/notes/parse-ai', async (c) => {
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

  const parsed = studentParseNotesAiSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Thông tin bóc tách dặn dò chưa hợp lệ.',
      },
      400
    );
  }

  const student = await c.env.DB.prepare(
    'SELECT id, name, grade FROM students WHERE id = ?'
  )
    .bind(studentId)
    .first<PublicStudent>();

  if (!student) {
    return c.json({ ok: false, error: 'Không tìm thấy hồ sơ học sinh này.' }, 404);
  }

  const clientIp = c.req.header('CF-Connecting-IP')?.trim() || 'unknown';
  const rateCheck = checkStudentAiRateLimit(studentId, clientIp);
  if (!rateCheck.allowed) {
    return c.json({ ok: false, error: rateCheck.error }, 429);
  }

  const timetableRow = await c.env.DB.prepare(
    'SELECT schedule_json, subject_notes FROM student_timetables WHERE student_id = ?'
  )
    .bind(studentId)
    .first<{ schedule_json: string; subject_notes: string }>();

  const aiResult = await parseTeacherNoteWithLlm(
    c.env.LLM_GATEWAY,
    {
      rawMessage: parsed.data.raw_message,
      assignedDate: parsed.data.assigned_date,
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
    assigned_date: parsed.data.assigned_date,
    items: aiResult.items,
  });
});

// 12. Học sinh lưu hàng loạt dặn dò tự nhập (khóa cứng student_id = :id và created_by = 'student')
publicRoutes.post('/students/:id/notes/batch', async (c) => {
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

  const parsed = studentBatchNotesSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Danh sách dặn dò chưa hợp lệ.',
      },
      400
    );
  }

  const student = await c.env.DB.prepare('SELECT id FROM students WHERE id = ?')
    .bind(studentId)
    .first<{ id: number }>();

  if (!student) {
    return c.json({ ok: false, error: 'Không tìm thấy hồ sơ học sinh này.' }, 404);
  }

  const { assigned_date: defaultAssignedDate, items } = parsed.data;

  const statements = items.map((item) =>
    c.env.DB.prepare(
      `INSERT INTO teacher_notes (student_id, assigned_date, due_date, subject, category, content, created_by)
       VALUES (?, ?, ?, ?, ?, ?, 'student')`
    ).bind(
      studentId,
      item.assigned_date ?? defaultAssignedDate,
      item.due_date,
      item.subject,
      item.category,
      item.content
    )
  );

  const batchResults = await c.env.DB.batch(statements);
  const insertedIds = batchResults
    .map((res) => Number(res.meta?.last_row_id ?? 0))
    .filter((id) => Number.isInteger(id) && id > 0);

  let insertedNotes: TeacherNoteRecord[] = [];
  if (insertedIds.length > 0) {
    const placeholders = insertedIds.map(() => '?').join(', ');
    const { results } = await c.env.DB.prepare(
      `SELECT
         id, student_id, assigned_date, due_date, subject, category,
         content, is_done, done_at, created_by, created_at, updated_at
       FROM teacher_notes
       WHERE student_id = ? AND id IN (${placeholders})
       ORDER BY id ASC`
    )
      .bind(studentId, ...insertedIds)
      .all<TeacherNoteRecord>();

    insertedNotes = (results ?? []).map(mapTeacherNoteRow);
  }

  return c.json(
    {
      ok: true,
      inserted_count: items.length,
      notes: insertedNotes,
    },
    201
  );
});

// 13. Học sinh sửa dặn dò do chính mình tạo (chặn 403 nếu là bản ghi của Phụ huynh)
publicRoutes.put('/students/:id/notes/:noteId', async (c) => {
  const studentId = parsePositiveIntId(c.req.param('id'));
  const noteId = parsePositiveIntId(c.req.param('noteId'));

  if (!studentId || !noteId) {
    return c.json({ ok: false, error: 'Mã học sinh hoặc mã dặn dò không hợp lệ.' }, 400);
  }

  const existing = await c.env.DB.prepare(
    `SELECT id, student_id, assigned_date, due_date, subject, category, content, created_by
     FROM teacher_notes
     WHERE id = ? AND student_id = ?`
  )
    .bind(noteId, studentId)
    .first<{
      id: number;
      student_id: number;
      assigned_date: string;
      due_date: string | null;
      subject: string | null;
      category: string;
      content: string;
      created_by: string | null;
    }>();

  if (!existing) {
    return c.json({ ok: false, error: 'Không tìm thấy đầu việc dặn dò này.' }, 404);
  }

  if (normalizeNoteCreator(existing.created_by) !== 'student') {
    return c.json(
      {
        ok: false,
        error: 'Đầu việc này do Phụ huynh tạo nên con không thể sửa hoặc xóa.',
      },
      403
    );
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, error: 'Dữ liệu gửi lên không đúng định dạng.' }, 400);
  }

  const parsed = studentUpdateNoteSchema.safeParse(body);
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

  await c.env.DB.prepare(
    `UPDATE teacher_notes
     SET assigned_date = ?,
         due_date = ?,
         subject = ?,
         category = ?,
         content = ?,
         updated_at = datetime('now')
     WHERE id = ? AND student_id = ? AND created_by = 'student'`
  )
    .bind(
      nextAssignedDate,
      nextDueDate,
      nextSubject,
      nextCategory,
      nextContent,
      noteId,
      studentId
    )
    .run();

  const updated = await c.env.DB.prepare(
    `SELECT
       id, student_id, assigned_date, due_date, subject, category,
       content, is_done, done_at, created_by, created_at, updated_at
     FROM teacher_notes
     WHERE id = ? AND student_id = ?`
  )
    .bind(noteId, studentId)
    .first<TeacherNoteRecord>();

  return c.json({
    ok: true,
    note: updated ? mapTeacherNoteRow(updated) : null,
  });
});

// 14. Học sinh xóa dặn dò do chính mình tạo (chặn 403 nếu là bản ghi của Phụ huynh)
publicRoutes.delete('/students/:id/notes/:noteId', async (c) => {
  const studentId = parsePositiveIntId(c.req.param('id'));
  const noteId = parsePositiveIntId(c.req.param('noteId'));

  if (!studentId || !noteId) {
    return c.json({ ok: false, error: 'Mã học sinh hoặc mã dặn dò không hợp lệ.' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT id, created_by FROM teacher_notes WHERE id = ? AND student_id = ?'
  )
    .bind(noteId, studentId)
    .first<{ id: number; created_by: string | null }>();

  if (!existing) {
    return c.json({ ok: false, error: 'Không tìm thấy đầu việc dặn dò này.' }, 404);
  }

  if (normalizeNoteCreator(existing.created_by) !== 'student') {
    return c.json(
      {
        ok: false,
        error: 'Đầu việc này do Phụ huynh tạo nên con không thể sửa hoặc xóa.',
      },
      403
    );
  }

  await c.env.DB.prepare(
    "DELETE FROM teacher_notes WHERE id = ? AND student_id = ? AND created_by = 'student'"
  )
    .bind(noteId, studentId)
    .run();

  return c.json({ ok: true });
});

export default publicRoutes;
