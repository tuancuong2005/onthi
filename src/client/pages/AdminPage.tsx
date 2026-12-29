import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AdminAttemptSummary,
  AdminExamDetail,
  AdminExamListItem,
  StudentRecord,
} from '../../shared/types';
import {
  ApiError,
  createAdminStudent,
  deleteAdminExam,
  deleteAdminStudent,
  getAdminAttempts,
  getAdminExamDetail,
  getAdminExams,
  getAdminStudents,
  logoutParent,
  updateAdminStudent,
} from '../lib/api';
import {
  formatDateTimeVi,
  formatScoreVi,
  formatTimeLimitVi,
  getScoreColorClasses,
  getSubjectBadgeClasses,
} from '../lib/format';
import { useRouter } from '../lib/router';
import AdminPlannerTab from '../components/AdminPlannerTab';
import ExamJsonEditor, { ExamPreviewContent } from '../components/ExamJsonEditor';
import PinModal from '../components/PinModal';

interface AdminPageProps {
  isParent: boolean;
  authChecked: boolean;
  onAuthChange: (nextIsParent: boolean) => void;
}

type AdminTab = 'exams' | 'attempts' | 'planner' | 'students';

export default function AdminPage({
  isParent,
  authChecked,
  onAuthChange,
}: AdminPageProps) {
  const { navigate } = useRouter();
  const [activeTab, setActiveTab] = useState<AdminTab>('exams');
  const [pinModalOpen, setPinModalOpen] = useState(false);

  // Dữ liệu chung
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [exams, setExams] = useState<AdminExamListItem[]>([]);
  const [attempts, setAttempts] = useState<AdminAttemptSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState('');
  const [toast, setToast] = useState('');

  // Bộ lọc Tab Đề thi
  const [examFilterStudent, setExamFilterStudent] = useState<string>('');
  const [examFilterSubject, setExamFilterSubject] = useState<string>('');

  // Trạng thái soạn / sửa / xem trước / xóa Đề thi
  const [editorMode, setEditorMode] = useState<{
    open: boolean;
    editingExamId: number | null;
    studentId: number;
    initialJsonText: string;
  }>({
    open: false,
    editingExamId: null,
    studentId: 0,
    initialJsonText: '',
  });
  const [previewDetail, setPreviewDetail] = useState<AdminExamDetail | null>(null);
  const [loadingExamActionId, setLoadingExamActionId] = useState<number | null>(null);
  const [confirmDeleteExam, setConfirmDeleteExam] = useState<AdminExamListItem | null>(null);
  const [deletingExam, setDeletingExam] = useState(false);

  // Bộ lọc Tab Lịch sử
  const [attemptFilterStudent, setAttemptFilterStudent] = useState<string>('');
  const [attemptFilterSubject, setAttemptFilterSubject] = useState<string>('');
  const [attemptPendingOnly, setAttemptPendingOnly] = useState(false);

  // Quản lý Hồ sơ học sinh
  const [newStudentName, setNewStudentName] = useState('');
  const [newStudentGrade, setNewStudentGrade] = useState<number>(2);
  const [creatingStudent, setCreatingStudent] = useState(false);
  const [editingStudentId, setEditingStudentId] = useState<number | null>(null);
  const [editStudentName, setEditStudentName] = useState('');
  const [editStudentGrade, setEditStudentGrade] = useState<number>(2);
  const [savingStudent, setSavingStudent] = useState(false);
  const [confirmDeleteStudent, setConfirmDeleteStudent] = useState<StudentRecord | null>(null);
  const [deletingStudent, setDeletingStudent] = useState(false);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((curr) => (curr === message ? '' : curr));
    }, 4000);
  }, []);

  const handleApiError = useCallback(
    (err: unknown, fallback: string) => {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          onAuthChange(false);
          setPinModalOpen(true);
        }
        setErrorBanner(err.message);
      } else {
        setErrorBanner(fallback);
      }
    },
    [onAuthChange]
  );

  const loadAllAdminData = useCallback(async () => {
    setLoading(true);
    setErrorBanner('');
    try {
      const [studentsRes, examsRes, attemptsRes] = await Promise.all([
        getAdminStudents(),
        getAdminExams(),
        getAdminAttempts(),
      ]);
      setStudents(studentsRes.students);
      setExams(examsRes.exams);
      setAttempts(attemptsRes.attempts);
    } catch (err) {
      handleApiError(err, 'Không thể tải dữ liệu quản trị lúc này.');
    } finally {
      setLoading(false);
    }
  }, [handleApiError]);

  useEffect(() => {
    if (!authChecked) return;
    if (!isParent) {
      setPinModalOpen(true);
      return;
    }
    setPinModalOpen(false);
    void loadAllAdminData();
  }, [authChecked, isParent, loadAllAdminData]);

  // Danh sách môn học duy nhất cho bộ lọc
  const examSubjects = useMemo(() => {
    const set = new Set<string>();
    exams.forEach((e) => set.add(e.subject));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [exams]);

  const attemptSubjects = useMemo(() => {
    const set = new Set<string>();
    attempts.forEach((a) => set.add(a.subject));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [attempts]);

  const filteredExams = useMemo(() => {
    return exams.filter((e) => {
      if (examFilterStudent && String(e.student_id) !== examFilterStudent) return false;
      if (examFilterSubject && e.subject !== examFilterSubject) return false;
      return true;
    });
  }, [exams, examFilterStudent, examFilterSubject]);

  const filteredAttempts = useMemo(() => {
    return attempts.filter((a) => {
      if (attemptFilterStudent && String(a.student_id) !== attemptFilterStudent) return false;
      if (attemptFilterSubject && a.subject !== attemptFilterSubject) return false;
      if (attemptPendingOnly && a.status !== 'pending_ai') return false;
      return true;
    });
  }, [attempts, attemptFilterStudent, attemptFilterSubject, attemptPendingOnly]);

  const pendingAttemptsCount = useMemo(
    () => attempts.filter((a) => a.status === 'pending_ai').length,
    [attempts]
  );

  // Thao tác Đề thi
  const handleOpenCreateExam = () => {
    const defaultStudentId = examFilterStudent
      ? Number(examFilterStudent)
      : students[0]?.id ?? 0;
    setEditorMode({
      open: true,
      editingExamId: null,
      studentId: defaultStudentId,
      initialJsonText: '',
    });
  };

  const handleOpenEditExam = async (examId: number) => {
    setLoadingExamActionId(examId);
    setErrorBanner('');
    try {
      const detail = await getAdminExamDetail(examId);
      setEditorMode({
        open: true,
        editingExamId: detail.id,
        studentId: detail.student_id,
        initialJsonText: JSON.stringify(detail.exam_json, null, 2),
      });
    } catch (err) {
      handleApiError(err, 'Không thể tải nội dung đề thi để chỉnh sửa.');
    } finally {
      setLoadingExamActionId(null);
    }
  };

  const handleOpenPreviewExam = async (examId: number) => {
    setLoadingExamActionId(examId);
    setErrorBanner('');
    try {
      const detail = await getAdminExamDetail(examId);
      setPreviewDetail(detail);
    } catch (err) {
      handleApiError(err, 'Không thể tải bản xem trước đề thi.');
    } finally {
      setLoadingExamActionId(null);
    }
  };

  const handleConfirmDeleteExam = async () => {
    if (!confirmDeleteExam || deletingExam) return;
    setDeletingExam(true);
    try {
      await deleteAdminExam(confirmDeleteExam.id);
      const deletedTitle = confirmDeleteExam.title;
      setConfirmDeleteExam(null);
      await loadAllAdminData();
      showToast(`Đã xóa đề "${deletedTitle}".`);
    } catch (err) {
      handleApiError(err, 'Không thể xóa đề thi này.');
    } finally {
      setDeletingExam(false);
    }
  };

  // Thao tác Hồ sơ học sinh
  const handleCreateStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newStudentName.trim();
    if (!trimmed || creatingStudent) return;

    setCreatingStudent(true);
    setErrorBanner('');
    try {
      await createAdminStudent({ name: trimmed, grade: newStudentGrade });
      setNewStudentName('');
      await loadAllAdminData();
      showToast(`Đã thêm hồ sơ "${trimmed} — Lớp ${newStudentGrade}".`);
    } catch (err) {
      handleApiError(err, 'Không thể thêm hồ sơ học sinh mới.');
    } finally {
      setCreatingStudent(false);
    }
  };

  const startEditStudent = (student: StudentRecord) => {
    setEditingStudentId(student.id);
    setEditStudentName(student.name);
    setEditStudentGrade(student.grade);
  };

  const handleSaveStudent = async (id: number) => {
    const trimmed = editStudentName.trim();
    if (!trimmed || savingStudent) return;

    setSavingStudent(true);
    setErrorBanner('');
    try {
      await updateAdminStudent(id, { name: trimmed, grade: editStudentGrade });
      setEditingStudentId(null);
      await loadAllAdminData();
      showToast('Đã cập nhật thông tin học sinh.');
    } catch (err) {
      handleApiError(err, 'Không thể cập nhật thông tin học sinh.');
    } finally {
      setSavingStudent(false);
    }
  };

  const handleConfirmDeleteStudent = async () => {
    if (!confirmDeleteStudent || deletingStudent) return;
    setDeletingStudent(true);
    try {
      await deleteAdminStudent(confirmDeleteStudent.id);
      const removedName = confirmDeleteStudent.name;
      setConfirmDeleteStudent(null);
      await loadAllAdminData();
      showToast(`Đã xóa hồ sơ "${removedName}".`);
    } catch (err) {
      handleApiError(err, 'Không thể xóa hồ sơ học sinh này.');
    } finally {
      setDeletingStudent(false);
    }
  };

  const handleLogout = async () => {
    try {
      await logoutParent();
    } catch {
      // Bỏ qua lỗi mạng khi đăng xuất cục bộ
    }
    onAuthChange(false);
    navigate('/');
  };

  // Khi đang kiểm tra phiên hoặc chưa mở khóa PIN
  if (!authChecked) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#F8FAFC] px-4">
        <div className="rounded-2xl border border-[#E2E8F0] bg-white px-6 py-5 text-sm text-[#475569]">
          Đang kiểm tra phiên đăng nhập...
        </div>
      </div>
    );
  }

  if (!isParent) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-[#F8FAFC] px-4 text-center">
        <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#EFF6FF] text-2xl">
            🔒
          </div>
          <h1 className="mt-4 text-xl font-bold text-[#0F172A]">Góc Phụ huynh</h1>
          <p className="mt-1.5 text-sm text-[#475569]">
            Khu vực này cần mã PIN Phụ huynh để đảm bảo an toàn cho đề thi và kết quả học tập.
          </p>
          <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
            <button
              type="button"
              onClick={() => setPinModalOpen(true)}
              className="h-11 rounded-xl bg-[#2563EB] px-5 text-sm font-semibold text-white hover:bg-[#1D4ED8]"
            >
              Nhập mã PIN
            </button>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="h-11 rounded-xl border border-[#E2E8F0] bg-white px-5 text-sm font-medium text-[#475569] hover:bg-[#F8FAFC]"
            >
              Về trang Học sinh
            </button>
          </div>
        </div>

        <PinModal
          open={pinModalOpen}
          onClose={() => setPinModalOpen(false)}
          onSuccess={() => {
            onAuthChange(true);
            setPinModalOpen(false);
          }}
        />
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-[#F8FAFC] pb-12">
      {/* Thanh tiêu đề Góc Phụ huynh */}
      <header className="sticky top-0 z-20 border-b border-[#E2E8F0] bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-lg">
              ⚙️
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold text-[#0F172A] sm:text-lg">
                Góc Phụ huynh
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="h-10 rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm font-medium text-[#334155] hover:bg-[#F8FAFC]"
            >
              Về trang Học sinh
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="h-10 rounded-xl border border-[#FCA5A5] bg-white px-3 text-sm font-medium text-[#DC2626] hover:bg-[#FEE2E2]"
            >
              Đăng xuất
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pt-5 sm:px-6">
        {/* Thông báo thành công / lỗi */}
        {toast && (
          <div className="mb-4 rounded-xl border border-[#86EFAC] bg-[#DCFCE7] px-4 py-3 text-sm font-medium text-[#15803D]">
            ✓ {toast}
          </div>
        )}

        {errorBanner && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[#FCA5A5] bg-[#FEE2E2] px-4 py-3 text-sm font-medium text-[#DC2626]">
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner('')}
              className="text-xs font-bold underline"
            >
              Đóng
            </button>
          </div>
        )}

        {/* 4 Tab chính */}
        <div className="mb-5 flex gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => {
              setActiveTab('exams');
              setEditorMode((prev) => ({ ...prev, open: false }));
            }}
            className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
              activeTab === 'exams'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Đề thi ({exams.length})
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('attempts');
              setEditorMode((prev) => ({ ...prev, open: false }));
            }}
            className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
              activeTab === 'attempts'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Lịch sử &amp; Chấm điểm ({attempts.length})
            {pendingAttemptsCount > 0 && (
              <span className="ml-1.5 inline-flex items-center rounded-full bg-[#FEF3C7] px-2 py-0.5 text-xs font-bold text-[#B45309]">
                {pendingAttemptsCount} chờ chấm
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('planner');
              setEditorMode((prev) => ({ ...prev, open: false }));
            }}
            className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
              activeTab === 'planner'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Dặn dò &amp; TKB
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('students');
              setEditorMode((prev) => ({ ...prev, open: false }));
            }}
            className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
              activeTab === 'students'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Hồ sơ các con ({students.length})
          </button>
        </div>

        {/* TAB 1: QUẢN LÝ ĐỀ THI */}
        {activeTab === 'exams' && (
          <>
            {editorMode.open ? (
              <ExamJsonEditor
                students={students}
                initialStudentId={editorMode.studentId}
                editingExamId={editorMode.editingExamId}
                initialJsonText={editorMode.initialJsonText}
                onCancel={() => setEditorMode((prev) => ({ ...prev, open: false }))}
                onSaved={(message) => {
                  setEditorMode((prev) => ({ ...prev, open: false }));
                  void loadAllAdminData();
                  showToast(message);
                }}
              />
            ) : (
              <div className="space-y-4">
                {/* Thanh bộ lọc + nút Thêm đề mới */}
                <div className="flex flex-col gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                    <select
                      value={examFilterStudent}
                      onChange={(e) => setExamFilterStudent(e.target.value)}
                      className="h-11 rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                    >
                      <option value="">Tất cả các con</option>
                      {students.map((s) => (
                        <option key={s.id} value={String(s.id)}>
                          {s.name} (Lớp {s.grade})
                        </option>
                      ))}
                    </select>

                    <select
                      value={examFilterSubject}
                      onChange={(e) => setExamFilterSubject(e.target.value)}
                      className="h-11 rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                    >
                      <option value="">Tất cả môn học</option>
                      {examSubjects.map((subj) => (
                        <option key={subj} value={subj}>
                          {subj}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={handleOpenCreateExam}
                    className="h-11 rounded-xl bg-[#2563EB] px-5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1D4ED8] active:scale-[0.99]"
                  >
                    + Thêm đề mới (Dán JSON)
                  </button>
                </div>

                {/* Danh sách đề */}
                {loading ? (
                  <div className="space-y-3">
                    {[1, 2, 3].map((i) => (
                      <div
                        key={i}
                        className="h-24 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white"
                      />
                    ))}
                  </div>
                ) : filteredExams.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white p-10 text-center">
                    <div className="text-4xl">📝</div>
                    <p className="mt-3 text-base font-semibold text-[#0F172A]">
                      Chưa có đề thi nào phù hợp
                    </p>
                    <p className="mt-1 text-sm text-[#475569]">
                      Bấm nút &quot;+ Thêm đề mới (Dán JSON)&quot; để nạp đề cương ôn tập cho con nhé.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {filteredExams.map((exam) => {
                      const busy = loadingExamActionId === exam.id;
                      return (
                        <div
                          key={exam.id}
                          className="flex flex-col justify-between gap-4 rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs"
                        >
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getSubjectBadgeClasses(exam.subject)}`}
                              >
                                {exam.subject}
                              </span>
                              <span className="rounded-full bg-[#F1F5F9] px-2.5 py-0.5 text-xs font-medium text-[#334155]">
                                {exam.student_name} • Lớp {exam.student_grade}
                              </span>
                            </div>

                            <h3 className="mt-2.5 text-base font-bold text-[#0F172A]">
                              {exam.title}
                            </h3>
                            <p className="mt-1 text-xs text-[#475569]">
                              {exam.question_count} câu hỏi • {formatTimeLimitVi(exam.time_limit)} • Tạo lúc{' '}
                              {formatDateTimeVi(exam.created_at)}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 border-t border-[#F1F5F9] pt-3">
                            <button
                              type="button"
                              onClick={() => void handleOpenPreviewExam(exam.id)}
                              disabled={busy}
                              className="h-9 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-semibold text-[#334155] hover:bg-[#F1F5F9] disabled:opacity-50"
                            >
                              Xem trước
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleOpenEditExam(exam.id)}
                              disabled={busy}
                              className="h-9 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] disabled:opacity-50"
                            >
                              {busy ? 'Đang mở...' : 'Sửa đề'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteExam(exam)}
                              disabled={busy}
                              className="ml-auto h-9 rounded-lg border border-[#FCA5A5] bg-white px-3 text-xs font-semibold text-[#DC2626] hover:bg-[#FEE2E2] disabled:opacity-50"
                            >
                              Xóa
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* TAB 2: LỊCH SỬ & CHẤM ĐIỂM */}
        {activeTab === 'attempts' && (
          <div className="space-y-4">
            <div className="flex flex-col gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <select
                  value={attemptFilterStudent}
                  onChange={(e) => setAttemptFilterStudent(e.target.value)}
                  className="h-11 rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                >
                  <option value="">Tất cả các con</option>
                  {students.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.name} (Lớp {s.grade})
                    </option>
                  ))}
                </select>

                <select
                  value={attemptFilterSubject}
                  onChange={(e) => setAttemptFilterSubject(e.target.value)}
                  className="h-11 rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                >
                  <option value="">Tất cả môn học</option>
                  {attemptSubjects.map((subj) => (
                    <option key={subj} value={subj}>
                      {subj}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => setAttemptPendingOnly((prev) => !prev)}
                className={`h-11 rounded-xl border px-4 text-sm font-semibold transition ${
                  attemptPendingOnly
                    ? 'border-[#D97706] bg-[#FEF3C7] text-[#B45309]'
                    : 'border-[#CBD5E1] bg-white text-[#475569] hover:bg-[#F8FAFC]'
                }`}
              >
                {attemptPendingOnly ? '✓ Đang lọc: Bài chờ chấm tự luận' : 'Chỉ xem bài chờ chấm tự luận'}
              </button>
            </div>

            {loading ? (
              <div className="h-40 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white" />
            ) : filteredAttempts.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white p-10 text-center">
                <div className="text-4xl">📊</div>
                <p className="mt-3 text-base font-semibold text-[#0F172A]">
                  Chưa có bài làm nào phù hợp
                </p>
                <p className="mt-1 text-sm text-[#475569]">
                  Khi các con nộp bài, kết quả và điểm tự luận sẽ xuất hiện tại đây.
                </p>
              </div>
            ) : (
              <>
                {/* Bảng gọn trên PC / Tablet */}
                <div className="hidden overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white md:block">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                        <th className="px-4 py-3">Ngày giờ</th>
                        <th className="px-4 py-3">Học sinh</th>
                        <th className="px-4 py-3">Môn &amp; Tên đề</th>
                        <th className="px-4 py-3">Điểm</th>
                        <th className="px-4 py-3">Trạng thái</th>
                        <th className="px-4 py-3 text-right">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {filteredAttempts.map((item) => (
                        <tr key={item.id} className="hover:bg-[#F8FAFC]">
                          <td className="whitespace-nowrap px-4 py-3.5 text-xs text-[#475569]">
                            {formatDateTimeVi(item.created_at)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 font-semibold text-[#0F172A]">
                            {item.student_name}{' '}
                            <span className="text-xs font-normal text-[#64748B]">
                              (Lớp {item.student_grade})
                            </span>
                          </td>
                          <td className="px-4 py-3.5">
                            <span
                              className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${getSubjectBadgeClasses(item.subject)}`}
                            >
                              {item.subject}
                            </span>
                            <div className="mt-1 font-medium text-[#0F172A]">
                              {item.exam_title}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5">
                            <span
                              className={`inline-flex rounded-lg border px-2.5 py-1 text-sm font-bold ${getScoreColorClasses(item.score)}`}
                            >
                              {formatScoreVi(item.score)} / 10
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5">
                            {item.status === 'pending_ai' ? (
                              <span className="inline-flex rounded-full bg-[#FEF3C7] px-2.5 py-1 text-xs font-semibold text-[#B45309]">
                                Chờ chấm tự luận
                              </span>
                            ) : (
                              <span className="inline-flex rounded-full bg-[#DCFCE7] px-2.5 py-1 text-xs font-semibold text-[#15803D]">
                                Đã chấm xong
                              </span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 text-right">
                            <button
                              type="button"
                              onClick={() => navigate(`/ket-qua/${item.id}`)}
                              className="h-9 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE]"
                            >
                              Xem &amp; Sửa điểm
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Dạng thẻ dọc trên Điện thoại */}
                <div className="space-y-3 md:hidden">
                  {filteredAttempts.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span
                            className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${getSubjectBadgeClasses(item.subject)}`}
                          >
                            {item.subject}
                          </span>
                          <p className="mt-1 text-xs text-[#64748B]">
                            {item.student_name} (Lớp {item.student_grade}) •{' '}
                            {formatDateTimeVi(item.created_at)}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 rounded-lg border px-2.5 py-1 text-sm font-bold ${getScoreColorClasses(item.score)}`}
                        >
                          {formatScoreVi(item.score)}
                        </span>
                      </div>

                      <h3 className="mt-2 text-sm font-bold text-[#0F172A]">
                        {item.exam_title}
                      </h3>

                      <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#F1F5F9] pt-3">
                        {item.status === 'pending_ai' ? (
                          <span className="rounded-full bg-[#FEF3C7] px-2.5 py-1 text-xs font-semibold text-[#B45309]">
                            Chờ chấm tự luận
                          </span>
                        ) : (
                          <span className="rounded-full bg-[#DCFCE7] px-2.5 py-1 text-xs font-semibold text-[#15803D]">
                            Đã chấm xong
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() => navigate(`/ket-qua/${item.id}`)}
                          className="h-9 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 text-xs font-semibold text-[#1D4ED8]"
                        >
                          Xem &amp; Sửa điểm
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 3: DẶN DÒ & THỜI KHÓA BIỂU */}
        {activeTab === 'planner' && (
          <AdminPlannerTab
            students={students}
            onToast={showToast}
            onApiError={handleApiError}
          />
        )}

        {/* TAB 4: HỒ SƠ CÁC CON */}
        {activeTab === 'students' && (
          <div className="space-y-4">
            {/* Form thêm hồ sơ mới */}
            <form
              onSubmit={(e) => void handleCreateStudent(e)}
              className="rounded-2xl border border-[#E2E8F0] bg-white p-4 sm:p-5"
            >
              <h2 className="text-base font-bold text-[#0F172A]">
                + Thêm hồ sơ con mới
              </h2>
              <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <label
                    htmlFor="new-student-name"
                    className="block text-xs font-semibold text-[#475569]"
                  >
                    Tên con
                  </label>
                  <input
                    id="new-student-name"
                    type="text"
                    value={newStudentName}
                    onChange={(e) => setNewStudentName(e.target.value)}
                    placeholder="VD: Thuận Phát, Bé Út..."
                    maxLength={60}
                    className="mt-1 h-11 w-full rounded-xl border border-[#CBD5E1] px-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                  />
                </div>

                <div className="w-full sm:w-36">
                  <label
                    htmlFor="new-student-grade"
                    className="block text-xs font-semibold text-[#475569]"
                  >
                    Khối lớp
                  </label>
                  <select
                    id="new-student-grade"
                    value={newStudentGrade}
                    onChange={(e) => setNewStudentGrade(Number(e.target.value))}
                    className="mt-1 h-11 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                  >
                    {Array.from({ length: 12 }, (_, i) => i + 1).map((g) => (
                      <option key={g} value={g}>
                        Lớp {g}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={creatingStudent || newStudentName.trim().length === 0}
                  className="h-11 rounded-xl bg-[#2563EB] px-5 text-sm font-semibold text-white hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:bg-[#93C5FD]"
                >
                  {creatingStudent ? 'Đang thêm...' : 'Thêm hồ sơ'}
                </button>
              </div>
              <p className="mt-2 text-xs text-[#64748B]">
                Mẹo: Với hồ sơ từ Lớp 5 trở xuống, giao diện làm bài sẽ tự động phóng to chữ và nút bấm để bé dễ đọc, dễ chạm.
              </p>
            </form>

            {/* Danh sách hồ sơ */}
            <div className="space-y-3">
              {students.map((student) => {
                const isEditing = editingStudentId === student.id;
                return (
                  <div
                    key={student.id}
                    className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs"
                  >
                    {isEditing ? (
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                        <input
                          type="text"
                          value={editStudentName}
                          onChange={(e) => setEditStudentName(e.target.value)}
                          maxLength={60}
                          className="h-10 flex-1 rounded-xl border border-[#CBD5E1] px-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                        />
                        <select
                          value={editStudentGrade}
                          onChange={(e) => setEditStudentGrade(Number(e.target.value))}
                          className="h-10 rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A]"
                        >
                          {Array.from({ length: 12 }, (_, i) => i + 1).map((g) => (
                            <option key={g} value={g}>
                              Lớp {g}
                            </option>
                          ))}
                        </select>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleSaveStudent(student.id)}
                            disabled={savingStudent || editStudentName.trim().length === 0}
                            className="h-10 rounded-xl bg-[#16A34A] px-4 text-xs font-semibold text-white hover:bg-[#15803D] disabled:opacity-50"
                          >
                            {savingStudent ? 'Đang lưu...' : 'Lưu'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingStudentId(null)}
                            disabled={savingStudent}
                            className="h-10 rounded-xl border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-[#475569]"
                          >
                            Hủy
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="text-base font-bold text-[#0F172A]">
                            {student.name}
                          </div>
                          <div className="mt-0.5 text-xs text-[#475569]">
                            Lớp {student.grade}{' '}
                            {student.grade <= 5
                              ? '• Chế độ chữ lớn Tiểu học'
                              : '• Chế độ tiêu chuẩn THCS/THPT'}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => startEditStudent(student)}
                            className="h-9 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE]"
                          >
                            Sửa tên / lớp
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteStudent(student)}
                            className="h-9 rounded-lg border border-[#FCA5A5] bg-white px-3 text-xs font-semibold text-[#DC2626] hover:bg-[#FEE2E2]"
                          >
                            Xóa
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>

      {/* Modal Xem trước Đề thi */}
      {previewDetail && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={() => setPreviewDetail(null)}
        >
          <div
            className="flex max-h-[88dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-4">
              <h2 className="text-lg font-bold text-[#0F172A]">Xem trước đề thi</h2>
              <button
                type="button"
                onClick={() => setPreviewDetail(null)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#475569] hover:bg-[#F1F5F9]"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              <ExamPreviewContent exam={previewDetail.exam_json} />
            </div>
          </div>
        </div>
      )}

      {/* Modal Xác nhận xóa Đề thi */}
      {confirmDeleteExam && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xl">
            <h2 className="text-lg font-bold text-[#0F172A]">Xóa đề thi này?</h2>
            <p className="mt-2 text-sm text-[#475569]">
              Đề <strong className="text-[#0F172A]">&quot;{confirmDeleteExam.title}&quot;</strong> và
              lịch sử làm bài của đề này sẽ bị xóa vĩnh viễn.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteExam(null)}
                disabled={deletingExam}
                className="h-10 rounded-xl border border-[#E2E8F0] bg-white px-4 text-sm font-medium text-[#475569]"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteExam()}
                disabled={deletingExam}
                className="h-10 rounded-xl bg-[#DC2626] px-4 text-sm font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50"
              >
                {deletingExam ? 'Đang xóa...' : 'Xác nhận xóa'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Xác nhận xóa Hồ sơ Học sinh */}
      {confirmDeleteStudent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xl">
            <h2 className="text-lg font-bold text-[#0F172A]">Xóa hồ sơ học sinh?</h2>
            <p className="mt-2 text-sm text-[#475569]">
              Toàn bộ đề thi và lịch sử làm bài của{' '}
              <strong className="text-[#0F172A]">{confirmDeleteStudent.name}</strong> cũng sẽ bị
              xóa theo. Bạn có chắc chắn không?
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteStudent(null)}
                disabled={deletingStudent}
                className="h-10 rounded-xl border border-[#E2E8F0] bg-white px-4 text-sm font-medium text-[#475569]"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteStudent()}
                disabled={deletingStudent}
                className="h-10 rounded-xl bg-[#DC2626] px-4 text-sm font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50"
              >
                {deletingStudent ? 'Đang xóa...' : 'Xác nhận xóa'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
