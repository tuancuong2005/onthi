import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TakeExamMeta, TakeExamQuestion } from '../../shared/types';
import { ApiError, getExamForTaking, submitAttempt } from '../lib/api';
import { useRouter } from '../lib/router';
import {
  formatClockMMSS,
  hasRawAnswerProgress,
  isQuestionAnswered,
  useExamDraft,
} from '../hooks/useExamDraft';
import QuestionCard from '../components/QuestionCard';
import ImageZoomModal from '../components/ImageZoomModal';
import QuestionNavDrawer, { QuestionNavGrid } from '../components/QuestionNavDrawer';

interface ExamRunnerPageProps {
  examId: number;
}

function parseRetryIds(search: string): number[] | undefined {
  const params = new URLSearchParams(search);
  const raw = params.get('retry');
  if (!raw) return undefined;

  const ids = raw
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);

  return ids.length > 0 ? Array.from(new Set(ids)) : undefined;
}

export default function ExamRunnerPage({ examId }: ExamRunnerPageProps) {
  const { location, navigate } = useRouter();
  const retryIds = useMemo(() => parseRetryIds(location.search), [location.search]);
  const isRetryMode = Boolean(retryIds && retryIds.length > 0);

  const [exam, setExam] = useState<TakeExamMeta | null>(null);
  const [questions, setQuestions] = useState<TakeExamQuestion[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string>('');

  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [zoomImageUrl, setZoomImageUrl] = useState<string | null>(null);
  const [inputFocused, setInputFocused] = useState<boolean>(false);

  // Hộp thoại & trạng thái nộp bài
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState<boolean>(false);
  const [confirmExitOpen, setConfirmExitOpen] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [autoSubmittingMessage, setAutoSubmittingMessage] = useState<string>('');
  const [submitError, setSubmitError] = useState<string>('');

  const submittingRef = useRef<boolean>(false);

  const loadExam = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await getExamForTaking(examId);
      let finalQuestions = res.questions;

      if (retryIds && retryIds.length > 0) {
        const retrySet = new Set(retryIds);
        const filtered = res.questions.filter((q) => retrySet.has(q.id));
        if (filtered.length > 0) {
          finalQuestions = filtered;
        }
      }

      setExam(res.exam);
      setQuestions(finalQuestions);
      setCurrentIndex(0);
    } catch (err) {
      setLoadError(
        err instanceof ApiError
          ? err.message
          : 'Không thể tải đề thi lúc này. Vui lòng thử lại.'
      );
    } finally {
      setLoading(false);
    }
  }, [examId, retryIds]);

  useEffect(() => {
    void loadExam();
  }, [loadExam]);

  const effectiveTimeLimit = isRetryMode ? 0 : exam?.time_limit ?? 0;

  const submitHandlerRef = useRef<() => Promise<void>>(async () => {});

  const draft = useExamDraft({
    studentId: exam?.student_id ?? null,
    examId: exam?.id ?? null,
    timeLimitMinutes: effectiveTimeLimit,
    retryQuestionIds: isRetryMode ? questions.map((q) => q.id) : undefined,
    enabled: Boolean(exam && questions.length > 0),
    locked: submitting || Boolean(autoSubmittingMessage),
    onTimeUp: () => {
      setAutoSubmittingMessage(
        'Đã hết thời gian làm bài, hệ thống đang tự động nộp bài...'
      );
      setConfirmSubmitOpen(false);
      setDrawerOpen(false);
      void submitHandlerRef.current();
    },
  });

  const handleFinalSubmit = useCallback(async () => {
    if (!exam || submittingRef.current) return;

    if (!navigator.onLine) {
      setAutoSubmittingMessage('');
      setConfirmSubmitOpen(false);
      setSubmitError(
        'Chưa gửi được bài do mất mạng. Con kiểm tra Wi-Fi rồi bấm Nộp bài lại nhé!'
      );
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setConfirmSubmitOpen(false);
    setSubmitError('');
    draft.flushDraftNow();

    try {
      const payloadAnswers: Record<string, unknown> = {};
      for (const q of questions) {
        const val = draft.answers[String(q.id)];
        if (val !== undefined) {
          payloadAnswers[String(q.id)] = val;
        }
      }

      const res = await submitAttempt({
        exam_id: exam.id,
        student_id: exam.student_id,
        duration_sec: draft.elapsedSec,
        answers: payloadAnswers,
        ...(isRetryMode ? { retry_question_ids: questions.map((q) => q.id) } : {}),
      });

      draft.removeDraft();
      navigate(`/ket-qua/${res.attempt_id}`, { replace: true });
    } catch (err) {
      submittingRef.current = false;
      setSubmitting(false);
      setAutoSubmittingMessage('');

      if (err instanceof ApiError && err.status === 0) {
        setSubmitError(
          'Chưa gửi được bài do mất mạng. Con kiểm tra Wi-Fi rồi bấm Nộp bài lại nhé!'
        );
      } else if (err instanceof ApiError) {
        setSubmitError(err.message);
      } else {
        setSubmitError('Chưa gửi được bài làm lúc này. Con thử bấm Nộp bài lại nhé!');
      }
    }
  }, [draft, exam, isRetryMode, navigate, questions]);

  submitHandlerRef.current = handleFinalSubmit;

  // Thống kê câu đã làm / bỏ trống
  const { answeredCount, unansweredNumbers, hasAnyAnswer } = useMemo(() => {
    let answered = 0;
    const missing: number[] = [];
    let anyProgress = false;

    questions.forEach((q, idx) => {
      const val = draft.answers[String(q.id)];
      if (hasRawAnswerProgress(val)) {
        anyProgress = true;
      }
      if (isQuestionAnswered(q, val)) {
        answered += 1;
      } else {
        missing.push(idx + 1);
      }
    });

    return {
      answeredCount: answered,
      unansweredNumbers: missing,
      hasAnyAnswer: anyProgress,
    };
  }, [draft.answers, questions]);

  // Phím mũi tên Trái / Phải chuyển câu trên PC (tự tắt khi đang gõ chữ hoặc mở modal)
  useEffect(() => {
    if (questions.length === 0) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        submitting ||
        confirmSubmitOpen ||
        confirmExitOpen ||
        drawerOpen ||
        zoomImageUrl
      ) {
        return;
      }

      const activeTag = document.activeElement?.tagName.toLowerCase();
      if (activeTag === 'input' || activeTag === 'textarea' || activeTag === 'select') {
        return;
      }

      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setCurrentIndex((prev) => Math.max(0, prev - 1));
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setCurrentIndex((prev) => Math.min(questions.length - 1, prev + 1));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    confirmExitOpen,
    confirmSubmitOpen,
    drawerOpen,
    questions.length,
    submitting,
    zoomImageUrl,
  ]);

  const handleExitClick = () => {
    if (submitting) return;
    if (hasAnyAnswer) {
      setConfirmExitOpen(true);
    } else if (exam) {
      navigate(`/hoc-sinh/${exam.student_id}`);
    } else {
      navigate('/');
    }
  };

  const confirmExit = () => {
    draft.flushDraftNow();
    setConfirmExitOpen(false);
    if (exam) {
      navigate(`/hoc-sinh/${exam.student_id}`);
    } else {
      navigate('/');
    }
  };

  const goToQuestion = (index: number) => {
    setCurrentIndex(index);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#F8FAFC] px-4">
        <div className="w-full max-w-sm rounded-2xl border border-[#E2E8F0] bg-white p-6 text-center shadow-sm">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-[#DBEAFE] border-t-[#2563EB]" />
          <p className="mt-4 text-base font-semibold text-[#0F172A]">
            Đang mở đề bài cho con...
          </p>
        </div>
      </div>
    );
  }

  if (loadError || !exam || questions.length === 0) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#F8FAFC] px-4">
        <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 text-center shadow-sm">
          <div className="text-4xl">😕</div>
          <h1 className="mt-3 text-lg font-bold text-[#0F172A]">
            Chưa mở được đề bài
          </h1>
          <p className="mt-1.5 text-sm text-[#475569]">
            {loadError || 'Đề thi này hiện chưa có câu hỏi nào.'}
          </p>
          <div className="mt-5 flex justify-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadExam()}
              className="h-11 rounded-xl bg-[#2563EB] px-4 text-sm font-semibold text-white"
            >
              Thử lại
            </button>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="h-11 rounded-xl border border-[#E2E8F0] bg-white px-4 text-sm font-medium text-[#475569]"
            >
              Về trang chủ
            </button>
          </div>
        </div>
      </div>
    );
  }

  const currentQuestion = questions[currentIndex];
  const isFirst = currentIndex === 0;
  const isLast = currentIndex === questions.length - 1;
  const isFlagged = draft.flaggedIds.includes(currentQuestion.id);
  const progressPercent = Math.round((answeredCount / questions.length) * 100);
  const isElementary = exam.student_grade <= 5;

  return (
    <div className="min-h-dvh bg-[#F8FAFC] pb-24 lg:pb-10">
      {/* Thanh trên cùng cố định (Sticky Top) */}
      <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-[54px] max-w-5xl items-center justify-between gap-2 px-3 sm:px-6">
          {/* Nút Thoát */}
          <button
            type="button"
            onClick={handleExitClick}
            disabled={submitting}
            className="flex h-10 shrink-0 items-center gap-1 rounded-xl px-2.5 text-sm font-semibold text-[#475569] transition hover:bg-[#F1F5F9] hover:text-[#0F172A] disabled:opacity-50"
          >
            <span aria-hidden="true">←</span>
            <span>Thoát</span>
          </button>

          {/* Giữa: Nút mở bảng số câu trên Mobile/Tablet dọc; Tên đề trên PC */}
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            disabled={submitting}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-sm font-bold text-[#0F172A] active:scale-95 lg:hidden"
          >
            <span>
              Câu {currentIndex + 1} / {questions.length}
            </span>
            <span className="text-xs text-[#2563EB]">▾</span>
          </button>

          <div className="hidden min-w-0 flex-1 items-center justify-center gap-2 lg:flex">
            {isRetryMode && (
              <span className="shrink-0 rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-xs font-bold text-[#B45309]">
                Ôn lại các câu sai
              </span>
            )}
            <h1 className="truncate text-base font-bold text-[#0F172A]">
              {exam.title}
            </h1>
          </div>

          {/* Phải: Đồng hồ đếm ngược (nếu có) hoặc tên con */}
          <div className="flex shrink-0 items-center gap-2">
            {draft.remainingSec !== null ? (
              <div
                className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-sm font-extrabold tabular-nums ${
                  draft.shakeTimer ? 'animate-timer-shake' : ''
                } ${
                  draft.isTimerDanger
                    ? 'border-[#FCA5A5] bg-[#FEE2E2] text-[#DC2626]'
                    : 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]'
                }`}
              >
                <span aria-hidden="true">⏱</span>
                <span>{formatClockMMSS(draft.remainingSec)}</span>
              </div>
            ) : (
              <span className="rounded-xl bg-[#F1F5F9] px-2.5 py-1 text-xs font-semibold text-[#475569]">
                {exam.student_name}
              </span>
            )}
          </div>
        </div>

        {/* Thanh tiến trình mảnh */}
        <div className="h-1 w-full bg-[#E2E8F0]">
          <div
            className="h-full bg-[#2563EB] transition-all duration-300"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        {/* Thanh cảnh báo mất mạng */}
        {!draft.isOnline && (
          <div className="border-t border-[#FCD34D] bg-[#FEF3C7] px-4 py-2 text-center text-xs font-semibold text-[#92400E]">
            ⚠ Đang mất kết nối mạng — bài làm vẫn được lưu an toàn trên máy
          </div>
        )}
      </header>

      {/* Thông báo khôi phục bài làm dở */}
      {draft.restoredMessage && (
        <div className="mx-auto mt-3 max-w-5xl px-3 sm:px-6">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[#86EFAC] bg-[#DCFCE7] px-4 py-2.5 text-sm font-medium text-[#15803D]">
            <span>✓ {draft.restoredMessage}</span>
            <button
              type="button"
              onClick={draft.dismissRestoredMessage}
              className="text-xs font-bold underline"
            >
              Đóng
            </button>
          </div>
        </div>
      )}

      {/* Báo lỗi nộp bài (VD: mất mạng khi bấm Nộp) */}
      {submitError && (
        <div className="mx-auto mt-3 max-w-5xl px-3 sm:px-6">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-[#FCA5A5] bg-[#FEE2E2] px-4 py-3 text-sm font-medium text-[#DC2626]">
            <span>{submitError}</span>
            <button
              type="button"
              onClick={() => setSubmitError('')}
              className="shrink-0 text-xs font-bold underline"
            >
              Đóng
            </button>
          </div>
        </div>
      )}

      {/* Nội dung chính: 1 cột trên Điện thoại/Tablet dọc, 2 cột 70/30 trên Tablet ngang & PC */}
      <main className="mx-auto max-w-5xl px-3 pt-4 sm:px-6 sm:pt-6">
        {/* Nhãn đề bài gọn trên Mobile */}
        <div className="mb-3 flex flex-wrap items-center gap-2 lg:hidden">
          {isRetryMode && (
            <span className="rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-xs font-bold text-[#B45309]">
              Ôn lại các câu sai
            </span>
          )}
          <span className="text-xs font-semibold text-[#475569]">
            {exam.subject} • {exam.title}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(260px,3fr)] lg:items-start">
          {/* Cột trái (70%): Thẻ câu hỏi + điều hướng trên PC */}
          <div className="mx-auto w-full max-w-2xl lg:max-w-none">
            <QuestionCard
              question={currentQuestion}
              questionNumber={currentIndex + 1}
              totalQuestions={questions.length}
              grade={exam.student_grade}
              value={draft.answers[String(currentQuestion.id)]}
              flagged={isFlagged}
              disabled={submitting || Boolean(autoSubmittingMessage)}
              onChange={(val, immediate) =>
                draft.setAnswer(currentQuestion.id, val, immediate)
              }
              onToggleFlag={() => draft.toggleFlag(currentQuestion.id)}
              onOpenImage={(url) => setZoomImageUrl(url)}
              onInputFocusChange={setInputFocused}
            />

            {/* Nút Câu trước / Câu tiếp dành cho PC & Tablet ngang */}
            <div className="mt-4 hidden items-center justify-between gap-3 lg:flex">
              <button
                type="button"
                disabled={isFirst || submitting}
                onClick={() => goToQuestion(currentIndex - 1)}
                className="flex h-12 items-center gap-2 rounded-xl border border-[#CBD5E1] bg-white px-5 text-sm font-bold text-[#334155] transition hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span>← Câu trước</span>
              </button>

              <span className="text-xs text-[#64748B]">
                Dùng phím ← hoặc → để chuyển câu nhanh
              </span>

              {!isLast ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => goToQuestion(currentIndex + 1)}
                  className="flex h-12 items-center gap-2 rounded-xl bg-[#2563EB] px-6 text-sm font-bold text-white transition hover:bg-[#1D4ED8] disabled:opacity-50"
                >
                  <span>Câu tiếp theo →</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setConfirmSubmitOpen(true)}
                  className="flex h-12 items-center gap-2 rounded-xl bg-[#16A34A] px-6 text-sm font-bold text-white transition hover:bg-[#15803D] disabled:opacity-50"
                >
                  <span>Nộp bài</span>
                </button>
              )}
            </div>
          </div>

          {/* Cột phải (30%, cố định khi cuộn trên PC / Tablet ngang) */}
          <aside className="sticky top-[74px] hidden rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs lg:block">
            {draft.remainingSec !== null && (
              <div
                className={`mb-4 rounded-xl border p-3 text-center ${
                  draft.isTimerDanger
                    ? 'border-[#FCA5A5] bg-[#FEE2E2] text-[#DC2626]'
                    : 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]'
                }`}
              >
                <div className="text-xs font-semibold">Thời gian còn lại</div>
                <div className="mt-0.5 text-2xl font-extrabold tabular-nums">
                  {formatClockMMSS(draft.remainingSec)}
                </div>
              </div>
            )}

            <QuestionNavGrid
              questions={questions}
              currentIndex={currentIndex}
              answers={draft.answers}
              flaggedIds={draft.flaggedIds}
              onSelect={goToQuestion}
            />

            <button
              type="button"
              disabled={submitting}
              onClick={() => setConfirmSubmitOpen(true)}
              className="mt-5 flex h-12 w-full items-center justify-center rounded-xl bg-[#2563EB] text-base font-bold text-white shadow-xs transition hover:bg-[#1D4ED8] active:scale-[0.99] disabled:opacity-50"
            >
              Nộp bài ({answeredCount}/{questions.length})
            </button>
          </aside>
        </div>
      </main>

      {/* Thanh điều hướng cố định dưới đáy cho Điện thoại & Tablet dọc (tự ẩn khi mở bàn phím ảo) */}
      <footer
        className={`fixed inset-x-0 bottom-0 z-30 border-t border-[#E2E8F0] bg-white/95 backdrop-blur lg:hidden ${
          inputFocused ? 'hidden sm:block' : 'block'
        }`}
      >
        <div className="mx-auto flex h-[64px] max-w-2xl items-center gap-2 px-3 pb-[env(safe-area-inset-bottom)]">
          <button
            type="button"
            disabled={isFirst || submitting}
            onClick={() => goToQuestion(currentIndex - 1)}
            className={`flex flex-1 items-center justify-center rounded-xl border border-[#CBD5E1] bg-white font-bold text-[#334155] transition active:scale-95 disabled:opacity-40 ${
              isElementary ? 'h-12 text-base' : 'h-11 text-sm'
            }`}
          >
            ← Trước
          </button>

          <button
            type="button"
            disabled={submitting}
            onClick={() => draft.toggleFlag(currentQuestion.id)}
            className={`flex items-center justify-center gap-1 rounded-xl border px-3 font-semibold transition active:scale-95 ${
              isElementary ? 'h-12 text-sm' : 'h-11 text-xs'
            } ${
              isFlagged
                ? 'border-[#D97706] bg-[#FEF3C7] text-[#B45309]'
                : 'border-[#CBD5E1] bg-[#F8FAFC] text-[#475569]'
            }`}
            aria-label="Đánh dấu xem lại"
          >
            <span aria-hidden="true">⚑</span>
            <span>Xem lại</span>
          </button>

          {!isLast ? (
            <button
              type="button"
              disabled={submitting}
              onClick={() => goToQuestion(currentIndex + 1)}
              className={`flex flex-1 items-center justify-center rounded-xl bg-[#2563EB] font-bold text-white transition active:scale-95 disabled:opacity-50 ${
                isElementary ? 'h-12 text-base' : 'h-11 text-sm'
              }`}
            >
              Câu tiếp →
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={() => setConfirmSubmitOpen(true)}
              className={`flex flex-1 items-center justify-center rounded-xl bg-[#16A34A] font-bold text-white transition active:scale-95 disabled:opacity-50 ${
                isElementary ? 'h-12 text-base' : 'h-11 text-sm'
              }`}
            >
              Nộp bài
            </button>
          )}
        </div>
      </footer>

      {/* Ngăn kéo chọn nhanh số câu (Bottom Sheet cho Điện thoại & Tablet dọc) */}
      <QuestionNavDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        questions={questions}
        currentIndex={currentIndex}
        answers={draft.answers}
        flaggedIds={draft.flaggedIds}
        onSelect={goToQuestion}
        onSubmitClick={() => setConfirmSubmitOpen(true)}
        submitting={submitting}
      />

      {/* Hộp thoại phóng to ảnh minh họa */}
      <ImageZoomModal
        src={zoomImageUrl}
        alt={`Ảnh minh họa câu ${currentIndex + 1}`}
        onClose={() => setZoomImageUrl(null)}
      />

      {/* Hộp thoại Xác nhận Nộp bài */}
      {confirmSubmitOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/50 px-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={() => setConfirmSubmitOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            {unansweredNumbers.length > 0 ? (
              <>
                <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#FEF3C7] text-xl text-[#D97706]">
                  ⚠
                </div>
                <h2 className="mt-3 text-lg font-bold text-[#0F172A]">
                  Còn câu chưa trả lời
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[#475569]">
                  Con còn{' '}
                  <strong className="text-[#B45309]">
                    {unansweredNumbers.length} câu chưa trả lời
                  </strong>{' '}
                  (Câu{' '}
                  {unansweredNumbers.slice(0, 8).join(', ')}
                  {unansweredNumbers.length > 8 ? '...' : ''}). Con muốn quay lại làm nốt hay nộp bài luôn?
                </p>

                <div className="mt-5 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={() => void handleFinalSubmit()}
                    className="h-11 rounded-xl border border-[#CBD5E1] bg-white px-4 text-sm font-semibold text-[#475569] hover:bg-[#F8FAFC]"
                  >
                    Vẫn nộp bài
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmSubmitOpen(false);
                      goToQuestion(unansweredNumbers[0] - 1);
                    }}
                    className="h-11 rounded-xl bg-[#2563EB] px-5 text-sm font-bold text-white hover:bg-[#1D4ED8]"
                  >
                    Quay lại làm tiếp
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#DCFCE7] text-xl text-[#16A34A]">
                  ✓
                </div>
                <h2 className="mt-3 text-lg font-bold text-[#0F172A]">
                  Sẵn sàng nộp bài?
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[#475569]">
                  Con đã trả lời đủ{' '}
                  <strong className="text-[#15803D]">
                    {questions.length}/{questions.length} câu
                  </strong>
                  . Nộp bài ngay nhé?
                </p>

                <div className="mt-5 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={() => setConfirmSubmitOpen(false)}
                    className="h-11 rounded-xl border border-[#CBD5E1] bg-white px-4 text-sm font-semibold text-[#475569] hover:bg-[#F8FAFC]"
                  >
                    Xem lại thêm
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleFinalSubmit()}
                    className="h-11 rounded-xl bg-[#16A34A] px-5 text-sm font-bold text-white hover:bg-[#15803D]"
                  >
                    Nộp bài ngay
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Hộp thoại Cảnh báo thoát giữa chừng */}
      {confirmExitOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/50 px-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={() => setConfirmExitOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-bold text-[#0F172A]">Tạm thoát bài làm?</h2>
            <p className="mt-2 text-sm leading-relaxed text-[#475569]">
              Bài làm đã được lưu tạm trên máy. Con có chắc muốn tạm thoát không?
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmExitOpen(false)}
                className="h-11 rounded-xl bg-[#2563EB] px-4 text-sm font-bold text-white hover:bg-[#1D4ED8]"
              >
                Làm tiếp
              </button>
              <button
                type="button"
                onClick={confirmExit}
                className="h-11 rounded-xl border border-[#CBD5E1] bg-white px-4 text-sm font-semibold text-[#475569] hover:bg-[#F8FAFC]"
              >
                Tạm thoát
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Màn hình chờ Đang chấm bài (chống nộp đúp) */}
      {(submitting || autoSubmittingMessage) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/60 px-4 backdrop-blur-xs"
          role="status"
          aria-live="polite"
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#E2E8F0] bg-white p-7 text-center shadow-2xl">
            <div className="mx-auto h-12 w-12 animate-spin rounded-full border-4 border-[#DBEAFE] border-t-[#2563EB]" />
            <h2 className="mt-4 text-lg font-bold text-[#0F172A]">
              {autoSubmittingMessage || 'Đang chấm bài cho con, chờ một chút nhé...'}
            </h2>
            <p className="mt-1.5 text-sm text-[#475569]">
              Đừng tắt trang lúc này, kết quả sẽ hiện ngay sau vài giây.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
