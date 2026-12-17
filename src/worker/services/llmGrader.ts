export interface LlmEssayGradeInput {
  grade: number;
  subject: string;
  questionText: string;
  sampleAnswer: string;
  keywords: string[];
  studentAnswer: string;
}

export type LlmEssayGradeOutput =
  | {
      ok: true;
      score: number;
      feedback: string;
    }
  | {
      ok: false;
      reason: string;
    };

export interface LlmGatewayCallOptions {
  gatewaySecret?: string;
}

const GATEWAY_INTERNAL_URL = 'https://internal/generate';
const PER_QUESTION_TIMEOUT_MS = 15_000;

function buildPrompts(input: LlmEssayGradeInput): {
  systemPrompt: string;
  userPrompt: string;
} {
  const levelHint =
    input.grade <= 5
      ? `Học sinh đang học Tiểu học (Lớp ${input.grade}). Hãy chấm nhẹ nhàng, khích lệ, chấp nhận diễn đạt hồn nhiên đúng ý chính và không bắt bẻ từ ngữ quá hàn lâm.`
      : `Học sinh đang học Lớp ${input.grade}. Hãy chấm công tâm, rõ ràng theo đúng ý chính khoa học nhưng vẫn khích lệ và không bắt bẻ diễn đạt đồng nghĩa.`;

  const systemPrompt = [
    'Bạn là giáo viên chấm bài tự luận môn học phổ thông tại Việt Nam.',
    levelHint,
    'Chỉ trả về DUY NHẤT một đối tượng JSON hợp lệ (không thêm chữ thừa, không bọc markdown) theo đúng định dạng:',
    '{"score": 0 | 0.25 | 0.5 | 0.75 | 1, "feedback": "Nhận xét ngắn gọn 1-2 câu bằng tiếng Việt tự nhiên, khích lệ, chỉ rõ ý đúng và ý còn thiếu."}',
    'Quy tắc mức điểm:',
    '- 1: Đúng và đủ các ý chính theo đáp án mẫu.',
    '- 0.75: Đúng hầu hết ý chính, chỉ thiếu chi tiết nhỏ.',
    '- 0.5: Đúng khoảng một nửa ý chính.',
    '- 0.25: Có nhắc tới ít ý liên quan nhưng còn thiếu nhiều.',
    '- 0: Sai hoàn toàn hoặc không liên quan tới câu hỏi.',
  ].join('\n');

  const keywordsLine =
    input.keywords.length > 0
      ? `Từ khóa / ý trọng tâm: ${input.keywords.join(', ')}`
      : 'Từ khóa / ý trọng tâm: (căn cứ vào đáp án mẫu)';

  const userPrompt = [
    `Môn học: ${input.subject} (Lớp ${input.grade})`,
    `Đề bài: ${input.questionText}`,
    `Đáp án mẫu: ${input.sampleAnswer}`,
    keywordsLine,
    `Bài làm của học sinh: ${input.studentAnswer}`,
  ].join('\n\n');

  return { systemPrompt, userPrompt };
}

function quantizeScore(raw: unknown): number | null {
  const numeric =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string'
        ? Number(raw.trim().replace(',', '.'))
        : NaN;

  if (!Number.isFinite(numeric)) {
    return null;
  }

  const clamped = Math.max(0, Math.min(1, numeric));
  // Làm tròn về các mốc chuẩn 0, 0.25, 0.5, 0.75, 1
  return Math.round(clamped * 4) / 4;
}

function stripReasoningAndFences(text: string): string {
  const withoutThink = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fencedMatch = withoutThink.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fencedMatch && fencedMatch[1]) {
    return fencedMatch[1].trim();
  }
  return withoutThink.replace(/```json/gi, '').replace(/```/g, '').trim();
}

function tryParseGradeObject(rawObj: unknown): { score: number; feedback: string } | null {
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) {
    return null;
  }

  const record = rawObj as Record<string, unknown>;
  const score = quantizeScore(record.score);
  const feedback =
    typeof record.feedback === 'string' && record.feedback.trim().length > 0
      ? record.feedback.trim()
      : null;

  if (score === null || !feedback) {
    return null;
  }

  return { score, feedback };
}

function parseGradeFromModelText(rawText: string): { score: number; feedback: string } | null {
  const cleaned = stripReasoningAndFences(rawText);

  try {
    const direct = JSON.parse(cleaned) as unknown;
    const parsed = tryParseGradeObject(direct);
    if (parsed) return parsed;
  } catch {
    // Thử trích xuất khối JSON đầu tiên nếu model thêm câu dẫn phía trước/sau
  }

  const startIdx = cleaned.indexOf('{');
  const endIdx = cleaned.lastIndexOf('}');
  if (startIdx >= 0 && endIdx > startIdx) {
    const slice = cleaned.slice(startIdx, endIdx + 1);
    try {
      const extracted = JSON.parse(slice) as unknown;
      const parsed = tryParseGradeObject(extracted);
      if (parsed) return parsed;
    } catch {
      return null;
    }
  }

  return null;
}

