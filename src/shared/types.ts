export type QuestionType = 'single' | 'multi' | 'tf' | 'essay';

export type AttemptStatus = 'graded' | 'pending_ai';

export type QuestionResultStatus = 'correct' | 'partial' | 'incorrect' | 'pending_ai';

export interface StudentRecord {
  id: number;
  name: string;
  grade: number;
  created_at: string;
}

export interface PublicStudent {
  id: number;
  name: string;
  grade: number;
}

export interface SingleQuestionJson {
  type: 'single';
  text: string;
  image?: string | null;
  options: string[];
  answer: number;
  explain?: string | null;
}

export interface MultiQuestionJson {
  type: 'multi';
  text: string;
  image?: string | null;
  options: string[];
  answer: number[];
  explain?: string | null;
}

export interface TrueFalseItemJson {
  text: string;
  answer: boolean;
  explain?: string | null;
}

export interface TrueFalseQuestionJson {
  type: 'tf';
  text: string;
  image?: string | null;
  items: TrueFalseItemJson[];
  explain?: string | null;
}

export interface EssayExactQuestionJson {
  type: 'essay';
  text: string;
  image?: string | null;
  exact: true;
  accepted: string[];
  explain?: string | null;
}

export interface EssayAiQuestionJson {
  type: 'essay';
  text: string;
  image?: string | null;
  exact: false;
  sample_answer: string;
  keywords?: string[];
  explain?: string | null;
}

export type EssayQuestionJson = EssayExactQuestionJson | EssayAiQuestionJson;

export type ExamQuestionJson =
  | SingleQuestionJson
  | MultiQuestionJson
  | TrueFalseQuestionJson
  | EssayQuestionJson;

export interface ExamJson {
  subject: string;
  title: string;
  time_limit: number;
  questions: ExamQuestionJson[];
}

export type SinglePayload = {
  options: string[];
  answer: number;
};

export type MultiPayload = {
  options: string[];
  answer: number[];
};

export type TrueFalsePayload = {
  items: Array<{
    text: string;
    answer: boolean;
    explain?: string;
  }>;
};

export type EssayExactPayload = {
  exact: true;
  accepted: string[];
};

export type EssayAiPayload = {
  exact: false;
  sample_answer: string;
  keywords: string[];
};

export type QuestionPayload =
  | SinglePayload
  | MultiPayload
  | TrueFalsePayload
  | EssayExactPayload
  | EssayAiPayload;

export interface AdminExamListItem {
  id: number;
  student_id: number;
  student_name: string;
  student_grade: number;
  subject: string;
  title: string;
  time_limit: number;
  question_count: number;
  created_at: string;
  updated_at: string;
}

export interface AdminExamDetail {
  id: number;
  student_id: number;
  created_at: string;
  updated_at: string;
  exam_json: ExamJson;
}

export interface StudentExamSummary {
  id: number;
  subject: string;
  title: string;
  time_limit: number;
  question_count: number;
  last_score: number | null;
  attempt_count: number;
  created_at: string;
}

export interface StudentAttemptSummary {
  id: number;
  exam_id: number;
  exam_title: string;
  subject: string;
  score: number;
  earned_points: number;
  max_points: number;
  duration_sec: number;
  status: AttemptStatus;
  created_at: string;
}

export interface AdminAttemptSummary extends StudentAttemptSummary {
  student_id: number;
  student_name: string;
  student_grade: number;
}

// Anti-Peek DTO cho màn hình làm bài (TUYỆT ĐỐI KHÔNG chứa đáp án hay lời giải)
export interface TakeExamMeta {
  id: number;
  student_id: number;
  student_name: string;
  student_grade: number;
  subject: string;
  title: string;
  time_limit: number;
  question_count: number;
}

