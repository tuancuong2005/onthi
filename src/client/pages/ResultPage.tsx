import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AttemptAnswerResult,
  AttemptDetailQuestion,
  AttemptDetailResponse,
  EssayAiPayload,
  EssayExactPayload,
  MultiPayload,
  SinglePayload,
  TrueFalsePayload,
} from '../../shared/types';
import {
  ApiError,
  getAttemptDetail,
  overrideAttemptScore,
  regradeAttemptPublic,
} from '../lib/api';
import {
  formatDateTimeVi,
  formatScoreVi,
  getScoreColorClasses,
  getSubjectBadgeClasses,
} from '../lib/format';
import { useRouter } from '../lib/router';
import ImageZoomModal from '../components/ImageZoomModal';
import PinModal from '../components/PinModal';

interface ResultPageProps {
  attemptId: number;
  isParent: boolean;
  onAuthChange: (nextIsParent: boolean) => void;
}

type QuestionFilter = 'all' | 'wrong';

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const TF_LETTERS = ['a', 'b', 'c', 'd', 'e', 'f'];
const OVERRIDE_SCORE_CHOICES = [0, 0.25, 0.5, 0.75, 1];

function formatDurationVi(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  if (safe === 0) return 'Dưới 1 giây';
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs} giây`;
  if (secs === 0) return `${mins} phút`;
  return `${mins} phút ${secs} giây`;
}

function getEncouragementMessage(score: number, hasPendingAi: boolean): {
  headline: string;
  subtext: string;
} {
  if (hasPendingAi) {
    return {
      headline: 'Đã ghi nhận bài làm của con!',
      subtext:
        'Phần trắc nghiệm đã chấm xong. Có câu tự luận đang chờ chấm thêm để hoàn thiện điểm tổng nhé.',
    };
  }
  if (score >= 9) {
    return {
      headline: 'Xuất sắc quá con ơi!',
      subtext: 'Con nắm bài rất chắc, tiếp tục phát huy phong độ này nhé!',
    };
  }
  if (score >= 8) {
    return {
      headline: 'Tuyệt vời!',
      subtext: 'Kết quả rất tốt! Con xem lại thêm lời giải các câu chưa trọn điểm để đạt điểm 10 nhé.',
    };
  }
  if (score >= 5) {
    return {
      headline: 'Khá tốt, ôn thêm vài câu sai nữa nhé!',
      subtext: 'Con đã nắm được phần lớn kiến thức. Hãy đọc kỹ lời giải bên dưới rồi thử làm lại các câu sai nha.',
    };
  }
  return {
    headline: 'Cố gắng lên, xem lại lời giải để nhớ bài hơn nào!',
    subtext: 'Không sao cả, mỗi lần sửa lỗi sai là một lần con tiến bộ thêm một bước.',
  };
}

function getEffectivePoints(result: AttemptAnswerResult): number {
  if (typeof result.parent_score === 'number' && Number.isFinite(result.parent_score)) {
    return result.parent_score;
  }
  return result.earned;
}

export default function ResultPage({
  attemptId,
  isParent,
  onAuthChange,
}: ResultPageProps) {
  const { navigate } = useRouter();

  const [data, setData] = useState<AttemptDetailResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');
  const [filter, setFilter] = useState<QuestionFilter>('all');
  const [zoomImageUrl, setZoomImageUrl] = useState<string | null>(null);
  const [toast, setToast] = useState<string>('');

  // Trạng thái chấm lại AI cho các câu pending_ai
  const [regradingAi, setRegradingAi] = useState<boolean>(false);

  // Trạng thái sửa điểm của Phụ huynh
  const [editingQuestionId, setEditingQuestionId] = useState<number | null>(null);
  const [selectedOverrideScore, setSelectedOverrideScore] = useState<number>(1);
  const [overrideNote, setOverrideNote] = useState<string>('');
  const [savingOverride, setSavingOverride] = useState<boolean>(false);
  const [pinModalOpen, setPinModalOpen] = useState<boolean>(false);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((curr) => (curr === message ? '' : curr));
    }, 4000);
  }, []);

  const loadAttempt = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await getAttemptDetail(attemptId);
      setData(res);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Không thể tải kết quả bài làm lúc này.'
      );
    } finally {
      setLoading(false);
    }
  }, [attemptId]);

  useEffect(() => {
    setFilter('all');
    setEditingQuestionId(null);
    void loadAttempt();
  }, [loadAttempt]);

  // Thống kê câu đúng / đúng một phần / sai / chờ chấm
  const stats = useMemo(() => {
    if (!data) {
      return {
        correctCount: 0,
        partialCount: 0,
        incorrectCount: 0,
        pendingCount: 0,
        wrongQuestionIds: [] as number[],
      };
    }

    let correctCount = 0;
    let partialCount = 0;
    let incorrectCount = 0;
    let pendingCount = 0;
    const wrongQuestionIds: number[] = [];

    for (const item of data.detail_questions) {
      const st = item.result.status;
      if (st === 'correct') {
        correctCount += 1;
      } else if (st === 'partial') {
        partialCount += 1;
        wrongQuestionIds.push(item.question_id);
      } else if (st === 'pending_ai') {
        pendingCount += 1;
        wrongQuestionIds.push(item.question_id);
      } else {
        incorrectCount += 1;
        wrongQuestionIds.push(item.question_id);
      }
    }

    return {
      correctCount,
      partialCount,
      incorrectCount,
      pendingCount,
      wrongQuestionIds,
    };
  }, [data]);

  const displayedQuestions = useMemo(() => {
    if (!data) return [];
    if (filter === 'all') return data.detail_questions;
    return data.detail_questions.filter((q) => q.result.status !== 'correct');
  }, [data, filter]);

  const handleRegradeAi = async () => {
    if (!data || regradingAi) return;
    setRegradingAi(true);
    try {
      const res = await regradeAttemptPublic(data.attempt.id);
      await loadAttempt();
      if (res.regraded_count > 0) {
        showToast(`Đã chấm xong ${res.regraded_count} câu tự luận!`);
      } else {
        showToast('Trợ lý AI vẫn đang bận, ba mẹ có thể thử lại sau hoặc nhập điểm trực tiếp.');
      }
    } catch (err) {
      showToast(
        err instanceof ApiError
          ? err.message
          : 'Chưa thể chấm lại lúc này. Vui lòng thử lại sau.'
      );
    } finally {
      setRegradingAi(false);
    }
  };

  const openOverrideEditor = (item: AttemptDetailQuestion) => {
    const currentPoints = getEffectivePoints(item.result);
    const nearestChoice =
      OVERRIDE_SCORE_CHOICES.reduce((best, curr) =>
        Math.abs(curr - currentPoints) < Math.abs(best - currentPoints) ? curr : best
      );
    setEditingQuestionId(item.question_id);
    setSelectedOverrideScore(nearestChoice);
    setOverrideNote(item.result.parent_note ?? '');
  };

  const handleSaveOverride = async (questionId: number) => {
    if (!data || savingOverride) return;
    setSavingOverride(true);
    try {
      const res = await overrideAttemptScore(data.attempt.id, {
        question_id: questionId,
        parent_score: selectedOverrideScore,
        note: overrideNote.trim() || null,
      });

      setData((prev) => {
        if (!prev) return prev;
        const resultMap = new Map<number, AttemptAnswerResult>();
        for (const r of res.results) {
          resultMap.set(r.question_id, r);
        }
        return {
          ...prev,
          attempt: {
            ...prev.attempt,
            status: res.status,
            score: res.new_total_score,
            earned_points: res.earned_points,
            max_points: res.max_points,
          },
          detail_questions: prev.detail_questions.map((dq) => ({
            ...dq,
            result: resultMap.get(dq.question_id) ?? dq.result,
          })),
        };
      });

      setEditingQuestionId(null);
      showToast(`Đã cập nhật điểm câu hỏi • Tổng điểm mới: ${formatScoreVi(res.new_total_score)} / 10`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onAuthChange(false);
        setPinModalOpen(true);
      } else {
        showToast(
          err instanceof ApiError
            ? err.message
            : 'Không thể lưu điểm vừa chỉnh sửa. Vui lòng thử lại.'
        );
      }
    } finally {
      setSavingOverride(false);
    }
  };

  const handleRetryWrongQuestions = () => {
    if (!data || stats.wrongQuestionIds.length === 0) return;
    const query = stats.wrongQuestionIds.join(',');
    navigate(`/lam-bai/${data.exam.id}?retry=${query}`);
  };

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#F8FAFC] px-4">
        <div className="w-full max-w-sm rounded-2xl border border-[#E2E8F0] bg-white p-6 text-center shadow-sm">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-[#DBEAFE] border-t-[#2563EB]" />
          <p className="mt-4 text-base font-semibold text-[#0F172A]">
            Đang tải kết quả &amp; lời giải...
          </p>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#F8FAFC] px-4">
        <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 text-center shadow-sm">
          <div className="text-4xl">😕</div>
          <h1 className="mt-3 text-lg font-bold text-[#0F172A]">
            Không mở được kết quả bài làm
          </h1>
          <p className="mt-1.5 text-sm text-[#475569]">
            {error || 'Bài làm này không tồn tại hoặc đã bị xóa.'}
          </p>
          <div className="mt-5 flex justify-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadAttempt()}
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

  const { attempt, exam, student, detail_questions } = data;
  const isElementary = student.grade <= 5;
  const hasPendingAi = attempt.status === 'pending_ai' || stats.pendingCount > 0;
  const encouragement = getEncouragementMessage(attempt.score, hasPendingAi);
  const wrongTotalCount = stats.wrongQuestionIds.length;

  const questionTextClass = isElementary
    ? 'text-[19px] sm:text-[21px] leading-[1.6] font-semibold text-[#0F172A]'
    : 'text-[16px] sm:text-[17px] leading-[1.6] font-semibold text-[#0F172A]';

  const optionTextClass = isElementary
    ? 'text-[17px] sm:text-[19px] leading-snug'
    : 'text-[15px] leading-snug';

  return (
    <div className="min-h-dvh bg-[#F8FAFC] pb-14">
      {/* Thanh trên cùng */}
      <header className="sticky top-0 z-20 border-b border-[#E2E8F0] bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between gap-2 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => navigate(`/hoc-sinh/${student.id}`)}
            className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm font-semibold text-[#334155] transition hover:bg-[#F8FAFC] active:scale-95"
          >
            <span aria-hidden="true">←</span>
            <span>Danh sách bài</span>
          </button>

          <div className="min-w-0 flex-1 text-center">
            <span className="truncate text-sm font-bold text-[#0F172A] sm:text-base">
              {student.name} • Lớp {student.grade}
            </span>
          </div>

          {isParent ? (
            <button
              type="button"
              onClick={() => navigate('/phu-huynh')}
              className="h-10 shrink-0 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3 text-xs font-bold text-[#1D4ED8] hover:bg-[#DBEAFE] sm:text-sm"
            >
              Góc Phụ huynh
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setPinModalOpen(true)}
              className="h-10 shrink-0 rounded-xl border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#475569] hover:bg-[#F8FAFC]"
              title="Dành cho Phụ huynh muốn chỉnh điểm tự luận"
            >
              🔒 Phụ huynh
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 pt-5 sm:px-6">
        {/* Thông báo nhanh */}
        {toast && (
          <div className="mb-4 rounded-xl border border-[#86EFAC] bg-[#DCFCE7] px-4 py-3 text-sm font-medium text-[#15803D]">
            ✓ {toast}
          </div>
        )}

        {/* Khối tóm tắt kết quả */}
        <section className="rounded-3xl border border-[#E2E8F0] bg-white p-5 shadow-xs sm:p-7">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center rounded-full border px-3 py-0.5 text-xs font-bold ${getSubjectBadgeClasses(exam.subject)}`}
            >
              {exam.subject}
            </span>
            <span className="text-xs text-[#64748B]">
              Nộp lúc {formatDateTimeVi(attempt.created_at)}
            </span>
          </div>

          <h1 className="mt-2 text-lg font-bold text-[#0F172A] sm:text-2xl">
            {exam.title}
          </h1>

          <div className="mt-5 flex flex-col items-center gap-5 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-5 sm:flex-row sm:justify-between">
            {/* Điểm tổng thang 10 */}
            <div className="flex items-center gap-4">
              <div
                className={`flex h-24 w-28 shrink-0 flex-col items-center justify-center rounded-2xl border-2 px-2 ${getScoreColorClasses(attempt.score)}`}
              >
                <span className="text-3xl font-extrabold tracking-tight sm:text-4xl">
                  {formatScoreVi(attempt.score)}
                </span>
                <span className="text-xs font-bold opacity-85">trên 10 điểm</span>
              </div>

              <div>
                <h2 className="text-lg font-extrabold text-[#0F172A] sm:text-xl">
                  {encouragement.headline}
                </h2>
                <p className="mt-1 text-sm leading-relaxed text-[#475569]">
                  {encouragement.subtext}
                </p>
              </div>
            </div>
          </div>

          {/* Các chỉ số phụ */}
          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-[#86EFAC]/70 bg-[#DCFCE7]/50 px-3.5 py-2.5">
              <div className="text-xs font-medium text-[#15803D]">Làm đúng</div>
              <div className="mt-0.5 text-lg font-extrabold text-[#16A34A]">
                {stats.correctCount} câu
              </div>
            </div>

            <div className="rounded-xl border border-[#FCA5A5]/70 bg-[#FEE2E2]/50 px-3.5 py-2.5">
              <div className="text-xs font-medium text-[#B91C1C]">Chưa đúng</div>
              <div className="mt-0.5 text-lg font-extrabold text-[#DC2626]">
                {stats.incorrectCount} câu
              </div>
            </div>

            <div className="rounded-xl border border-[#FCD34D]/80 bg-[#FEF3C7]/60 px-3.5 py-2.5">
              <div className="text-xs font-medium text-[#B45309]">
                {stats.pendingCount > 0 ? 'Đúng 1 phần / Chờ chấm' : 'Đúng một phần'}
              </div>
              <div className="mt-0.5 text-lg font-extrabold text-[#D97706]">
                {stats.partialCount + stats.pendingCount} câu
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5">
              <div className="text-xs font-medium text-[#475569]">Thời gian làm</div>
              <div className="mt-0.5 text-base font-bold text-[#0F172A]">
                {formatDurationVi(attempt.duration_sec)}
              </div>
            </div>
          </div>

          {/* Thanh hành động nhanh: Bộ lọc & Làm lại các câu sai */}
          <div className="mt-5 flex flex-col gap-3 border-t border-[#F1F5F9] pt-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-1">
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={`flex-1 rounded-lg px-3.5 py-2 text-sm font-bold transition sm:flex-initial ${
                  filter === 'all'
                    ? 'bg-white text-[#2563EB] shadow-2xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Tất cả câu ({detail_questions.length})
              </button>

              <button
                type="button"
                onClick={() => setFilter('wrong')}
                className={`flex-1 rounded-lg px-3.5 py-2 text-sm font-bold transition sm:flex-initial ${
                  filter === 'wrong'
                    ? 'bg-white text-[#DC2626] shadow-2xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Chỉ xem câu sai ({wrongTotalCount})
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {wrongTotalCount > 0 && (
                <button
                  type="button"
                  onClick={handleRetryWrongQuestions}
                  className={`flex w-full items-center justify-center gap-2 rounded-xl bg-[#2563EB] px-5 font-bold text-white shadow-xs transition hover:bg-[#1D4ED8] active:scale-[0.99] sm:w-auto ${
                    isElementary ? 'h-12 text-base' : 'h-11 text-sm'
                  }`}
                >
                  <span>↻ Làm lại các câu sai ({wrongTotalCount})</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => navigate(`/lam-bai/${exam.id}`)}
                className="flex h-11 w-full items-center justify-center rounded-xl border border-[#CBD5E1] bg-white px-4 text-sm font-semibold text-[#334155] hover:bg-[#F8FAFC] sm:w-auto"
              >
                Làm lại cả đề
              </button>
            </div>
          </div>
        </section>

        {/* Danh sách chi tiết từng câu */}
        <section className="mt-6 space-y-4">
          {displayedQuestions.length === 0 ? (
            <div className="rounded-2xl border border-[#86EFAC] bg-[#DCFCE7]/50 p-8 text-center">
              <div className="text-4xl">🌟</div>
              <p className="mt-2 text-base font-bold text-[#15803D]">
                Con đã trả lời đúng tất cả các câu hỏi!
              </p>
            </div>
          ) : (
            displayedQuestions.map((item) => {
              const { result, payload } = item;
              const effectivePoints = getEffectivePoints(result);
              const isOverridden =
                typeof result.parent_score === 'number' && Number.isFinite(result.parent_score);

              let statusBadge = (
                <span className="rounded-full bg-[#FEE2E2] px-3 py-1 text-xs font-bold text-[#DC2626]">
                  ✕ Chưa đúng (0 / 1 điểm)
                </span>
              );
              let borderAccent = 'border-[#FCA5A5]/80';

              if (result.status === 'correct') {
                statusBadge = (
                  <span className="rounded-full bg-[#DCFCE7] px-3 py-1 text-xs font-bold text-[#16A34A]">
                    ✓ Đúng ({formatScoreVi(effectivePoints)} / 1 điểm)
                  </span>
                );
                borderAccent = 'border-[#86EFAC]/90';
              } else if (result.status === 'partial') {
                statusBadge = (
                  <span className="rounded-full bg-[#FEF3C7] px-3 py-1 text-xs font-bold text-[#B45309]">
                    ◐ Đúng một phần ({formatScoreVi(effectivePoints)} / 1 điểm)
                  </span>
                );
                borderAccent = 'border-[#FCD34D]';
              } else if (result.status === 'pending_ai') {
                statusBadge = (
                  <span className="rounded-full bg-[#FEF3C7] px-3 py-1 text-xs font-bold text-[#B45309]">
                    ⏳ Chờ chấm tự luận
                  </span>
                );
                borderAccent = 'border-[#FCD34D]';
              }

              return (
                <article
                  key={item.question_id}
                  className={`rounded-2xl border-2 bg-white p-4 shadow-2xs sm:p-6 ${borderAccent}`}
                >
                  {/* Đầu thẻ câu hỏi */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F1F5F9] pb-3">
                    <div className="flex items-center gap-2">
                      <span className="rounded-xl bg-[#F1F5F9] px-3 py-1 text-sm font-extrabold text-[#0F172A]">
                        Câu {item.order_index + 1}
                      </span>
                      {isOverridden && (
                        <span className="rounded-full bg-[#EFF6FF] px-2.5 py-0.5 text-xs font-semibold text-[#1D4ED8]">
                          Phụ huynh đã chỉnh điểm
                        </span>
                      )}
                    </div>
                    {statusBadge}
                  </div>

                  {/* Nội dung câu hỏi */}
                  <p className={`mt-4 whitespace-pre-wrap ${questionTextClass}`}>
                    {item.content}
                  </p>

                  {/* Ảnh minh họa (nếu có) */}
                  {item.image_url && (
                    <div className="mt-3">
                      <button
                        type="button"
                        onClick={() => setZoomImageUrl(item.image_url!)}
                        className="group block overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-2 text-center"
                      >
                        <img
                          src={item.image_url}
                          alt={`Minh họa câu ${item.order_index + 1}`}
                          className="mx-auto max-h-56 rounded-lg object-contain"
                        />
                        <span className="mt-1.5 inline-block text-xs font-medium text-[#475569] group-hover:text-[#2563EB]">
                          🔍 Chạm vào hình để phóng to
                        </span>
                      </button>
                    </div>
                  )}

                  {/* Chi tiết đáp án theo từng loại câu hỏi */}
                  <div className="mt-4">
                    {/* 1. Single Choice */}
                    {item.type === 'single' && payload && 'options' in payload && (
                      <div className="space-y-2.5">
                        {(payload as SinglePayload).options.map((opt, optIdx) => {
                          const correctIdx = (payload as SinglePayload).answer;
                          const studentIdx =
                            typeof result.student_answer === 'number'
                              ? result.student_answer
                              : null;
                          const isCorrectOption = optIdx === correctIdx;
                          const isStudentSelected = optIdx === studentIdx;

                          let cardStyle =
                            'border-[#E2E8F0] bg-[#F8FAFC] text-[#334155]';
                          let badgeStyle =
                            'border border-[#CBD5E1] bg-white text-[#475569]';
                          let tagText: string | null = null;
                          let tagClass = '';

                          if (isCorrectOption && isStudentSelected) {
                            cardStyle =
                              'border-2 border-[#16A34A] bg-[#DCFCE7] text-[#14532D] font-semibold';
                            badgeStyle = 'bg-[#16A34A] text-white';
                            tagText = '✓ Con chọn đúng';
                            tagClass = 'text-[#15803D]';
                          } else if (isCorrectOption) {
                            cardStyle =
                              'border-2 border-[#16A34A] bg-[#DCFCE7]/80 text-[#14532D] font-semibold';
                            badgeStyle = 'bg-[#16A34A] text-white';
                            tagText = '✓ Đáp án đúng';
                            tagClass = 'text-[#15803D]';
                          } else if (isStudentSelected) {
                            cardStyle =
                              'border-2 border-[#DC2626] bg-[#FEE2E2] text-[#7F1D1D] font-semibold';
                            badgeStyle = 'bg-[#DC2626] text-white';
                            tagText = '✕ Con đã chọn';
                            tagClass = 'text-[#B91C1C]';
                          }

                          return (
                            <div
                              key={optIdx}
                              className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 ${cardStyle}`}
                            >
                              <span
                                className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${badgeStyle}`}
                              >
                                {OPTION_LETTERS[optIdx] ?? optIdx + 1}
                              </span>
                              <span className={`flex-1 whitespace-pre-wrap ${optionTextClass}`}>
                                {opt}
                              </span>
                              {tagText && (
                                <span className={`shrink-0 text-xs font-bold ${tagClass}`}>
                                  {tagText}
                                </span>
                              )}
                            </div>
                          );
                        })}

                        {result.student_answer === null && (
                          <p className="text-xs font-semibold text-[#DC2626]">
                            Con đã bỏ trống câu này.
                          </p>
                        )}
                      </div>
                    )}

                    {/* 2. Multi Choice */}
                    {item.type === 'multi' && payload && 'options' in payload && (
                      <div className="space-y-2.5">
                        {(payload as MultiPayload).options.map((opt, optIdx) => {
                          const correctSet = new Set((payload as MultiPayload).answer);
                          const studentArr = Array.isArray(result.student_answer)
                            ? result.student_answer.filter(
                                (v): v is number => typeof v === 'number'
                              )
                            : [];
                          const studentSet = new Set(studentArr);

                          const isCorrectOption = correctSet.has(optIdx);
                          const isStudentSelected = studentSet.has(optIdx);

                          let cardStyle =
                            'border-[#E2E8F0] bg-[#F8FAFC] text-[#334155]';
                          let badgeStyle =
                            'border border-[#CBD5E1] bg-white text-[#475569]';
                          let tagText: string | null = null;
                          let tagClass = '';

                          if (isCorrectOption && isStudentSelected) {
                            cardStyle =
                              'border-2 border-[#16A34A] bg-[#DCFCE7] text-[#14532D] font-semibold';
                            badgeStyle = 'bg-[#16A34A] text-white';
                            tagText = '✓ Chọn đúng';
                            tagClass = 'text-[#15803D]';
                          } else if (isCorrectOption && !isStudentSelected) {
                            cardStyle =
                              'border-2 border-dashed border-[#16A34A] bg-[#F0FDF4] text-[#14532D] font-semibold';
                            badgeStyle = 'bg-[#16A34A] text-white';
                            tagText = 'Đáp án đúng (chọn thiếu)';
                            tagClass = 'text-[#15803D]';
                          } else if (!isCorrectOption && isStudentSelected) {
                            cardStyle =
                              'border-2 border-[#DC2626] bg-[#FEE2E2] text-[#7F1D1D] font-semibold';
                            badgeStyle = 'bg-[#DC2626] text-white';
                            tagText = '✕ Chọn sai';
                            tagClass = 'text-[#B91C1C]';
                          }

                          return (
                            <div
                              key={optIdx}
                              className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 ${cardStyle}`}
                            >
                              <span
                                className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${badgeStyle}`}
                              >
                                {OPTION_LETTERS[optIdx] ?? optIdx + 1}
                              </span>
                              <span className={`flex-1 whitespace-pre-wrap ${optionTextClass}`}>
                                {opt}
                              </span>
                              {tagText && (
                                <span className={`shrink-0 text-xs font-bold ${tagClass}`}>
                                  {tagText}
                                </span>
                              )}
                            </div>
                          );
                        })}

                        {(!Array.isArray(result.student_answer) ||
                          result.student_answer.length === 0) && (
                          <p className="text-xs font-semibold text-[#DC2626]">
                            Con đã bỏ trống câu này.
                          </p>
                        )}
                      </div>
                    )}

                    {/* 3. True / False */}
                    {item.type === 'tf' && payload && 'items' in payload && (
                      <div className="space-y-3">
                        {(payload as TrueFalsePayload).items.map((subItem, subIdx) => {
                          const studentChoice =
                            Array.isArray(result.student_answer) &&
                            typeof result.student_answer[subIdx] === 'boolean'
                              ? (result.student_answer[subIdx] as boolean)
                              : null;
                          const isSubCorrect = studentChoice === subItem.answer;

                          return (
                            <div
                              key={subIdx}
                              className={`rounded-xl border p-3.5 ${
                                isSubCorrect
                                  ? 'border-[#86EFAC] bg-[#F0FDF4]'
                                  : 'border-[#FCA5A5] bg-[#FEF2F2]/70'
                              }`}
                            >
                              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                                <p className={`text-[#0F172A] ${optionTextClass}`}>
                                  {(payload as TrueFalsePayload).items.length > 1 && (
                                    <span className="mr-1.5 font-bold text-[#2563EB]">
                                      {TF_LETTERS[subIdx] ?? `${subIdx + 1}`})
                                    </span>
                                  )}
                                  {subItem.text}
                                </p>

                                <span
                                  className={`shrink-0 self-start rounded-full px-2.5 py-0.5 text-xs font-bold ${
                                    isSubCorrect
                                      ? 'bg-[#DCFCE7] text-[#15803D]'
                                      : 'bg-[#FEE2E2] text-[#B91C1C]'
                                  }`}
                                >
                                  {isSubCorrect ? '✓ Đúng ý này' : '✕ Sai ý này'}
                                </span>
                              </div>

                              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                                <span className="text-[#475569]">
                                  Con chọn:{' '}
                                  <strong
                                    className={
                                      studentChoice === null
                                        ? 'text-[#64748B]'
                                        : isSubCorrect
                                          ? 'text-[#15803D]'
                                          : 'text-[#DC2626]'
                                    }
                                  >
                                    {studentChoice === null
                                      ? 'Bỏ trống'
                                      : studentChoice
                                        ? 'Đúng'
                                        : 'Sai'}
                                  </strong>
                                </span>
                                <span className="text-[#475569]">
                                  Đáp án chuẩn:{' '}
                                  <strong className="text-[#15803D]">
                                    {subItem.answer ? 'Đúng' : 'Sai'}
                                  </strong>
                                </span>
                              </div>

                              {subItem.explain && (
                                <p className="mt-2 rounded-lg bg-white/80 px-3 py-1.5 text-xs text-[#334155]">
                                  <span className="font-semibold text-[#1D4ED8]">
                                    Giải thích ý này:{' '}
                                  </span>
                                  {subItem.explain}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* 4. Essay (Điền khuyết & Tự luận AI) */}
                    {item.type === 'essay' && payload && 'exact' in payload && (
                      <div className="space-y-3">
                        {/* Bài làm của con */}
                        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                          <div className="text-xs font-bold text-[#475569]">
                            Bài làm của con:
                          </div>
                          {typeof result.student_answer === 'string' &&
                          result.student_answer.trim().length > 0 ? (
                            <p
                              className={`mt-1 whitespace-pre-wrap text-[#0F172A] ${optionTextClass}`}
                            >
                              {result.student_answer}
                            </p>
                          ) : (
                            <p className="mt-1 text-sm italic text-[#94A3B8]">
                              (Con đã bỏ trống câu này)
                            </p>
                          )}
                        </div>

                        {payload.exact ? (
                          /* Điền khuyết */
                          <div className="rounded-xl border border-[#86EFAC] bg-[#DCFCE7]/50 p-3.5">
                            <div className="text-xs font-bold text-[#15803D]">
                              Đáp án chuẩn được chấp nhận:
                            </div>
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {(payload as EssayExactPayload).accepted.map((ans, aIdx) => (
                                <span
                                  key={aIdx}
                                  className="rounded-lg border border-[#86EFAC] bg-white px-2.5 py-1 text-sm font-bold text-[#15803D]"
                                >
                                  {ans}
                                </span>
                              ))}
                            </div>
                          </div>
                        ) : (
                          /* Tự luận AI */
                          <>
                            <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF]/60 p-3.5">
                              <div className="text-xs font-bold text-[#1D4ED8]">
                                Đáp án mẫu tham khảo:
                              </div>
                              <p
                                className={`mt-1 whitespace-pre-wrap text-[#1E3A8A] ${optionTextClass}`}
                              >
                                {(payload as EssayAiPayload).sample_answer}
                              </p>
                              {(payload as EssayAiPayload).keywords?.length > 0 && (
                                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                                  <span className="text-xs font-semibold text-[#1D4ED8]">
                                    Ý chính cần có:
                                  </span>
                                  {(payload as EssayAiPayload).keywords.map((kw, kIdx) => (
                                    <span
                                      key={kIdx}
                                      className="rounded-full border border-[#BFDBFE] bg-white px-2.5 py-0.5 text-xs font-medium text-[#1E40AF]"
                                    >
                                      {kw}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>

                            {/* Khung nhận xét AI */}
                            {result.ai_feedback && (
                              <div className="rounded-xl border border-[#CBD5E1] bg-white p-3.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-bold text-[#0F172A]">
                                    💬 Nhận xét:
                                  </span>
                                  {result.ai_score !== null && (
                                    <span className="text-xs font-semibold text-[#475569]">
                                      Điểm gợi ý: {formatScoreVi(result.ai_score)} / 1
                                    </span>
                                  )}
                                </div>
                                <p className="mt-1.5 text-sm leading-relaxed text-[#334155]">
                                  {result.ai_feedback}
                                </p>
                              </div>
                            )}

                            {/* Trạng thái chờ AI chấm lại */}
                            {result.status === 'pending_ai' && !isOverridden && (
                              <div className="flex flex-col gap-2.5 rounded-xl border border-[#FCD34D] bg-[#FEF3C7] p-3.5 sm:flex-row sm:items-center sm:justify-between">
                                <span className="text-sm font-medium text-[#92400E]">
                                  Trợ lý chưa kịp chấm câu này.
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleRegradeAi()}
                                  disabled={regradingAi}
                                  className="h-10 shrink-0 rounded-xl bg-[#D97706] px-4 text-xs font-bold text-white hover:bg-[#B45309] disabled:opacity-50"
                                >
                                  {regradingAi ? 'Đang nhờ chấm lại...' : 'Nhờ chấm lại'}
                                </button>
                              </div>
                            )}
                          </>
                        )}

                        {/* Ghi chú của Phụ huynh (nếu có) */}
                        {result.parent_note && (
                          <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 text-xs text-[#1E3A8A]">
                            <span className="font-bold">Ghi chú của ba mẹ: </span>
                            {result.parent_note}
                          </div>
                        )}

                        {/* Khu vực sửa điểm dành riêng cho Phụ huynh */}
                        {isParent && (
                          <div className="border-t border-[#F1F5F9] pt-3">
                            {editingQuestionId === item.question_id ? (
                              <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF]/60 p-3.5">
                                <div className="text-xs font-bold text-[#1D4ED8]">
                                  Chọn mức điểm Phụ huynh chấm cho câu này:
                                </div>
                                <div className="mt-2.5 flex flex-wrap gap-2">
                                  {OVERRIDE_SCORE_CHOICES.map((choice) => (
                                    <button
                                      key={choice}
                                      type="button"
                                      onClick={() => setSelectedOverrideScore(choice)}
                                      className={`h-10 min-w-[54px] rounded-xl border-2 px-3 text-sm font-extrabold transition ${
                                        selectedOverrideScore === choice
                                          ? 'border-[#2563EB] bg-[#2563EB] text-white'
                                          : 'border-[#CBD5E1] bg-white text-[#0F172A] hover:border-[#2563EB]'
                                      }`}
                                    >
                                      {formatScoreVi(choice)}
                                    </button>
                                  ))}
                                </div>

                                <input
                                  type="text"
                                  value={overrideNote}
                                  onChange={(e) => setOverrideNote(e.target.value)}
                                  placeholder="Lời nhắn thêm cho con (không bắt buộc)..."
                                  className="mt-2.5 h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                                />

                                <div className="mt-3 flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => void handleSaveOverride(item.question_id)}
                                    disabled={savingOverride}
                                    className="h-9 rounded-xl bg-[#16A34A] px-4 text-xs font-bold text-white hover:bg-[#15803D] disabled:opacity-50"
                                  >
                                    {savingOverride ? 'Đang lưu...' : 'Lưu điểm'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingQuestionId(null)}
                                    disabled={savingOverride}
                                    className="h-9 rounded-xl border border-[#CBD5E1] bg-white px-3 text-xs font-medium text-[#475569]"
                                  >
                                    Hủy
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openOverrideEditor(item)}
                                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 text-xs font-semibold text-[#334155] hover:border-[#2563EB] hover:text-[#2563EB]"
                              >
                                <span>✎ Sửa điểm câu này</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Khung Giải thích chung của câu hỏi */}
                  {item.explain && (
                    <div className="mt-4 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-3.5 text-sm leading-relaxed text-[#1E3A8A]">
                      <span className="font-bold text-[#1D4ED8]">Giải thích: </span>
                      <span className="whitespace-pre-wrap">{item.explain}</span>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </section>
      </main>

      {/* Hộp thoại phóng to ảnh minh họa */}
      <ImageZoomModal
        src={zoomImageUrl}
        alt="Ảnh minh họa lời giải"
        onClose={() => setZoomImageUrl(null)}
      />

      {/* Hộp thoại nhập PIN nhanh nếu Phụ huynh mở khóa ngay tại trang Kết quả */}
      <PinModal
        open={pinModalOpen}
        onClose={() => setPinModalOpen(false)}
        title="Mở khóa chế độ Phụ huynh"
        subtitle="Nhập mã PIN để chỉnh sửa điểm câu tự luận ngay trên trang này."
        onSuccess={() => {
          onAuthChange(true);
          setPinModalOpen(false);
          showToast('Đã mở khóa chế độ Phụ huynh. Bạn có thể bấm "Sửa điểm câu này" bên dưới.');
        }}
      />
    </div>
  );
}
