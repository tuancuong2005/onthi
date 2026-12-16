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
  const numeric = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim().replace(',', '.')) : NaN;
  if (!Number.isFinite(numeric)) {
    return null;
  }
  const clamped = Math.max(0, Math.min(1, numeric));
  // Làm tròn về các mốc chuẩn 0, 0.25, 0.5, 0.75, 1
  return Math.round(clamped * 4) / 4;
}

function stripMarkdownFences(text: string): string {
  const trimmed = text.trim();
  const fencedMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fencedMatch && fencedMatch[1]) {
    return fencedMatch[1].trim();
  }
  return trimmed.replace(/```json/gi, '').replace(/```/g, '').trim();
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

function extractTextFromGatewayPayload(payload: unknown): string | null {
  if (typeof payload === 'string') {
    return payload;
  }
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  const obj = payload as Record<string, unknown>;

  // OpenAI-compatible format: { choices: [{ message: { content: "..." } }] }
  if (Array.isArray(obj.choices) && obj.choices.length > 0) {
    const first = obj.choices[0] as Record<string, unknown> | undefined;
    if (first && typeof first === 'object') {
      const msg = first.message as Record<string, unknown> | undefined;
      if (msg && typeof msg.content === 'string') {
        return msg.content;
      }
      if (typeof first.text === 'string') {
        return first.text;
      }
    }
  }

  // Gemini-compatible format: { candidates: [{ content: { parts: [{ text: "..." }] } }] }
  if (Array.isArray(obj.candidates) && obj.candidates.length > 0) {
    const first = obj.candidates[0] as Record<string, unknown> | undefined;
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

  // Các trường phổ biến của custom gateway nội bộ
  for (const key of ['content', 'text', 'response', 'reply', 'output', 'answer', 'message']) {
    if (typeof obj[key] === 'string' && (obj[key] as string).trim().length > 0) {
      return obj[key] as string;
    }
  }

  // Trường hợp bọc bên trong { data: ... } hoặc { result: ... }
  if (obj.data && typeof obj.data === 'object') {
    const nested = extractTextFromGatewayPayload(obj.data);
    if (nested) return nested;
  }
  if (obj.result && typeof obj.result === 'object') {
    const nested = extractTextFromGatewayPayload(obj.result);
    if (nested) return nested;
  }

  return null;
}

function parseGradeFromModelText(rawText: string): { score: number; feedback: string } | null {
  const cleaned = stripMarkdownFences(rawText);

  try {
    const direct = JSON.parse(cleaned) as unknown;
    const parsed = tryParseGradeObject(direct);
    if (parsed) return parsed;
  } catch {
    // Thử trích xuất khối JSON đầu tiên có dạng { ... }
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

/**
 * Gọi Service Binding LLM_GATEWAY (llm-gateway-ketoan) để chấm 1 câu tự luận.
 * Có AbortController timeout tối đa 15 giây và parse JSON chịu lỗi.
 */
export async function gradeEssayWithLlm(
  gateway: Fetcher | undefined,
  input: LlmEssayGradeInput
): Promise<LlmEssayGradeOutput> {
  if (!gateway) {
    return {
      ok: false,
      reason: 'Chưa cấu hình kết nối dịch vụ AI chấm tự luận (LLM_GATEWAY).',
    };
  }

  const { systemPrompt, userPrompt } = buildPrompts(input);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), PER_QUESTION_TIMEOUT_MS);

  try {
    const candidates: Array<{ url: string; body: Record<string, unknown> }> = [
      {
        url: 'https://llm-gateway-ketoan/v1/chat/completions',
        body: {
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.1,
          max_tokens: 320,
        },
      },
      {
        url: 'https://llm-gateway-ketoan/chat',
        body: {
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          prompt: `${systemPrompt}\n\n${userPrompt}`,
          temperature: 0.1,
          max_tokens: 320,
        },
      },
      {
        url: 'https://llm-gateway-ketoan/',
        body: {
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          prompt: `${systemPrompt}\n\n${userPrompt}`,
          temperature: 0.1,
          max_tokens: 320,
        },
      },
    ];

    let response: Response | null = null;
    for (let i = 0; i < candidates.length; i += 1) {
      const target = candidates[i];
      const res = await gateway.fetch(target.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(target.body),
        signal: controller.signal,
      });

      // Nếu endpoint không tồn tại (404/405), thử endpoint fallback tiếp theo
      if ((res.status === 404 || res.status === 405) && i < candidates.length - 1) {
        continue;
      }

      response = res;
      break;
    }

    if (!response) {
      return { ok: false, reason: 'Không nhận được phản hồi từ dịch vụ AI.' };
    }

    const rawBodyText = await response.text();
    if (!response.ok) {
      console.error('LLM_GATEWAY HTTP error:', response.status, rawBodyText.slice(0, 300));
      return { ok: false, reason: `Dịch vụ AI trả về mã lỗi ${response.status}.` };
    }

    // Trường hợp gateway trả về trực tiếp JSON { score, feedback } hoặc wrapper chuẩn OpenAI/Gemini
    let parsedJson: unknown = null;
    try {
      parsedJson = JSON.parse(rawBodyText);
    } catch {
      parsedJson = null;
    }

    if (parsedJson) {
      const directResult = tryParseGradeObject(parsedJson);
      if (directResult) {
        return { ok: true, ...directResult };
      }

      const extractedText = extractTextFromGatewayPayload(parsedJson);
      if (extractedText) {
        const fromText = parseGradeFromModelText(extractedText);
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

    console.error('LLM_GATEWAY unparseable response:', rawBodyText.slice(0, 300));
    return { ok: false, reason: 'Phản hồi từ dịch vụ AI chưa đúng định dạng kết quả chấm.' };
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      return { ok: false, reason: 'Quá thời gian chờ dịch vụ AI chấm tự luận.' };
    }
    console.error('LLM_GATEWAY request failed:', err);
    return { ok: false, reason: 'Không thể kết nối dịch vụ AI chấm tự luận.' };
  } finally {
    clearTimeout(timeoutId);
  }
}
