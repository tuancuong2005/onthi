import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../types';
import type {
  AttemptDetailQuestion,
  AttemptDetailResponse,
  AttemptStatus,
  EssayAiPayload,
  EssayExactPayload,
  MultiPayload,
  PublicStudent,
  QuestionPayload,
  SinglePayload,
  StudentAttemptSummary,
  StudentExamSummary,
  TakeExamMeta,
  TakeExamQuestion,
  TrueFalsePayload,
} from '../../shared/types';
import type { DbQuestionRow } from '../services/validator';
import {
  gradeAttemptQuestions,
  regradePendingAiForAttempt,
  safeParseAttemptAnswers,
} from '../services/grader';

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

  // Lọc thủ công từng trường an toàn để không bao giờ rò rỉ đáp án/lời giải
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

  // Hỗ trợ chế độ "Làm lại các câu sai" bằng tập con retry_question_ids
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

export default publicRoutes;
