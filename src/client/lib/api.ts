import type {
  AdminAttemptSummary,
  AdminExamDetail,
  AdminExamListItem,
  AttemptAnswerResult,
  AttemptDetailResponse,
  AttemptStatus,
  ExamJson,
  PublicStudent,
  StudentAttemptSummary,
  StudentExamSummary,
  StudentRecord,
  TakeExamMeta,
  TakeExamQuestion,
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
        : response.status === 404
          ? 'Không tìm thấy nội dung yêu cầu.'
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
