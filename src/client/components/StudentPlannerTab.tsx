import { useMemo, useState } from 'react';
import type {
  DailyHabitWithStatus,
  NoteCategory,
  StudentPlannerResponse,
  TeacherNoteRecord,
  TimetableDayKey,
} from '../../shared/types';
import { ApiError, toggleStudentHabit, toggleStudentNote } from '../lib/api';

interface StudentPlannerTabProps {
  studentId: number;
  isElementary: boolean;
  planner: StudentPlannerResponse | null;
  loading: boolean;
  error: string;
  onReloadWeek: (weekStart?: string) => Promise<void>;
  onPlannerChange: (next: StudentPlannerResponse) => void;
}

type PlannerViewMode = 'today' | 'week';
type StudentNoteFilter = 'pending' | 'done';

const WEEK_DAYS: Array<{ key: TimetableDayKey; offset: number; label: string; shortLabel: string }> = [
  { key: '2', offset: 0, label: 'Thứ 2', shortLabel: 'T2' },
  { key: '3', offset: 1, label: 'Thứ 3', shortLabel: 'T3' },
  { key: '4', offset: 2, label: 'Thứ 4', shortLabel: 'T4' },
  { key: '5', offset: 3, label: 'Thứ 5', shortLabel: 'T5' },
  { key: '6', offset: 4, label: 'Thứ 6', shortLabel: 'T6' },
];

const CATEGORY_STYLE: Record<
  NoteCategory,
  { label: string; badgeClass: string; borderClass: string }
> = {
  exam: {
    label: 'Kiểm tra / Khảo bài',
    badgeClass: 'border-[#FCA5A5] bg-[#FEE2E2] text-[#B91C1C]',
    borderClass: 'border-l-4 border-l-[#EF4444]',
  },
  homework: {
    label: 'Bài tập / Ôn bài',
    badgeClass: 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]',
    borderClass: 'border-l-4 border-l-[#3B82F6]',
  },
  bring: {
    label: 'Chuẩn bị / Mang đồ dùng',
    badgeClass: 'border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9]',
    borderClass: 'border-l-4 border-l-[#8B5CF6]',
  },
  other: {
    label: 'Thông báo khác',
    badgeClass: 'border-[#CBD5E1] bg-[#F1F5F9] text-[#475569]',
    borderClass: 'border-l-4 border-l-[#94A3B8]',
  },
};

