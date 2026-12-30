import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  PublicStudent,
  StudentAttemptSummary,
  StudentExamSummary,
  StudentPlannerResponse,
} from '../../shared/types';
import {
  ApiError,
  getStudentAttempts,
  getStudentExams,
  getStudentPlanner,
} from '../lib/api';
import {
  formatDateTimeVi,
  formatScoreVi,
  formatTimeLimitVi,
  getScoreColorClasses,
  getStudentAvatarStyle,
  getStudentInitials,
  getSubjectBadgeClasses,
} from '../lib/format';
import { useRouter } from '../lib/router';
import { hasExamDraft } from '../hooks/useExamDraft';
import StudentPlannerTab from '../components/StudentPlannerTab';

interface StudentDashboardProps {
  studentId: number;
}

type DashboardTab = 'exams' | 'planner' | 'history';

export default function StudentDashboard({ studentId }: StudentDashboardProps) {
  const { navigate } = useRouter();
  const [activeTab, setActiveTab] = useState<DashboardTab>('planner');
  const [selectedSubject, setSelectedSubject] = useState<string>('ALL');

  const [student, setStudent] = useState<PublicStudent | null>(null);
  const [exams, setExams] = useState<StudentExamSummary[]>([]);
  const [attempts, setAttempts] = useState<StudentAttemptSummary[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');

  const [planner, setPlanner] = useState<StudentPlannerResponse | null>(null);
  const [plannerLoading, setPlannerLoading] = useState<boolean>(false);
  const [plannerError, setPlannerError] = useState<string>('');

  const loadPlannerWeek = useCallback(
    async (weekStart?: string) => {
      setPlannerLoading(true);
      setPlannerError('');
      try {
        const res = await getStudentPlanner(studentId, weekStart);
        setPlanner(res);
      } catch (err) {
        setPlannerError(
          err instanceof ApiError
            ? err.message
            : 'Không thể tải sổ Dặn dò và Thời khóa biểu lúc này.'
        );
      } finally {
        setPlannerLoading(false);
      }
    },
    [studentId]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [examsRes, attemptsRes] = await Promise.all([
        getStudentExams(studentId),
        getStudentAttempts(studentId),
      ]);
      setStudent(examsRes.student);
      setExams(examsRes.exams);
      setAttempts(attemptsRes.attempts);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Không thể tải danh sách bài tập lúc này.'
      );
    } finally {
      setLoading(false);
    }
  }, [studentId]);

  useEffect(() => {
    setActiveTab('planner');
    setSelectedSubject('ALL');
    setPlanner(null);
    void loadData();
    void loadPlannerWeek();
  }, [loadData, loadPlannerWeek]);

  const subjects = useMemo(() => {
    const set = new Set<string>();
    exams.forEach((e) => set.add(e.subject));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [exams]);

  const filteredExams = useMemo(() => {
    if (selectedSubject === 'ALL') return exams;
    return exams.filter((e) => e.subject === selectedSubject);
  }, [exams, selectedSubject]);

  const isElementary = (student?.grade ?? 6) <= 5;
  const avatar = getStudentAvatarStyle(studentId);

  return (
    <div className="min-h-dvh bg-[#F8FAFC] pb-12">
      {/* Thanh trên cùng */}
      <header className="sticky top-0 z-20 border-b border-[#E2E8F0] bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm font-semibold text-[#334155] transition hover:bg-[#F8FAFC] active:scale-95"
            >
              <span aria-hidden="true">←</span>
              <span>Đổi người</span>
            </button>

            {student && (
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className={`hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl border text-sm font-extrabold sm:flex ${avatar.bg} ${avatar.text} ${avatar.ring}`}
                >
                  {getStudentInitials(student.name)}
                </span>
                <div className="min-w-0">
                  <h1 className="truncate text-base font-bold text-[#0F172A] sm:text-lg">
                    Chào {student.name} — Lớp {student.grade}
                  </h1>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 pt-5 sm:px-6">
        {/* 3 Tab chính to rõ: Dặn dò | Bài cần làm | Lịch sử làm bài */}
        <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-[#E2E8F0] bg-white p-1.5 shadow-2xs sm:max-w-2xl sm:gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('planner')}
            className={`relative flex items-center justify-center gap-1.5 rounded-xl px-2 font-bold transition ${
              isElementary ? 'h-14 text-base' : 'h-12 text-sm sm:text-base'
            } ${
              activeTab === 'planner'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <span className="truncate">Dặn dò</span>
            {planner && planner.pending_count > 0 && (
              <span
                className={`inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-xs font-extrabold ${
                  activeTab === 'planner'
                    ? 'bg-white text-[#DC2626]'
                    : 'bg-[#EF4444] text-white'
                }`}
                aria-label={`${planner.pending_count} việc chưa xong`}
              >
                {planner.pending_count}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('exams')}
            className={`flex items-center justify-center gap-1 rounded-xl px-2 font-bold transition ${
              isElementary ? 'h-14 text-base' : 'h-12 text-sm sm:text-base'
            } ${
              activeTab === 'exams'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <span className="truncate">Bài cần làm</span>
            <span className="hidden sm:inline">({exams.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`flex items-center justify-center gap-1 rounded-xl px-2 font-bold transition ${
              isElementary ? 'h-14 text-base' : 'h-12 text-sm sm:text-base'
            } ${
              activeTab === 'history'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <span className="truncate">Lịch sử làm bài</span>
            <span className="hidden sm:inline">({attempts.length})</span>
          </button>
        </div>

        {/* Trạng thái tải / lỗi cho Bài cần làm & Lịch sử */}
        {activeTab !== 'planner' && loading && (
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((item) => (
              <div
                key={item}
                className="h-44 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white p-5"
              />
            ))}
          </div>
        )}

        {activeTab !== 'planner' && !loading && error && (
          <div className="mt-6 rounded-2xl border border-[#FCA5A5] bg-[#FEE2E2] p-6 text-center">
            <p className="text-sm font-medium text-[#DC2626]">{error}</p>
            <button
              type="button"
              onClick={() => void loadData()}
              className="mt-3 h-11 rounded-xl bg-[#DC2626] px-5 text-sm font-semibold text-white hover:bg-[#B91C1C]"
            >
              Thử tải lại
            </button>
          </div>
        )}

        {/* TAB 2: DẶN DÒ & THỜI KHÓA BIỂU */}
        {activeTab === 'planner' && (
          <StudentPlannerTab
            studentId={studentId}
            isElementary={isElementary}
            planner={planner}
            loading={plannerLoading}
            error={plannerError}
            onReloadWeek={loadPlannerWeek}
            onPlannerChange={setPlanner}
          />
        )}

        {/* TAB 1: BÀI CẦN LÀM */}
        {!loading && !error && activeTab === 'exams' && (
          <div className="mt-5 space-y-5">
            {/* Thanh lọc môn học dạng pill vuốt ngang trên điện thoại */}
            {subjects.length > 0 && (
              <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
                <button
                  type="button"
                  onClick={() => setSelectedSubject('ALL')}
                  className={`shrink-0 rounded-full border px-4 py-2 text-sm font-semibold transition ${
                    selectedSubject === 'ALL'
                      ? 'border-[#2563EB] bg-[#2563EB] text-white'
                      : 'border-[#CBD5E1] bg-white text-[#475569] hover:border-[#2563EB]/50'
                  }`}
                >
                  Tất cả
                </button>
                {subjects.map((subj) => (
                  <button
                    key={subj}
                    type="button"
                    onClick={() => setSelectedSubject(subj)}
                    className={`shrink-0 rounded-full border px-4 py-2 text-sm font-semibold transition ${
                      selectedSubject === subj
                        ? 'border-[#2563EB] bg-[#2563EB] text-white'
                        : 'border-[#CBD5E1] bg-white text-[#475569] hover:border-[#2563EB]/50'
                    }`}
                  >
                    {subj}
                  </button>
                ))}
              </div>
            )}

            {/* Danh sách thẻ Đề thi */}
            {filteredExams.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white p-10 text-center">
                <div className="text-4xl">📖</div>
                <p className="mt-3 text-base font-bold text-[#0F172A]">
                  Chưa có bài ôn tập nào cho môn này
                </p>
                <p className="mt-1 text-sm text-[#475569]">
                  Khi ba mẹ nạp thêm đề mới trong Góc Phụ huynh, bài sẽ hiện ngay tại đây nhé.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {filteredExams.map((exam) => {
                  const inProgress = hasExamDraft(studentId, exam.id);

                  return (
                    <div
                      key={exam.id}
                      className={`flex flex-col justify-between rounded-2xl border-2 bg-white p-5 shadow-2xs transition hover:shadow-md ${
                        inProgress ? 'border-[#F59E0B]/70' : 'border-[#E2E8F0] hover:border-[#93C5FD]'
                      }`}
                    >
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-bold ${getSubjectBadgeClasses(exam.subject)}`}
                          >
                            {exam.subject}
                          </span>

                          {inProgress && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-xs font-bold text-[#B45309]">
                              ● Đang làm dở
                            </span>
                          )}
                        </div>

                        <h2
                          className={`mt-3 font-bold text-[#0F172A] leading-snug ${
                            isElementary ? 'text-xl' : 'text-lg'
                          }`}
                        >
                          {exam.title}
                        </h2>

                        <p className="mt-2 text-sm text-[#475569]">
                          {exam.question_count} câu • {formatTimeLimitVi(exam.time_limit)}
                        </p>

                        {exam.last_score !== null && (
                          <div className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-1 text-xs font-semibold text-[#334155]">
                            <span>Lần trước:</span>
                            <span className="text-[#2563EB]">
                              {formatScoreVi(exam.last_score)} điểm
                            </span>
                            {exam.attempt_count > 1 && (
                              <span className="text-[#64748B]">
                                ({exam.attempt_count} lần làm)
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => navigate(`/lam-bai/${exam.id}`)}
                        className={`mt-5 flex w-full items-center justify-center rounded-xl font-bold text-white transition active:scale-[0.98] ${
                          isElementary ? 'h-14 text-lg' : 'h-12 text-base'
                        } ${
                          inProgress
                            ? 'bg-[#D97706] hover:bg-[#B45309]'
                            : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
                        }`}
                      >
                        {inProgress ? 'Tiếp tục làm bài' : 'Bắt đầu làm bài'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: LỊCH SỬ LÀM BÀI */}
        {!loading && !error && activeTab === 'history' && (
          <div className="mt-5">
            {attempts.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white p-10 text-center">
                <div className="text-4xl">🏆</div>
                <p className="mt-3 text-base font-bold text-[#0F172A]">
                  Con chưa nộp bài ôn tập nào
                </p>
                <p className="mt-1 text-sm text-[#475569]">
                  Hãy chuyển sang mục &quot;Bài cần làm&quot; để làm bài đầu tiên nhé!
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {attempts.map((attempt) => (
                  <button
                    key={attempt.id}
                    type="button"
                    onClick={() => navigate(`/ket-qua/${attempt.id}`)}
                    className="flex w-full items-center justify-between gap-4 rounded-2xl border border-[#E2E8F0] bg-white p-4 text-left shadow-2xs transition hover:border-[#2563EB] hover:bg-[#EFF6FF]/30 active:scale-[0.99] sm:p-5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getSubjectBadgeClasses(attempt.subject)}`}
                        >
                          {attempt.subject}
                        </span>
                        <span className="text-xs text-[#64748B]">
                          {formatDateTimeVi(attempt.created_at)}
                        </span>
                        {attempt.status === 'pending_ai' && (
                          <span className="rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-xs font-semibold text-[#B45309]">
                            Đang chờ chấm tự luận
                          </span>
                        )}
                      </div>

                      <h3
                        className={`mt-2 truncate font-bold text-[#0F172A] ${
                          isElementary ? 'text-lg' : 'text-base'
                        }`}
                      >
                        {attempt.exam_title}
                      </h3>
                    </div>

                    <div className="flex shrink-0 items-center gap-3">
                      <span
                        className={`inline-flex min-w-[74px] items-center justify-center rounded-xl border px-3 py-1.5 text-base font-extrabold ${getScoreColorClasses(attempt.score)}`}
                      >
                        {formatScoreVi(attempt.score)}
                      </span>
                      <span aria-hidden="true" className="text-lg text-[#94A3B8]">
                        →
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
