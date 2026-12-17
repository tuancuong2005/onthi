import type {
  AttemptAnswerResult,
  AttemptStatus,
  EssayAiPayload,
  EssayExactPayload,
  MultiPayload,
  QuestionPayload,
  QuestionResultStatus,
  SinglePayload,
  StudentAnswerValue,
  TrueFalsePayload,
} from '../../shared/types';
import type { DbQuestionRow } from './validator';
import { gradeEssayWithLlm } from './llmGrader';

const NUMERIC_TEXT_REGEX = /^[+-]?\d+(?:[.,]\d+)?$/;

/**
 * Chuẩn hóa chuỗi cho dạng điền khuyết (exact: true):
 * - trim khoảng trắng đầu cuối, gộp khoảng trắng thừa
 * - chuyển chữ thường, chuẩn hóa Unicode NFC
 * - chuẩn hóa dấu phẩy thập phân giữa 2 chữ số thành dấu chấm (VD: "100,5" -> "100.5")
 */
export function normalizeText(input: string): string {
  return input
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/(\d),(\d)/g, '$1.$2');
}

function isExactTextMatch(studentText: string, acceptedList: string[]): boolean {
  const normStudent = normalizeText(studentText);
  if (!normStudent) {
    return false;
  }

  const studentIsNumeric = NUMERIC_TEXT_REGEX.test(normStudent);
  const studentNum = studentIsNumeric ? Number(normStudent.replace(',', '.')) : NaN;

  for (const rawAccepted of acceptedList) {
    const normAccepted = normalizeText(rawAccepted);
    if (!normAccepted) continue;

    if (normStudent === normAccepted) {
      return true;
    }

    if (studentIsNumeric && NUMERIC_TEXT_REGEX.test(normAccepted)) {
      const acceptedNum = Number(normAccepted.replace(',', '.'));
      if (Number.isFinite(studentNum) && Number.isFinite(acceptedNum) && studentNum === acceptedNum) {
        return true;
      }
    }
  }

  return false;
}

export function getEffectiveQuestionPoints(item: AttemptAnswerResult): number {
  if (typeof item.parent_score === 'number' && Number.isFinite(item.parent_score)) {
    return item.parent_score;
  }
  return item.earned;
}

export function deriveStatusFromPoints(points: number): QuestionResultStatus {
  if (points >= 1) return 'correct';
  if (points > 0) return 'partial';
  return 'incorrect';
}

export function computeAttemptTotals(results: AttemptAnswerResult[]): {
  status: AttemptStatus;
  score: number;
  earned_points: number;
  max_points: number;
} {
  const maxPoints = results.length;
  let earnedSum = 0;
  let hasPendingAi = false;

  for (const item of results) {
    const hasParentOverride =
      typeof item.parent_score === 'number' && Number.isFinite(item.parent_score);

    if (item.status === 'pending_ai' && !hasParentOverride) {
      hasPendingAi = true;
    }

    earnedSum += getEffectiveQuestionPoints(item);
  }

  const earnedPoints = Math.round(earnedSum * 10000) / 10000;
  const score = maxPoints > 0 ? Math.round((earnedPoints / maxPoints) * 100) / 10 : 0;

  return {
    status: hasPendingAi ? 'pending_ai' : 'graded',
    score,
    earned_points: earnedPoints,
    max_points: maxPoints,
  };
}

function normalizeSingleAnswer(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) {
    return raw;
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return null;
}

function normalizeMultiAnswer(raw: unknown): number[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const unique = new Set<number>();
  for (const item of raw) {
    const num = normalizeSingleAnswer(item);
    if (num !== null) {
      unique.add(num);
    }
  }
  return Array.from(unique).sort((a, b) => a - b);
}

function normalizeTrueFalseAnswer(raw: unknown, itemCount: number): Array<boolean | null> {
  const normalized: Array<boolean | null> = Array.from({ length: itemCount }, () => null);

  if (Array.isArray(raw)) {
    for (let i = 0; i < itemCount; i += 1) {
      if (typeof raw[i] === 'boolean') {
        normalized[i] = raw[i];
      }
    }
    return normalized;
  }

  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    for (let i = 0; i < itemCount; i += 1) {
      const val = obj[String(i)];
      if (typeof val === 'boolean') {
        normalized[i] = val;
      }
    }
  }

  return normalized;
}

function normalizeEssayAnswer(raw: unknown): string {
  if (typeof raw === 'string') {
    return raw;
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return String(raw);
  }
  return '';
}

interface PendingAiJob {
  resultIndex: number;
  question: DbQuestionRow;
  payload: EssayAiPayload;
  studentAnswer: string;
}

export interface GradeExamOptions {
  questions: DbQuestionRow[];
  rawAnswers: Record<string, unknown>;
  studentGrade: number;
  subject: string;
  llmGateway: Fetcher | undefined;
  gatewaySecret?: string;
}