function parseIsoDateUtc(iso: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function addDaysIso(iso: string, days: number): string {
  const dt = parseIsoDateUtc(iso);
  if (!dt) return iso;
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function getMondayOfIso(iso: string): string {
  const dt = parseIsoDateUtc(iso);
  if (!dt) return iso;
  const day = dt.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

function formatDateViFull(iso: string): string {
  const dt = parseIsoDateUtc(iso);
  if (!dt) return iso;
  const weekdays = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  const wd = weekdays[dt.getUTCDay()] ?? '';
  const d = String(dt.getUTCDate()).padStart(2, '0');
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const y = dt.getUTCFullYear();
  return `${wd}, ${d}/${m}/${y}`;
}

function formatDateShort(iso: string): string {
  const dt = parseIsoDateUtc(iso);
  if (!dt) return iso;
  const d = String(dt.getUTCDate()).padStart(2, '0');
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  return `${d}/${m}`;
}

function normalizeSubjectKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
}

function getNextSchoolDay(todayIso: string): { key: TimetableDayKey; heading: string } {
  const dt = parseIsoDateUtc(todayIso);
  const dow = dt ? dt.getUTCDay() : 1; // 0=CN, 1=T2..5=T6, 6=T7
  switch (dow) {
    case 1:
      return { key: '3', heading: 'Ngày mai — Thứ 3' };
    case 2:
      return { key: '4', heading: 'Ngày mai — Thứ 4' };
    case 3:
      return { key: '5', heading: 'Ngày mai — Thứ 5' };
    case 4:
      return { key: '6', heading: 'Ngày mai — Thứ 6' };
    default:
      return { key: '2', heading: 'Ngày học kế tiếp — Thứ 2' };
  }
}

function getDefaultMobileDayKey(todayIso: string): TimetableDayKey {
  const dt = parseIsoDateUtc(todayIso);
  const dow = dt ? dt.getUTCDay() : 1;
  if (dow === 2) return '3';
  if (dow === 3) return '4';
  if (dow === 4) return '5';
  if (dow === 5) return '6';
  return '2';
}

function computePendingCount(
  habits: DailyHabitWithStatus[],
  notes: TeacherNoteRecord[]
): number {
  return (
    habits.filter((h) => !h.completed_today).length +
    notes.filter((n) => n.is_done === 0).length
  );
}

export default function StudentPlannerTab({
  studentId,
  isElementary,
  planner,
  loading,
  error,
  onReloadWeek,
  onPlannerChange,
}: StudentPlannerTabProps) {
  const [viewMode, setViewMode] = useState<PlannerViewMode>('today');
  const [noteFilter, setNoteFilter] = useState<StudentNoteFilter>('pending');
  const [mobileDayTab, setMobileDayTab] = useState<TimetableDayKey | 'all'>(() =>
    planner ? getDefaultMobileDayKey(planner.today) : '2'
  );
  const [busyHabitId, setBusyHabitId] = useState<number | null>(null);
  const [busyNoteId, setBusyNoteId] = useState<number | null>(null);
  const [actionError, setActionError] = useState('');

  // Tự động nhận diện các môn chỉ học 1 ngày/tuần
  const oncePerWeekSubjectKeys = useMemo(() => {
    const onceSet = new Set<string>();
    if (!planner) return onceSet;
    const daysBySubject = new Map<string, Set<TimetableDayKey>>();
    for (const { key } of WEEK_DAYS) {
      for (const subject of planner.timetable.schedule[key] ?? []) {
        const norm = normalizeSubjectKey(subject);
        if (!norm) continue;
        const set = daysBySubject.get(norm) ?? new Set<TimetableDayKey>();
        set.add(key);
        daysBySubject.set(norm, set);
      }
    }
    for (const [subjKey, daySet] of daysBySubject.entries()) {
      if (daySet.size === 1) {
        onceSet.add(subjKey);
      }
    }
    return onceSet;
  }, [planner]);

  const upcomingExams = useMemo(() => {
    if (!planner) return [];
    return planner.notes.filter((n) => n.category === 'exam' && n.is_done === 0);
  }, [planner]);

  const pendingOtherNotes = useMemo(() => {
    if (!planner) return [];
    return planner.notes.filter((n) => n.is_done === 0 && n.category !== 'exam');
  }, [planner]);

  const completedNotes = useMemo(() => {
    if (!planner) return [];
    return planner.notes.filter((n) => n.is_done === 1);
  }, [planner]);

  // Gom nhóm Bài tập & Dặn dò theo ngày hạn (ưu tiên due_date, nếu không có dùng assigned_date)
  const groupedDisplayedNotes = useMemo(() => {
    const list = noteFilter === 'pending' ? pendingOtherNotes : completedNotes;
    const map = new Map<string, TeacherNoteRecord[]>();
    for (const note of list) {
      const groupKey = note.due_date || note.assigned_date;
      const arr = map.get(groupKey) ?? [];
      arr.push(note);
      map.set(groupKey, arr);
    }
    const entries = Array.from(map.entries());
    entries.sort(([a], [b]) =>
      noteFilter === 'pending' ? a.localeCompare(b) : b.localeCompare(a)
    );
    return entries;
  }, [noteFilter, pendingOtherNotes, completedNotes]);

  const handleToggleHabit = async (habit: DailyHabitWithStatus) => {
    if (!planner || busyHabitId !== null) return;
    setBusyHabitId(habit.id);
    setActionError('');
    try {
      const res = await toggleStudentHabit(studentId, habit.id, planner.today);
      const nextHabits = planner.habits.map((h) =>
        h.id === habit.id
          ? { ...h, completed_today: res.completed, completed_at: res.completed_at }
          : h
      );
      onPlannerChange({
        ...planner,
        habits: nextHabits,
        pending_count: computePendingCount(nextHabits, planner.notes),
      });
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : 'Không thể lưu trạng thái việc mỗi ngày. Con thử bấm lại nhé.'
      );
    } finally {
      setBusyHabitId(null);
    }
  };

  const handleToggleNote = async (note: TeacherNoteRecord) => {
    if (!planner || busyNoteId !== null) return;
    setBusyNoteId(note.id);
    setActionError('');
    try {
      const res = await toggleStudentNote(studentId, note.id);
      if (res.note) {
        const nextNotes = planner.notes.map((n) => (n.id === note.id ? res.note! : n));
        onPlannerChange({
          ...planner,
          notes: nextNotes,
          pending_count: computePendingCount(planner.habits, nextNotes),
        });
      }
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : 'Không thể lưu trạng thái dặn dò. Con thử bấm lại nhé.'
      );
    } finally {
      setBusyNoteId(null);
    }
  };

  if (loading && !planner) {
    return (
      <div className="mt-5 space-y-4">
        <div className="h-28 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white" />
        <div className="h-44 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white" />
      </div>
    );
  }

  if (error && !planner) {
    return (
      <div className="mt-5 rounded-2xl border border-[#FCA5A5] bg-[#FEE2E2] p-6 text-center">
        <p className="text-sm font-medium text-[#DC2626]">{error}</p>
        <button
          type="button"
          onClick={() => void onReloadWeek()}
          className={`mt-3 rounded-xl bg-[#DC2626] px-5 font-semibold text-white hover:bg-[#B91C1C] ${
            isElementary ? 'h-14 text-base' : 'h-12 text-sm'
          }`}
        >
          Thử tải lại
        </button>
      </div>
    );
  }

  if (!planner) {
    return null;
  }

  const nextSchoolDay = getNextSchoolDay(planner.today);
  const nextDaySubjects = planner.timetable.schedule[nextSchoolDay.key] ?? [];
  const currentMonday = getMondayOfIso(planner.today);
  const weekFriday = addDaysIso(planner.week_start, 4);
  const completedHabitsCount = planner.habits.filter((h) => h.completed_today).length;

  const touchButtonHeight = isElementary ? 'min-h-14' : 'min-h-12';
  const bodyTextSize = isElementary ? 'text-lg' : 'text-base';
  const headingTextSize = isElementary ? 'text-xl' : 'text-lg';

  const renderNoteChecklistItem = (note: TeacherNoteRecord, compact = false) => {
    const style = CATEGORY_STYLE[note.category] ?? CATEGORY_STYLE.other;
    const isDone = note.is_done === 1;
    const isBusy = busyNoteId === note.id;

    return (
      <button
        key={note.id}
        type="button"
        onClick={() => void handleToggleNote(note)}
        disabled={isBusy}
        className={`flex w-full items-start gap-3 rounded-2xl border border-[#E2E8F0] text-left transition active:scale-[0.99] disabled:opacity-60 ${
          style.borderClass
        } ${touchButtonHeight} ${compact ? 'p-3' : 'p-4'} ${
          isDone
            ? 'bg-[#F8FAFC] opacity-75'
            : note.category === 'exam'
              ? 'bg-[#FFF5F5] hover:bg-[#FEE2E2]/60'
              : 'bg-white hover:bg-[#F8FAFC]'
        }`}
      >
        <span
          aria-hidden="true"
          className={`mt-0.5 flex shrink-0 items-center justify-center rounded-lg border-2 font-bold transition ${
            isElementary ? 'h-7 w-7 text-base' : 'h-6 w-6 text-sm'
          } ${
            isDone
              ? 'border-[#16A34A] bg-[#16A34A] text-white'
              : 'border-[#94A3B8] bg-white text-transparent'
          }`}
        >
          ✓
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-bold ${style.badgeClass}`}
            >
              {style.label}
            </span>
            {note.subject && (
              <span className="inline-flex rounded-full bg-[#F1F5F9] px-2 py-0.5 text-xs font-semibold text-[#334155]">
                {note.subject}
              </span>
            )}
          </div>

          <p
            className={`mt-1.5 font-semibold leading-snug ${
              compact ? (isElementary ? 'text-base' : 'text-sm') : bodyTextSize
            } ${isDone ? 'text-[#64748B] line-through' : 'text-[#0F172A]'}`}
          >
            {note.content}
          </p>

          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-[#64748B]">
            <span>Cô dặn: {formatDateShort(note.assigned_date)}</span>
            {note.due_date && (
              <span className="font-bold text-[#B91C1C]">
                Hạn / KT: {formatDateViFull(note.due_date)}
              </span>
            )}
          </div>
        </div>
      </button>
    );
  };

  return (
    <div className="mt-5 space-y-5">
      {/* Thanh chuyển 2 góc nhìn: Hôm nay & Sắp tới | Xem theo tuần */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="grid grid-cols-2 gap-2 rounded-2xl border border-[#E2E8F0] bg-white p-1.5 shadow-2xs sm:w-auto">
          <button
            type="button"
            onClick={() => setViewMode('today')}
            className={`rounded-xl px-4 font-bold transition ${
              isElementary ? 'h-14 text-base' : 'h-12 text-sm sm:text-base'
            } ${
              viewMode === 'today'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Hôm nay &amp; Sắp tới
          </button>
          <button
            type="button"
            onClick={() => setViewMode('week')}
            className={`rounded-xl px-4 font-bold transition ${
              isElementary ? 'h-14 text-base' : 'h-12 text-sm sm:text-base'
            } ${
              viewMode === 'week'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Xem theo tuần
          </button>
        </div>

        <div className="text-sm font-semibold text-[#475569]">
          Hôm nay: <span className="text-[#0F172A]">{formatDateViFull(planner.today)}</span>
        </div>
      </div>

      {actionError && (
        <div className="rounded-xl border border-[#FCA5A5] bg-[#FEE2E2] px-4 py-3 text-sm font-medium text-[#DC2626]">
          {actionError}
        </div>
      )}

      {/* ================================================= */}
      {/* GÓC NHÌN 1: HÔM NAY & SẮP TỚI (MẶC ĐỊNH)          */}
      {/* ================================================= */}
      {viewMode === 'today' && (
        <div className="space-y-5">
          {/* 1. Khối Việc mỗi ngày */}
          <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className={`font-bold text-[#0F172A] ${headingTextSize}`}>
                ✅ Việc mỗi ngày
              </h2>
              {planner.habits.length > 0 && (
                <span
                  className={`rounded-full px-3 py-1 text-xs font-bold ${
                    completedHabitsCount === planner.habits.length
                      ? 'bg-[#DCFCE7] text-[#15803D]'
                      : 'bg-[#EFF6FF] text-[#1D4ED8]'
                  }`}
                >
                  {completedHabitsCount}/{planner.habits.length} đã xong hôm nay
                </span>
              )}
            </div>

            {planner.habits.length === 0 ? (
              <p className="mt-3 text-sm text-[#64748B]">
                Chưa có việc cố định mỗi ngày. Ba mẹ có thể thêm trong Góc Phụ huynh nhé.
              </p>
            ) : (
              <div className="mt-3 space-y-2.5">
                {planner.habits.map((habit) => {
                  const isBusy = busyHabitId === habit.id;
                  return (
                    <button
                      key={habit.id}
                      type="button"
                      onClick={() => void handleToggleHabit(habit)}
                      disabled={isBusy}
                      className={`flex w-full items-center gap-3.5 rounded-2xl border-2 px-4 py-3 text-left transition active:scale-[0.99] disabled:opacity-60 ${touchButtonHeight} ${
                        habit.completed_today
                          ? 'border-[#86EFAC] bg-[#F0FDF4]'
                          : 'border-[#E2E8F0] bg-white hover:border-[#93C5FD]'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`flex shrink-0 items-center justify-center rounded-lg border-2 font-bold transition ${
                          isElementary ? 'h-7 w-7 text-base' : 'h-6 w-6 text-sm'
                        } ${
                          habit.completed_today
                            ? 'border-[#16A34A] bg-[#16A34A] text-white'
                            : 'border-[#94A3B8] bg-white text-transparent'
                        }`}
                      >
                        ✓
                      </span>
                      <span
                        className={`flex-1 font-semibold ${bodyTextSize} ${
                          habit.completed_today
                            ? 'text-[#15803D] line-through'
                            : 'text-[#0F172A]'
                        }`}
                      >
                        {habit.title}
                      </span>
                      <span className="shrink-0 text-xs font-bold text-[#64748B]">
                        {habit.completed_today ? 'Đã xong!' : 'Bấm khi xong'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* 2. Khối Lịch Kiểm tra / Khảo bài sắp tới (ưu tiên trên cùng) */}
          {upcomingExams.length > 0 && (
            <section className="rounded-2xl border-2 border-[#FCA5A5] bg-[#FEF2F2]/60 p-4 shadow-2xs sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className={`font-bold text-[#B91C1C] ${headingTextSize}`}>
                  🔔 Lịch kiểm tra / Khảo bài sắp tới ({upcomingExams.length})
                </h2>
                <span className="rounded-full bg-[#FEE2E2] px-2.5 py-1 text-xs font-bold text-[#B91C1C]">
                  Ưu tiên ôn sớm
                </span>
              </div>
              <div className="mt-3 space-y-2.5">
                {upcomingExams.map((note) => renderNoteChecklistItem(note))}
              </div>
            </section>
          )}

          {/* 3. Khối Bài tập & Dặn dò (bộ lọc Chưa xong | Đã xong) */}
          <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs sm:p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className={`font-bold text-[#0F172A] ${headingTextSize}`}>
                📋 Bài tập &amp; Dặn dò của cô
              </h2>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setNoteFilter('pending')}
                  className={`rounded-xl px-4 font-bold transition ${
                    isElementary ? 'h-12 text-base' : 'h-11 text-sm'
                  } ${
                    noteFilter === 'pending'
                      ? 'bg-[#2563EB] text-white'
                      : 'border border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC]'
                  }`}
                >
                  Chưa xong ({pendingOtherNotes.length})
                </button>
                <button
                  type="button"
                  onClick={() => setNoteFilter('done')}
                  className={`rounded-xl px-4 font-bold transition ${
                    isElementary ? 'h-12 text-base' : 'h-11 text-sm'
                  } ${
                    noteFilter === 'done'
                      ? 'bg-[#16A34A] text-white'
                      : 'border border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC]'
                  }`}
                >
                  Đã xong ({completedNotes.length})
                </button>
              </div>
            </div>

            {groupedDisplayedNotes.length === 0 ? (
              <div className="mt-4 rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-8 text-center">
                <div className="text-3xl">{noteFilter === 'pending' ? '🎉' : '📝'}</div>
                <p className={`mt-2 font-bold text-[#0F172A] ${bodyTextSize}`}>
                  {noteFilter === 'pending'
                    ? 'Tuyệt vời! Con đã hoàn thành hết bài tập và dặn dò rồi!'
                    : 'Chưa có đầu việc nào được đánh dấu đã xong.'}
                </p>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                {groupedDisplayedNotes.map(([dateKey, items]) => (
                  <div key={dateKey} className="space-y-2">
                    <div className="text-xs font-bold uppercase tracking-wide text-[#64748B]">
                      {formatDateViFull(dateKey)}
                    </div>
                    <div className="space-y-2.5">
                      {items.map((note) => renderNoteChecklistItem(note))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 4. Khối Thời khóa biểu ngày học kế tiếp */}
          <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className={`font-bold text-[#0F172A] ${headingTextSize}`}>
                  🎒 Soạn sách vở: {nextSchoolDay.heading}
                </h2>
                {planner.timetable.class_name && (
                  <p className="mt-0.5 text-xs font-medium text-[#64748B]">
                    {planner.timetable.class_name}
                  </p>
                )}
              </div>
              <span className="rounded-full border border-[#FDE047] bg-[#FEF9C3] px-2.5 py-1 text-xs font-semibold text-[#854D0E]">
                Nền vàng: Môn học 1 ngày/tuần
              </span>
            </div>

            {nextDaySubjects.length === 0 ? (
              <p className="mt-3 text-sm text-[#64748B]">
                Chưa có thời khóa biểu cho ngày này. Ba mẹ có thể nhập Thời khóa biểu trong Góc Phụ huynh nhé.
              </p>
            ) : (
              <div className="mt-3 flex flex-wrap gap-2">
                {nextDaySubjects.map((subj, idx) => {
                  const isOnce = oncePerWeekSubjectKeys.has(normalizeSubjectKey(subj));
                  return (
                    <span
                      key={`${nextSchoolDay.key}-${idx}-${subj}`}
                      className={`inline-flex items-center rounded-xl border px-3.5 py-2 font-bold ${
                        isElementary ? 'text-base' : 'text-sm'
                      } ${
                        isOnce
                          ? 'border-[#FDE047] bg-[#FEF9C3] text-[#854D0E]'
                          : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A]'
                      }`}
                    >
                      {subj}
                    </span>
                  );
                })}
              </div>
            )}

            {planner.timetable.subject_notes && (
              <div className="mt-3 rounded-xl bg-[#F8FAFC] px-3.5 py-2.5 text-xs leading-relaxed text-[#475569]">
                <strong className="text-[#334155]">Ghi chú môn viết tắt:</strong>{' '}
                {planner.timetable.subject_notes}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ================================================= */}
      {/* GÓC NHÌN 2: XEM THEO TUẦN (THỨ 2 – THỨ 6)         */}
      {/* ================================================= */}
      {viewMode === 'week' && (
        <div className="space-y-4">
          {/* Thanh điều hướng tuần */}
          <div className="flex flex-col gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className={`font-bold text-[#0F172A] ${headingTextSize}`}>
                📅 Tuần {formatDateShort(planner.week_start)} – {formatDateShort(weekFriday)}
              </h2>
              {planner.timetable.class_name && (
                <p className="text-xs font-medium text-[#64748B]">
                  {planner.timetable.class_name}
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void onReloadWeek(addDaysIso(planner.week_start, -7))}
                disabled={loading}
                className={`rounded-xl border border-[#CBD5E1] bg-white px-3.5 font-semibold text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-50 ${
                  isElementary ? 'h-12 text-base' : 'h-11 text-sm'
                }`}
              >
                ← Tuần trước
              </button>
              <button
                type="button"
                onClick={() => void onReloadWeek(currentMonday)}
                disabled={loading}
                className={`rounded-xl border px-3.5 font-bold transition disabled:opacity-50 ${
                  isElementary ? 'h-12 text-base' : 'h-11 text-sm'
                } ${
                  planner.week_start === currentMonday
                    ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                }`}
              >
                Tuần này
              </button>
              <button
                type="button"
                onClick={() => void onReloadWeek(addDaysIso(planner.week_start, 7))}
                disabled={loading}
                className={`rounded-xl border border-[#CBD5E1] bg-white px-3.5 font-semibold text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-50 ${
                  isElementary ? 'h-12 text-base' : 'h-11 text-sm'
                }`}
              >
                Tuần sau →
              </button>
            </div>
          </div>

          {/* Thanh chọn nhanh Thứ trên Điện thoại */}
          <div className="flex gap-1.5 overflow-x-auto pb-1 md:hidden">
            {WEEK_DAYS.map((day) => {
              const dateIso = addDaysIso(planner.week_start, day.offset);
              const dayNotesCount = planner.notes.filter(
                (n) => (n.due_date || n.assigned_date) === dateIso && n.is_done === 0
              ).length;
              const isSelected = mobileDayTab === day.key;
              return (
                <button
                  key={day.key}
                  type="button"
                  onClick={() => setMobileDayTab(day.key)}
                  className={`flex shrink-0 items-center gap-1 rounded-xl border px-3.5 font-bold transition ${
                    isElementary ? 'h-12 text-base' : 'h-11 text-sm'
                  } ${
                    isSelected
                      ? 'border-[#2563EB] bg-[#2563EB] text-white'
                      : 'border-[#E2E8F0] bg-white text-[#334155]'
                  }`}
                >
                  <span>{day.shortLabel}</span>
                  {dayNotesCount > 0 && (
                    <span
                      className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-extrabold ${
                        isSelected
                          ? 'bg-white text-[#2563EB]'
                          : 'bg-[#FEE2E2] text-[#B91C1C]'
                      }`}
                    >
                      {dayNotesCount}
                    </span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setMobileDayTab('all')}
              className={`shrink-0 rounded-xl border px-3.5 font-bold transition ${
                isElementary ? 'h-12 text-base' : 'h-11 text-sm'
              } ${
                mobileDayTab === 'all'
                  ? 'border-[#2563EB] bg-[#2563EB] text-white'
                  : 'border-[#E2E8F0] bg-white text-[#334155]'
              }`}
            >
              Cả tuần
            </button>
          </div>

          {/* Bảng 5 cột Thứ 2 – Thứ 6 (Desktop hiện full 5 cột; Mobile hiện ngày chọn hoặc cuộn ngang khi chọn Cả tuần) */}
          <div className={mobileDayTab === 'all' ? 'overflow-x-auto pb-2' : ''}>
            <div
              className={
                mobileDayTab === 'all'
                  ? 'grid min-w-[900px] grid-cols-5 gap-3 md:min-w-0'
                  : 'grid grid-cols-1 gap-3 md:grid-cols-5'
              }
            >
              {WEEK_DAYS.map((day) => {
                const dateIso = addDaysIso(planner.week_start, day.offset);
                const isToday = dateIso === planner.today;
                const subjects = planner.timetable.schedule[day.key] ?? [];
                const dayNotes = planner.notes.filter(
                  (n) => (n.due_date || n.assigned_date) === dateIso
                );
                const hiddenOnMobile =
                  mobileDayTab !== 'all' && mobileDayTab !== day.key;

                return (
                  <div
                    key={day.key}
                    className={`flex flex-col rounded-2xl border bg-white shadow-2xs ${
                      hiddenOnMobile ? 'hidden md:flex' : 'flex'
                    } ${
                      isToday ? 'border-2 border-[#2563EB]' : 'border-[#E2E8F0]'
                    }`}
                  >
                    {/* Tiêu đề cột Thứ + Ngày */}
                    <div
                      className={`rounded-t-2xl border-b px-3.5 py-3 ${
                        isToday
                          ? 'border-[#BFDBFE] bg-[#EFF6FF]'
                          : 'border-[#E2E8F0] bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-sm font-extrabold text-[#0F172A]">
                          {day.label}
                        </span>
                        <span className="text-xs font-semibold text-[#64748B]">
                          {formatDateShort(dateIso)}
                        </span>
                      </div>
                      {isToday && (
                        <span className="mt-1 inline-block rounded-full bg-[#2563EB] px-2 py-0.5 text-[10px] font-bold text-white">
                          Hôm nay
                        </span>
                      )}
                    </div>

                    {/* Phần trên: Thời khóa biểu (tô vàng môn 1 buổi/tuần) */}
                    <div className="border-b border-[#F1F5F9] p-3">
                      <div className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#64748B]">
                        Thời khóa biểu
                      </div>
                      {subjects.length === 0 ? (
                        <p className="text-xs text-[#94A3B8]">Chưa có TKB</p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {subjects.map((subj, idx) => {
                            const isOnce = oncePerWeekSubjectKeys.has(
                              normalizeSubjectKey(subj)
                            );
                            return (
                              <span
                                key={`${day.key}-${idx}-${subj}`}
                                className={`inline-flex rounded-lg border px-2 py-1 text-xs font-bold ${
                                  isOnce
                                    ? 'border-[#FDE047] bg-[#FEF9C3] text-[#854D0E]'
                                    : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#334155]'
                                }`}
                                title={
                                  isOnce ? 'Môn chỉ học 1 ngày/tuần' : undefined
                                }
                              >
                                {subj}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Phần dưới: Dặn dò trong ngày */}
                    <div className="flex-1 p-3">
                      <div className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#64748B]">
                        Dặn dò ({dayNotes.length})
                      </div>
                      {dayNotes.length === 0 ? (
                        <p className="text-xs text-[#94A3B8]">Không có dặn dò</p>
                      ) : (
                        <div className="space-y-2">
                          {dayNotes.map((note) => renderNoteChecklistItem(note, true))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Ghi chú môn viết tắt & chú thích màu */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 text-xs text-[#475569]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex rounded-md border border-[#FDE047] bg-[#FEF9C3] px-2 py-0.5 font-bold text-[#854D0E]">
                Ô nền vàng
              </span>
              <span>Môn chỉ học 1 ngày/tuần (giúp con nhớ nhanh lịch kiểm tra tuần sau).</span>
            </div>
            {planner.timetable.subject_notes && (
              <p className="mt-2 leading-relaxed">
                <strong className="text-[#0F172A]">Ghi chú môn viết tắt:</strong>{' '}
                {planner.timetable.subject_notes}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