export type TakeExamQuestion =
  | {
      id: number;
      order_index: number;
      type: 'single';
      content: string;
      image_url: string | null;
      options: string[];
    }
  | {
      id: number;
      order_index: number;
      type: 'multi';
      content: string;
      image_url: string | null;
      options: string[];
    }
  | {
      id: number;
      order_index: number;
      type: 'tf';
      content: string;
      image_url: string | null;
      items: Array<{ text: string }>;
    }
  | {
      id: number;
      order_index: number;
      type: 'essay';
      content: string;
      image_url: string | null;
      exact: boolean;
    };

export type StudentAnswerValue =
  | number
  | number[]
  | Array<boolean | null>
  | string
  | null;

export interface AttemptAnswerResult {
  question_id: number;
  type: QuestionType;
  student_answer: StudentAnswerValue;
  earned: number;
  status: QuestionResultStatus;
  ai_score: number | null;
  ai_feedback: string | null;
  parent_score: number | null;
  parent_note?: string | null;
}

export interface AttemptDetailQuestion {
  question_id: number;
  order_index: number;
  type: QuestionType;
  content: string;
  image_url: string | null;
  explain: string | null;
  payload: QuestionPayload | null;
  result: AttemptAnswerResult;
}

export interface AttemptDetailResponse {
  ok: true;
  attempt: {
    id: number;
    exam_id: number;
    student_id: number;
    status: AttemptStatus;
    score: number;
    earned_points: number;
    max_points: number;
    duration_sec: number;
    created_at: string;
  };
  exam: {
    id: number;
    subject: string;
    title: string;
    time_limit: number;
    question_count: number;
  };
  student: PublicStudent;
  detail_questions: AttemptDetailQuestion[];
}

// =======================================
// CR_001: THỜI KHÓA BIỂU, VIỆC MỖI NGÀY & DẶN DÒ GVCN
// =======================================

export type NoteCategory = 'homework' | 'exam' | 'bring' | 'other';

export type TimetableDayKey = '2' | '3' | '4' | '5' | '6';

export type TimetableSchedule = Record<TimetableDayKey, string[]>;

export interface StudentTimetable {
  student_id: number;
  class_name: string;
  schedule: TimetableSchedule;
  subject_notes: string;
  updated_at: string | null;
}

export interface DailyHabitRecord {
  id: number;
  student_id: number;
  title: string;
  order_index: number;
  is_active: number;
  created_at: string;
}

export interface DailyHabitWithStatus extends DailyHabitRecord {
  completed_today: boolean;
  completed_at: string | null;
}

export type NoteCreator = 'parent' | 'student';

export interface TeacherNoteRecord {
  id: number;
  student_id: number;
  assigned_date: string;
  due_date: string | null;
  subject: string | null;
  category: NoteCategory;
  content: string;
  is_done: number;
  done_at: string | null;
  created_by: NoteCreator;
  created_at: string;
  updated_at: string;
}

export interface ParsedTeacherNoteItem {
  content: string;
  subject: string | null;
  category: NoteCategory;
  due_date: string | null;
}

export interface StudentNoteInputItem {
  assigned_date?: string | null;
  due_date?: string | null;
  subject?: string | null;
  category?: NoteCategory;
  content: string;
}

export interface StudentNotesParseAiRequest {
  assigned_date?: string | null;
  raw_message: string;
}

export interface StudentNotesParseAiResponse {
  ok: true;
  assigned_date: string;
  items: ParsedTeacherNoteItem[];
}

export interface StudentNotesBatchRequest {
  assigned_date?: string | null;
  items: StudentNoteInputItem[];
}

export interface StudentNotesBatchResponse {
  ok: true;
  inserted_count: number;
  notes: TeacherNoteRecord[];
}

export interface StudentNoteUpdateRequest {
  assigned_date?: string;
  due_date?: string | null;
  subject?: string | null;
  category?: NoteCategory;
  content?: string;
}

export interface StudentNoteMutationResponse {
  ok: true;
  note: TeacherNoteRecord | null;
}

export interface StudentPlannerResponse {
  ok: true;
  student: PublicStudent;
  today: string;
  week_start: string;
  week_end: string;
  timetable: StudentTimetable;
  habits: DailyHabitWithStatus[];
  notes: TeacherNoteRecord[];
  pending_count: number;
}