/**
 * Chấm toàn bộ danh sách câu hỏi được nộp (hỗ trợ cả đề đầy đủ lẫn tập con retry_question_ids).
 * Các câu tự luận dài (exact: false) có nội dung được gọi song song qua Promise.allSettled.
 */
export async function gradeAttemptQuestions(options: GradeExamOptions): Promise<{
  results: AttemptAnswerResult[];
  status: AttemptStatus;
  score: number;
  earned_points: number;
  max_points: number;
  aiErrors: string[];
}> {
  const { questions, rawAnswers, studentGrade, subject, llmGateway, gatewaySecret } = options;
  const results: AttemptAnswerResult[] = [];
  const pendingAiJobs: PendingAiJob[] = [];
  const aiErrors: string[] = [];

  for (const question of questions) {
    const rawValue = rawAnswers[String(question.id)];
    const payload = JSON.parse(question.payload_json) as QuestionPayload;

    if (question.type === 'single') {
      const p = payload as SinglePayload;
      const studentAnswer = normalizeSingleAnswer(rawValue);
      const isCorrect = studentAnswer !== null && studentAnswer === p.answer;

      results.push({
        question_id: question.id,
        type: 'single',
        student_answer: studentAnswer,
        earned: isCorrect ? 1 : 0,
        status: isCorrect ? 'correct' : 'incorrect',
        ai_score: null,
        ai_feedback: null,
        parent_score: null,
      });
      continue;
    }

    if (question.type === 'multi') {
      const p = payload as MultiPayload;
      const studentAnswer = normalizeMultiAnswer(rawValue);
      const expected = [...p.answer].sort((a, b) => a - b);
      const isCorrect =
        studentAnswer.length === expected.length &&
        studentAnswer.every((val, idx) => val === expected[idx]);

      results.push({
        question_id: question.id,
        type: 'multi',
        student_answer: studentAnswer,
        earned: isCorrect ? 1 : 0,
        status: isCorrect ? 'correct' : 'incorrect',
        ai_score: null,
        ai_feedback: null,
        parent_score: null,
      });
      continue;
    }

    if (question.type === 'tf') {
      const p = payload as TrueFalsePayload;
      const itemCount = p.items.length;
      const studentAnswer = normalizeTrueFalseAnswer(rawValue, itemCount);

      let correctCount = 0;
      for (let i = 0; i < itemCount; i += 1) {
        if (studentAnswer[i] === p.items[i].answer) {
          correctCount += 1;
        }
      }

      const earned =
        itemCount > 0 ? Math.round((correctCount / itemCount) * 10000) / 10000 : 0;

      results.push({
        question_id: question.id,
        type: 'tf',
        student_answer: studentAnswer,
        earned,
        status: deriveStatusFromPoints(earned),
        ai_score: null,
        ai_feedback: null,
        parent_score: null,
      });
      continue;
    }

    // Dạng essay (điền khuyết exact: true hoặc tự luận AI exact: false)
    const essayText = normalizeEssayAnswer(rawValue);
    const trimmedEssay = essayText.trim();

    if ('exact' in payload && payload.exact === true) {
      const p = payload as EssayExactPayload;
      const isCorrect = isExactTextMatch(trimmedEssay, p.accepted);
      results.push({
        question_id: question.id,
        type: 'essay',
        student_answer: trimmedEssay,
        earned: isCorrect ? 1 : 0,
        status: isCorrect ? 'correct' : 'incorrect',
        ai_score: null,
        ai_feedback: null,
        parent_score: null,
      });
      continue;
    }

    const aiPayload = payload as EssayAiPayload;
    // Bỏ trống câu tự luận -> 0 điểm ngay, không gọi AI
    if (trimmedEssay.length === 0) {
      results.push({
        question_id: question.id,
        type: 'essay',
        student_answer: '',
        earned: 0,
        status: 'incorrect',
        ai_score: null,
        ai_feedback: null,
        parent_score: null,
      });
      continue;
    }

    const resultIndex = results.length;
    results.push({
      question_id: question.id,
      type: 'essay',
      student_answer: trimmedEssay,
      earned: 0,
      status: 'pending_ai',
      ai_score: null,
      ai_feedback: null,
      parent_score: null,
    });

    pendingAiJobs.push({
      resultIndex,
      question,
      payload: aiPayload,
      studentAnswer: trimmedEssay,
    });
  }

  // Chấm song song tất cả các câu tự luận có nội dung
  if (pendingAiJobs.length > 0) {
    const settled = await Promise.allSettled(
      pendingAiJobs.map((job) =>
        gradeEssayWithLlm(
          llmGateway,
          {
            grade: studentGrade,
            subject,
            questionText: job.question.content,
            sampleAnswer: job.payload.sample_answer,
            keywords: job.payload.keywords ?? [],
            studentAnswer: job.studentAnswer,
          },
          { gatewaySecret }
        )
      )
    );

    settled.forEach((outcome, idx) => {
      const job = pendingAiJobs[idx];
      const target = results[job.resultIndex];

      if (outcome.status === 'fulfilled') {
        const gradeResult = outcome.value;
        if (gradeResult.ok) {
          target.ai_score = gradeResult.score;
          target.ai_feedback = gradeResult.feedback;
          target.earned = gradeResult.score;
          target.status = deriveStatusFromPoints(gradeResult.score);
          return;
        }
        console.error(`[LLM_GRADE_FAIL] question_id=${job.question.id}: ${gradeResult.reason}`);
        aiErrors.push(`Câu ID ${job.question.id}: ${gradeResult.reason}`);
      } else {
        const reason =
          outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
        console.error(`[LLM_GRADE_FAIL] question_id=${job.question.id}: ${reason}`);
        aiErrors.push(`Câu ID ${job.question.id}: ${reason}`);
      }

      target.ai_score = null;
      target.ai_feedback = null;
      target.earned = 0;
      target.status = 'pending_ai';
    });
  }

  const totals = computeAttemptTotals(results);
  return {
    results,
    aiErrors,
    ...totals,
  };
}

