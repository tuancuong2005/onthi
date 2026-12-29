import { describe, it, expect, vi } from 'vitest';
import { parseTeacherNoteWithLlm } from '../src/worker/services/noteParser';
import type { TimetableSchedule } from '../src/shared/types';

const SAMPLE_TIMETABLE: TimetableSchedule = {
  '2': ['IC3', 'VĂN', 'TOÁN', 'LSĐL'],
  '3': ['TOÁN', 'KHTN', 'AVTC', 'NHẠC'],
  '4': ['VĂN', 'KHTN', 'CN', 'GDCD'],
  '5': ['TOÁN', 'AVTC', 'LSĐL', 'TIN HỌC'],
  '6': ['VĂN', 'MĨ THUẬT', 'HĐTN'],
};

function createMockGateway(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
): Fetcher {
  return {
    fetch: vi.fn(handler),
  } as unknown as Fetcher;
}

describe('parseTeacherNoteWithLlm', () => {
  it('trả về lỗi mềm khi tin nhắn rỗng', async () => {
    const gateway = createMockGateway(async () => new Response('{}'));
    const res = await parseTeacherNoteWithLlm(gateway, {
      rawMessage: '   ',
      assignedDate: '2026-12-11',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toContain('tin nhắn dặn dò');
    }
  });

  it('trả về lỗi mềm khi chưa gắn Service Binding LLM_GATEWAY', async () => {
    const res = await parseTeacherNoteWithLlm(undefined, {
      rawMessage: '- Thứ 2 KT LSĐL',
      assignedDate: '2026-12-11',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toContain('LLM_GATEWAY');
    }
  });

  it('bóc tách thành công phản hồi structured json từ LLM_GATEWAY và gửi đúng header/payload', async () => {
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    const gateway = createMockGateway(async (url, init) => {
      capturedUrl = String(url);
      capturedHeaders = (init?.headers as Record<string, string>) ?? {};
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;

      return new Response(
        JSON.stringify({
          ok: true,
          json: {
            items: [
              {
                content: 'Học hết đề cương Công Nghệ',
                subject: 'Công Nghệ',
                category: 'homework',
                due_date: '2026-12-16',
              },
              {
                content: 'Kiểm tra Mĩ thuật',
                subject: 'Mĩ thuật',
                category: 'exam',
                due_date: '2026-12-18',
              },
              {
                content: 'Kiểm tra LSĐL',
                subject: 'LSĐL',
                category: 'exam',
                due_date: '2026-12-14',
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const res = await parseTeacherNoteWithLlm(
      gateway,
      {
        rawMessage:
          '- Học hết đề cương Công Nghệ.\n- Tiết học tuần sau KT Mĩ thuật.\n- Thứ 2 KT LSĐL.',
        assignedDate: '2026-12-11',
        studentGrade: 6,
        timetable: SAMPLE_TIMETABLE,
        subjectNotes: 'CN: Công Nghệ; LSĐL: Lịch sử Địa lý',
      },
      { gatewaySecret: 'test-secret-123' }
    );

    expect(capturedUrl).toBe('https://internal/generate');
    expect(capturedHeaders['X-Gateway-Secret']).toBe('test-secret-123');
    expect(capturedBody.profile).toBe('text_json');
    expect(capturedBody.jsonMode).toBe(true);
    expect(String(capturedBody.userPrompt)).toContain('MĨ THUẬT (Thứ 6)');

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.items).toHaveLength(3);
      expect(res.items[0]).toEqual({
        content: 'Học hết đề cương Công Nghệ',
        subject: 'Công Nghệ',
        category: 'homework',
        due_date: '2026-12-16',
      });
      expect(res.items[1].category).toBe('exam');
      expect(res.items[1].due_date).toBe('2026-12-18');
      expect(res.items[2].due_date).toBe('2026-12-14');
    }
  });

  it('bóc tách được phản hồi text kèm <think> và markdown fence, đồng thời chuẩn hóa category/due_date lỗi', async () => {
    const gateway = createMockGateway(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          text: [
            '<think>Đang phân tích tin nhắn...</think>',
            '```json',
            JSON.stringify({
              items: [
                {
                  content: 'Mang thước kẻ và compa',
                  subject: 'Toán',
                  category: 'prepare_tools',
                  due_date: '2026-02-30', // ngày không tồn tại -> phải về null
                },
                {
                  content: '   ', // rỗng -> phải bị loại bỏ
                  subject: null,
                  category: 'other',
                  due_date: null,
                },
              ],
            }),
            '```',
          ].join('\n'),
        }),
        { status: 200 }
      )
    );

    const res = await parseTeacherNoteWithLlm(gateway, {
      rawMessage: 'Ngày mai mang thước kẻ và compa học Toán',
      assignedDate: '2026-12-11',
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.items).toHaveLength(1);
      expect(res.items[0]).toEqual({
        content: 'Mang thước kẻ và compa',
        subject: 'Toán',
        category: 'bring',
        due_date: null,
      });
    }
  });

  it('xử lý êm các lỗi HTTP, logical ok:false và timeout AbortError', async () => {
    const httpErrGateway = createMockGateway(async () =>
      new Response('Internal Server Error', { status: 500 })
    );
    const r1 = await parseTeacherNoteWithLlm(httpErrGateway, {
      rawMessage: 'Ôn bài Toán',
      assignedDate: '2026-12-11',
    });
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.reason).toContain('HTTP 500');

    const logicalErrGateway = createMockGateway(async () =>
      new Response(JSON.stringify({ ok: false, error: 'Rate limit exceeded' }), { status: 200 })
    );
    const r2 = await parseTeacherNoteWithLlm(logicalErrGateway, {
      rawMessage: 'Ôn bài Toán',
      assignedDate: '2026-12-11',
    });
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.reason).toContain('Rate limit exceeded');

    const abortGateway = createMockGateway(async () => {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    });
    const r3 = await parseTeacherNoteWithLlm(abortGateway, {
      rawMessage: 'Ôn bài Toán',
      assignedDate: '2026-12-11',
    });
    expect(r3.ok).toBe(false);
    if (!r3.ok) expect(r3.reason).toContain('15s');
  });
});
