import type {
  AdminAttemptSummary,
  AdminExamDetail,
  AdminExamListItem,
  AttemptAnswerResult,
  AttemptDetailResponse,
  AttemptStatus,
  DailyHabitRecord,
  ExamJson,
  NoteCategory,
  ParsedTeacherNoteItem,
  PublicStudent,
  StudentAttemptSummary,
  StudentExamSummary,
  StudentNoteMutationResponse,
  StudentNotesBatchRequest,
  StudentNotesBatchResponse,
  StudentNotesParseAiRequest,
  StudentNotesParseAiResponse,
  StudentNoteUpdateRequest,
  StudentPlannerResponse,
  StudentRecord,
  StudentTimetable,
  TakeExamMeta,
  TakeExamQuestion,
  TeacherNoteRecord,
  TimetableSchedule,
} from '../../shared/types';

export class ApiError extends Error {
  status: number;
  errors?: string[];

  constructor(message: string, status: number, errors?: string[]) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errors = errors;
  }
}

interface RawApiErrorBody {
  ok?: boolean;
  error?: string;
  errors?: string[];
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(init?.headers ?? {}),
      },
      ...init,
    });
  } catch {
    throw new ApiError(
      'Không thể kết nối tới máy chủ. Vui lòng kiểm tra lại mạng rồi thử lại.',
      0
    );
  }

  let data: unknown = null;
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const body = (data && typeof data === 'object' ? data : {}) as RawApiErrorBody;
    const fallbackMessage =
      response.status === 401
        ? 'Phiên đăng nhập Phụ huynh đã hết hạn. Vui lòng nhập lại mã PIN.'
        : response.status === 403
          ? 'Đầu việc này do Phụ huynh tạo nên con không thể sửa hoặc xóa.'
          : response.status === 404
            ? 'Không tìm thấy nội dung yêu cầu.'
            : response.status === 429
              ? 'Con thao tác hơi nhanh, đợi vài giây rồi thử lại hoặc dùng tách dòng thủ công nhé!'
              : response.status === 502 || response.status === 504
                ? 'AI đang tạm bận hoặc phản hồi chậm. Con có thể thử lại sau hoặc chuyển sang tách dòng thủ công.'
                : 'Hệ thống đang tạm bận, vui lòng thử lại sau ít phút.';

    throw new ApiError(body.error ?? fallbackMessage, response.status, body.errors);
  }

  return data as T;
}

// === Xác thực Phụ huynh ===

export async function getAuthMe(): Promise<{ ok: true; isParent: boolean }> {
  return requestJson<{ ok: true; isParent: boolean }>('/api/auth/me', {
    method: 'GET',
  });
}

export async function loginParent(pin: string): Promise<{ ok: true }> {
  return requestJson<{ ok: true }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ pin }),
  });
}

export async function logoutParent(): Promise<{ ok: true }> {
  return requestJson<{ ok: true }>('/api/auth/logout', {
    method: 'POST',
  });
}

// === API Công khai / Học sinh ===

export async function getPublicStudents(): Promise<{ ok: true; students: PublicStudent[] }> {
  return requestJson<{ ok: true; students: PublicStudent[] }>('/api/students', {
    method: 'GET',
  });
}

export async function getStudentExams(
  studentId: number,
  subject?: string
): Promise<{ ok: true; student: PublicStudent; exams: StudentExamSummary[] }> {
  const params = new URLSearchParams();
  if (subject) params.set('subject', subject);
  const qs = params.toString();
  return requestJson(`/api/students/${studentId}/exams${qs ? `?${qs}` : ''}`, {
    method: 'GET',
  });
}

export async function getStudentAttempts(
  studentId: number
): Promise<{ ok: true; student: PublicStudent; attempts: StudentAttemptSummary[] }> {
  return requestJson(`/api/students/${studentId}/attempts`, {
    method: 'GET',
  });
}

export async function getExamForTaking(
  examId: number
): Promise<{ ok: true; exam: TakeExamMeta; questions: TakeExamQuestion[] }> {
  return requestJson(`/api/exams/${examId}/take`, {
    method: 'GET',
  });
}

