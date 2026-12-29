import { describe, expect, it } from 'vitest';
import {
  dbQuestionRowToJson,
  questionToPayloadJson,
  validateExamJsonInput,
  type DbQuestionRow,
} from '../src/worker/services/validator';

describe('validateExamJsonInput & payload helpers', () => {
  const validExamObject = {
    subject: '  Khoa học tự nhiên  ',
    title: '  Ôn tập giữa kỳ 1 - KHTN 6  ',
    time_limit: 15,
    questions: [
      {
        type: 'single',
        text: '  Đơn vị đo chiều dài trong hệ SI là gì?  ',
        options: [' Kilôgam ', ' Mét ', ' Lít ', ' Giây '],
        answer: 1,
        explain: '  Đơn vị cơ bản là mét (m).  ',
      },
      {
        type: 'multi',
        text: 'Những vật nào sau đây là vật sống?',
        options: ['Cây phượng', 'Hòn đá', 'Con mèo', 'Cái bàn'],
        answer: [2, 0],
        explain: 'Cây phượng và con mèo là vật sống.',
      },
      {
        type: 'tf',
        text: 'Xét các phát biểu về nước:',
        items: [
          { text: '  Nước sôi ở 100°C ở áp suất chuẩn. ', answer: true, explain: ' Đúng ở 1 atm. ' },
          { text: 'Nước đá nặng hơn nước lỏng cùng thể tích.', answer: false },
        ],
      },
      {
        type: 'essay',
        text: 'Điền số thích hợp: 2,5 m = ... cm.',
        exact: true,
        accepted: [' 250 ', 250.0, '250 cm'],
        explain: '1 m = 100 cm.',
      },
      {
        type: 'essay',
        text: 'Vì sao quần áo phơi nơi nắng gió nhanh khô hơn?',
        exact: false,
        sample_answer: '  Vì nhiệt độ cao và gió làm nước bay hơi nhanh hơn.  ',
        keywords: [' nhiệt độ ', '', ' gió ', 'bay hơi'],
      },
    ],
  };

  it('chấp nhận đề thi hợp lệ đủ 4 loại câu hỏi và chuẩn hóa dữ liệu + payload đúng', () => {
    const result = validateExamJsonInput(validExamObject);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.subject).toBe('Khoa học tự nhiên');
    expect(result.data.title).toBe('Ôn tập giữa kỳ 1 - KHTN 6');
    expect(result.data.time_limit).toBe(15);
    expect(result.data.questions).toHaveLength(5);

    const [qSingle, qMulti, qTf, qExact, qAi] = result.data.questions;

    // single
    expect(qSingle.type).toBe('single');
    if (qSingle.type === 'single') {
      expect(qSingle.options).toEqual(['Kilôgam', 'Mét', 'Lít', 'Giây']);
      expect(qSingle.answer).toBe(1);
    }
    expect(JSON.parse(questionToPayloadJson(qSingle))).toEqual({
      options: ['Kilôgam', 'Mét', 'Lít', 'Giây'],
      answer: 1,
    });

    // multi (tự sắp xếp chỉ số đáp án tăng dần)
    expect(qMulti.type).toBe('multi');
    if (qMulti.type === 'multi') {
      expect(qMulti.answer).toEqual([0, 2]);
    }
    expect(JSON.parse(questionToPayloadJson(qMulti))).toEqual({
      options: ['Cây phượng', 'Hòn đá', 'Con mèo', 'Cái bàn'],
      answer: [0, 2],
    });

    // tf
    expect(qTf.type).toBe('tf');
    expect(JSON.parse(questionToPayloadJson(qTf))).toEqual({
      items: [
        { text: 'Nước sôi ở 100°C ở áp suất chuẩn.', answer: true, explain: 'Đúng ở 1 atm.' },
        { text: 'Nước đá nặng hơn nước lỏng cùng thể tích.', answer: false },
      ],
    });

    // essay exact: true
    expect(qExact.type).toBe('essay');
    expect(JSON.parse(questionToPayloadJson(qExact))).toEqual({
      exact: true,
      accepted: ['250', '250', '250 cm'],
    });

    // essay exact: false (lọc từ khóa rỗng & trim)
    expect(qAi.type).toBe('essay');
    expect(JSON.parse(questionToPayloadJson(qAi))).toEqual({
      exact: false,
      sample_answer: 'Vì nhiệt độ cao và gió làm nước bay hơi nhanh hơn.',
      keywords: ['nhiệt độ', 'gió', 'bay hơi'],
    });

    // Tái tạo lại JSON từ DbQuestionRow khớp dữ liệu gốc
    const fakeRow: DbQuestionRow = {
      id: 10,
      exam_id: 1,
      order_index: 4,
      type: qAi.type,
      content: qAi.text,
      image_url: qAi.image ?? null,
      payload_json: questionToPayloadJson(qAi),
      explain: qAi.explain ?? null,
    };
    expect(dbQuestionRowToJson(fakeRow)).toEqual({
      type: 'essay',
      text: qAi.text,
      exact: false,
      sample_answer: 'Vì nhiệt độ cao và gió làm nước bay hơi nhanh hơn.',
      keywords: ['nhiệt độ', 'gió', 'bay hơi'],
    });
  });

  it('chấp nhận đầu vào là chuỗi JSON hợp lệ và gán time_limit mặc định là 0 khi bỏ trống', () => {
    const rawJson = JSON.stringify({
      subject: 'Toán',
      title: 'Đề luyện tập',
      questions: [
        {
          type: 'single',
          text: '1 + 1 = ?',
          options: ['1', '2'],
          answer: 1,
        },
      ],
    });

    const result = validateExamJsonInput(rawJson);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.time_limit).toBe(0);
    expect(result.data.questions).toHaveLength(1);
  });

  it('trả về lỗi rõ ràng khi thiếu subject, title hoặc mảng questions rỗng', () => {
    const result = validateExamJsonInput({
      subject: '   ',
      title: '',
      questions: [],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.errors.some((e) => e.includes('subject'))).toBe(true);
    expect(result.errors.some((e) => e.includes('title'))).toBe(true);
    expect(result.errors.some((e) => e.includes('ít nhất 1 câu hỏi'))).toBe(true);
  });

  it('trả về lỗi khi chuỗi JSON rỗng hoặc sai cú pháp', () => {
    const emptyRes = validateExamJsonInput('   ');
    expect(emptyRes.ok).toBe(false);

    const syntaxRes = validateExamJsonInput('{ "subject": "Toán", ');
    expect(syntaxRes.ok).toBe(false);
    if (!syntaxRes.ok) {
      expect(syntaxRes.errors[0]).toContain('JSON');
    }
  });

  it('báo lỗi cụ thể cho từng loại câu hỏi sai cấu trúc hoặc đáp án không hợp lệ', () => {
    const result = validateExamJsonInput({
      subject: 'Toán',
      title: 'Đề kiểm tra lỗi',
      time_limit: 10,
      questions: [
        {
          type: 'unknown_type',
          text: 'Câu sai loại',
        },
        {
          type: 'single',
          text: 'Câu single vượt phạm vi đáp án',
          options: ['A', 'B'],
          answer: 5,
        },
        {
          type: 'multi',
          text: 'Câu multi bị lặp đáp án',
          options: ['A', 'B', 'C'],
          answer: [1, 1],
        },
        {
          type: 'tf',
          text: 'Câu tf sai kiểu answer',
          items: [{ text: 'Phát biểu 1', answer: 'true' }],
        },
        {
          type: 'essay',
          text: 'Câu điền khuyết thiếu accepted',
          exact: true,
          accepted: [],
        },
        {
          type: 'essay',
          text: 'Câu tự luận thiếu sample_answer',
          exact: false,
          sample_answer: '   ',
        },
      ],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.errors.some((e) => e.includes('Câu số 1'))).toBe(true);
    expect(result.errors.some((e) => e.includes('Câu số 2') && e.includes('ngoài phạm vi'))).toBe(
      true
    );
    expect(result.errors.some((e) => e.includes('Câu số 3') && e.includes('lặp lại'))).toBe(true);
    expect(result.errors.some((e) => e.includes('Câu số 4, ý số 1'))).toBe(true);
    expect(result.errors.some((e) => e.includes('Câu số 5') && e.includes('accepted'))).toBe(true);
    expect(result.errors.some((e) => e.includes('Câu số 6') && e.includes('sample_answer'))).toBe(
      true
    );
  });
});
