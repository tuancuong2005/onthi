import { z } from 'zod';
import type {
  EssayQuestionJson,
  ExamJson,
  ExamQuestionJson,
  MultiQuestionJson,
  QuestionPayload,
  QuestionType,
  SingleQuestionJson,
  TrueFalseQuestionJson,
} from '../../shared/types';

export interface ValidationSuccess {
  ok: true;
  data: ExamJson;
}

export interface ValidationFailure {
  ok: false;
  errors: string[];
}

export type ExamValidationResult = ValidationSuccess | ValidationFailure;

const nonEmptyTrimmedString = (requiredMessage: string) =>
  z.string({ required_error: requiredMessage, invalid_type_error: requiredMessage })
    .transform((v) => v.trim())
    .refine((v) => v.length > 0, { message: requiredMessage });

const optionalSafeImage = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((val) => {
    if (typeof val !== 'string') return null;
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
  })
  .refine(
    (val) => {
      if (val === null) return true;
      return (
        val.startsWith('https://') ||
        val.startsWith('http://') ||
        val.startsWith('/') ||
        val.startsWith('data:image/')
      );
    },
    {
      message: 'Đường dẫn ảnh minh họa (image) phải bắt đầu bằng https://, http:// hoặc /.',
    }
  );

const optionalExplain = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((val) => {
    if (typeof val !== 'string') return null;
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
  });

const rawQuestionSchema = z.object({
  type: z.enum(['single', 'multi', 'tf', 'essay'], {
    errorMap: () => ({
      message:
        'Loại câu hỏi (type) chỉ chấp nhận một trong 4 giá trị: single, multi, tf, essay.',
    }),
  }),
  text: nonEmptyTrimmedString('Thiếu nội dung câu hỏi (text).'),
  image: optionalSafeImage,
  explain: optionalExplain,
  options: z.unknown().optional(),
  answer: z.unknown().optional(),
  items: z.unknown().optional(),
  exact: z.unknown().optional(),
  accepted: z.unknown().optional(),
  sample_answer: z.unknown().optional(),
  keywords: z.unknown().optional(),
});

