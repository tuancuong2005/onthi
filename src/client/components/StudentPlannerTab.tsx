import { useMemo, useState } from 'react';
import type {
  DailyHabitWithStatus,
  NoteCategory,
  NoteCreator,
  StudentPlannerResponse,
  TeacherNoteRecord,
  TimetableDayKey,
} from '../../shared/types';
import {
  ApiError,
  batchCreateStudentNotes,
  deleteStudentNote,
  parseStudentNotesAi,
  toggleStudentHabit,
  toggleStudentNote,
  updateStudentNote,
} from '../lib/api';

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
type StudentAddMode = 'single' | 'bulk' | 'ai';

interface StudentDraftNoteItem {
  localId: string;
  content: string;
  subject: string;
  category: NoteCategory;
  due_date: string;
}

const STUDENT_AI_MAX_CHARS = 2000;
const STUDENT_BATCH_MAX_ITEMS = 20;

const CREATOR_BADGE: Record<NoteCreator, { label: string; badgeClass: string }> = {
  student: {
    label: 'Con tự thêm',
    badgeClass: 'border-[#5EEAD4] bg-[#F0FDFA] text-[#0F766E]',
  },
  parent: {
    label: 'Phụ huynh thêm',
    badgeClass: 'border-[#CBD5E1] bg-[#F8FAFC] text-[#475569]',
  },
};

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

function getVietnamTodayIso(): string {
  const vnMs = Date.now() + 7 * 60 * 60 * 1000;
  return new Date(vnMs).toISOString().slice(0, 10);
}

function makeLocalId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function guessCategoryFromText(text: string): NoteCategory {
  const lower = text.toLocaleLowerCase('vi');
  if (
    /\bkt\b/.test(lower) ||
    lower.includes('kiểm tra') ||
    lower.includes('khảo bài') ||
    lower.includes('thi ') ||
    lower.includes('trả bài')
  ) {
    return 'exam';
  }
  if (
    lower.includes('mang ') ||
    lower.includes('chuẩn bị') ||
    lower.includes('đem ') ||
    lower.includes('dụng cụ') ||
    lower.includes('đồng phục') ||
    lower.includes('nộp tiền')
  ) {
    return 'bring';
  }
  return 'homework';
}

