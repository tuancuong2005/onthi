import type {
  NoteCategory,
  ParsedTeacherNoteItem,
  TimetableDayKey,
  TimetableSchedule,
} from '../../shared/types';

export interface ParseTeacherNoteInput {
  rawMessage: string;
  assignedDate: string;
  studentGrade?: number;
  timetable?: TimetableSchedule | null;
  subjectNotes?: string;
}

export type ParseTeacherNoteOutput =
  | {
      ok: true;
      items: ParsedTeacherNoteItem[];
    }
  | {
      ok: false;
      reason: string;
    };

export interface NoteParserGatewayOptions {
  gatewaySecret?: string;
}

const GATEWAY_INTERNAL_URL = 'https://internal/generate';
const NOTE_PARSER_TIMEOUT_MS = 15_000;
const DAY_KEYS: TimetableDayKey[] = ['2', '3', '4', '5', '6'];

const VALID_CATEGORIES = new Set<NoteCategory>(['homework', 'exam', 'bring', 'other']);

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function getVietnameseDayLabel(dateStr: string): string {
  if (!isValidIsoDate(dateStr)) {
    return 'Không rõ thứ';
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const labels = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  return labels[day] ?? 'Không rõ thứ';
}

function buildUpcomingCalendarContext(assignedDate: string): string {
  if (!isValidIsoDate(assignedDate)) {
    return '';
  }
  const [y, m, d] = assignedDate.split('-').map(Number);
  const base = new Date(Date.UTC(y, m - 1, d));
  const lines: string[] = [];

  for (let offset = 0; offset <= 10; offset += 1) {
    const dt = new Date(base.getTime() + offset * 86_400_000);
    const iso = dt.toISOString().slice(0, 10);
    const label = getVietnameseDayLabel(iso);
    const suffix = offset === 0 ? ' (ngày cô nhắn)' : '';
    lines.push(`- ${label}: ${iso}${suffix}`);
  }

  return lines.join('\n');
}

function formatTimetableForPrompt(
  timetable?: TimetableSchedule | null,
  subjectNotes?: string
): string {
  if (!timetable) {
    return 'Chưa có thời khóa biểu.';
  }

  const lines: string[] = [];
  const subjectDayCount = new Map<string, Set<TimetableDayKey>>();

  for (const key of DAY_KEYS) {
    const subjects = (timetable[key] ?? [])
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    lines.push(`- Thứ ${key}: ${subjects.length > 0 ? subjects.join(', ') : '(trống)'}`);

    for (const subj of subjects) {
      const normalized = subj.toUpperCase();
      if (!subjectDayCount.has(normalized)) {
        subjectDayCount.set(normalized, new Set());
      }
      subjectDayCount.get(normalized)!.add(key);
    }
  }

  const oncePerWeek: string[] = [];
  for (const [subj, days] of subjectDayCount.entries()) {
    if (days.size === 1) {
      const onlyDay = Array.from(days)[0];
      oncePerWeek.push(`${subj} (Thứ ${onlyDay})`);
    }
  }

  if (oncePerWeek.length > 0) {
    lines.push(`Các môn học 1 ngày/tuần: ${oncePerWeek.join(', ')}`);
  }

  const trimmedNotes = subjectNotes?.trim();
  if (trimmedNotes) {
    lines.push(`Ghi chú viết tắt môn học: ${trimmedNotes}`);
  }

  return lines.join('\n');
}

function buildPrompts(input: ParseTeacherNoteInput): {
  systemPrompt: string;
  userPrompt: string;
} {
  const systemPrompt = [
    'Bạn là trợ lý học tập gia đình tại Việt Nam, chuyên bóc tách tin nhắn dặn dò của Giáo viên chủ nhiệm (Zalo) thành danh sách đầu việc checklist rõ ràng cho học sinh.',
    'Chỉ trả về DUY NHẤT một đối tượng JSON hợp lệ (không thêm chữ thừa, không bọc markdown) theo đúng định dạng:',
    '{"items": [{"content": "Nội dung dặn dò ngắn gọn, rõ ràng", "subject": "Tên môn hoặc null", "category": "homework" | "exam" | "bring" | "other", "due_date": "YYYY-MM-DD hoặc null"}]}',
    'Quy tắc bắt buộc:',
    '1. Tách riêng từng đầu việc độc lập. Nếu 1 câu gộp nhiều môn kiểm tra (VD: "Tiết học tuần sau KT Mĩ thuật, Công Nghệ và GDCD"), hãy tách thành từng mục riêng theo từng môn để gắn đúng ngày kiểm tra của môn đó theo Thời khóa biểu.',
    '2. Phân loại category chính xác:',
    '   - "exam": Kiểm tra (KT), khảo bài, thi, kiểm tra miệng/15 phút/giữa kỳ/cuối kỳ.',
    '   - "homework": Làm bài tập, ôn bài, học thuộc, học đề cương, chép bài, làm phiếu.',
    '   - "bring": Mang đồ dùng, sách vở, dụng cụ học tập, đồng phục, tiền/giấy tờ cần chuẩn bị.',
    '   - "other": Thông báo khác (lịch nghỉ, họp phụ huynh, nhắc nhở chung).',
    '3. Tính due_date (YYYY-MM-DD) dựa vào Ngày cô nhắn, bảng lịch các ngày sắp tới và Thời khóa biểu:',
    '   - Nếu nhắc rõ thứ (VD: "Thứ 2 KT LSĐL") -> lấy ngày Thứ 2 gần nhất sau ngày cô nhắn.',
    '   - Nếu nhắc "tiết học tuần sau" hoặc "tuần sau" -> đối chiếu môn học trong Thời khóa biểu để tính đúng ngày của tuần sau.',
    '   - Nếu không có cơ sở xác định ngày hạn -> đặt due_date là null.',
    '4. Giữ 100% tiếng Việt tự nhiên, ngắn gọn, không bịa thêm việc không có trong tin nhắn.',
  ].join('\n');

  const assignedDayLabel = getVietnameseDayLabel(input.assignedDate);
  const calendarContext = buildUpcomingCalendarContext(input.assignedDate);
  const timetableContext = formatTimetableForPrompt(input.timetable, input.subjectNotes);
  const gradeLine = input.studentGrade ? `Khối lớp học sinh: Lớp ${input.studentGrade}` : '';

  const userPrompt = [
    gradeLine,
    `Ngày cô nhắn (assigned_date): ${input.assignedDate} (${assignedDayLabel})`,
    calendarContext ? `Bảng ngày tham chiếu:\n${calendarContext}` : '',
    `Thời khóa biểu hiện tại của học sinh:\n${timetableContext}`,
    `Tin nhắn gốc của GVCN:\n"""\n${input.rawMessage.trim()}\n"""`,
  ]
    .filter((section) => section.length > 0)
    .join('\n\n');

  return { systemPrompt, userPrompt };
}

function stripReasoningAndFences(text: string): string {
  const withoutThink = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fencedMatch = withoutThink.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fencedMatch && fencedMatch[1]) {
    return fencedMatch[1].trim();
  }
  return withoutThink.replace(/```json/gi, '').replace(/```/g, '').trim();
}