const rawExamSchema = z.object({
  subject: nonEmptyTrimmedString('Thiếu tên môn học (subject).'),
  title: nonEmptyTrimmedString('Thiếu tên đề thi (title).'),
  time_limit: z
    .union([z.number(), z.undefined(), z.null()])
    .transform((v) => (v === undefined || v === null ? 0 : v))
    .refine((v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 300, {
      message: 'Thời gian làm bài (time_limit) phải là số nguyên từ 0 đến 300 phút.',
    }),
  questions: z
    .array(z.unknown(), {
      required_error: 'Thiếu danh sách câu hỏi (questions).',
      invalid_type_error: 'Danh sách câu hỏi (questions) phải là một mảng.',
    })
    .min(1, 'Đề thi phải có ít nhất 1 câu hỏi.'),
});

function validateOptionsArray(rawOptions: unknown, prefix: string, errors: string[]): string[] | null {
  if (!Array.isArray(rawOptions) || rawOptions.length < 2) {
    errors.push(`${prefix}: Cần có ít nhất 2 phương án trả lời trong trường options.`);
    return null;
  }

  const normalized: string[] = [];
  rawOptions.forEach((opt, idx) => {
    if (typeof opt !== 'string' || opt.trim().length === 0) {
      errors.push(`${prefix}: Phương án thứ ${idx + 1} trong options không được để trống.`);
    } else {
      normalized.push(opt.trim());
    }
  });

  if (normalized.length !== rawOptions.length) {
    return null;
  }
  return normalized;
}

function validateSingleQuestion(
  raw: z.infer<typeof rawQuestionSchema>,
  qNum: number,
  errors: string[]
): SingleQuestionJson | null {
  const prefix = `Câu số ${qNum}`;
  const options = validateOptionsArray(raw.options, prefix, errors);

  if (raw.answer === undefined || raw.answer === null) {
    errors.push(`${prefix}: Thiếu trường đáp án đúng (answer).`);
    return null;
  }

  if (typeof raw.answer !== 'number' || !Number.isInteger(raw.answer)) {
    errors.push(`${prefix}: Đáp án đúng (answer) phải là số nguyên chỉ vị trí đáp án (bắt đầu từ 0).`);
    return null;
  }

  if (options && (raw.answer < 0 || raw.answer >= options.length)) {
    errors.push(
      `${prefix}: Đáp án đúng (answer = ${raw.answer}) nằm ngoài phạm vi phương án (0 đến ${options.length - 1}).`
    );
    return null;
  }

  if (!options) {
    return null;
  }

  return {
    type: 'single',
    text: raw.text,
    image: raw.image,
    options,
    answer: raw.answer,
    explain: raw.explain,
  };
}

function validateMultiQuestion(
  raw: z.infer<typeof rawQuestionSchema>,
  qNum: number,
  errors: string[]
): MultiQuestionJson | null {
  const prefix = `Câu số ${qNum}`;
  const options = validateOptionsArray(raw.options, prefix, errors);

  if (raw.answer === undefined || raw.answer === null) {
    errors.push(`${prefix}: Thiếu mảng đáp án đúng (answer).`);
    return null;
  }

  if (!Array.isArray(raw.answer) || raw.answer.length === 0) {
    errors.push(`${prefix}: Đáp án đúng (answer) của câu nhiều lựa chọn phải là mảng có ít nhất 1 chỉ số.`);
    return null;
  }

  const seen = new Set<number>();
  const answerIndices: number[] = [];
  let hasAnswerError = false;

  for (const val of raw.answer) {
    if (typeof val !== 'number' || !Number.isInteger(val)) {
      errors.push(`${prefix}: Mọi phần tử trong đáp án (answer) phải là số nguyên.`);
      hasAnswerError = true;
      continue;
    }
    if (options && (val < 0 || val >= options.length)) {
      errors.push(
        `${prefix}: Chỉ số đáp án ${val} nằm ngoài phạm vi phương án (0 đến ${options.length - 1}).`
      );
      hasAnswerError = true;
      continue;
    }
    if (seen.has(val)) {
      errors.push(`${prefix}: Đáp án (answer) bị lặp lại chỉ số ${val}.`);
      hasAnswerError = true;
      continue;
    }
    seen.add(val);
    answerIndices.push(val);
  }

  if (!options || hasAnswerError) {
    return null;
  }

  return {
    type: 'multi',
    text: raw.text,
    image: raw.image,
    options,
    answer: answerIndices.sort((a, b) => a - b),
    explain: raw.explain,
  };
}

function validateTrueFalseQuestion(
  raw: z.infer<typeof rawQuestionSchema>,
  qNum: number,
  errors: string[]
): TrueFalseQuestionJson | null {
  const prefix = `Câu số ${qNum}`;

  if (!Array.isArray(raw.items) || raw.items.length === 0) {
    errors.push(`${prefix}: Câu Đúng/Sai cần có ít nhất 1 ý trong trường items.`);
    return null;
  }

  const items: TrueFalseQuestionJson['items'] = [];
  let hasItemError = false;

  raw.items.forEach((item, idx) => {
    const itemPrefix = `${prefix}, ý số ${idx + 1}`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`${itemPrefix}: Cấu trúc ý Đúng/Sai không hợp lệ.`);
      hasItemError = true;
      return;
    }

    const record = item as Record<string, unknown>;
    const text = typeof record.text === 'string' ? record.text.trim() : '';
    if (!text) {
      errors.push(`${itemPrefix}: Thiếu nội dung phát biểu (text).`);
      hasItemError = true;
    }

    if (typeof record.answer !== 'boolean') {
      errors.push(`${itemPrefix}: Thiếu hoặc sai kiểu đáp án đúng/sai (answer phải là true hoặc false).`);
      hasItemError = true;
    }

    const explain =
      typeof record.explain === 'string' && record.explain.trim().length > 0
        ? record.explain.trim()
        : null;

    if (text && typeof record.answer === 'boolean') {
      items.push({
        text,
        answer: record.answer,
        explain,
      });
    }
  });

  if (hasItemError) {
    return null;
  }

  return {
    type: 'tf',
    text: raw.text,
    image: raw.image,
    items,
    explain: raw.explain,
  };
}