function extractFallbackText(record: Record<string, unknown>): string | null {
  // Chuẩn phản hồi chính của llm-gateway-ketoan: { ok, text, json, ... }
  if (typeof record.text === 'string' && record.text.trim().length > 0) {
    return record.text;
  }

  // Fallback OpenAI-compatible
  if (Array.isArray(record.choices) && record.choices.length > 0) {
    const first = record.choices[0] as Record<string, unknown> | undefined;
    const msg = first?.message as Record<string, unknown> | undefined;
    if (msg && typeof msg.content === 'string') return msg.content;
    if (typeof first?.text === 'string') return first.text;
  }

  // Fallback Gemini-compatible
  if (Array.isArray(record.candidates) && record.candidates.length > 0) {
    const first = record.candidates[0] as Record<string, unknown> | undefined;
    const content = first?.content as Record<string, unknown> | undefined;
    const parts = content?.parts;
    if (Array.isArray(parts) && parts.length > 0) {
      const joined = parts
        .map((p) => (p && typeof p === 'object' ? (p as Record<string, unknown>).text : ''))
        .filter((t): t is string => typeof t === 'string')
        .join('\n')
        .trim();
      if (joined) return joined;
    }
  }

  for (const key of ['content', 'reply', 'output', 'response', 'answer', 'message']) {
    if (typeof record[key] === 'string' && (record[key] as string).trim().length > 0) {
      return record[key] as string;
    }
  }

  return null;
}

/**
 * Gọi Service Binding LLM_GATEWAY (llm-gateway-ketoan) qua endpoint nội bộ POST https://internal/generate
 * với profile text_json và jsonMode: true.
 */
export async function gradeEssayWithLlm(
  gateway: Fetcher | undefined,
  input: LlmEssayGradeInput,
  options?: LlmGatewayCallOptions
): Promise<LlmEssayGradeOutput> {
  if (!gateway) {
    return {
      ok: false,
      reason: 'Chưa gắn Service Binding LLM_GATEWAY trỏ tới llm-gateway-ketoan.',
    };
  }

  const { systemPrompt, userPrompt } = buildPrompts(input);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), PER_QUESTION_TIMEOUT_MS);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  const secret = options?.gatewaySecret?.trim();
  if (secret) {
    headers['X-Gateway-Secret'] = secret;
  }

  try {
    const response = await gateway.fetch(GATEWAY_INTERNAL_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        profile: 'text_json',
        systemPrompt,
        userPrompt,
        jsonMode: true,
        temperature: 0.1,
        maxTokens: 500,
      }),
      signal: controller.signal,
    });

    const rawBodyText = await response.text();
    if (!response.ok) {
      console.error('LLM_GATEWAY HTTP error:', response.status, rawBodyText.slice(0, 400));
      return {
        ok: false,
        reason: `Gateway HTTP ${response.status}: ${rawBodyText.slice(0, 180)}`,
      };
    }

    let parsedJson: unknown = null;
    try {
      parsedJson = JSON.parse(rawBodyText);
    } catch {
      parsedJson = null;
    }

    if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
      const record = parsedJson as Record<string, unknown>;

      if (record.ok === false) {
        const errDetail =
          typeof record.error === 'string' && record.error.trim().length > 0
            ? record.error.trim()
            : 'Gateway trả về ok: false';
        console.error('LLM_GATEWAY logical error:', errDetail);
        return {
          ok: false,
          reason: `Gateway lỗi: ${errDetail}`,
        };
      }

      // 1. Ưu tiên đọc trường json do llm-gateway-ketoan đã parse sẵn
      if (record.json !== undefined && record.json !== null) {
        const fromStructured =
          typeof record.json === 'string'
            ? parseGradeFromModelText(record.json)
            : tryParseGradeObject(record.json);
        if (fromStructured) {
          return { ok: true, ...fromStructured };
        }
      }

      // 2. Trường hợp phản hồi trực tiếp dạng { score, feedback }
      const directResult = tryParseGradeObject(record);
      if (directResult) {
        return { ok: true, ...directResult };
      }

      // 3. Fallback đọc trường text (hoặc wrapper OpenAI/Gemini nếu gateway chuyển tiếp nguyên mẫu)
      const fallbackText = extractFallbackText(record);
      if (fallbackText) {
        const fromText = parseGradeFromModelText(fallbackText);
        if (fromText) {
          return { ok: true, ...fromText };
        }
      }
    } else {
      const fromPlainText = parseGradeFromModelText(rawBodyText);
      if (fromPlainText) {
        return { ok: true, ...fromPlainText };
      }
    }

    console.error('LLM_GATEWAY unparseable response:', rawBodyText.slice(0, 400));
    return {
      ok: false,
      reason: `Phản hồi không đúng định dạng {score, feedback}: ${rawBodyText.slice(0, 180)}`,
    };
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      return {
        ok: false,
        reason: `Quá thời gian chờ ${PER_QUESTION_TIMEOUT_MS / 1000}s từ llm-gateway-ketoan.`,
      };
    }
    const msg = err instanceof Error ? err.message : String(err);
    console.error('LLM_GATEWAY request failed:', msg);
    return {
      ok: false,
      reason: `Lỗi kết nối LLM_GATEWAY: ${msg}`,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