function normalizeCategory(raw: unknown): NoteCategory {
  if (typeof raw !== 'string') {
    return 'homework';
  }
  const lowered = raw.trim().toLowerCase();
  if (VALID_CATEGORIES.has(lowered as NoteCategory)) {
    return lowered as NoteCategory;
  }
  if (lowered.includes('exam') || lowered.includes('test') || lowered.includes('kt')) {
    return 'exam';
  }
  if (lowered.includes('bring') || lowered.includes('prepare')) {
    return 'bring';
  }
  if (lowered.includes('other') || lowered.includes('notice')) {
    return 'other';
  }
  return 'homework';
}

function normalizeDueDate(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!isValidIsoDate(trimmed)) {
    return null;
  }
  return trimmed;
}

function normalizeItem(raw: unknown): ParsedTeacherNoteItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  const content = typeof record.content === 'string' ? record.content.trim() : '';
  if (!content) {
    return null;
  }

  const rawSubject = typeof record.subject === 'string' ? record.subject.trim() : '';
  const subject =
    rawSubject.length > 0 && rawSubject.toLowerCase() !== 'null'
      ? rawSubject.slice(0, 60)
      : null;

  return {
    content: content.slice(0, 500),
    subject,
    category: normalizeCategory(record.category),
    due_date: normalizeDueDate(record.due_date),
  };
}

function tryExtractItems(rawObj: unknown): ParsedTeacherNoteItem[] | null {
  if (Array.isArray(rawObj)) {
    const items = rawObj
      .map(normalizeItem)
      .filter((item): item is ParsedTeacherNoteItem => item !== null);
    return items.length > 0 ? items : null;
  }

  if (rawObj && typeof rawObj === 'object') {
    const record = rawObj as Record<string, unknown>;
    const candidateArray = record.items ?? record.notes ?? record.tasks;
    if (Array.isArray(candidateArray)) {
      const items = candidateArray
        .map(normalizeItem)
        .filter((item): item is ParsedTeacherNoteItem => item !== null);
      return items.length > 0 ? items : null;
    }
  }

  return null;
}

