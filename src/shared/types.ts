export type QuestionType = 'single' | 'multi' | 'tf' | 'essay';

export interface StudentRecord {
  id: number;
  name: string;
  grade: number;
  created_at: string;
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
