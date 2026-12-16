import { useEffect, useRef } from 'react';
import type { StudentAnswerValue, TakeExamQuestion } from '../../shared/types';

interface QuestionCardProps {
  question: TakeExamQuestion;
  questionNumber: number;
  totalQuestions: number;
  grade: number;
  value: StudentAnswerValue | undefined;
  flagged: boolean;
  disabled?: boolean;
  onChange: (value: StudentAnswerValue, immediate: boolean) => void;
  onToggleFlag: () => void;
  onOpenImage: (url: string) => void;
  onInputFocusChange?: (focused: boolean) => void;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const TF_LETTERS = ['a', 'b', 'c', 'd', 'e', 'f'];

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export default function QuestionCard({
  question,
  questionNumber,
  totalQuestions,
  grade,
  value,
  flagged,
  disabled = false,
  onChange,
  onToggleFlag,
  onOpenImage,
  onInputFocusChange,
}: QuestionCardProps) {
  const isElementary = grade <= 5;
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const essayText = typeof value === 'string' ? value : '';

  // Tự động giãn chiều cao khung gõ tự luận theo lượng chữ
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const minHeight = isElementary ? 150 : 130;
    el.style.height = `${Math.max(minHeight, el.scrollHeight)}px`;
  }, [essayText, isElementary, question.id]);

  // Cỡ chữ & chiều cao nút thích ứng theo cấp học (Tiểu học vs THCS)
  const questionTextClass = isElementary
    ? 'text-[20px] sm:text-[22px] leading-[1.6] font-semibold text-[#0F172A]'
    : 'text-[17px] sm:text-[18px] leading-[1.6] font-semibold text-[#0F172A]';

  const optionTextClass = isElementary
    ? 'text-[18px] sm:text-[20px] leading-snug'
    : 'text-[16px] leading-snug';

  const buttonHeightClass = isElementary ? 'min-h-[56px]' : 'min-h-[48px]';

  const handleSingleSelect = (optionIndex: number) => {
    if (disabled) return;
    onChange(optionIndex, true);
  };

  const handleMultiToggle = (optionIndex: number) => {
    if (disabled) return;
    const current = Array.isArray(value)
      ? value.filter((v): v is number => typeof v === 'number')
      : [];
    const exists = current.includes(optionIndex);
    const next = exists
      ? current.filter((v) => v !== optionIndex)
      : [...current, optionIndex].sort((a, b) => a - b);
    onChange(next, true);
  };

  const handleTfSelect = (itemIndex: number, choice: boolean) => {
    if (disabled || question.type !== 'tf') return;
    const current: Array<boolean | null> = Array.from(
      { length: question.items.length },
      (_, idx) => {
        if (Array.isArray(value) && typeof value[idx] === 'boolean') {
          return value[idx] as boolean;
        }
        return null;
      }
    );
    current[itemIndex] = choice;
    onChange(current, true);
  };

  const handleInputFocus = (target: HTMLElement) => {
    onInputFocusChange?.(true);
    window.setTimeout(() => {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 220);
  };

  const handleInputBlur = () => {
    window.setTimeout(() => {
      onInputFocusChange?.(false);
    }, 120);
  };

  return (
    <article className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-xs sm:p-6">
      {/* Đầu thẻ câu hỏi */}
      <div className="flex items-center justify-between gap-3 border-b border-[#F1F5F9] pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-xl bg-[#EFF6FF] px-3 py-1 text-sm font-bold text-[#2563EB]">
            Câu {questionNumber} / {totalQuestions}
          </span>
          {question.type === 'multi' && (
            <span className="rounded-lg bg-[#FEF3C7] px-2.5 py-1 text-xs font-semibold text-[#B45309]">
              Chọn nhiều đáp án
            </span>
          )}
          {question.type === 'tf' && (
            <span className="rounded-lg bg-[#F1F5F9] px-2.5 py-1 text-xs font-semibold text-[#475569]">
              Đúng / Sai
            </span>
          )}
          {question.type === 'essay' && (
            <span className="rounded-lg bg-[#F1F5F9] px-2.5 py-1 text-xs font-semibold text-[#475569]">
              {question.exact ? 'Điền đáp án ngắn' : 'Tự luận'}
            </span>
          )}
        </div>

        {/* Nút gắn cờ xem lại trên Tablet ngang & PC */}
        <button
          type="button"
          onClick={onToggleFlag}
          disabled={disabled}
          className={`hidden h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition sm:inline-flex ${
            flagged
              ? 'border-[#D97706] bg-[#FEF3C7] text-[#B45309]'
              : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC]'
          }`}
        >
          <span aria-hidden="true">⚑</span>
          <span>{flagged ? 'Đã đánh dấu xem lại' : 'Đánh dấu xem lại'}</span>
        </button>
      </div>

      {/* Nội dung đề bài */}
      <div className="mt-4">
        <p className={`whitespace-pre-wrap ${questionTextClass}`}>
          {question.content}
        </p>

        {question.type === 'multi' && (
          <p className="mt-2 text-sm font-medium text-[#2563EB]">
            Con có thể chọn nhiều hơn một đáp án
          </p>
        )}
      </div>

      {/* Ảnh minh họa (nếu có) */}
      {question.image_url && (
        <div className="mt-4">
          <button
            type="button"
            onClick={() => onOpenImage(question.image_url!)}
            className="group block w-full overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 text-center transition hover:border-[#2563EB]/50"
          >
            <img
              src={question.image_url}
              alt={`Minh họa câu ${questionNumber}`}
              className="mx-auto max-h-64 rounded-lg object-contain transition group-hover:scale-[1.01]"
            />
            <span className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-[#475569] group-hover:text-[#2563EB]">
              🔍 Chạm vào hình để phóng to
            </span>
          </button>
        </div>
      )}

      {/* Vùng trả lời theo 4 dạng câu hỏi */}
      <div className="mt-5">
        {/* 1. Trắc nghiệm 1 đáp án */}
        {question.type === 'single' && (
          <div className="space-y-3" role="radiogroup" aria-label={`Đáp án câu ${questionNumber}`}>
            {question.options.map((opt, idx) => {
              const selected = typeof value === 'number' && value === idx;
              return (
                <button
                  key={idx}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={disabled}
                  onClick={() => handleSingleSelect(idx)}
                  className={`flex w-full items-center gap-3.5 rounded-2xl border-2 px-4 py-3 text-left transition active:scale-[0.99] disabled:opacity-60 ${buttonHeightClass} ${
                    selected
                      ? 'border-[#2563EB] bg-[#EFF6FF] text-[#0F172A] shadow-2xs'
                      : 'border-[#E2E8F0] bg-white text-[#1E293B] hover:border-[#93C5FD] hover:bg-[#F8FAFC]'
                  }`}
                >
                  <span
                    className={`flex shrink-0 items-center justify-center rounded-full text-sm font-bold transition ${
                      isElementary ? 'h-9 w-9 text-base' : 'h-8 w-8'
                    } ${
                      selected
                        ? 'bg-[#2563EB] text-white'
                        : 'border border-[#CBD5E1] bg-[#F8FAFC] text-[#475569]'
                    }`}
                  >
                    {OPTION_LETTERS[idx] ?? idx + 1}
                  </span>
                  <span className={`flex-1 whitespace-pre-wrap ${optionTextClass}`}>
                    {opt}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* 2. Trắc nghiệm nhiều đáp án */}
        {question.type === 'multi' && (
          <div className="space-y-3" role="group" aria-label={`Các lựa chọn câu ${questionNumber}`}>
            {question.options.map((opt, idx) => {
              const selected = Array.isArray(value) && value.includes(idx as never);
              return (
                <button
                  key={idx}
                  type="button"
                  role="checkbox"
                  aria-checked={selected}
                  disabled={disabled}
                  onClick={() => handleMultiToggle(idx)}
                  className={`flex w-full items-center gap-3.5 rounded-2xl border-2 px-4 py-3 text-left transition active:scale-[0.99] disabled:opacity-60 ${buttonHeightClass} ${
                    selected
                      ? 'border-[#2563EB] bg-[#EFF6FF] text-[#0F172A] shadow-2xs'
                      : 'border-[#E2E8F0] bg-white text-[#1E293B] hover:border-[#93C5FD] hover:bg-[#F8FAFC]'
                  }`}
                >
                  <span
                    className={`flex shrink-0 items-center justify-center rounded-lg border-2 font-bold transition ${
                      isElementary ? 'h-8 w-8 text-lg' : 'h-7 w-7 text-base'
                    } ${
                      selected
                        ? 'border-[#2563EB] bg-[#2563EB] text-white'
                        : 'border-[#94A3B8] bg-white text-transparent'
                    }`}
                  >
                    ✓
                  </span>
                  <span className={`flex-1 whitespace-pre-wrap ${optionTextClass}`}>
                    <span className="mr-1.5 font-bold text-[#475569]">
                      {OPTION_LETTERS[idx] ?? idx + 1}.
                    </span>
                    {opt}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* 3. Câu hỏi Đúng / Sai (1 ý hoặc chùm nhiều ý) */}
        {question.type === 'tf' && (
          <div className="space-y-3.5">
            {question.items.map((item, idx) => {
              const selectedVal =
                Array.isArray(value) && typeof value[idx] === 'boolean'
                  ? (value[idx] as boolean)
                  : null;
              const showPrefix = question.items.length > 1;

              return (
                <div
                  key={idx}
                  className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4"
                >
                  <p className={`whitespace-pre-wrap text-[#0F172A] ${optionTextClass}`}>
                    {showPrefix && (
                      <span className="mr-1.5 font-bold text-[#2563EB]">
                        {TF_LETTERS[idx] ?? `${idx + 1}`})
                      </span>
                    )}
                    {item.text}
                  </p>

                  <div className="mt-3 grid grid-cols-2 gap-2.5 sm:max-w-xs">
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => handleTfSelect(idx, true)}
                      aria-pressed={selectedVal === true}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border-2 font-bold transition active:scale-[0.98] disabled:opacity-60 ${buttonHeightClass} ${
                        isElementary ? 'text-lg' : 'text-base'
                      } ${
                        selectedVal === true
                          ? 'border-[#16A34A] bg-[#DCFCE7] text-[#15803D]'
                          : 'border-[#CBD5E1] bg-white text-[#334155] hover:border-[#86EFAC] hover:bg-[#F0FDF4]'
                      }`}
                    >
                      <span>Đúng</span>
                    </button>

                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => handleTfSelect(idx, false)}
                      aria-pressed={selectedVal === false}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border-2 font-bold transition active:scale-[0.98] disabled:opacity-60 ${buttonHeightClass} ${
                        isElementary ? 'text-lg' : 'text-base'
                      } ${
                        selectedVal === false
                          ? 'border-[#DC2626] bg-[#FEE2E2] text-[#B91C1C]'
                          : 'border-[#CBD5E1] bg-white text-[#334155] hover:border-[#FCA5A5] hover:bg-[#FEF2F2]'
                      }`}
                    >
                      <span>Sai</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 4. Điền khuyết & Tự luận */}
        {question.type === 'essay' && (
          <div>
            {question.exact ? (
              <div>
                <input
                  type="text"
                  value={essayText}
                  disabled={disabled}
                  onChange={(e) => onChange(e.target.value, false)}
                  onFocus={(e) => handleInputFocus(e.currentTarget)}
                  onBlur={handleInputBlur}
                  placeholder="Nhập đáp án của con..."
                  className={`w-full rounded-2xl border-2 border-[#CBD5E1] bg-[#F8FAFC] px-4 text-[#0F172A] placeholder:text-[#94A3B8] transition focus:border-[#2563EB] focus:bg-white focus:outline-none disabled:opacity-60 ${buttonHeightClass} ${
                    isElementary ? 'text-[20px] py-3' : 'text-[17px] py-2.5'
                  }`}
                />
                <p className="mt-2 text-xs text-[#64748B]">
                  Mẹo: Không phân biệt chữ hoa hay chữ thường, hệ thống tự bỏ khoảng trắng thừa.
                </p>
              </div>
            ) : (
              <div className="relative">
                <textarea
                  ref={textareaRef}
                  value={essayText}
                  disabled={disabled}
                  onChange={(e) => onChange(e.target.value, false)}
                  onFocus={(e) => handleInputFocus(e.currentTarget)}
                  onBlur={handleInputBlur}
                  placeholder="Con viết câu trả lời vào đây nhé..."
                  rows={4}
                  className={`w-full resize-none rounded-2xl border-2 border-[#CBD5E1] bg-[#F8FAFC] p-4 pb-8 text-[#0F172A] placeholder:text-[#94A3B8] transition focus:border-[#2563EB] focus:bg-white focus:outline-none disabled:opacity-60 ${
                    isElementary ? 'text-[19px] leading-relaxed' : 'text-[16px] leading-relaxed'
                  }`}
                />
                <div className="pointer-events-none absolute right-3.5 bottom-2.5 text-xs font-medium text-[#64748B]">
                  {countWords(essayText)} từ
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
