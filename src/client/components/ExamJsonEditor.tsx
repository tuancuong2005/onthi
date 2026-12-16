import { useMemo, useState } from 'react';
import type { ExamJson, ExamQuestionJson, StudentRecord } from '../../shared/types';
import { ApiError, importAdminExam, updateAdminExam } from '../lib/api';
import {
  SAMPLE_EXAM_JSON_TEXT,
  validateExamJsonText,
} from '../lib/examValidator';
import { formatTimeLimitVi, getSubjectBadgeClasses } from '../lib/format';

interface ExamJsonEditorProps {
  students: StudentRecord[];
  initialStudentId: number;
  editingExamId: number | null;
  initialJsonText: string;
  onCancel: () => void;
  onSaved: (message: string) => void;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const TF_LETTERS = ['a', 'b', 'c', 'd', 'e', 'f'];

function getQuestionTypeLabel(q: ExamQuestionJson): string {
  switch (q.type) {
    case 'single':
      return 'Trắc nghiệm 1 đáp án';
    case 'multi':
      return 'Trắc nghiệm nhiều đáp án';
    case 'tf':
      return 'Đúng / Sai';
    case 'essay':
      return q.exact ? 'Điền khuyết' : 'Tự luận (AI chấm)';
  }
}

export function ExamPreviewContent({ exam }: { exam: ExamJson }) {
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getSubjectBadgeClasses(exam.subject)}`}
          >
            {exam.subject}
          </span>
          <span className="text-xs font-medium text-[#475569]">
            {exam.questions.length} câu hỏi • {formatTimeLimitVi(exam.time_limit)}
          </span>
        </div>
        <h3 className="mt-2 text-lg font-bold text-[#0F172A]">{exam.title}</h3>
      </div>

      <div className="space-y-3">
        {exam.questions.map((question, index) => (
          <div
            key={index}
            className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-2xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-bold text-[#2563EB]">
                Câu {index + 1}
              </span>
              <span className="rounded-md bg-[#F1F5F9] px-2 py-0.5 text-xs font-medium text-[#475569]">
                {getQuestionTypeLabel(question)}
              </span>
            </div>

            <p className="mt-2 whitespace-pre-wrap text-[15px] font-medium leading-relaxed text-[#0F172A]">
              {question.text}
            </p>

            {question.image && (
              <div className="mt-3 overflow-hidden rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2">
                <img
                  src={question.image}
                  alt={`Minh họa câu ${index + 1}`}
                  className="mx-auto max-h-48 rounded object-contain"
                />
              </div>
            )}

            {/* Dạng 1 đáp án & Nhiều đáp án */}
            {(question.type === 'single' || question.type === 'multi') && (
              <div className="mt-3 space-y-2">
                {question.options.map((opt, optIdx) => {
                  const isCorrect =
                    question.type === 'single'
                      ? question.answer === optIdx
                      : question.answer.includes(optIdx);
                  return (
                    <div
                      key={optIdx}
                      className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-sm ${
                        isCorrect
                          ? 'border-[#86EFAC] bg-[#DCFCE7] text-[#14532D] font-medium'
                          : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#334155]'
                      }`}
                    >
                      <span
                        className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center text-xs font-bold ${
                          question.type === 'single' ? 'rounded-full' : 'rounded'
                        } ${
                          isCorrect
                            ? 'bg-[#16A34A] text-white'
                            : 'bg-white border border-[#CBD5E1] text-[#475569]'
                        }`}
                      >
                        {OPTION_LETTERS[optIdx] ?? optIdx + 1}
                      </span>
                      <span className="flex-1">{opt}</span>
                      {isCorrect && (
                        <span className="shrink-0 text-xs font-semibold text-[#16A34A]">
                          ✓ Đúng
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Dạng Đúng / Sai */}
            {question.type === 'tf' && (
              <div className="mt-3 space-y-2">
                {question.items.map((item, itemIdx) => (
                  <div
                    key={itemIdx}
                    className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-sm"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-[#0F172A]">
                        {question.items.length > 1 && (
                          <span className="mr-1.5 font-semibold text-[#2563EB]">
                            {TF_LETTERS[itemIdx] ?? `${itemIdx + 1}`})
                          </span>
                        )}
                        {item.text}
                      </p>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          item.answer
                            ? 'bg-[#DCFCE7] text-[#16A34A]'
                            : 'bg-[#FEE2E2] text-[#DC2626]'
                        }`}
                      >
                        {item.answer ? 'Đúng' : 'Sai'}
                      </span>
                    </div>
                    {item.explain && (
                      <p className="mt-1.5 text-xs text-[#475569]">
                        Giải thích: {item.explain}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Dạng Điền khuyết & Tự luận */}
            {question.type === 'essay' && (
              <div className="mt-3 space-y-2 text-sm">
                {question.exact ? (
                  <div className="rounded-lg border border-[#86EFAC] bg-[#DCFCE7]/60 p-3">
                    <span className="font-semibold text-[#15803D]">
                      Đáp án chấp nhận:
                    </span>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {question.accepted.map((ans, aIdx) => (
                        <span
                          key={aIdx}
                          className="rounded-md border border-[#86EFAC] bg-white px-2 py-0.5 text-xs font-semibold text-[#15803D]"
                        >
                          {ans}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-3">
                    <p className="font-semibold text-[#1D4ED8]">Đáp án mẫu:</p>
                    <p className="mt-1 whitespace-pre-wrap text-[#1E3A8A]">
                      {question.sample_answer}
                    </p>
                    {question.keywords && question.keywords.length > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-medium text-[#1D4ED8]">
                          Ý trọng tâm:
                        </span>
                        {question.keywords.map((kw, kIdx) => (
                          <span
                            key={kIdx}
                            className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-[#1E40AF] border border-[#BFDBFE]"
                          >
                            {kw}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {question.explain && (
              <div className="mt-3 rounded-lg bg-[#EFF6FF]/70 px-3 py-2 text-xs text-[#1E40AF]">
                <span className="font-semibold">Giải thích: </span>
                {question.explain}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function ExamJsonEditor({
  students,
  initialStudentId,
  editingExamId,
  initialJsonText,
  onCancel,
  onSaved,
}: ExamJsonEditorProps) {
  const [studentId, setStudentId] = useState<number>(
    initialStudentId || students[0]?.id || 0
  );
  const [jsonText, setJsonText] = useState<string>(initialJsonText);
  const [mobileTab, setMobileTab] = useState<'editor' | 'preview'>('editor');
  const [saving, setSaving] = useState(false);
  const [serverErrors, setServerErrors] = useState<string[]>([]);
  const [clipboardNotice, setClipboardNotice] = useState('');

  const validation = useMemo(() => validateExamJsonText(jsonText), [jsonText]);

  const handlePasteClipboard = async () => {
    setClipboardNotice('');
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setClipboardNotice('Bộ nhớ tạm hiện đang trống.');
        return;
      }
      setJsonText(text);
      setServerErrors([]);
    } catch {
      setClipboardNotice(
        'Trình duyệt không cho đọc bộ nhớ tạm tự động. Bạn hãy chạm giữ vào ô nhập rồi chọn Dán nhé.'
      );
    }
  };

  const handleFormatJson = () => {
    if (!validation.ok) return;
    setJsonText(JSON.stringify(validation.data, null, 2));
  };

  const handleSave = async () => {
    if (!validation.ok || saving) return;
    if (!studentId) {
      setServerErrors(['Vui lòng chọn học sinh cho đề thi này.']);
      return;
    }

    setSaving(true);
    setServerErrors([]);
    try {
      if (editingExamId) {
        await updateAdminExam(editingExamId, {
          student_id: studentId,
          exam_json: validation.data,
        });
        onSaved(`Đã cập nhật đề "${validation.data.title}" (${validation.data.questions.length} câu).`);
      } else {
        await importAdminExam({
          student_id: studentId,
          exam_json: validation.data,
        });
        onSaved(`Đã lưu đề mới "${validation.data.title}" (${validation.data.questions.length} câu).`);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setServerErrors(err.errors && err.errors.length > 0 ? err.errors : [err.message]);
      } else {
        setServerErrors(['Không thể lưu đề thi lúc này. Vui lòng thử lại.']);
      }
    } finally {
      setSaving(false);
    }
  };

  const canSave = validation.ok && studentId > 0 && !saving;

  return (
    <div className="space-y-4">
      {/* Thanh tiêu đề trình soạn đề */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-bold text-[#0F172A]">
            {editingExamId ? 'Chỉnh sửa đề thi' : 'Thêm đề thi mới (Dán JSON)'}
          </h2>
          <p className="text-sm text-[#475569]">
            Dán nội dung đề thi chuẩn bên trái và kiểm tra xem trước ngay bên phải.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="h-11 rounded-xl border border-[#E2E8F0] bg-white px-4 text-sm font-medium text-[#475569] hover:bg-[#F8FAFC] disabled:opacity-50"
          >
            Quay lại danh sách
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={!canSave}
            className="h-11 rounded-xl bg-[#2563EB] px-5 text-sm font-semibold text-white transition hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:bg-[#93C5FD]"
          >
            {saving
              ? 'Đang lưu đề...'
              : editingExamId
                ? 'Lưu thay đổi'
                : 'Lưu đề thi'}
          </button>
        </div>
      </div>

      {/* Chọn hồ sơ học sinh */}
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
        <label
          htmlFor="exam-student-select"
          className="block text-sm font-semibold text-[#0F172A]"
        >
          Giao đề thi này cho con:
        </label>
        {students.length === 0 ? (
          <p className="mt-2 text-sm text-[#DC2626]">
            Chưa có hồ sơ học sinh nào. Hãy sang tab &quot;Hồ sơ các con&quot; để tạo trước nhé.
          </p>
        ) : (
          <select
            id="exam-student-select"
            value={studentId}
            onChange={(e) => setStudentId(Number(e.target.value))}
            className="mt-2 h-11 w-full max-w-sm rounded-xl border border-[#CBD5E1] bg-white px-3 text-base text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
          >
            {students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} — Lớp {s.grade}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Chuyển 2 tab con trên Điện thoại / Tablet */}
      <div className="flex rounded-xl border border-[#E2E8F0] bg-white p-1 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileTab('editor')}
          className={`flex-1 rounded-lg py-2.5 text-sm font-semibold transition ${
            mobileTab === 'editor'
              ? 'bg-[#2563EB] text-white'
              : 'text-[#475569] hover:text-[#0F172A]'
          }`}
        >
          Nhập nội dung
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('preview')}
          className={`flex-1 rounded-lg py-2.5 text-sm font-semibold transition ${
            mobileTab === 'preview'
              ? 'bg-[#2563EB] text-white'
              : 'text-[#475569] hover:text-[#0F172A]'
          }`}
        >
          Xem trước đề {validation.ok ? `(${validation.data.questions.length} câu)` : ''}
        </button>
      </div>

      {/* Bố cục 2 cột 50/50 trên PC */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Cột trái: Khung dán JSON */}
        <div
          className={`flex flex-col rounded-2xl border border-[#E2E8F0] bg-white p-4 ${
            mobileTab === 'preview' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold text-[#0F172A]">
              Nội dung đề thi (JSON)
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handlePasteClipboard()}
                className="rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
              >
                Dán từ bộ nhớ tạm
              </button>
              <button
                type="button"
                onClick={() => {
                  setJsonText(SAMPLE_EXAM_JSON_TEXT);
                  setServerErrors([]);
                  setClipboardNotice('');
                }}
                className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE]"
              >
                Tải mẫu JSON ví dụ
              </button>
              <button
                type="button"
                onClick={handleFormatJson}
                disabled={!validation.ok}
                className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#475569] hover:bg-[#F8FAFC] disabled:opacity-40"
              >
                Căn chỉnh đẹp
              </button>
              {jsonText.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setJsonText('');
                    setServerErrors([]);
                    setClipboardNotice('');
                  }}
                  className="rounded-lg border border-[#FCA5A5] bg-white px-2.5 py-1.5 text-xs font-medium text-[#DC2626] hover:bg-[#FEE2E2]"
                >
                  Xóa trống
                </button>
              )}
            </div>
          </div>

          {clipboardNotice && (
            <p className="mt-2 rounded-lg bg-[#FEF3C7] px-3 py-2 text-xs text-[#92400E]">
              {clipboardNotice}
            </p>
          )}

          <textarea
            value={jsonText}
            onChange={(e) => {
              setJsonText(e.target.value);
              setServerErrors([]);
            }}
            spellCheck={false}
            placeholder='Dán nội dung đề thi chuẩn JSON vào đây (hoặc bấm "Tải mẫu JSON ví dụ" để xem cấu trúc)...'
            className="mt-3 min-h-[380px] w-full flex-1 resize-y rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-3 font-mono text-xs leading-relaxed text-[#0F172A] focus:border-[#2563EB] focus:bg-white focus:outline-none lg:min-h-[520px]"
          />

          {/* Hiển thị lỗi kiểm tra ngay dưới khung nhập */}
          {!validation.ok && (
            <div className="mt-3 rounded-xl border border-[#FCA5A5] bg-[#FEE2E2] p-3.5 text-sm text-[#B91C1C]">
              <p className="font-semibold">
                Cần chỉnh lại trước khi lưu ({validation.errors.length} lỗi):
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs leading-relaxed">
                {validation.errors.slice(0, 8).map((err, idx) => (
                  <li key={idx}>{err}</li>
                ))}
                {validation.errors.length > 8 && (
                  <li>...và {validation.errors.length - 8} lỗi khác.</li>
                )}
              </ul>
            </div>
          )}

          {validation.ok && serverErrors.length === 0 && (
            <div className="mt-3 rounded-xl border border-[#86EFAC] bg-[#DCFCE7] px-3.5 py-2.5 text-sm font-medium text-[#15803D]">
              ✓ Cấu trúc đề thi hợp lệ — gồm {validation.data.questions.length} câu hỏi. Sẵn sàng lưu!
            </div>
          )}

          {serverErrors.length > 0 && (
            <div className="mt-3 rounded-xl border border-[#FCA5A5] bg-[#FEE2E2] p-3.5 text-sm text-[#B91C1C]">
              <p className="font-semibold">Không thể lưu đề thi:</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-xs">
                {serverErrors.map((err, idx) => (
                  <li key={idx}>{err}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Cột phải: Khung Xem trước đề trực tiếp */}
        <div
          className={`flex flex-col rounded-2xl border border-[#E2E8F0] bg-white p-4 ${
            mobileTab === 'editor' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#E2E8F0]">
            <span className="text-sm font-bold text-[#0F172A]">
              Xem trước đề thi
            </span>
            {validation.ok && (
              <span className="rounded-full bg-[#DCFCE7] px-2.5 py-0.5 text-xs font-semibold text-[#16A34A]">
                Hợp lệ • {validation.data.questions.length} câu
              </span>
            )}
          </div>

          <div className="mt-3 max-h-[640px] flex-1 overflow-y-auto pr-1">
            {validation.ok ? (
              <ExamPreviewContent exam={validation.data} />
            ) : (
              <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-6 text-center">
                <div className="text-3xl">👀</div>
                <p className="mt-2 text-sm font-semibold text-[#0F172A]">
                  Chưa có bản xem trước
                </p>
                <p className="mt-1 max-w-xs text-xs text-[#475569]">
                  Khi nội dung JSON bên trái hợp lệ, từng câu hỏi kèm đáp án và lời giải sẽ hiện ngay tại đây để bạn kiểm tra.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
