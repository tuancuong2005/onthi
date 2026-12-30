import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import publicRoutes, { resetStudentAiRateLimitForTests } from '../src/worker/routes/public';
import type { AppEnv } from '../src/worker/types';
import type { NoteCategory, NoteCreator } from '../src/shared/types';

interface MockNoteRow {
  id: number;
  student_id: number;
  assigned_date: string;
  due_date: string | null;
  subject: string | null;
  category: NoteCategory;
  content: string;
  is_done: number;
  done_at: string | null;
  created_by: NoteCreator | null;
  created_at: string;
  updated_at: string;
}

function createMockDb(initialNotes: MockNoteRow[] = []) {
  const students = [
    { id: 1, name: 'Bé Út', grade: 2 },
    { id: 2, name: 'Thuận Phát', grade: 6 },
  ];
  const timetables = new Map<number, { class_name: string; schedule_json: string; subject_notes: string }>([
    [
      2,
      {
        class_name: 'Lớp 6/2',
        schedule_json: JSON.stringify({
          '2': ['TOÁN', 'VĂN', 'LSĐL'],
          '3': ['KHTN'],
          '4': ['CN', 'GDCD'],
          '5': ['TOÁN'],
          '6': ['MĨ THUẬT'],
        }),
        subject_notes: 'LSĐL: Lịch sử Địa lý',
      },
    ],
  ]);

  let nextId = initialNotes.reduce((max, n) => Math.max(max, n.id), 0) + 1;
  const notes: MockNoteRow[] = initialNotes.map((n) => ({ ...n }));

  function makeStatement(sql: string, binds: unknown[] = []) {
    const normalized = sql.replace(/\s+/g, ' ').trim();

    const executeRun = () => {
      if (normalized.startsWith('INSERT INTO teacher_notes')) {
        const [studentId, assignedDate, dueDate, subject, category, content] = binds;
        const createdBy: NoteCreator = normalized.includes("'student'") ? 'student' : 'parent';
        const row: MockNoteRow = {
          id: nextId++,
          student_id: Number(studentId),
          assigned_date: String(assignedDate),
          due_date: dueDate ? String(dueDate) : null,
          subject: subject ? String(subject) : null,
          category: (category as NoteCategory) ?? 'homework',
          content: String(content),
          is_done: 0,
          done_at: null,
          created_by: createdBy,
          created_at: '2026-12-30 01:00:00',
          updated_at: '2026-12-30 01:00:00',
        };
        notes.push(row);
        return { success: true, meta: { last_row_id: row.id } };
      }

      if (normalized.startsWith('UPDATE teacher_notes')) {
        const [assignedDate, dueDate, subject, category, content, noteId, studentId] = binds;
        const target = notes.find(
          (n) =>
            n.id === Number(noteId) &&
            n.student_id === Number(studentId) &&
            n.created_by === 'student'
        );
        if (target) {
          target.assigned_date = String(assignedDate);
          target.due_date = dueDate ? String(dueDate) : null;
          target.subject = subject ? String(subject) : null;
          target.category = category as NoteCategory;
          target.content = String(content);
          target.updated_at = '2026-12-30 02:00:00';
        }
        return { success: true, meta: { changes: target ? 1 : 0 } };
      }

      if (normalized.startsWith('DELETE FROM teacher_notes')) {
        const [noteId, studentId] = binds;
        const idx = notes.findIndex(
          (n) =>
            n.id === Number(noteId) &&
            n.student_id === Number(studentId) &&
            n.created_by === 'student'
        );
        if (idx >= 0) {
          notes.splice(idx, 1);
          return { success: true, meta: { changes: 1 } };
        }
        return { success: true, meta: { changes: 0 } };
      }

      return { success: true, meta: {} };
    };

    const executeFirst = () => {
      if (normalized.includes('FROM students WHERE id = ?')) {
        return students.find((s) => s.id === Number(binds[0])) ?? null;
      }
      if (normalized.includes('FROM student_timetables WHERE student_id = ?')) {
        const tt = timetables.get(Number(binds[0]));
        return tt
          ? { student_id: Number(binds[0]), ...tt, updated_at: '2026-12-30 00:00:00' }
          : null;
      }
      if (normalized.includes('FROM teacher_notes WHERE id = ? AND student_id = ?')) {
        return (
          notes.find((n) => n.id === Number(binds[0]) && n.student_id === Number(binds[1])) ??
          null
        );
      }
      return null;
    };

    const executeAll = () => {
      if (normalized.includes('FROM daily_habits')) {
        return { results: [] };
      }
      if (normalized.includes('FROM teacher_notes WHERE student_id = ? AND id IN')) {
        const studentId = Number(binds[0]);
        const ids = new Set(binds.slice(1).map(Number));
        return {
          results: notes.filter((n) => n.student_id === studentId && ids.has(n.id)),
        };
      }
      if (normalized.includes('FROM teacher_notes WHERE student_id = ?')) {
        const studentId = Number(binds[0]);
        return {
          results: notes.filter((n) => n.student_id === studentId),
        };
      }
      return { results: [] };
    };

    return {
      bind: (...nextBinds: unknown[]) => makeStatement(sql, nextBinds),
      run: async () => executeRun(),
      first: async () => executeFirst(),
      all: async () => executeAll(),
      _execRun: executeRun,
    };
  }

  const db = {
    prepare: (sql: string) => makeStatement(sql),
    batch: async (stmts: Array<{ _execRun: () => unknown }>) =>
      stmts.map((stmt) => stmt._execRun()),
  } as unknown as D1Database;

  return { db, notes };
}