/**
 * Chấm lại bằng AI cho các câu đang ở trạng thái pending_ai trong một bài làm đã lưu.
 */
export async function regradePendingAiForAttempt(options: {
  existingResults: AttemptAnswerResult[];
  questionById: Map<number, DbQuestionRow>;
  studentGrade: number;
  subject: string;
  llmGateway: Fetcher | undefined;
  gatewaySecret?: string;
}): Promise<{
  results: AttemptAnswerResult[];
  regradedCount: number;
  regradeErrors: string[];
  status: AttemptStatus;
  score: number;
  earned_points: number;
  max_points: number;
}> {
  const { existingResults, questionById, studentGrade, subject, llmGateway, gatewaySecret } =
    options;
  const updatedResults: AttemptAnswerResult[] = existingResults.map((r) => ({ ...r }));
  const regradeErrors: string[] = [];

  const jobs: Array<{
    index: number;
    question: DbQuestionRow;
    payload: EssayAiPayload;
    studentAnswer: string;
  }> = [];

  updatedResults.forEach((item, index) => {
    if (item.type !== 'essay') return;
    if (item.status !== 'pending_ai') return;

    const studentText =
      typeof item.student_answer === 'string' ? item.student_answer.trim() : '';
    if (!studentText) {
      item.earned = 0;
      item.status = 'incorrect';
      return;
    }

    const question = questionById.get(item.question_id);
    if (!question) return;

    const payload = JSON.parse(question.payload_json) as QuestionPayload;
    if ('exact' in payload && payload.exact !== true) {
      jobs.push({
        index,
        question,
        payload: payload as EssayAiPayload,
        studentAnswer: studentText,
      });
    }
  });

  let regradedCount = 0;

  if (jobs.length > 0) {
    const settled = await Promise.allSettled(
      jobs.map((job) =>
        gradeEssayWithLlm(
          llmGateway,
          {
            grade: studentGrade,
            subject,
            questionText: job.question.content,
            sampleAnswer: job.payload.sample_answer,
            keywords: job.payload.keywords ?? [],
            studentAnswer: job.studentAnswer,
          },
          { gatewaySecret }
        )
      )
    );

    settled.forEach((outcome, idx) => {
      const job = jobs[idx];
      const target = updatedResults[job.index];

      if (outcome.status === 'fulfilled') {
        const gradeResult = outcome.value;
        if (gradeResult.ok) {
          regradedCount += 1;
          target.ai_score = gradeResult.score;
          target.ai_feedback = gradeResult.feedback;
          target.earned = gradeResult.score;
          const effective = getEffectiveQuestionPoints(target);
          target.status = deriveStatusFromPoints(effective);
          return;
        }
        console.error(`[LLM_REGRADE_FAIL] question_id=${job.question.id}: ${gradeResult.reason}`);
        regradeErrors.push(`Câu ID ${job.question.id}: ${gradeResult.reason}`);
      } else {
        const reason =
          outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
        console.error(`[LLM_REGRADE_FAIL] question_id=${job.question.id}: ${reason}`);
        regradeErrors.push(`Câu ID ${job.question.id}: ${reason}`);
      }
    });
  }

  const totals = computeAttemptTotals(updatedResults);
  return {
    results: updatedResults,
    regradedCount,
    regradeErrors,
    ...totals,
  };
}

export function safeParseAttemptAnswers(rawJson: string): AttemptAnswerResult[] {
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed as AttemptAnswerResult[];
  } catch {
    return [];
  }
}

export function normalizeStudentAnswerForDisplay(val: unknown): StudentAnswerValue {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number' || typeof val === 'string') return val;
  if (Array.isArray(val)) return val as number[] | Array<boolean | null>;
  return null;
}