function parseItemsFromModelText(rawText: string): ParsedTeacherNoteItem[] | null {
  const cleaned = stripReasoningAndFences(rawText);

  try {
    const direct = JSON.parse(cleaned) as unknown;
    const items = tryExtractItems(direct);
    if (items) return items;
  } catch {
    // Thử cắt khối JSON đầu tiên nếu model thêm lời dẫn
  }

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const extracted = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as unknown;
      const items = tryExtractItems(extracted);
      if (items) return items;
    } catch {
      // Thử tiếp dạng mảng JSON
    }
  }

  const firstBracket = cleaned.indexOf('[');
  const lastBracket = cleaned.lastIndexOf(']');
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    try {
      const extracted = JSON.parse(cleaned.slice(firstBracket, lastBracket + 1)) as unknown;
      const items = tryExtractItems(extracted);
      if (items) return items;
    } catch {
      return null;
    }
  }

  return null;
}

function extractFallbackText(record: Record<string, unknown>): string | null {
  if (typeof record.text === 'string' && record.text.trim().length > 0) {
    return record.text;
  }

  if (Array.isArray(record.choices) && record.choices.length > 0) {
    const first = record.choices[0] as Record<string, unknown> | undefined;
    const msg = first?.message as Record<string, unknown> | undefined;
    if (msg && typeof msg.content === 'string') return msg.content;
    if (typeof first?.text === 'string') return first.text;
  }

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
 * Gọi Service Binding LLM_GATEWAY (llm-gateway-ketoan) qua POST https://internal/generate
 * để bóc tách tin nhắn dặn dò Zalo của GVCN kết hợp Thời khóa biểu thành mảng đầu việc checklist.
 */
export async function parseTeacherNoteWithLlm(
  gateway: Fetcher | undefined,
  input: ParseTeacherNoteInput,
  options?: NoteParserGatewayOptions
): Promise<ParseTeacherNoteOutput> {
  if (!input.rawMessage || input.rawMessage.trim().length === 0) {
    return {
      ok: false,
      reason: 'Vui lòng dán nội dung tin nhắn dặn dò trước khi nhờ AI bóc tách.',
    };
  }

  if (!gateway) {
    return {
      ok: false,
      reason: 'Chưa gắn Service Binding LLM_GATEWAY trỏ tới llm-gateway-ketoan.',
    };
  }

  const { systemPrompt, userPrompt } = buildPrompts(input);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), NOTE_PARSER_TIMEOUT_MS);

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
        maxTokens: 1200,
      }),
      signal: controller.signal,
    });

    const rawBodyText = await response.text();
    if (!response.ok) {
      console.error('LLM_GATEWAY noteParser HTTP error:', response.status, rawBodyText.slice(0, 400));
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
        console.error('LLM_GATEWAY noteParser logical error:', errDetail);
        return {
          ok: false,
          reason: `Gateway lỗi: ${errDetail}`,
        };
      }

      // 1. Ưu tiên trường json đã được llm-gateway-ketoan parse sẵn
      if (record.json !== undefined && record.json !== null) {
        const fromStructured =
          typeof record.json === 'string'
            ? parseItemsFromModelText(record.json)
            : tryExtractItems(record.json);
        if (fromStructured) {
          return { ok: true, items: fromStructured };
        }
      }

      // 2. Trường hợp phản hồi trực tiếp { items: [...] }
      const directItems = tryExtractItems(record);
      if (directItems) {
        return { ok: true, items: directItems };
      }

      // 3. Fallback đọc trường text / wrapper OpenAI / Gemini
      const fallbackText = extractFallbackText(record);
      if (fallbackText) {
        const fromText = parseItemsFromModelText(fallbackText);
        if (fromText) {
          return { ok: true, items: fromText };
        }
      }
    } else if (Array.isArray(parsedJson)) {
      const fromArray = tryExtractItems(parsedJson);
      if (fromArray) {
        return { ok: true, items: fromArray };
      }
    } else {
      const fromPlainText = parseItemsFromModelText(rawBodyText);
      if (fromPlainText) {
        return { ok: true, items: fromPlainText };
      }
    }

    console.error('LLM_GATEWAY noteParser unparseable response:', rawBodyText.slice(0, 400));
    return {
      ok: false,
      reason: 'AI không tách được danh sách đầu việc hợp lệ từ tin nhắn này. Vui lòng thử lại hoặc nhập tay.',
    };
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      return {
        ok: false,
        reason: `Quá thời gian chờ ${NOTE_PARSER_TIMEOUT_MS / 1000}s từ llm-gateway-ketoan.`,
      };
    }
    const msg = err instanceof Error ? err.message : String(err);
    console.error('LLM_GATEWAY noteParser request failed:', msg);
    return {
      ok: false,
      reason: `Lỗi kết nối LLM_GATEWAY: ${msg}`,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