function createEnv(db: D1Database, gateway?: Fetcher): AppEnv['Bindings'] {
  return {
    DB: db,
    LLM_GATEWAY: gateway,
    PARENT_PIN: '1234',
    SESSION_SECRET: 'test-secret',
  };
}

describe('CR_002 Public Student Notes Routes', () => {
  beforeEach(() => {
    resetStudentAiRateLimitForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('lưu hàng loạt gắn cứng created_by = student và chặn quá 20 đầu việc', async () => {
    const { db, notes } = createMockDb();
    const env = createEnv(db);

    const okRes = await publicRoutes.request(
      '/students/2/notes/batch',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assigned_date: '2026-12-30',
          items: [
            { content: 'Làm bài tập Toán trang 12', subject: 'Toán', category: 'homework' },
            { content: 'Thứ 6 KT Mĩ thuật', subject: 'Mĩ thuật', category: 'exam', due_date: '2027-01-01' },
          ],
        }),
      },
      env
    );

    expect(okRes.status).toBe(201);
    const okJson = (await okRes.json()) as {
      ok: boolean;
      inserted_count: number;
      notes: MockNoteRow[];
    };
    expect(okJson.ok).toBe(true);
    expect(okJson.inserted_count).toBe(2);
    expect(okJson.notes).toHaveLength(2);
    expect(okJson.notes.every((n) => n.created_by === 'student' && n.student_id === 2)).toBe(true);
    expect(notes).toHaveLength(2);

    const tooManyItems = Array.from({ length: 21 }, (_, i) => ({
      content: `Việc số ${i + 1}`,
    }));
    const badRes = await publicRoutes.request(
      '/students/2/notes/batch',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: tooManyItems }),
      },
      env
    );

    expect(badRes.status).toBe(400);
  });

  it('cho phép học sinh sửa/xóa note student, trả 403 cho note parent và 404 cho note của học sinh khác', async () => {
    const { db, notes } = createMockDb([
      {
        id: 10,
        student_id: 2,
        assigned_date: '2026-12-30',
        due_date: null,
        subject: 'Toán',
        category: 'homework',
        content: 'Bài phụ huynh giao',
        is_done: 0,
        done_at: null,
        created_by: 'parent',
        created_at: '2026-12-30 00:00:00',
        updated_at: '2026-12-30 00:00:00',
      },
      {
        id: 11,
        student_id: 2,
        assigned_date: '2026-12-30',
        due_date: null,
        subject: 'Văn',
        category: 'homework',
        content: 'Con tự ghi chú',
        is_done: 0,
        done_at: null,
        created_by: 'student',
        created_at: '2026-12-30 00:00:00',
        updated_at: '2026-12-30 00:00:00',
      },
    ]);
    const env = createEnv(db);

    // Chặn sửa note của Phụ huynh -> 403
    const forbidEdit = await publicRoutes.request(
      '/students/2/notes/10',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: 'Cố sửa bài phụ huynh' }),
      },
      env
    );
    expect(forbidEdit.status).toBe(403);

    // Chặn xóa note của Phụ huynh -> 403
    const forbidDelete = await publicRoutes.request(
      '/students/2/notes/10',
      { method: 'DELETE' },
      env
    );
    expect(forbidDelete.status).toBe(403);

    // Sai student_id -> 404
    const wrongStudent = await publicRoutes.request(
      '/students/1/notes/11',
      { method: 'DELETE' },
      env
    );
    expect(wrongStudent.status).toBe(404);

    // Sửa note của chính học sinh -> 200
    const allowEdit = await publicRoutes.request(
      '/students/2/notes/11',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: 'Con đã cập nhật nội dung', category: 'bring' }),
      },
      env
    );
    expect(allowEdit.status).toBe(200);
    const editJson = (await allowEdit.json()) as { ok: boolean; note: MockNoteRow };
    expect(editJson.note.content).toBe('Con đã cập nhật nội dung');
    expect(editJson.note.category).toBe('bring');

    // Xóa note của chính học sinh -> 200
    const allowDelete = await publicRoutes.request(
      '/students/2/notes/11',
      { method: 'DELETE' },
      env
    );
    expect(allowDelete.status).toBe(200);
    expect(notes.map((n) => n.id)).toEqual([10]);
  });

  it('chặn tin nhắn > 2.000 ký tự (400) và áp dụng cooldown 10s + giới hạn 10 lần/15 phút (429) trên parse-ai', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-30T02:00:00Z'));

    const { db } = createMockDb();
    const fetchSpy = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          json: {
            items: [
              {
                content: 'Kiểm tra LSĐL',
                subject: 'LSĐL',
                category: 'exam',
                due_date: '2027-01-04',
              },
            ],
          },
        }),
        { status: 200 }
      )
    );
    const gateway = { fetch: fetchSpy } as unknown as Fetcher;
    const env = createEnv(db, gateway);

    // Quá 2.000 ký tự -> 400 và không gọi gateway
    const tooLongRes = await publicRoutes.request(
      '/students/2/notes/parse-ai',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
        body: JSON.stringify({ raw_message: 'a'.repeat(2001) }),
      },
      env
    );
    expect(tooLongRes.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Lần 1 thành công -> 200
    const firstRes = await publicRoutes.request(
      '/students/2/notes/parse-ai',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
        body: JSON.stringify({ assigned_date: '2026-12-30', raw_message: '- Thứ 2 KT LSĐL' }),
      },
      env
    );
    expect(firstRes.status).toBe(200);

    // Gọi ngay sau 3 giây -> dính cooldown 10s -> 429
    vi.advanceTimersByTime(3_000);
    const cooldownRes = await publicRoutes.request(
      '/students/2/notes/parse-ai',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
        body: JSON.stringify({ assigned_date: '2026-12-30', raw_message: '- Thứ 2 KT LSĐL' }),
      },
      env
    );
    expect(cooldownRes.status).toBe(429);

    // Gọi thêm 9 lần (cách nhau 11 giây) để đủ 10 lần trong 15 phút
    for (let i = 0; i < 9; i += 1) {
      vi.advanceTimersByTime(11_000);
      const res = await publicRoutes.request(
        '/students/2/notes/parse-ai',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
          body: JSON.stringify({ assigned_date: '2026-12-30', raw_message: '- Ôn bài Toán' }),
        },
        env
      );
      expect(res.status).toBe(200);
    }

    // Lần thứ 11 trong cửa sổ 15 phút -> 429
    vi.advanceTimersByTime(11_000);
    const windowLimitRes = await publicRoutes.request(
      '/students/2/notes/parse-ai',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
        body: JSON.stringify({ assigned_date: '2026-12-30', raw_message: '- Ôn bài Văn' }),
      },
      env
    );
    expect(windowLimitRes.status).toBe(429);
  });

  it('GET /students/:id/planner trả kèm created_by với fallback parent cho bản ghi cũ', async () => {
    const { db } = createMockDb([
      {
        id: 20,
        student_id: 2,
        assigned_date: '2026-12-30',
        due_date: null,
        subject: 'KHTN',
        category: 'homework',
        content: 'Bản ghi cũ trước CR_002',
        is_done: 0,
        done_at: null,
        created_by: null,
        created_at: '2026-12-29 00:00:00',
        updated_at: '2026-12-29 00:00:00',
      },
    ]);
    const env = createEnv(db);

    const res = await publicRoutes.request('/students/2/planner?week_start=2026-12-28', {}, env);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; notes: MockNoteRow[] };
    expect(json.notes).toHaveLength(1);
    expect(json.notes[0].created_by).toBe('parent');
  });
});