function validateEssayQuestion(
  raw: z.infer<typeof rawQuestionSchema>,
  qNum: number,
  errors: string[]
): EssayQuestionJson | null {
  const prefix = `Câu số ${qNum}`;

  let isExact = false;
  if (raw.exact !== undefined && raw.exact !== null) {
    if (typeof raw.exact !== 'boolean') {
      errors.push(`${prefix}: Trường exact phải là true (điền khuyết) hoặc false (tự luận AI).`);
      return null;
    }
    isExact = raw.exact;
  }

  if (isExact) {
    if (!Array.isArray(raw.accepted) || raw.accepted.length === 0) {
      errors.push(
        `${prefix}: Câu điền khuyết (exact: true) bắt buộc có mảng đáp án chấp nhận (accepted) gồm ít nhất 1 giá trị.`
      );
      return null;
    }

    const accepted: string[] = [];
    raw.accepted.forEach((item, idx) => {
      const normalized =
        typeof item === 'string' || typeof item === 'number' ? String(item).trim() : '';
      if (!normalized) {
        errors.push(`${prefix}: Giá trị thứ ${idx + 1} trong accepted không được để trống.`);
      } else {
        accepted.push(normalized);
      }
    });

    if (accepted.length !== raw.accepted.length) {
      return null;
    }

    return {
      type: 'essay',
      text: raw.text,
      image: raw.image,
      exact: true,
      accepted,
      explain: raw.explain,
    };
  }

  const sampleAnswer = typeof raw.sample_answer === 'string' ? raw.sample_answer.trim() : '';
  if (!sampleAnswer) {
    errors.push(`${prefix}: Câu tự luận (exact: false) bắt buộc có đáp án mẫu (sample_answer).`);
    return null;
  }

  let keywords: string[] = [];
  if (raw.keywords !== undefined && raw.keywords !== null) {
    if (!Array.isArray(raw.keywords)) {
      errors.push(`${prefix}: Trường từ khóa (keywords) phải là một mảng chữ.`);
      return null;
    }
    const invalidKeyword = raw.keywords.some((kw) => typeof kw !== 'string');
    if (invalidKeyword) {
      errors.push(`${prefix}: Mọi phần tử trong keywords phải là chuỗi chữ.`);
      return null;
    }
    keywords = raw.keywords.map((kw) => kw.trim()).filter((kw) => kw.length > 0);
  }

  return {
    type: 'essay',
    text: raw.text,
    image: raw.image,
    exact: false,
    sample_answer: sampleAnswer,
    keywords,
    explain: raw.explain,
  };
}

/**
 * Kiểm tra cấu trúc đề thi JSON (nhận cả chuỗi JSON thô hoặc object đã parse).
 */
