import { describe, expect, it, vi } from 'vitest';
import type { AttemptAnswerResult } from '../src/shared/types';
import type { DbQuestionRow } from '../src/worker/services/validator';
import {
  computeAttemptTotals,
  gradeAttemptQuestions,
  normalizeText,
} from '../src/worker/services/grader';

function makeQuestionRow(
  id: number,
  type: DbQuestionRow['type'],
  payload: unknown,
  content = `Nội dung câu ${id}`
): DbQuestionRow {
  return {
    id,
    exam_id: 1,
    order_index: id - 1,
    type,
    content,
    image_url: null,
    payload_json: JSON.stringify(payload),
    explain: null,
  };
}

describe('normalizeText', () => {
  it('chuẩn hóa khoảng trắng thừa, chữ hoa/thường và dấu phẩy thập phân', () => {
    expect(normalizeText('   Hà   Nội  ')).toBe('hà nội');
    expect(normalizeText('  100,5  ')).toBe('100.5');
    expect(normalizeText('  2,50   CM ')).toBe('2.50 cm');
  });
});

describe('gradeAttemptQuestions', () => {
  it('chấm dạng single: chọn đúng = 1, sai hoặc bỏ trống = 0', async () => {
    const questions = [
      makeQuestionRow(1, 'single', { options: ['A', 'B', 'C'], answer: 1 }),
      makeQuestionRow(2, 'single', { options: ['A', 'B', 'C'], answer: 2 }),
      makeQuestionRow(3, 'single', { options: ['A', 'B', 'C'], answer: 0 }),
    ];

    const graded = await gradeAttemptQuestions({
      questions,
      rawAnswers: {
        '1': 1, // đúng
        '2': 0, // sai
        // '3' bỏ trống
      },
      studentGrade: 6,
      subject: 'Toán',
      llmGateway: undefined,
    });

    expect(graded.results[0]).toMatchObject({ earned: 1, status: 'correct' });
    expect(graded.results[1]).toMatchObject({ earned: 0, status: 'incorrect' });
    expect(graded.results[2]).toMatchObject({
      student_answer: null,
      earned: 0,
      status: 'incorrect',
    });
    expect(graded.earned_points).toBe(1);
    expect(graded.max_points).toBe(3);
    expect(graded.score).toBe(3.3);
  });

  it('chấm dạng multi: đúng và đủ = 1; thiếu hoặc dư ý = 0', async () => {
    const questions = [
      makeQuestionRow(1, 'multi', { options: ['A', 'B', 'C', 'D'], answer: [0, 2] }),
      makeQuestionRow(2, 'multi', { options: ['A', 'B', 'C', 'D'], answer: [0, 2] }),
      makeQuestionRow(3, 'multi', { options: ['A', 'B', 'C', 'D'], answer: [0, 2] }),
    ];

    const graded = await gradeAttemptQuestions({
      questions,
      rawAnswers: {
        '1': [2, 0], // đúng và đủ (khác thứ tự vẫn hợp lệ)
        '2': [0], // thiếu ý
        '3': [0, 1, 2], // dư ý sai
      },
      studentGrade: 6,
      subject: 'KHTN',
      llmGateway: undefined,
    });

    expect(graded.results[0]).toMatchObject({ earned: 1, status: 'correct' });
    expect(graded.results[1]).toMatchObject({ earned: 0, status: 'incorrect' });
    expect(graded.results[2]).toMatchObject({ earned: 0, status: 'incorrect' });
  });

  it('chấm dạng tf: chia đều điểm theo số ý (4 ý đúng 3 ý = 0.75)', async () => {
    const tfPayload = {
      items: [
        { text: 'Ý a', answer: true },
        { text: 'Ý b', answer: false },
        { text: 'Ý c', answer: true },
        { text: 'Ý d', answer: false },
      ],
    };

    const questions = [
      makeQuestionRow(1, 'tf', tfPayload),
      makeQuestionRow(2, 'tf', tfPayload),
      makeQuestionRow(3, 'tf', tfPayload),
    ];

    const graded = await gradeAttemptQuestions({
      questions,
      rawAnswers: {
        '1': [true, false, true, true], // đúng 3/4 = 0.75
        '2': [true, false, true, false], // đúng 4/4 = 1.0
        '3': [false, true, false, true], // đúng 0/4 = 0
      },
      studentGrade: 6,
      subject: 'KHTN',
      llmGateway: undefined,
    });

    expect(graded.results[0]).toMatchObject({ earned: 0.75, status: 'partial' });
    expect(graded.results[1]).toMatchObject({ earned: 1, status: 'correct' });
    expect(graded.results[2]).toMatchObject({ earned: 0, status: 'incorrect' });
  });

  it('chấm dạng essay (exact: true): khớp chuẩn hóa khoảng trắng, hoa/thường và số thập phân', async () => {
    const questions = [
      makeQuestionRow(1, 'essay', { exact: true, accepted: ['100', '100,0'] }),
      makeQuestionRow(2, 'essay', { exact: true, accepted: ['Hà Nội'] }),
      makeQuestionRow(3, 'essay', { exact: true, accepted: ['12.5'] }),
      makeQuestionRow(4, 'essay', { exact: true, accepted: ['250'] }),
    ];

    const graded = await gradeAttemptQuestions({
      questions,
      rawAnswers: {
        '1': '  100.0  ',
        '2': '  hà   nội ',
        '3': '12,5',
        '4': '251',
      },
      studentGrade: 2,
      subject: 'Toán',
      llmGateway: undefined,
    });

    expect(graded.results[0]).toMatchObject({ earned: 1, status: 'correct' });
    expect(graded.results[1]).toMatchObject({ earned: 1, status: 'correct' });
    expect(graded.results[2]).toMatchObject({ earned: 1, status: 'correct' });
    expect(graded.results[3]).toMatchObject({ earned: 0, status: 'incorrect' });
  });

  it('chấm dạng essay (exact: false): học sinh bỏ trống = 0 điểm và không gọi LLM_GATEWAY', async () => {
    const fetchMock = vi.fn();
    const mockGateway = { fetch: fetchMock } as unknown as Parameters<
      typeof gradeAttemptQuestions
    >[0]['llmGateway'];

    const questions = [
      makeQuestionRow(1, 'essay', {
        exact: false,
        sample_answer: 'Nhiệt độ cao và gió làm nước bay hơi nhanh hơn.',
        keywords: ['nhiệt độ', 'gió', 'bay hơi'],
      }),
    ];

    const graded = await gradeAttemptQuestions({
      questions,
      rawAnswers: {
        '1': '    ',
      },
      studentGrade: 6,
      subject: 'KHTN',
      llmGateway: mockGateway,
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(graded.status).toBe('graded');
    expect(graded.results[0]).toMatchObject({
      student_answer: '',
      earned: 0,
      status: 'incorrect',
      ai_score: null,
      ai_feedback: null,
    });
    expect(graded.score).toBe(0);
  });
});

describe('computeAttemptTotals (parent_score override & thang điểm 10)', () => {
  it('ưu tiên parent_score thay cho earned và tính lại đúng điểm tổng thang 10', () => {
    const results: AttemptAnswerResult[] = [
      {
        question_id: 1,
        type: 'single',
        student_answer: 1,
        earned: 1,
        status: 'correct',
        ai_score: null,
        ai_feedback: null,
        parent_score: null,
      },
      {
        question_id: 2,
        type: 'tf',
        student_answer: [true, false, true, true],
        earned: 0.75,
        status: 'partial',
        ai_score: null,
        ai_feedback: null,
        parent_score: null,
      },
      {
        question_id: 3,
        type: 'essay',
        student_answer: 'Bài làm tự luận của con.',
        earned: 0,
        status: 'pending_ai',
        ai_score: null,
        ai_feedback: null,
        parent_score: 0.5, // Phụ huynh chấm 0.5 điểm -> ghi đè earned & không còn pending_ai
      },
    ];

    const totals = computeAttemptTotals(results);
    const expectedEarned = 1 + 0.75 + 0.5;
    const expectedScore = Math.round((expectedEarned / 3) * 100) / 10;

    expect(totals.status).toBe('graded');
    expect(totals.earned_points).toBe(2.25);
    expect(totals.max_points).toBe(3);
    expect(totals.score).toBe(expectedScore); // 7.5
  });

  it('làm tròn điểm thang 10 đúng công thức Math.round((earned / max) * 100) / 10', () => {
    const results: AttemptAnswerResult[] = [
      {
        question_id: 1,
        type: 'single',
        student_answer: 0,
        earned: 1,
        status: 'correct',
        ai_score: null,
        ai_feedback: null,
        parent_score: null,
      },
      {
        question_id: 2,
        type: 'single',
        student_answer: 0,
        earned: 1,
        status: 'correct',
        ai_score: null,
        ai_feedback: null,
        parent_score: null,
      },
      {
        question_id: 3,
        type: 'essay',
        student_answer: 'Câu trả lời',
        earned: 0.25,
        status: 'partial',
        ai_score: 0.25,
        ai_feedback: 'Thiếu ý chính.',
        parent_score: 0, // Phụ huynh sửa xuống 0
      },
    ];

    const totals = computeAttemptTotals(results);
    // 2 / 3 = 0.6666... -> 6.7
    expect(totals.earned_points).toBe(2);
    expect(totals.max_points).toBe(3);
    expect(totals.score).toBe(Math.round((2 / 3) * 100) / 10);
    expect(totals.score).toBe(6.7);
  });
});
