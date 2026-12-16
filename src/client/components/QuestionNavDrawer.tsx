import { useEffect } from 'react';
import type { StudentAnswerValue, TakeExamQuestion } from '../../shared/types';
import { isQuestionAnswered } from '../hooks/useExamDraft';

interface QuestionNavGridProps {
  questions: TakeExamQuestion[];
  currentIndex: number;
  answers: Record<string, StudentAnswerValue>;
  flaggedIds: number[];
  onSelect: (index: number) => void;
}

export function QuestionNavGrid({
  questions,
  currentIndex,
  answers,
  flaggedIds,
  onSelect,
}: QuestionNavGridProps) {
  const answeredCount = questions.reduce(
    (sum, q) => sum + (isQuestionAnswered(q, answers[String(q.id)]) ? 1 : 0),
    0
  );

  return (
    <div>
      <div className="mb-3 flex items-center justify-between text-xs font-semibold text-[#475569]">
        <span>Danh sách câu hỏi</span>
        <span className="text-[#2563EB]">
          Đã làm {answeredCount}/{questions.length}
        </span>
      </div>

      <div className="grid grid-cols-5 gap-2">
        {questions.map((question, index) => {
          const answered = isQuestionAnswered(question, answers[String(question.id)]);
          const flagged = flaggedIds.includes(question.id);
          const isCurrent = index === currentIndex;

          let styleClasses =
            'border border-[#CBD5E1] bg-white text-[#334155] hover:border-[#2563EB]/60';
          if (answered && flagged) {
            styleClasses =
              'border-2 border-[#D97706] bg-[#2563EB] text-white';
          } else if (answered) {
            styleClasses =
              'border border-[#2563EB] bg-[#2563EB] text-white';
          } else if (flagged) {
            styleClasses =
              'border-2 border-[#D97706] bg-[#FEF3C7] text-[#B45309]';
          }

          return (
            <button
              key={question.id}
              type="button"
              onClick={() => onSelect(index)}
              className={`relative flex h-11 items-center justify-center rounded-xl text-sm font-bold transition active:scale-95 ${styleClasses} ${
                isCurrent ? 'ring-2 ring-[#0F172A] ring-offset-2' : ''
              }`}
              aria-label={`Đi tới câu ${index + 1}`}
              aria-current={isCurrent ? 'step' : undefined}
            >
              {index + 1}
              {flagged && (
                <span
                  aria-hidden="true"
                  className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full border border-white bg-[#D97706]"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Chú thích trạng thái màu */}
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#475569]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded border border-[#CBD5E1] bg-white" />
          Chưa làm
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded bg-[#2563EB]" />
          Đã làm
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded border-2 border-[#D97706] bg-[#FEF3C7]" />
          Xem lại
        </span>
      </div>
    </div>
  );
}

interface QuestionNavDrawerProps extends QuestionNavGridProps {
  open: boolean;
  onClose: () => void;
  onSubmitClick: () => void;
  submitting: boolean;
}

export default function QuestionNavDrawer({
  open,
  onClose,
  questions,
  currentIndex,
  answers,
  flaggedIds,
  onSelect,
  onSubmitClick,
  submitting,
}: QuestionNavDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-[#0F172A]/50 backdrop-blur-[1px] lg:hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Chọn nhanh câu hỏi"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-t-3xl border-t border-[#E2E8F0] bg-white px-5 pt-3 pb-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-[#CBD5E1]" />

        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-bold text-[#0F172A]">Chuyển nhanh câu hỏi</h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#475569] hover:bg-[#F1F5F9]"
            aria-label="Đóng bảng câu hỏi"
          >
            ✕
          </button>
        </div>

        <div className="max-h-[55dvh] overflow-y-auto pr-1">
          <QuestionNavGrid
            questions={questions}
            currentIndex={currentIndex}
            answers={answers}
            flaggedIds={flaggedIds}
            onSelect={(index) => {
              onSelect(index);
              onClose();
            }}
          />
        </div>

        <button
          type="button"
          onClick={() => {
            onClose();
            onSubmitClick();
          }}
          disabled={submitting}
          className="mt-5 flex h-12 w-full items-center justify-center rounded-xl bg-[#2563EB] text-base font-bold text-white transition hover:bg-[#1D4ED8] disabled:opacity-50"
        >
          Nộp bài
        </button>
      </div>
    </div>
  );
}