export async function submitAttempt(payload: {
  exam_id: number;
  student_id: number;
  duration_sec: number;
  answers: Record<string, unknown>;
  retry_question_ids?: number[];
}): Promise<{
  ok: true;
  attempt_id: number;
  status: AttemptStatus;
  score: number;
  earned_points: number;
  max_points: number;
  results: AttemptAnswerResult[];
}> {
  return requestJson('/api/attempts', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function getAttemptDetail(attemptId: number): Promise<AttemptDetailResponse> {
  return requestJson<AttemptDetailResponse>(`/api/attempts/${attemptId}`, {
    method: 'GET',
  });
}

export async function regradeAttemptPublic(attemptId: number): Promise<{
  ok: true;
  status: AttemptStatus;
  score: number;
  earned_points: number;
  max_points: number;
  regraded_count: number;
  results: AttemptAnswerResult[];
}> {
  return requestJson(`/api/attempts/${attemptId}/regrade-ai`, {
    method: 'POST',
  });
}

// === API Quản trị Phụ huynh ===

export async function getAdminStudents(): Promise<{ ok: true; students: StudentRecord[] }> {
  return requestJson('/api/admin/students', {
    method: 'GET',
  });
}

export async function createAdminStudent(payload: {
  name: string;
  grade: number;
}): Promise<{ ok: true; student: StudentRecord }> {
  return requestJson('/api/admin/students', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateAdminStudent(
  id: number,
  payload: { name: string; grade: number }
): Promise<{ ok: true; student: StudentRecord }> {
  return requestJson(`/api/admin/students/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function deleteAdminStudent(id: number): Promise<{ ok: true }> {
  return requestJson(`/api/admin/students/${id}`, {
    method: 'DELETE',
  });
}

export async function getAdminExams(filters?: {
  student_id?: number;
  subject?: string;
}): Promise<{ ok: true; exams: AdminExamListItem[] }> {
  const params = new URLSearchParams();
  if (filters?.student_id) params.set('student_id', String(filters.student_id));
  if (filters?.subject) params.set('subject', filters.subject);
  const qs = params.toString();
  return requestJson(`/api/admin/exams${qs ? `?${qs}` : ''}`, {
    method: 'GET',
  });
}

export async function getAdminExamDetail(
  id: number
): Promise<{ ok: true } & AdminExamDetail> {
  return requestJson(`/api/admin/exams/${id}`, {
    method: 'GET',
  });
}

export async function importAdminExam(payload: {
  student_id: number;
  exam_json: ExamJson | string;
}): Promise<{ ok: true; exam_id: number; question_count: number }> {
  return requestJson('/api/admin/exams/import', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateAdminExam(
  id: number,
  payload: { student_id: number; exam_json: ExamJson | string }
): Promise<{ ok: true; exam_id: number; question_count: number }> {
  return requestJson(`/api/admin/exams/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function deleteAdminExam(id: number): Promise<{ ok: true }> {
  return requestJson(`/api/admin/exams/${id}`, {
    method: 'DELETE',
  });
}

export async function getAdminAttempts(filters?: {
  student_id?: number;
  subject?: string;
  status?: AttemptStatus;
}): Promise<{ ok: true; attempts: AdminAttemptSummary[] }> {
  const params = new URLSearchParams();
  if (filters?.student_id) params.set('student_id', String(filters.student_id));
  if (filters?.subject) params.set('subject', filters.subject);
  if (filters?.status) params.set('status', filters.status);
  const qs = params.toString();
  return requestJson(`/api/admin/attempts${qs ? `?${qs}` : ''}`, {
    method: 'GET',
  });
}

export async function overrideAttemptScore(
  attemptId: number,
  payload: { question_id: number; parent_score: number | null; note?: string | null }
): Promise<{
  ok: true;
  new_total_score: number;
  earned_points: number;
  max_points: number;
  status: AttemptStatus;
  results: AttemptAnswerResult[];
}> {
  return requestJson(`/api/admin/attempts/${attemptId}/override`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

// ===========================================================
// CR_001: THỜI KHÓA BIỂU, VIỆC MỖI NGÀY & DẶN DÒ (HỌC SINH)
// ===========================================================

export async function getStudentPlanner(
  studentId: number,
  weekStart?: string
): Promise<StudentPlannerResponse> {
  const params = new URLSearchParams();
  if (weekStart) params.set('week_start', weekStart);
  const qs = params.toString();
  return requestJson<StudentPlannerResponse>(
    `/api/students/${studentId}/planner${qs ? `?${qs}` : ''}`,
    {
      method: 'GET',
    }
  );
}

export async function toggleStudentHabit(
  studentId: number,
  habitId: number,
  logDate?: string
): Promise<{
  ok: true;
  habit_id: number;
  log_date: string;
  completed: boolean;
  completed_at: string | null;
}> {
  return requestJson(`/api/students/${studentId}/habits/${habitId}/toggle`, {
    method: 'POST',
    body: JSON.stringify(logDate ? { log_date: logDate } : {}),
  });
}

export async function toggleStudentNote(
  studentId: number,
  noteId: number,
  isDone?: boolean
): Promise<{ ok: true; note: TeacherNoteRecord | null }> {
  return requestJson(`/api/students/${studentId}/notes/${noteId}/toggle`, {
    method: 'PATCH',
    body: JSON.stringify(isDone === undefined ? {} : { is_done: isDone }),
  });
}

export async function parseStudentNotesAi(
  studentId: number,
  payload: StudentNotesParseAiRequest
): Promise<StudentNotesParseAiResponse> {
  return requestJson<StudentNotesParseAiResponse>(
    `/api/students/${studentId}/notes/parse-ai`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function batchCreateStudentNotes(
  studentId: number,
  payload: StudentNotesBatchRequest
): Promise<StudentNotesBatchResponse> {
  return requestJson<StudentNotesBatchResponse>(
    `/api/students/${studentId}/notes/batch`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function updateStudentNote(
  studentId: number,
  noteId: number,
  payload: StudentNoteUpdateRequest
): Promise<StudentNoteMutationResponse> {
  return requestJson<StudentNoteMutationResponse>(
    `/api/students/${studentId}/notes/${noteId}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
}

export async function deleteStudentNote(
  studentId: number,
  noteId: number
): Promise<{ ok: true }> {
  return requestJson<{ ok: true }>(`/api/students/${studentId}/notes/${noteId}`, {
    method: 'DELETE',
  });
}

// ===========================================================
// CR_001: QUẢN LÝ THỜI KHÓA BIỂU, VIỆC MỖI NGÀY & DẶN DÒ (PHỤ HUYNH)
// ===========================================================

export async function getAdminStudentTimetable(
  studentId: number
): Promise<{ ok: true; student: PublicStudent; timetable: StudentTimetable }> {
  return requestJson(`/api/admin/students/${studentId}/timetable`, {
    method: 'GET',
  });
}

export async function saveAdminStudentTimetable(
  studentId: number,
  payload: {
    class_name: string;
    schedule: TimetableSchedule;
    subject_notes: string;
  }
): Promise<{ ok: true; timetable: StudentTimetable }> {
  return requestJson(`/api/admin/students/${studentId}/timetable`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function getAdminStudentHabits(
  studentId: number
): Promise<{ ok: true; habits: DailyHabitRecord[] }> {
  return requestJson(`/api/admin/students/${studentId}/habits`, {
    method: 'GET',
  });
}

export async function createAdminStudentHabit(
  studentId: number,
  payload: {
    title: string;
    order_index?: number;
    is_active?: boolean | number;
  }
): Promise<{ ok: true; habit: DailyHabitRecord }> {
  return requestJson(`/api/admin/students/${studentId}/habits`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateAdminStudentHabit(
  studentId: number,
  habitId: number,
  payload: {
    title: string;
    order_index?: number;
    is_active?: boolean | number;
  }
): Promise<{ ok: true; habit: DailyHabitRecord }> {
  return requestJson(`/api/admin/students/${studentId}/habits/${habitId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function deleteAdminStudentHabit(
  studentId: number,
  habitId: number
): Promise<{ ok: true }> {
  return requestJson(`/api/admin/students/${studentId}/habits/${habitId}`, {
    method: 'DELETE',
  });
}

export async function parseAdminNotesWithAi(payload: {
  student_id: number;
  assigned_date?: string;
  raw_message: string;
}): Promise<{
  ok: true;
  assigned_date: string;
  items: ParsedTeacherNoteItem[];
}> {
  return requestJson('/api/admin/notes/parse-ai', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function getAdminStudentNotes(
  studentId: number,
  isDone?: 0 | 1
): Promise<{ ok: true; notes: TeacherNoteRecord[] }> {
  const params = new URLSearchParams();
  if (isDone === 0 || isDone === 1) {
    params.set('is_done', String(isDone));
  }
  const qs = params.toString();
  return requestJson(`/api/admin/students/${studentId}/notes${qs ? `?${qs}` : ''}`, {
    method: 'GET',
  });
}

export interface BatchNoteItemInput {
  assigned_date?: string | null;
  due_date?: string | null;
  subject?: string | null;
  category?: NoteCategory;
  content: string;
}

export async function batchCreateAdminNotes(payload: {
  student_id: number;
  assigned_date?: string;
  items: BatchNoteItemInput[];
}): Promise<{ ok: true; inserted_count: number }> {
  return requestJson('/api/admin/notes/batch', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateAdminNote(
  noteId: number,
  payload: {
    assigned_date?: string;
    due_date?: string | null;
    subject?: string | null;
    category?: NoteCategory;
    content?: string;
    is_done?: boolean | number;
  }
): Promise<{ ok: true; note: TeacherNoteRecord | null }> {
  return requestJson(`/api/admin/notes/${noteId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function deleteAdminNote(noteId: number): Promise<{ ok: true }> {
  return requestJson(`/api/admin/notes/${noteId}`, {
    method: 'DELETE',
  });
}
