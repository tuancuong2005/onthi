import type {
  EssayQuestionJson,
  ExamJson,
  ExamQuestionJson,
  MultiQuestionJson,
  SingleQuestionJson,
  TrueFalseQuestionJson,
} from '../../shared/types';

export type ClientExamValidationResult =
  | { ok: true; data: ExamJson }
  | { ok: false; errors: string[] };

export const SAMPLE_EXAM_JSON: ExamJson = {
  subject: 'Khoa học tự nhiên',
  title: 'Ôn tập giữa kỳ 1 - KHTN 6 (Mẫu 4 dạng câu hỏi)',
  time_limit: 15,
  questions: [
    {
      type: 'single',
      text: 'Đơn vị đo chiều dài hợp pháp trong hệ đo lường SI là gì?',
      options: ['Kilôgam (kg)', 'Mét (m)', 'Lít (l)', 'Giây (s)'],
      answer: 1,
      explain: 'Trong hệ SI, đơn vị đo chiều dài cơ bản là mét (ký hiệu: m).',
    },
    {
      type: 'multi',
      text: 'Những vật nào sau đây là vật sống? (Chọn tất cả đáp án đúng)',
      options: ['Cây phượng', 'Hòn đá cuội', 'Con mèo', 'Cái bàn gỗ'],
      answer: [0, 2],
      explain: 'Cây phượng và con mèo có khả năng trao đổi chất, lớn lên và sinh sản.',
    },
    {
      type: 'tf',
      text: 'Xét các phát biểu sau đây về tính chất của nước:',
      items: [
        {
          text: 'Ở áp suất tiêu chuẩn, nước tinh khiết sôi ở 100°C.',
          answer: true,
          explain: 'Đúng, nhiệt độ sôi của nước ở 1 atm là 100°C.',
        },
        {
          text: 'Nước đá có khối lượng riêng lớn hơn nước lỏng nên bị chìm.',
          answer: false,
          explain: 'Sai, nước đá nhẹ hơn nước lỏng nên nổi trên mặt nước.',
        },
      ],
    },
    {
      type: 'essay',
      text: 'Điền số thích hợp vào chỗ trống: 2,5 mét = ... xen-ti-mét.',
      exact: true,
      accepted: ['250', '250 cm', '250cm'],
      explain: 'Vì 1 m = 100 cm nên 2,5 m = 2,5 × 100 = 250 cm.',
    },
    {
      type: 'essay',
      text: 'Vì sao quần áo phơi ngoài trời nắng và có gió lại nhanh khô hơn?',
      exact: false,
      sample_answer:
        'Vì nhiệt độ cao từ ánh nắng và luồng gió làm tốc độ bay hơi của nước trong quần áo diễn ra nhanh hơn.',
      keywords: ['nhiệt độ', 'gió', 'bay hơi'],
      explain: 'Tốc độ bay hơi tăng khi nhiệt độ tăng, gió mạnh và diện tích mặt thoáng lớn.',
    },
  ],
};

export const SAMPLE_EXAM_JSON_TEXT = JSON.stringify(SAMPLE_EXAM_JSON, null, 2);

function computeLineNumberFromError(rawText: string, message: string): number | null {
  const lineMatch = message.match(/line\s+(\d+)/i);
  if (lineMatch && lineMatch[1]) {
    return Number(lineMatch[1]);
  }
  const posMatch = message.match(/position\s+(\d+)/i);
  if (posMatch && posMatch[1]) {
    const pos = Number(posMatch[1]);
    if (Number.isFinite(pos) && pos >= 0) {
      return rawText.slice(0, pos).split('\n').length;
    }
  }
  return null;
}

function normalizeOptionalString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isSafeImageUrl(url: string): boolean {
  return (
    url.startsWith('https://') ||
    url.startsWith('http://') ||
    url.startsWith('/') ||
    url.startsWith('data:image/')
  );
}

function validateOptions(rawOptions: unknown, prefix: string, errors: string[]): string[] | null {
  if (!Array.isArray(rawOptions) || rawOptions.length < 2) {
    errors.push(`${prefix}: Cần có ít nhất 2 phương án trả lời trong trường options.`);
    return null;
  }

  const options: string[] = [];
  rawOptions.forEach((opt, idx) => {
    if (typeof opt !== 'string' || opt.trim().length === 0) {
      errors.push(`${prefix}: Phương án thứ ${idx + 1} không được để trống.`);
    } else {
      options.push(opt.trim());
    }
  });

  return options.length === rawOptions.length ? options : null;
}