export function validateExamJsonInput(input: unknown): ExamValidationResult {
  let rawObject: unknown = input;

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) {
      return {
        ok: false,
        errors: ['Nội dung đề thi đang trống. Vui lòng dán dữ liệu đề thi hợp lệ.'],
      };
    }

    try {
      rawObject = JSON.parse(trimmed);
    } catch (err) {
      const detail = err instanceof Error ? err.message : '';
      return {
        ok: false,
        errors: [
          detail
            ? `Cấu trúc JSON chưa hợp lệ (kiểm tra lại dấu phẩy, ngoặc kép hoặc ngoặc nhọn): ${detail}`
            : 'Cấu trúc JSON chưa hợp lệ. Vui lòng kiểm tra lại dấu phẩy hoặc dấu ngoặc đóng mở.',
        ],
      };
    }
  }

  if (!rawObject || typeof rawObject !== 'object' || Array.isArray(rawObject)) {
    return {
      ok: false,
      errors: ['Dữ liệu đề thi phải là một đối tượng JSON (bắt đầu bằng { và kết thúc bằng }).'],
    };
  }

  const errors: string[] = [];
  const examMetaParsed = rawExamSchema.safeParse(rawObject);

  if (!examMetaParsed.success) {
    for (const issue of examMetaParsed.error.issues) {
      errors.push(issue.message);
    }
    return { ok: false, errors };
  }

  const { subject, title, time_limit, questions: rawQuestions } = examMetaParsed.data;
  const validatedQuestions: ExamQuestionJson[] = [];

  rawQuestions.forEach((item, index) => {
    const qNum = index + 1;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`Câu số ${qNum}: Cấu trúc câu hỏi phải là một đối tượng JSON.`);
      return;
    }

    const baseParsed = rawQuestionSchema.safeParse(item);
    if (!baseParsed.success) {
      for (const issue of baseParsed.error.issues) {
        errors.push(`Câu số ${qNum}: ${issue.message}`);
      }
      return;
    }

    const base = baseParsed.data;
    let validated: ExamQuestionJson | null = null;

    switch (base.type) {
      case 'single':
        validated = validateSingleQuestion(base, qNum, errors);
        break;
      case 'multi':
        validated = validateMultiQuestion(base, qNum, errors);
        break;
      case 'tf':
        validated = validateTrueFalseQuestion(base, qNum, errors);
        break;
      case 'essay':
        validated = validateEssayQuestion(base, qNum, errors);
        break;
    }

    if (validated) {
      validatedQuestions.push(validated);
    }
  });

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      subject,
      title,
      time_limit,
      questions: validatedQuestions,
    },
  };
}

/**
 * Chuyển 1 câu hỏi chuẩn hóa thành cột payload_json để lưu D1.
 */
export function questionToPayloadJson(question: ExamQuestionJson): string {
  let payload: QuestionPayload;

  switch (question.type) {
    case 'single':
      payload = {
        options: question.options,
        answer: question.answer,
      };
      break;
    case 'multi':
      payload = {
        options: question.options,
        answer: question.answer,
      };
      break;
    case 'tf':
      payload = {
        items: question.items.map((item) =>
          item.explain
            ? { text: item.text, answer: item.answer, explain: item.explain }
            : { text: item.text, answer: item.answer }
        ),
      };
      break;
    case 'essay':
      if (question.exact) {
        payload = {
          exact: true,
          accepted: question.accepted,
        };
      } else {
        payload = {
          exact: false,
          sample_answer: question.sample_answer,
          keywords: question.keywords ?? [],
        };
      }
      break;
  }

  return JSON.stringify(payload);
}

export interface DbQuestionRow {
  id: number;
  exam_id: number;
  order_index: number;
  type: QuestionType;
  content: string;
  image_url: string | null;
  payload_json: string;
  explain: string | null;
}

/**
 * Tái tạo lại đối tượng câu hỏi JSON chuẩn từ 1 dòng trong bảng questions của D1.
 */
export function dbQuestionRowToJson(row: DbQuestionRow): ExamQuestionJson {
  const payload = JSON.parse(row.payload_json) as QuestionPayload;
  const base = {
    text: row.content,
    ...(row.image_url ? { image: row.image_url } : {}),
    ...(row.explain ? { explain: row.explain } : {}),
  };

  switch (row.type) {
    case 'single': {
      const p = payload as { options: string[]; answer: number };
      return {
        type: 'single',
        ...base,
        options: p.options,
        answer: p.answer,
      };
    }
    case 'multi': {
      const p = payload as { options: string[]; answer: number[] };
      return {
        type: 'multi',
        ...base,
        options: p.options,
        answer: p.answer,
      };
    }
    case 'tf': {
      const p = payload as {
        items: Array<{ text: string; answer: boolean; explain?: string }>;
      };
      return {
        type: 'tf',
        ...base,
        items: p.items,
      };
    }
    case 'essay': {
      const p = payload as
        | { exact: true; accepted: string[] }
        | { exact: false; sample_answer: string; keywords?: string[] };
      if (p.exact) {
        return {
          type: 'essay',
          ...base,
          exact: true,
          accepted: p.accepted,
        };
      }
      return {
        type: 'essay',
        ...base,
        exact: false,
        sample_answer: p.sample_answer,
        keywords: p.keywords ?? [],
      };
    }
  }
}