function splitManualLinesToDrafts(rawText: string): StudentDraftNoteItem[] {
  return rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•+–—]|\d+[.)])\s*/, '').trim())
    .filter((line) => line.length > 0)
    .slice(0, STUDENT_BATCH_MAX_ITEMS)
    .map((content) => ({
      localId: makeLocalId(),
      content: content.slice(0, 500),
      subject: '',
      category: guessCategoryFromText(content),
      due_date: '',
    }));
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
  const [actionSuccess, setActionSuccess] = useState('');

  // === CR_002: Học sinh tự thêm dặn dò (3 chế độ) ===
  const [showAddPanel, setShowAddPanel] = useState(false);
  const [addMode, setAddMode] = useState<StudentAddMode>('ai');
  const [assignedDate, setAssignedDate] = useState<string>(
    () => planner?.today ?? getVietnamTodayIso()
  );
  const [singleContent, setSingleContent] = useState('');
  const [singleSubject, setSingleSubject] = useState('');
  const [singleCategory, setSingleCategory] = useState<NoteCategory>('homework');
  const [singleDueDate, setSingleDueDate] = useState('');
  const [bulkText, setBulkText] = useState('');
  const [aiText, setAiText] = useState('');
  const [parsingAi, setParsingAi] = useState(false);
  const [aiErrorMsg, setAiErrorMsg] = useState('');
  const [draftItems, setDraftItems] = useState<StudentDraftNoteItem[]>([]);
  const [savingNotes, setSavingNotes] = useState(false);
  const [addPanelError, setAddPanelError] = useState('');

  // === CR_002: Sửa & Xóa dặn dò do chính học sinh tạo ===
  const [editingNote, setEditingNote] = useState<TeacherNoteRecord | null>(null);
  const [editForm, setEditForm] = useState<{
    content: string;
    subject: string;
    category: NoteCategory;
    assigned_date: string;
    due_date: string;
  }>({
    content: '',
    subject: '',
    category: 'homework',
    assigned_date: getVietnamTodayIso(),
    due_date: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');
  const [confirmDeleteNote, setConfirmDeleteNote] = useState<TeacherNoteRecord | null>(null);
  const [deletingNote, setDeletingNote] = useState(false);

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

  const openAddPanel = () => {
    setShowAddPanel((prev) => {
      const next = !prev;
      if (next) {
        setAddMode('ai');
        if (planner?.today) {
          setAssignedDate(planner.today);
        }
      }
      return next;
    });
    setAddPanelError('');
    setAiErrorMsg('');
  };

  const handleSaveSingleNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planner || savingNotes) return;
    const trimmed = singleContent.trim();
    if (!trimmed) {
      setAddPanelError('Con hãy nhập nội dung dặn dò nhé.');
      return;
    }

    setSavingNotes(true);
    setAddPanelError('');
    setActionSuccess('');
    try {
      await batchCreateStudentNotes(studentId, {
        assigned_date: assignedDate || planner.today,
        items: [
          {
            content: trimmed,
            subject: singleSubject.trim() || null,
            category: singleCategory,
            due_date: singleDueDate.trim() || null,
          },
        ],
      });
      setSingleContent('');
      setSingleSubject('');
      setSingleCategory('homework');
      setSingleDueDate('');
      setShowAddPanel(false);
      setActionSuccess('Đã thêm dặn dò mới vào sổ của con!');
      await onReloadWeek(planner.week_start);
    } catch (err) {
      setAddPanelError(
        err instanceof ApiError
          ? err.message
          : 'Không thể lưu dặn dò lúc này. Con thử bấm lại nhé.'
      );
    } finally {
      setSavingNotes(false);
    }
  };

  const handleSplitBulkLines = () => {
    const parsed = splitManualLinesToDrafts(bulkText);
    if (parsed.length === 0) {
      setAddPanelError('Con hãy dán ít nhất 1 dòng dặn dò trước khi tách nhé.');
      return;
    }
    setAddPanelError('');
    setDraftItems((prev) => [...prev, ...parsed].slice(0, STUDENT_BATCH_MAX_ITEMS));
    setBulkText('');
  };

  const handleParseAiNotes = async () => {
    if (!planner || parsingAi) return;
    const trimmed = aiText.trim();
    if (!trimmed) {
      setAiErrorMsg('Con hãy dán tin nhắn dặn dò trước khi nhờ AI tách việc nhé.');
      return;
    }
    if (trimmed.length > STUDENT_AI_MAX_CHARS) {
      setAiErrorMsg(`Tin nhắn đang dài quá ${STUDENT_AI_MAX_CHARS.toLocaleString('vi-VN')} ký tự. Con hãy rút gọn bớt nhé.`);
      return;
    }

    setParsingAi(true);
    setAiErrorMsg('');
    setAddPanelError('');
    try {
      const res = await parseStudentNotesAi(studentId, {
        assigned_date: assignedDate || planner.today,
        raw_message: trimmed,
      });
      const mapped: StudentDraftNoteItem[] = res.items
        .slice(0, STUDENT_BATCH_MAX_ITEMS)
        .map((item) => ({
          localId: makeLocalId(),
          content: item.content,
          subject: item.subject ?? '',
          category: item.category,
          due_date: item.due_date ?? '',
        }));
      setDraftItems(mapped);
    } catch (err) {
      setAiErrorMsg(
        err instanceof ApiError
          ? err.message
          : 'AI đang tạm bận. Con có thể bấm "Chuyển sang tách dòng thủ công" để không mất nội dung nhé!'
      );
    } finally {
      setParsingAi(false);
    }
  };

  const handleFallbackAiToManual = () => {
    const source = aiText.trim();
    setAddMode('bulk');
    setAiErrorMsg('');
    setAddPanelError('');
    if (source) {
      const parsed = splitManualLinesToDrafts(source);
      if (parsed.length > 0) {
        setDraftItems(parsed);
        setBulkText('');
      } else {
        setBulkText(source);
      }
    }
  };

  const handleAddEmptyDraftRow = () => {
    if (draftItems.length >= STUDENT_BATCH_MAX_ITEMS) {
      setAddPanelError(`Con chỉ có thể lưu tối đa ${STUDENT_BATCH_MAX_ITEMS} đầu việc mỗi lần.`);
      return;
    }
    setAddPanelError('');
    setDraftItems((prev) => [
      ...prev,
      {
        localId: makeLocalId(),
        content: '',
        subject: '',
        category: 'homework',
        due_date: '',
      },
    ]);
  };

  const updateDraftItem = (localId: string, patch: Partial<StudentDraftNoteItem>) => {
    setDraftItems((prev) =>
      prev.map((item) => (item.localId === localId ? { ...item, ...patch } : item))
    );
  };

  const removeDraftItem = (localId: string) => {
    setDraftItems((prev) => prev.filter((item) => item.localId !== localId));
  };

  const handleSaveBatchDrafts = async () => {
    if (!planner || savingNotes) return;
    const validItems = draftItems
      .map((item) => ({
        content: item.content.trim(),
        subject: item.subject.trim() || null,
        category: item.category,
        due_date: item.due_date.trim() || null,
      }))
      .filter((item) => item.content.length > 0)
      .slice(0, STUDENT_BATCH_MAX_ITEMS);

    if (validItems.length === 0) {
      setAddPanelError('Con cần có ít nhất 1 đầu việc có nội dung trước khi lưu nhé.');
      return;
    }

    setSavingNotes(true);
    setAddPanelError('');
    setActionSuccess('');
    try {
      const res = await batchCreateStudentNotes(studentId, {
        assigned_date: assignedDate || planner.today,
        items: validItems,
      });
      setDraftItems([]);
      setBulkText('');
      setAiText('');
      setAiErrorMsg('');
      setShowAddPanel(false);
      setActionSuccess(`Đã lưu ${res.inserted_count} đầu việc mới vào sổ của con!`);
      await onReloadWeek(planner.week_start);
    } catch (err) {
      setAddPanelError(
        err instanceof ApiError
          ? err.message
          : 'Không thể lưu danh sách dặn dò lúc này. Con thử lại nhé.'
      );
    } finally {
      setSavingNotes(false);
    }
  };

  const openEditModal = (note: TeacherNoteRecord) => {
    if (note.created_by !== 'student') return;
    setEditingNote(note);
    setEditForm({
      content: note.content,
      subject: note.subject ?? '',
      category: note.category,
      assigned_date: note.assigned_date,
      due_date: note.due_date ?? '',
    });
    setEditError('');
  };

  const handleSaveEditModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planner || !editingNote || savingEdit) return;
    const trimmed = editForm.content.trim();
    if (!trimmed) {
      setEditError('Nội dung dặn dò không được để trống.');
      return;
    }

    setSavingEdit(true);
    setEditError('');
    setActionSuccess('');
    try {
      const res = await updateStudentNote(studentId, editingNote.id, {
        content: trimmed,
        subject: editForm.subject.trim() || null,
        category: editForm.category,
        assigned_date: editForm.assigned_date,
        due_date: editForm.due_date.trim() || null,
      });
      if (res.note) {
        const nextNotes = planner.notes.map((n) => (n.id === editingNote.id ? res.note! : n));
        onPlannerChange({
          ...planner,
          notes: nextNotes,
          pending_count: computePendingCount(planner.habits, nextNotes),
        });
      }
      setEditingNote(null);
      setActionSuccess('Đã cập nhật dặn dò của con.');
    } catch (err) {
      setEditError(
        err instanceof ApiError
          ? err.message
          : 'Không thể cập nhật dặn dò lúc này.'
      );
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDeleteNote = async () => {
    if (!planner || !confirmDeleteNote || deletingNote) return;
    setDeletingNote(true);
    setActionError('');
    setActionSuccess('');
    try {
      await deleteStudentNote(studentId, confirmDeleteNote.id);
      const removedId = confirmDeleteNote.id;
      const nextNotes = planner.notes.filter((n) => n.id !== removedId);
      onPlannerChange({
        ...planner,
        notes: nextNotes,
        pending_count: computePendingCount(planner.habits, nextNotes),
      });
      setConfirmDeleteNote(null);
      setActionSuccess('Đã xóa đầu việc dặn dò.');
    } catch (err) {
      setConfirmDeleteNote(null);
      setActionError(
        err instanceof ApiError
          ? err.message
          : 'Không thể xóa đầu việc dặn dò này.'
      );
    } finally {
      setDeletingNote(false);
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
  const inputHeightClass = isElementary ? 'h-14 text-base' : 'h-12 text-sm';
  const bodyTextSize = isElementary ? 'text-lg' : 'text-base';
  const headingTextSize = isElementary ? 'text-xl' : 'text-lg';

  const renderNoteChecklistItem = (note: TeacherNoteRecord, compact = false) => {
    const style = CATEGORY_STYLE[note.category] ?? CATEGORY_STYLE.other;
    const creator = note.created_by === 'student' ? 'student' : 'parent';
    const creatorMeta = CREATOR_BADGE[creator];
    const isDone = note.is_done === 1;
    const isBusy = busyNoteId === note.id;
    const canStudentManage = creator === 'student';

    return (
      <div
        key={note.id}
        className={`rounded-2xl border border-[#E2E8F0] transition ${style.borderClass} ${
          isDone
            ? 'bg-[#F8FAFC] opacity-75'
            : note.category === 'exam'
              ? 'bg-[#FFF5F5]'
              : 'bg-white'
        }`}
      >
        <button
          type="button"
          onClick={() => void handleToggleNote(note)}
          disabled={isBusy}
          className={`flex w-full items-start gap-3 rounded-2xl text-left transition active:scale-[0.99] disabled:opacity-60 ${touchButtonHeight} ${
            compact ? 'p-3' : 'p-4'
          } ${
            isDone
              ? ''
              : note.category === 'exam'
                ? 'hover:bg-[#FEE2E2]/60'
                : 'hover:bg-[#F8FAFC]'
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
              <span
                className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold ${creatorMeta.badgeClass}`}
              >
                {creatorMeta.label}
              </span>
            </div>

            <p
              className={`mt-1.5 font-semibold leading-snug ${
                compact ? (isElementary ? 'text-base' : 'text-sm') : bodyTextSize
              } ${isDone ? 'text-[#64748B] line-through' : 'text-[#0F172A]'}`}
            >
              {note.content}
            </p>

            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-[#64748B]">
              <span>Ngày dặn: {formatDateShort(note.assigned_date)}</span>
              {note.due_date && (
                <span className="font-bold text-[#B91C1C]">
                  Hạn / KT: {formatDateViFull(note.due_date)}
                </span>
              )}
            </div>
          </div>
        </button>

        {canStudentManage && (
          <div
            className={`flex items-center justify-end gap-2 border-t border-[#F1F5F9] ${
              compact ? 'px-3 py-2' : 'px-4 py-2.5'
            }`}
          >
            <button
              type="button"
              onClick={() => openEditModal(note)}
              className={`rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 font-bold text-[#1D4ED8] hover:bg-[#DBEAFE] ${
                isElementary ? 'min-h-14 text-base' : 'min-h-12 text-xs sm:text-sm'
              }`}
            >
              Sửa
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteNote(note)}
              className={`rounded-xl border border-[#FCA5A5] bg-white px-3.5 font-bold text-[#DC2626] hover:bg-[#FEE2E2] ${
                isElementary ? 'min-h-14 text-base' : 'min-h-12 text-xs sm:text-sm'
              }`}
            >
              Xóa
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="mt-5 space-y-5">
      {/* Thanh chuyển 2 góc nhìn + Nút "+ Thêm dặn dò" */}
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

        <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
          <div className="text-sm font-semibold text-[#475569]">
            Hôm nay: <span className="text-[#0F172A]">{formatDateViFull(planner.today)}</span>
          </div>
          <button
            type="button"
            onClick={openAddPanel}
            className={`rounded-xl px-4 font-bold shadow-xs transition ${
              isElementary ? 'h-14 text-base' : 'h-12 text-sm sm:text-base'
            } ${
              showAddPanel
                ? 'border border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                : 'bg-[#0F766E] text-white hover:bg-[#115E59]'
            }`}
          >
            {showAddPanel ? 'Đóng khung thêm' : '+ Thêm dặn dò'}
          </button>
        </div>
      </div>

      {actionError && (
        <div className="rounded-xl border border-[#FCA5A5] bg-[#FEE2E2] px-4 py-3 text-sm font-medium text-[#DC2626]">
          {actionError}
        </div>
      )}

      {actionSuccess && (
        <div className="rounded-xl border border-[#86EFAC] bg-[#F0FDF4] px-4 py-3 text-sm font-semibold text-[#15803D]">
          {actionSuccess}
        </div>
      )}

      {/* CR_002: Khu vực Học sinh tự thêm dặn dò (thu gọn mặc định, gắn cứng studentId) */}
      {showAddPanel && (
        <section className="rounded-2xl border-2 border-[#99F6E4] bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className={`font-bold text-[#0F172A] ${headingTextSize}`}>
                ✍️ Tự thêm dặn dò mới
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Các mục con thêm sẽ có nhãn <strong>Con tự thêm</strong> và con có thể tự sửa hoặc xóa.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <label
                htmlFor="student-note-assigned-date"
                className="shrink-0 text-xs font-semibold text-[#475569]"
              >
                Ngày dặn:
              </label>
              <input
                id="student-note-assigned-date"
                type="date"
                value={assignedDate}
                onChange={(e) => setAssignedDate(e.target.value)}
                className={`rounded-xl border border-[#CBD5E1] px-3 text-[#0F172A] focus:border-[#0F766E] focus:outline-none ${inputHeightClass}`}
              />
            </div>
          </div>

          {/* 3 chế độ nhập liệu */}
          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => {
                setAddMode('ai');
                setAddPanelError('');
              }}
              className={`rounded-xl px-3 font-bold transition ${touchButtonHeight} ${
                isElementary ? 'text-base' : 'text-sm'
              } ${
                addMode === 'ai'
                  ? 'bg-[#0F766E] text-white'
                  : 'border border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              ✨ Nhờ AI tách tin nhắn
            </button>
            <button
              type="button"
              onClick={() => {
                setAddMode('single');
                setAddPanelError('');
              }}
              className={`rounded-xl px-3 font-bold transition ${touchButtonHeight} ${
                isElementary ? 'text-base' : 'text-sm'
              } ${
                addMode === 'single'
                  ? 'bg-[#0F766E] text-white'
                  : 'border border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              📝 Nhập tay từng việc
            </button>
            <button
              type="button"
              onClick={() => {
                setAddMode('bulk');
                setAddPanelError('');
              }}
              className={`rounded-xl px-3 font-bold transition ${touchButtonHeight} ${
                isElementary ? 'text-base' : 'text-sm'
              } ${
                addMode === 'bulk'
                  ? 'bg-[#0F766E] text-white'
                  : 'border border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              📋 Dán nhiều dòng
            </button>
          </div>

          {addPanelError && (
            <div className="mt-3 rounded-xl border border-[#FCA5A5] bg-[#FEE2E2] px-3.5 py-2.5 text-sm font-medium text-[#DC2626]">
              {addPanelError}
            </div>
          )}

          {/* Chế độ 1: Nhập tay từng đầu việc */}
          {addMode === 'single' && (
            <form onSubmit={(e) => void handleSaveSingleNote(e)} className="mt-4 space-y-3">
              <div>
                <label
                  htmlFor="student-single-content"
                  className="block text-xs font-semibold text-[#475569]"
                >
                  Nội dung dặn dò *
                </label>
                <input
                  id="student-single-content"
                  type="text"
                  value={singleContent}
                  onChange={(e) => setSingleContent(e.target.value)}
                  maxLength={500}
                  placeholder="VD: Làm bài tập Toán trang 25, học thuộc bài thơ..."
                  className={`mt-1 w-full rounded-xl border border-[#CBD5E1] px-3.5 text-[#0F172A] focus:border-[#0F766E] focus:outline-none ${inputHeightClass}`}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="student-single-category"
                    className="block text-xs font-semibold text-[#475569]"
                  >
                    Phân loại
                  </label>
                  <select
                    id="student-single-category"
                    value={singleCategory}
                    onChange={(e) => setSingleCategory(e.target.value as NoteCategory)}
                    className={`mt-1 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-[#0F172A] ${inputHeightClass}`}
                  >
                    <option value="homework">🔵 Bài tập / Ôn bài</option>
                    <option value="exam">🔴 Kiểm tra / Khảo bài</option>
                    <option value="bring">🟣 Chuẩn bị / Mang đồ dùng</option>
                    <option value="other">⚪ Thông báo khác</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="student-single-subject"
                    className="block text-xs font-semibold text-[#475569]"
                  >
                    Môn học (tùy chọn)
                  </label>
                  <input
                    id="student-single-subject"
                    type="text"
                    value={singleSubject}
                    onChange={(e) => setSingleSubject(e.target.value)}
                    maxLength={60}
                    placeholder="VD: Toán, Văn, KHTN..."
                    className={`mt-1 w-full rounded-xl border border-[#CBD5E1] px-3 text-[#0F172A] focus:border-[#0F766E] focus:outline-none ${inputHeightClass}`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="student-single-due"
                    className="block text-xs font-semibold text-[#475569]"
                  >
                    Ngày hạn / Kiểm tra (tùy chọn)
                  </label>
                  <input
                    id="student-single-due"
                    type="date"
                    value={singleDueDate}
                    onChange={(e) => setSingleDueDate(e.target.value)}
                    className={`mt-1 w-full rounded-xl border border-[#CBD5E1] px-3 text-[#0F172A] focus:border-[#0F766E] focus:outline-none ${inputHeightClass}`}
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingNotes || singleContent.trim().length === 0}
                  className={`rounded-xl bg-[#16A34A] px-6 font-bold text-white shadow-xs hover:bg-[#15803D] disabled:cursor-not-allowed disabled:opacity-50 ${touchButtonHeight} ${
                    isElementary ? 'text-base' : 'text-sm'
                  }`}
                >
                  {savingNotes ? 'Đang lưu...' : 'Lưu dặn dò'}
                </button>
              </div>
            </form>
          )}

          {/* Chế độ 2: Dán nhiều dòng tách nhanh */}
          {addMode === 'bulk' && (
            <div className="mt-4 space-y-3">
              <textarea
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                rows={4}
                placeholder={
                  'Dán nhiều dòng vào đây (mỗi dòng là 1 việc, tối đa 20 việc):\n- Làm bài tập Toán trang 30\n- Thứ 2 kiểm tra LSĐL\n- Mang compa và thước kẻ'
                }
                className={`w-full rounded-xl border border-[#CBD5E1] p-3 text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F766E] focus:outline-none ${
                  isElementary ? 'text-base' : 'text-sm'
                }`}
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleSplitBulkLines}
                  disabled={bulkText.trim().length === 0}
                  className={`rounded-xl bg-[#2563EB] px-4 font-bold text-white hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:bg-[#93C5FD] ${touchButtonHeight} ${
                    isElementary ? 'text-base' : 'text-sm'
                  }`}
                >
                  Tách thành checklist
                </button>
                <button
                  type="button"
                  onClick={handleAddEmptyDraftRow}
                  className={`rounded-xl border border-[#CBD5E1] bg-white px-4 font-bold text-[#334155] hover:bg-[#F8FAFC] ${touchButtonHeight} ${
                    isElementary ? 'text-base' : 'text-sm'
                  }`}
                >
                  + Thêm 1 dòng trống
                </button>
              </div>
            </div>
          )}

          {/* Chế độ 3: Dán tin nhắn nhờ AI bóc tách */}
          {addMode === 'ai' && (
            <div className="mt-4 space-y-3">
              <textarea
                value={aiText}
                onChange={(e) => setAiText(e.target.value)}
                rows={5}
                maxLength={STUDENT_AI_MAX_CHARS}
                placeholder={
                  'Dán tin nhắn dặn dò của cô giáo vào đây để AI tách sẵn việc và tính ngày hạn theo Thời khóa biểu của con...'
                }
                className={`w-full rounded-xl border border-[#CBD5E1] p-3 text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F766E] focus:outline-none ${
                  isElementary ? 'text-base' : 'text-sm'
                }`}
              />

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span
                  className={
                    aiText.length > STUDENT_AI_MAX_CHARS
                      ? 'font-bold text-[#DC2626]'
                      : 'text-[#64748B]'
                  }
                >
                  {aiText.length.toLocaleString('vi-VN')}/{STUDENT_AI_MAX_CHARS.toLocaleString('vi-VN')} ký tự
                </span>
                <span className="text-[#64748B]">
                  AI tự đối chiếu Thời khóa biểu của con (tối đa 15 giây).
                </span>
              </div>

              {aiErrorMsg && (
                <div className="rounded-xl border border-[#FCD34D] bg-[#FEFCE8] p-3 text-sm text-[#854D0E]">
                  <p className="font-medium">{aiErrorMsg}</p>
                  <button
                    type="button"
                    onClick={handleFallbackAiToManual}
                    className={`mt-2 rounded-xl border border-[#F59E0B] bg-white px-4 font-bold text-[#B45309] hover:bg-[#FEF3C7] ${
                      isElementary ? 'min-h-14 text-base' : 'min-h-12 text-xs sm:text-sm'
                    }`}
                  >
                    Chuyển sang tách dòng thủ công (giữ nguyên nội dung)
                  </button>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => void handleParseAiNotes()}
                  disabled={
                    parsingAi ||
                    aiText.trim().length === 0 ||
                    aiText.trim().length > STUDENT_AI_MAX_CHARS
                  }
                  className={`rounded-xl bg-[#2563EB] px-5 font-bold text-white shadow-xs hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:bg-[#93C5FD] ${touchButtonHeight} ${
                    isElementary ? 'text-base' : 'text-sm'
                  }`}
                >
                  {parsingAi ? '✨ AI đang tách việc...' : '✨ Nhờ AI tách việc'}
                </button>
              </div>
            </div>
          )}

          {/* Danh sách xem trước cho chế độ Dán nhiều dòng & AI */}
          {addMode !== 'single' && draftItems.length > 0 && (
            <div className="mt-5 rounded-2xl border border-[#BFDBFE] bg-[#F8FAFC] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#0F172A]">
                    Xem trước &amp; Chỉnh sửa ({draftItems.length}/{STUDENT_BATCH_MAX_ITEMS} việc)
                  </h3>
                  <p className="text-xs text-[#475569]">
                    Con kiểm tra lại nội dung, phân loại và ngày hạn rồi bấm Lưu tất cả nhé.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAddEmptyDraftRow}
                  disabled={draftItems.length >= STUDENT_BATCH_MAX_ITEMS}
                  className={`rounded-xl border border-[#CBD5E1] bg-white px-3 font-bold text-[#334155] hover:bg-[#F1F5F9] disabled:opacity-50 ${
                    isElementary ? 'min-h-12 text-sm' : 'min-h-10 text-xs'
                  }`}
                >
                  + Thêm dòng
                </button>
              </div>

              <div className="mt-3 space-y-2.5">
                {draftItems.map((item, idx) => (
                  <div
                    key={item.localId}
                    className={`rounded-xl border border-[#E2E8F0] bg-white p-3 ${CATEGORY_STYLE[item.category].borderClass}`}
                  >
                    <div className="flex items-start gap-2">
                      <span className="mt-2.5 shrink-0 text-xs font-bold text-[#64748B]">
                        #{idx + 1}
                      </span>
                      <div className="flex-1 space-y-2">
                        <input
                          type="text"
                          value={item.content}
                          onChange={(e) =>
                            updateDraftItem(item.localId, { content: e.target.value })
                          }
                          maxLength={500}
                          placeholder="Nội dung dặn dò..."
                          className={`w-full rounded-xl border border-[#CBD5E1] px-3 text-[#0F172A] focus:border-[#2563EB] focus:outline-none ${inputHeightClass}`}
                        />
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <select
                            value={item.category}
                            onChange={(e) =>
                              updateDraftItem(item.localId, {
                                category: e.target.value as NoteCategory,
                              })
                            }
                            className={`rounded-xl border border-[#CBD5E1] bg-white px-2.5 text-[#0F172A] ${inputHeightClass}`}
                          >
                            <option value="exam">🔴 Kiểm tra / Khảo bài</option>
                            <option value="homework">🔵 Bài tập / Ôn bài</option>
                            <option value="bring">🟣 Chuẩn bị / Mang đồ dùng</option>
                            <option value="other">⚪ Thông báo khác</option>
                          </select>
                          <input
                            type="text"
                            value={item.subject}
                            onChange={(e) =>
                              updateDraftItem(item.localId, { subject: e.target.value })
                            }
                            maxLength={60}
                            placeholder="Môn học"
                            className={`rounded-xl border border-[#CBD5E1] px-2.5 text-[#0F172A] ${inputHeightClass}`}
                          />
                          <input
                            type="date"
                            value={item.due_date}
                            onChange={(e) =>
                              updateDraftItem(item.localId, { due_date: e.target.value })
                            }
                            aria-label="Ngày hạn hoàn thành"
                            className={`rounded-xl border border-[#CBD5E1] px-2.5 text-[#0F172A] ${inputHeightClass}`}
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeDraftItem(item.localId)}
                        title="Bỏ dòng này"
                        className={`flex shrink-0 items-center justify-center rounded-xl text-[#94A3B8] hover:bg-[#FEE2E2] hover:text-[#DC2626] ${
                          isElementary ? 'h-14 w-14 text-lg' : 'h-12 w-12 text-base'
                        }`}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDraftItems([])}
                  disabled={savingNotes}
                  className={`rounded-xl border border-[#E2E8F0] bg-white px-4 font-semibold text-[#475569] hover:bg-[#F8FAFC] ${touchButtonHeight} ${
                    isElementary ? 'text-base' : 'text-sm'
                  }`}
                >
                  Xóa nháp
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveBatchDrafts()}
                  disabled={savingNotes}
                  className={`rounded-xl bg-[#16A34A] px-5 font-bold text-white shadow-xs hover:bg-[#15803D] disabled:opacity-50 ${touchButtonHeight} ${
                    isElementary ? 'text-base' : 'text-sm'
                  }`}
                >
                  {savingNotes
                    ? 'Đang lưu...'
                    : `Lưu tất cả (${draftItems.filter((i) => i.content.trim().length > 0).length} việc)`}
                </button>
              </div>
            </div>
          )}
        </section>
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

      {/* Modal Sửa dặn dò do học sinh tự thêm */}
      {editingNote && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleSaveEditModal(e)}
            className="w-full max-w-lg rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xl"
          >
            <h2 className={`font-bold text-[#0F172A] ${headingTextSize}`}>
              Sửa dặn dò của con
            </h2>

            {editError && (
              <div className="mt-3 rounded-xl border border-[#FCA5A5] bg-[#FEE2E2] px-3.5 py-2 text-sm font-medium text-[#DC2626]">
                {editError}
              </div>
            )}

            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#475569]">
                  Nội dung dặn dò *
                </label>
                <input
                  type="text"
                  value={editForm.content}
                  onChange={(e) =>
                    setEditForm((prev) => ({ ...prev, content: e.target.value }))
                  }
                  maxLength={500}
                  className={`mt-1 w-full rounded-xl border border-[#CBD5E1] px-3 text-[#0F172A] focus:border-[#2563EB] focus:outline-none ${inputHeightClass}`}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-[#475569]">
                    Phân loại
                  </label>
                  <select
                    value={editForm.category}
                    onChange={(e) =>
                      setEditForm((prev) => ({
                        ...prev,
                        category: e.target.value as NoteCategory,
                      }))
                    }
                    className={`mt-1 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-[#0F172A] ${inputHeightClass}`}
                  >
                    <option value="homework">🔵 Bài tập / Ôn bài</option>
                    <option value="exam">🔴 Kiểm tra / Khảo bài</option>
                    <option value="bring">🟣 Chuẩn bị / Mang đồ dùng</option>
                    <option value="other">⚪ Thông báo khác</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#475569]">
                    Môn học
                  </label>
                  <input
                    type="text"
                    value={editForm.subject}
                    onChange={(e) =>
                      setEditForm((prev) => ({ ...prev, subject: e.target.value }))
                    }
                    maxLength={60}
                    placeholder="VD: Toán, Văn..."
                    className={`mt-1 w-full rounded-xl border border-[#CBD5E1] px-3 text-[#0F172A] ${inputHeightClass}`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-[#475569]">
                    Ngày dặn
                  </label>
                  <input
                    type="date"
                    value={editForm.assigned_date}
                    onChange={(e) =>
                      setEditForm((prev) => ({ ...prev, assigned_date: e.target.value }))
                    }
                    className={`mt-1 w-full rounded-xl border border-[#CBD5E1] px-3 text-[#0F172A] ${inputHeightClass}`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#475569]">
                    Ngày hạn / Kiểm tra
                  </label>
                  <input
                    type="date"
                    value={editForm.due_date}
                    onChange={(e) =>
                      setEditForm((prev) => ({ ...prev, due_date: e.target.value }))
                    }
                    className={`mt-1 w-full rounded-xl border border-[#CBD5E1] px-3 text-[#0F172A] ${inputHeightClass}`}
                  />
                </div>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingNote(null)}
                disabled={savingEdit}
                className={`rounded-xl border border-[#E2E8F0] bg-white px-4 font-semibold text-[#475569] ${touchButtonHeight} ${
                  isElementary ? 'text-base' : 'text-sm'
                }`}
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={savingEdit || editForm.content.trim().length === 0}
                className={`rounded-xl bg-[#16A34A] px-5 font-bold text-white hover:bg-[#15803D] disabled:opacity-50 ${touchButtonHeight} ${
                  isElementary ? 'text-base' : 'text-sm'
                }`}
              >
                {savingEdit ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal xác nhận xóa dặn dò do học sinh tự thêm */}
      {confirmDeleteNote && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xl">
            <h2 className={`font-bold text-[#0F172A] ${headingTextSize}`}>
              Xóa dặn dò này?
            </h2>
            <p className={`mt-2 text-[#475569] ${isElementary ? 'text-base' : 'text-sm'}`}>
              Con có chắc muốn xóa{' '}
              <strong className="text-[#0F172A]">&quot;{confirmDeleteNote.content}&quot;</strong>{' '}
              không?
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteNote(null)}
                disabled={deletingNote}
                className={`rounded-xl border border-[#E2E8F0] bg-white px-4 font-semibold text-[#475569] ${touchButtonHeight} ${
                  isElementary ? 'text-base' : 'text-sm'
                }`}
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteNote()}
                disabled={deletingNote}
                className={`rounded-xl bg-[#DC2626] px-4 font-bold text-white hover:bg-[#B91C1C] disabled:opacity-50 ${touchButtonHeight} ${
                  isElementary ? 'text-base' : 'text-sm'
                }`}
              >
                {deletingNote ? 'Đang xóa...' : 'Xóa luôn'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