export function validateExamJsonText(rawText: string): ClientExamValidationResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      ok: false,
      errors: ['Vui lòng dán nội dung đề thi vào khung bên cạnh (hoặc bấm "Tải mẫu ví dụ").'],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : '';
    const lineNum = computeLineNumberFromError(trimmed, errMsg);
    return {
      ok: false,
      errors: [
        lineNum
          ? `Cấu trúc nội dung bị sai cú pháp gần dòng ${lineNum}. Vui lòng kiểm tra lại dấu phẩy, ngoặc kép hoặc ngoặc đóng mở.`
          : 'Cấu trúc nội dung bị sai cú pháp JSON. Vui lòng kiểm tra lại dấu phẩy hoặc ngoặc đóng mở.',
      ],
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      errors: ['Nội dung đề thi phải là một khối dữ liệu JSON (bắt đầu bằng { và kết thúc bằng }).'],
    };
  }

  const obj = parsed as Record<string, unknown>;
  const errors: string[] = [];

  const subject = typeof obj.subject === 'string' ? obj.subject.trim() : '';
  if (!subject) {
    errors.push('Thiếu tên môn học (trường "subject").');
  }

  const title = typeof obj.title === 'string' ? obj.title.trim() : '';
  if (!title) {
    errors.push('Thiếu tên đề thi (trường "title").');
  }

  const rawTimeLimit = obj.time_limit === undefined || obj.time_limit === null ? 0 : obj.time_limit;
  let timeLimit = 0;
  if (
    typeof rawTimeLimit !== 'number' ||
    !Number.isInteger(rawTimeLimit) ||
    rawTimeLimit < 0 ||
    rawTimeLimit > 300
  ) {
    errors.push('Thời gian làm bài ("time_limit") phải là số nguyên từ 0 đến 300 phút.');
  } else {
    timeLimit = rawTimeLimit;
  }

  if (!Array.isArray(obj.questions) || obj.questions.length === 0) {
    errors.push('Đề thi phải có danh sách câu hỏi ("questions") gồm ít nhất 1 câu.');
    return { ok: false, errors };
  }

  const validatedQuestions: ExamQuestionJson[] = [];

  obj.questions.forEach((rawQ, idx) => {
    const qNum = idx + 1;
    const prefix = `Câu số ${qNum}`;

    if (!rawQ || typeof rawQ !== 'object' || Array.isArray(rawQ)) {
      errors.push(`${prefix}: Cấu trúc câu hỏi chưa hợp lệ.`);
      return;
    }

    const q = rawQ as Record<string, unknown>;
    const type = q.type;
    const text = typeof q.text === 'string' ? q.text.trim() : '';
    const image = normalizeOptionalString(q.image);
    const explain = normalizeOptionalString(q.explain);

    if (!text) {
      errors.push(`${prefix}: Thiếu nội dung câu hỏi ("text").`);
    }

    if (image && !isSafeImageUrl(image)) {
      errors.push(`${prefix}: Đường dẫn ảnh minh họa ("image") phải bắt đầu bằng https://, http:// hoặc /.`);
    }

    if (type !== 'single' && type !== 'multi' && type !== 'tf' && type !== 'essay') {
      errors.push(
        `${prefix}: Loại câu hỏi ("type") phải là một trong 4 giá trị: single, multi, tf, essay.`
      );
      return;
    }

    if (type === 'single') {
      const options = validateOptions(q.options, prefix, errors);
      if (q.answer === undefined || q.answer === null) {
        errors.push(`${prefix}: Thiếu trường đáp án đúng ("answer").`);
        return;
      }
      if (typeof q.answer !== 'number' || !Number.isInteger(q.answer)) {
        errors.push(`${prefix}: Đáp án đúng ("answer") phải là số nguyên bắt đầu từ 0.`);
        return;
      }
      if (options && (q.answer < 0 || q.answer >= options.length)) {
        errors.push(
          `${prefix}: Đáp án đúng (${q.answer}) vượt quá số phương án (từ 0 đến ${options.length - 1}).`
        );
        return;
      }
      if (text && options) {
        const item: SingleQuestionJson = {
          type: 'single',
          text,
          image,
          options,
          answer: q.answer,
          explain,
        };
        validatedQuestions.push(item);
      }
      return;
    }

    if (type === 'multi') {
      const options = validateOptions(q.options, prefix, errors);
      if (!Array.isArray(q.answer) || q.answer.length === 0) {
        errors.push(`${prefix}: Câu nhiều đáp án cần mảng "answer" có ít nhất 1 chỉ số đúng.`);
        return;
      }
      const seen = new Set<number>();
      const validAns: number[] = [];
      let badAns = false;
      for (const v of q.answer) {
        if (typeof v !== 'number' || !Number.isInteger(v)) {
          errors.push(`${prefix}: Các phần tử trong "answer" phải là số nguyên.`);
          badAns = true;
          continue;
        }
        if (options && (v < 0 || v >= options.length)) {
          errors.push(
            `${prefix}: Chỉ số đáp án ${v} nằm ngoài phạm vi phương án (0 đến ${options.length - 1}).`
          );
          badAns = true;
          continue;
        }
        if (seen.has(v)) {
          errors.push(`${prefix}: Đáp án bị lặp lại chỉ số ${v}.`);
          badAns = true;
          continue;
        }
        seen.add(v);
        validAns.push(v);
      }
      if (text && options && !badAns) {
        const item: MultiQuestionJson = {
          type: 'multi',
          text,
          image,
          options,
          answer: validAns.sort((a, b) => a - b),
          explain,
        };
        validatedQuestions.push(item);
      }
      return;
    }

    if (type === 'tf') {
      if (!Array.isArray(q.items) || q.items.length === 0) {
        errors.push(`${prefix}: Câu Đúng/Sai cần mảng "items" có ít nhất 1 ý.`);
        return;
      }
      const items: TrueFalseQuestionJson['items'] = [];
      let badItem = false;
      q.items.forEach((rawItem, itemIdx) => {
        const itemPrefix = `${prefix}, ý ${itemIdx + 1}`;
        if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
          errors.push(`${itemPrefix}: Cấu trúc ý Đúng/Sai chưa hợp lệ.`);
          badItem = true;
          return;
        }
        const rec = rawItem as Record<string, unknown>;
        const itemText = typeof rec.text === 'string' ? rec.text.trim() : '';
        if (!itemText) {
          errors.push(`${itemPrefix}: Thiếu nội dung phát biểu ("text").`);
          badItem = true;
        }
        if (typeof rec.answer !== 'boolean') {
          errors.push(`${itemPrefix}: Đáp án ("answer") phải là true hoặc false.`);
          badItem = true;
        }
        if (itemText && typeof rec.answer === 'boolean') {
          items.push({
            text: itemText,
            answer: rec.answer,
            explain: normalizeOptionalString(rec.explain),
          });
        }
      });
      if (text && !badItem) {
        const item: TrueFalseQuestionJson = {
          type: 'tf',
          text,
          image,
          items,
          explain,
        };
        validatedQuestions.push(item);
      }
      return;
    }

    // type === 'essay'
    let isExact = false;
    if (q.exact !== undefined && q.exact !== null) {
      if (typeof q.exact !== 'boolean') {
        errors.push(`${prefix}: Trường "exact" phải là true (điền khuyết) hoặc false (tự luận).`);
        return;
      }
      isExact = q.exact;
    }

    if (isExact) {
      if (!Array.isArray(q.accepted) || q.accepted.length === 0) {
        errors.push(`${prefix}: Câu điền khuyết cần mảng đáp án chấp nhận ("accepted").`);
        return;
      }
      const accepted: string[] = [];
      q.accepted.forEach((val, aIdx) => {
        const str =
          typeof val === 'string' || typeof val === 'number' ? String(val).trim() : '';
        if (!str) {
          errors.push(`${prefix}: Giá trị thứ ${aIdx + 1} trong "accepted" không được để trống.`);
        } else {
          accepted.push(str);
        }
      });
      if (text && accepted.length === q.accepted.length) {
        const item: EssayQuestionJson = {
          type: 'essay',
          text,
          image,
          exact: true,
          accepted,
          explain,
        };
        validatedQuestions.push(item);
      }
      return;
    }

    const sampleAnswer = typeof q.sample_answer === 'string' ? q.sample_answer.trim() : '';
    if (!sampleAnswer) {
      errors.push(`${prefix}: Câu tự luận cần có đáp án mẫu ("sample_answer").`);
      return;
    }

    let keywords: string[] = [];
    if (q.keywords !== undefined && q.keywords !== null) {
      if (!Array.isArray(q.keywords) || q.keywords.some((kw) => typeof kw !== 'string')) {
        errors.push(`${prefix}: Trường từ khóa ("keywords") phải là mảng chuỗi chữ.`);
        return;
      }
      keywords = q.keywords.map((kw) => kw.trim()).filter(Boolean);
    }

    if (text) {
      const item: EssayQuestionJson = {
        type: 'essay',
        text,
        image,
        exact: false,
        sample_answer: sampleAnswer,
        keywords,
        explain,
      };
      validatedQuestions.push(item);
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
      time_limit: timeLimit,
      questions: validatedQuestions,
    },
  };
}
