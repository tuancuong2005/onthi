import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  DailyHabitRecord,
  NoteCategory,
  StudentRecord,
  TeacherNoteRecord,
  TimetableDayKey,
  TimetableSchedule,
} from '../../shared/types';
import {
  batchCreateAdminNotes,
  createAdminStudentHabit,
  deleteAdminNote,
  deleteAdminStudentHabit,
  getAdminStudentHabits,
  getAdminStudentNotes,
  getAdminStudentTimetable,
  parseAdminNotesWithAi,
  saveAdminStudentTimetable,
  updateAdminNote,
  updateAdminStudentHabit,
} from '../lib/api';

interface AdminPlannerTabProps {
  students: StudentRecord[];
  onToast: (message: string) => void;
  onApiError: (err: unknown, fallback: string) => void;
}

type PlannerSubTab = 'notes' | 'timetable' | 'habits';
type NoteInputMode = 'ai' | 'manual';
type NoteFilterStatus = 'all' | 'pending' | 'done';

interface DraftNoteItem {
  localId: string;
  content: string;
  subject: string;
  category: NoteCategory;
  due_date: string;
}

const TIMETABLE_DAYS: Array<{ key: TimetableDayKey; label: string; shortLabel: string }> = [
  { key: '2', label: 'Thứ 2', shortLabel: 'T2' },
  { key: '3', label: 'Thứ 3', shortLabel: 'T3' },
  { key: '4', label: 'Thứ 4', shortLabel: 'T4' },
  { key: '5', label: 'Thứ 5', shortLabel: 'T5' },
  { key: '6', label: 'Thứ 6', shortLabel: 'T6' },
];

const CATEGORY_META: Record<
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

function getVietnamTodayIso(): string {
  const vnMs = Date.now() + 7 * 60 * 60 * 1000;
  return new Date(vnMs).toISOString().slice(0, 10);
}

function formatIsoDateVi(iso: string | null | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekdays = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const wd = weekdays[dt.getUTCDay()] ?? '';
  return `${wd}, ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}

function normalizeSubjectKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
}

function emptyDayTexts(): Record<TimetableDayKey, string> {
  return { '2': '', '3': '', '4': '', '5': '', '6': '' };
}

function scheduleToDayTexts(schedule: TimetableSchedule): Record<TimetableDayKey, string> {
  return {
    '2': (schedule['2'] ?? []).join('\n'),
    '3': (schedule['3'] ?? []).join('\n'),
    '4': (schedule['4'] ?? []).join('\n'),
    '5': (schedule['5'] ?? []).join('\n'),
    '6': (schedule['6'] ?? []).join('\n'),
  };
}

function dayTextsToSchedule(dayTexts: Record<TimetableDayKey, string>): TimetableSchedule {
  const parseLines = (raw: string): string[] =>
    raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .slice(0, 15);

  return {
    '2': parseLines(dayTexts['2']),
    '3': parseLines(dayTexts['3']),
    '4': parseLines(dayTexts['4']),
    '5': parseLines(dayTexts['5']),
    '6': parseLines(dayTexts['6']),
  };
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

function splitManualLinesToDrafts(rawText: string): DraftNoteItem[] {
  return rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•+–—]|\d+[.)])\s*/, '').trim())
    .filter((line) => line.length > 0)
    .slice(0, 50)
    .map((content) => ({
      localId: makeLocalId(),
      content,
      subject: '',
      category: guessCategoryFromText(content),
      due_date: '',
    }));
}

export default function AdminPlannerTab({
  students,
  onToast,
  onApiError,
}: AdminPlannerTabProps) {
  const [selectedStudentId, setSelectedStudentId] = useState<number>(
    () => students[0]?.id ?? 0
  );
  const [subTab, setSubTab] = useState<PlannerSubTab>('notes');
  const [loadingData, setLoadingData] = useState(false);

  // === Thời khóa biểu ===
  const [className, setClassName] = useState('');
  const [dayTexts, setDayTexts] = useState<Record<TimetableDayKey, string>>(emptyDayTexts);
  const [subjectNotes, setSubjectNotes] = useState('');
  const [savingTimetable, setSavingTimetable] = useState(false);

  // === Việc mỗi ngày ===
  const [habits, setHabits] = useState<DailyHabitRecord[]>([]);
  const [newHabitTitle, setNewHabitTitle] = useState('');
  const [creatingHabit, setCreatingHabit] = useState(false);
  const [editingHabitId, setEditingHabitId] = useState<number | null>(null);
  const [editHabitTitle, setEditHabitTitle] = useState('');
  const [editHabitActive, setEditHabitActive] = useState(true);
  const [savingHabitId, setSavingHabitId] = useState<number | null>(null);
  const [deletingHabitId, setDeletingHabitId] = useState<number | null>(null);

  // === Nạp dặn dò ===
  const [inputMode, setInputMode] = useState<NoteInputMode>('ai');
  const [assignedDate, setAssignedDate] = useState<string>(getVietnamTodayIso);
  const [rawZaloMessage, setRawZaloMessage] = useState('');
  const [manualBulkText, setManualBulkText] = useState('');
  const [parsingAi, setParsingAi] = useState(false);
  const [aiErrorMsg, setAiErrorMsg] = useState('');
  const [draftItems, setDraftItems] = useState<DraftNoteItem[]>([]);
  const [savingBatch, setSavingBatch] = useState(false);

  // === Danh sách dặn dò đã lưu ===
  const [notes, setNotes] = useState<TeacherNoteRecord[]>([]);
  const [noteFilter, setNoteFilter] = useState<NoteFilterStatus>('all');
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [editNoteForm, setEditNoteForm] = useState<{
    content: string;
    subject: string;
    category: NoteCategory;
    assigned_date: string;
    due_date: string;
    is_done: boolean;
  }>({
    content: '',
    subject: '',
    category: 'homework',
    assigned_date: getVietnamTodayIso(),
    due_date: '',
    is_done: false,
  });
  const [savingNoteId, setSavingNoteId] = useState<number | null>(null);
  const [confirmDeleteNote, setConfirmDeleteNote] = useState<TeacherNoteRecord | null>(null);
  const [deletingNote, setDeletingNote] = useState(false);

  // Đồng bộ học sinh được chọn khi danh sách thay đổi
  useEffect(() => {
    if (students.length === 0) {
      setSelectedStudentId(0);
      return;
    }
    const stillExists = students.some((s) => s.id === selectedStudentId);
    if (!stillExists) {
      setSelectedStudentId(students[0].id);
    }
  }, [students, selectedStudentId]);

  const loadStudentPlannerData = useCallback(
    async (studentId: number) => {
      if (!studentId) return;
      setLoadingData(true);
      try {
        const [ttRes, habitsRes, notesRes] = await Promise.all([
          getAdminStudentTimetable(studentId),
          getAdminStudentHabits(studentId),
          getAdminStudentNotes(studentId),
        ]);
        setClassName(ttRes.timetable.class_name);
        setDayTexts(scheduleToDayTexts(ttRes.timetable.schedule));
        setSubjectNotes(ttRes.timetable.subject_notes);
        setHabits(habitsRes.habits);
        setNotes(notesRes.notes);
      } catch (err) {
        onApiError(err, 'Không thể tải dữ liệu Dặn dò & Thời khóa biểu của học sinh.');
      } finally {
        setLoadingData(false);
      }
    },
    [onApiError]
  );

  useEffect(() => {
    if (!selectedStudentId) return;
    // Reset trạng thái nháp / chỉnh sửa khi đổi sang học sinh khác
    setDraftItems([]);
    setAiErrorMsg('');
    setEditingHabitId(null);
    setEditingNoteId(null);
    setConfirmDeleteNote(null);
    void loadStudentPlannerData(selectedStudentId);
  }, [selectedStudentId, loadStudentPlannerData]);

  const selectedStudent = useMemo(
    () => students.find((s) => s.id === selectedStudentId) ?? null,
    [students, selectedStudentId]
  );

  // Tính TKB đã tách và tập các môn chỉ xuất hiện đúng 1 ngày/tuần
  const parsedSchedule = useMemo(() => dayTextsToSchedule(dayTexts), [dayTexts]);

  const oncePerWeekSubjectKeys = useMemo(() => {
    const daysBySubject = new Map<string, Set<TimetableDayKey>>();
    for (const { key } of TIMETABLE_DAYS) {
      for (const subject of parsedSchedule[key]) {
        const norm = normalizeSubjectKey(subject);
        if (!norm) continue;
        const set = daysBySubject.get(norm) ?? new Set<TimetableDayKey>();
        set.add(key);
        daysBySubject.set(norm, set);
      }
    }
    const onceSet = new Set<string>();
    for (const [subjKey, daySet] of daysBySubject.entries()) {
      if (daySet.size === 1) {
        onceSet.add(subjKey);
      }
    }
    return onceSet;
  }, [parsedSchedule]);

  const pendingNotesCount = useMemo(
    () => notes.filter((n) => n.is_done === 0).length,
    [notes]
  );

  const filteredNotes = useMemo(() => {
    if (noteFilter === 'pending') return notes.filter((n) => n.is_done === 0);
    if (noteFilter === 'done') return notes.filter((n) => n.is_done === 1);
    return notes;
  }, [notes, noteFilter]);

  // === Handlers: Thời khóa biểu ===
  const handleSaveTimetable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudentId || savingTimetable) return;
    setSavingTimetable(true);
    try {
      const res = await saveAdminStudentTimetable(selectedStudentId, {
        class_name: className.trim(),
        schedule: parsedSchedule,
        subject_notes: subjectNotes.trim(),
      });
      setClassName(res.timetable.class_name);
      setDayTexts(scheduleToDayTexts(res.timetable.schedule));
      setSubjectNotes(res.timetable.subject_notes);
      onToast('Đã lưu Thời khóa biểu thành công.');
    } catch (err) {
      onApiError(err, 'Không thể lưu Thời khóa biểu lúc này.');
    } finally {
      setSavingTimetable(false);
    }
  };

  // === Handlers: Việc mỗi ngày ===
  const handleCreateHabit = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newHabitTitle.trim();
    if (!selectedStudentId || !title || creatingHabit) return;
    setCreatingHabit(true);
    try {
      const nextOrder =
        habits.length > 0 ? Math.max(...habits.map((h) => h.order_index)) + 1 : 0;
      const res = await createAdminStudentHabit(selectedStudentId, {
        title,
        order_index: nextOrder,
        is_active: 1,
      });
      setHabits((prev) => [...prev, res.habit]);
      setNewHabitTitle('');
      onToast('Đã thêm việc mỗi ngày mới.');
    } catch (err) {
      onApiError(err, 'Không thể thêm việc mỗi ngày mới.');
    } finally {
      setCreatingHabit(false);
    }
  };

  const startEditHabit = (habit: DailyHabitRecord) => {
    setEditingHabitId(habit.id);
    setEditHabitTitle(habit.title);
    setEditHabitActive(habit.is_active === 1);
  };

  const handleSaveHabit = async (habit: DailyHabitRecord) => {
    const title = editHabitTitle.trim();
    if (!selectedStudentId || !title || savingHabitId !== null) return;
    setSavingHabitId(habit.id);
    try {
      const res = await updateAdminStudentHabit(selectedStudentId, habit.id, {
        title,
        order_index: habit.order_index,
        is_active: editHabitActive ? 1 : 0,
      });
      setHabits((prev) => prev.map((h) => (h.id === habit.id ? res.habit : h)));
      setEditingHabitId(null);
      onToast('Đã cập nhật việc mỗi ngày.');
    } catch (err) {
      onApiError(err, 'Không thể cập nhật việc mỗi ngày.');
    } finally {
      setSavingHabitId(null);
    }
  };

  const handleDeleteHabit = async (habit: DailyHabitRecord) => {
    if (!selectedStudentId || deletingHabitId !== null) return;
    setDeletingHabitId(habit.id);
    try {
      await deleteAdminStudentHabit(selectedStudentId, habit.id);
      setHabits((prev) => prev.filter((h) => h.id !== habit.id));
      onToast(`Đã xóa "${habit.title}".`);
    } catch (err) {
      onApiError(err, 'Không thể xóa việc mỗi ngày này.');
    } finally {
      setDeletingHabitId(null);
    }
  };

  // === Handlers: Nạp Dặn dò (AI & Nhập tay) ===
  const handleParseWithAi = async () => {
    const trimmed = rawZaloMessage.trim();
    if (!selectedStudentId || !trimmed || parsingAi) return;
    setParsingAi(true);
    setAiErrorMsg('');
    try {
      const res = await parseAdminNotesWithAi({
        student_id: selectedStudentId,
        assigned_date: assignedDate || getVietnamTodayIso(),
        raw_message: trimmed,
      });
      const mapped: DraftNoteItem[] = res.items.map((item) => ({
        localId: makeLocalId(),
        content: item.content,
        subject: item.subject ?? '',
        category: item.category,
        due_date: item.due_date ?? '',
      }));
      setDraftItems(mapped);
      onToast(`AI đã bóc tách được ${mapped.length} đầu việc. Hãy kiểm tra lại trước khi lưu.`);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'AI tạm thời chưa phản hồi. Phụ huynh có thể chuyển sang tab "Nhập tay / Dán nhiều dòng".';
      setAiErrorMsg(msg);
      onApiError(err, msg);
    } finally {
      setParsingAi(false);
    }
  };

  const handleSplitManualText = () => {
    const parsed = splitManualLinesToDrafts(manualBulkText);
    if (parsed.length === 0) return;
    setDraftItems((prev) => [...prev, ...parsed]);
    setManualBulkText('');
    onToast(`Đã tách thành ${parsed.length} đầu việc nháp. Hãy kiểm tra rồi bấm Lưu toàn bộ.`);
  };

  const handleAddEmptyDraftRow = () => {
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

  const updateDraftItem = (localId: string, patch: Partial<DraftNoteItem>) => {
    setDraftItems((prev) =>
      prev.map((item) => (item.localId === localId ? { ...item, ...patch } : item))
    );
  };

  const removeDraftItem = (localId: string) => {
    setDraftItems((prev) => prev.filter((item) => item.localId !== localId));
  };

  const handleSaveBatchNotes = async () => {
    if (!selectedStudentId || savingBatch) return;
    const validItems = draftItems
      .map((item) => ({
        content: item.content.trim(),
        subject: item.subject.trim() || null,
        category: item.category,
        due_date: item.due_date.trim() || null,
      }))
      .filter((item) => item.content.length > 0);

    if (validItems.length === 0) {
      onApiError(new Error('Vui lòng nhập nội dung cho ít nhất 1 đầu việc.'), 'Danh sách trống.');
      return;
    }

    setSavingBatch(true);
    try {
      const res = await batchCreateAdminNotes({
        student_id: selectedStudentId,
        assigned_date: assignedDate || getVietnamTodayIso(),
        items: validItems,
      });
      setDraftItems([]);
      setRawZaloMessage('');
      setManualBulkText('');
      setAiErrorMsg('');
      const notesRes = await getAdminStudentNotes(selectedStudentId);
      setNotes(notesRes.notes);
      onToast(`Đã lưu ${res.inserted_count} đầu việc dặn dò vào sổ của con.`);
    } catch (err) {
      onApiError(err, 'Không thể lưu danh sách dặn dò lúc này.');
    } finally {
      setSavingBatch(false);
    }
  };

  // === Handlers: Sửa / Xóa dặn dò đã lưu ===
  const startEditNote = (note: TeacherNoteRecord) => {
    setEditingNoteId(note.id);
    setEditNoteForm({
      content: note.content,
      subject: note.subject ?? '',
      category: note.category,
      assigned_date: note.assigned_date,
      due_date: note.due_date ?? '',
      is_done: note.is_done === 1,
    });
  };

  const handleSaveEditNote = async (noteId: number) => {
    const trimmedContent = editNoteForm.content.trim();
    if (!trimmedContent || savingNoteId !== null) return;
    setSavingNoteId(noteId);
    try {
      const res = await updateAdminNote(noteId, {
        content: trimmedContent,
        subject: editNoteForm.subject.trim() || null,
        category: editNoteForm.category,
        assigned_date: editNoteForm.assigned_date,
        due_date: editNoteForm.due_date.trim() || null,
        is_done: editNoteForm.is_done ? 1 : 0,
      });
      if (res.note) {
        setNotes((prev) => prev.map((n) => (n.id === noteId ? res.note! : n)));
      }
      setEditingNoteId(null);
      onToast('Đã cập nhật đầu việc dặn dò.');
    } catch (err) {
      onApiError(err, 'Không thể cập nhật đầu việc dặn dò.');
    } finally {
      setSavingNoteId(null);
    }
  };

  const handleConfirmDeleteNote = async () => {
    if (!confirmDeleteNote || deletingNote) return;
    setDeletingNote(true);
    try {
      await deleteAdminNote(confirmDeleteNote.id);
      const removedId = confirmDeleteNote.id;
      setConfirmDeleteNote(null);
      setNotes((prev) => prev.filter((n) => n.id !== removedId));
      onToast('Đã xóa đầu việc dặn dò.');
    } catch (err) {
      onApiError(err, 'Không thể xóa đầu việc dặn dò này.');
    } finally {
      setDeletingNote(false);
    }
  };

  if (students.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white p-10 text-center">
        <div className="text-4xl">🎒</div>
        <p className="mt-3 text-base font-semibold text-[#0F172A]">
          Chưa có hồ sơ học sinh nào
        </p>
        <p className="mt-1 text-sm text-[#475569]">
          Phụ huynh hãy sang tab <strong>Hồ sơ các con</strong> để tạo hồ sơ trước khi cài đặt Thời khóa biểu và Dặn dò nhé.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Thanh chọn học sinh & điều hướng 3 mục con */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
          <label
            htmlFor="planner-student-select"
            className="text-xs font-semibold text-[#475569] sm:text-sm"
          >
            Đang quản lý cho con:
          </label>
          <select
            id="planner-student-select"
            value={selectedStudentId}
            onChange={(e) => setSelectedStudentId(Number(e.target.value))}
            className="h-11 rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm font-semibold text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
          >
            {students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} (Lớp {s.grade})
              </option>
            ))}
          </select>
        </div>

        <div className="flex gap-2 overflow-x-auto pb-0.5">
          <button
            type="button"
            onClick={() => setSubTab('notes')}
            className={`h-10 shrink-0 rounded-xl px-3.5 text-xs font-semibold transition sm:text-sm ${
              subTab === 'notes'
                ? 'bg-[#EFF6FF] text-[#1D4ED8] ring-1 ring-[#93C5FD]'
                : 'border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            📋 Dặn dò ({pendingNotesCount} chưa xong)
          </button>
          <button
            type="button"
            onClick={() => setSubTab('timetable')}
            className={`h-10 shrink-0 rounded-xl px-3.5 text-xs font-semibold transition sm:text-sm ${
              subTab === 'timetable'
                ? 'bg-[#EFF6FF] text-[#1D4ED8] ring-1 ring-[#93C5FD]'
                : 'border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            📅 Thời khóa biểu
          </button>
          <button
            type="button"
            onClick={() => setSubTab('habits')}
            className={`h-10 shrink-0 rounded-xl px-3.5 text-xs font-semibold transition sm:text-sm ${
              subTab === 'habits'
                ? 'bg-[#EFF6FF] text-[#1D4ED8] ring-1 ring-[#93C5FD]'
                : 'border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            ✅ Việc mỗi ngày ({habits.length})
          </button>
        </div>
      </div>

      {loadingData ? (
        <div className="space-y-3">
          <div className="h-32 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white" />
          <div className="h-44 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white" />
        </div>
      ) : (
        <>
          {/* ================================================= */}
          {/* MỤC 1: NẠP DẶN DÒ (AI + NHẬP TAY) & DANH SÁCH LƯU */}
          {/* ================================================= */}
          {subTab === 'notes' && (
            <div className="space-y-4">
              {/* Khung nạp dặn dò 2 chế độ */}
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 sm:p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-base font-bold text-[#0F172A]">
                      Nạp dặn dò mới cho {selectedStudent?.name}
                    </h2>
                    <p className="mt-0.5 text-xs text-[#64748B]">
                      Chọn ngày cô nhắn rồi dán tin nhắn Zalo để AI bóc tách tự động hoặc dán từng dòng checklist.
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="assigned-date-input"
                      className="shrink-0 text-xs font-semibold text-[#475569]"
                    >
                      Ngày cô dặn:
                    </label>
                    <input
                      id="assigned-date-input"
                      type="date"
                      value={assignedDate}
                      onChange={(e) => setAssignedDate(e.target.value)}
                      className="h-10 rounded-xl border border-[#CBD5E1] px-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                </div>

                {/* Chuyển đổi 2 chế độ nhập */}
                <div className="mt-4 flex gap-2 border-b border-[#E2E8F0] pb-3">
                  <button
                    type="button"
                    onClick={() => setInputMode('ai')}
                    className={`h-10 rounded-xl px-4 text-xs font-semibold transition sm:text-sm ${
                      inputMode === 'ai'
                        ? 'bg-[#2563EB] text-white'
                        : 'border border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    ✨ Dán tin nhắn Zalo (AI bóc tách)
                  </button>
                  <button
                    type="button"
                    onClick={() => setInputMode('manual')}
                    className={`h-10 rounded-xl px-4 text-xs font-semibold transition sm:text-sm ${
                      inputMode === 'manual'
                        ? 'bg-[#2563EB] text-white'
                        : 'border border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    ✍️ Nhập tay / Dán nhiều dòng
                  </button>
                </div>

                {inputMode === 'ai' ? (
                  <div className="mt-4 space-y-3">
                    <textarea
                      value={rawZaloMessage}
                      onChange={(e) => setRawZaloMessage(e.target.value)}
                      rows={5}
                      maxLength={6000}
                      placeholder={
                        'Dán nguyên văn tin nhắn dặn dò của GVCN trên Zalo vào đây...\nVD:\n- Học hết đề cương Công Nghệ.\n- Tiết học tuần sau KT Mĩ thuật, Công Nghệ và GDCD.\n- Thứ 2 KT LSĐL.'
                      }
                      className="w-full rounded-xl border border-[#CBD5E1] p-3 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                    />

                    {aiErrorMsg && (
                      <div className="rounded-xl border border-[#FCD34D] bg-[#FEFCE8] px-3.5 py-2.5 text-xs text-[#854D0E]">
                        {aiErrorMsg}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-[#64748B]">
                        AI sẽ đối chiếu Thời khóa biểu của con để tự tính ngày hạn / ngày kiểm tra tuần sau.
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleParseWithAi()}
                        disabled={parsingAi || rawZaloMessage.trim().length === 0}
                        className="h-11 rounded-xl bg-[#2563EB] px-5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:bg-[#93C5FD]"
                      >
                        {parsingAi ? '✨ AI đang bóc tách...' : '✨ Nhờ AI bóc tách'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 space-y-3">
                    <textarea
                      value={manualBulkText}
                      onChange={(e) => setManualBulkText(e.target.value)}
                      rows={4}
                      placeholder={
                        'Mỗi dòng là 1 đầu việc (có thể bắt đầu bằng dấu gạch đầu dòng "-"):\n- Hoàn thành bài tập Toán trang 42\n- Thứ 2 kiểm tra 15 phút LSĐL\n- Mang màu vẽ cho tiết Mĩ thuật'
                      }
                      className="w-full rounded-xl border border-[#CBD5E1] p-3 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleSplitManualText}
                        disabled={manualBulkText.trim().length === 0}
                        className="h-10 rounded-xl bg-[#2563EB] px-4 text-sm font-semibold text-white hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:bg-[#93C5FD]"
                      >
                        Tách thành checklist
                      </button>
                      <button
                        type="button"
                        onClick={handleAddEmptyDraftRow}
                        className="h-10 rounded-xl border border-[#CBD5E1] bg-white px-4 text-sm font-semibold text-[#334155] hover:bg-[#F8FAFC]"
                      >
                        + Thêm 1 dòng trống
                      </button>
                    </div>
                  </div>
                )}

                {/* Khu vực Xem trước & Chỉnh sửa danh sách nháp trước khi Lưu toàn bộ */}
                {draftItems.length > 0 && (
                  <div className="mt-5 rounded-2xl border border-[#BFDBFE] bg-[#F8FAFC] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-[#0F172A]">
                          Xem trước &amp; Chỉnh sửa ({draftItems.length} đầu việc)
                        </h3>
                        <p className="text-xs text-[#475569]">
                          Ngày dặn: <strong>{formatIsoDateVi(assignedDate)}</strong> — Kiểm tra lại phân loại, môn học và ngày hạn rồi bấm Lưu.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleAddEmptyDraftRow}
                        className="h-9 rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs font-semibold text-[#334155] hover:bg-[#F1F5F9]"
                      >
                        + Thêm dòng
                      </button>
                    </div>

                    <div className="mt-3 space-y-2.5">
                      {draftItems.map((item, idx) => (
                        <div
                          key={item.localId}
                          className={`rounded-xl border border-[#E2E8F0] bg-white p-3 ${CATEGORY_META[item.category].borderClass}`}
                        >
                          <div className="flex items-start gap-2">
                            <span className="mt-2 shrink-0 text-xs font-bold text-[#64748B]">
                              #{idx + 1}
                            </span>
                            <div className="flex-1 space-y-2">
                              <input
                                type="text"
                                value={item.content}
                                onChange={(e) =>
                                  updateDraftItem(item.localId, { content: e.target.value })
                                }
                                placeholder="Nội dung dặn dò..."
                                maxLength={500}
                                className="h-10 w-full rounded-lg border border-[#CBD5E1] px-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                              />
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                                <select
                                  value={item.category}
                                  onChange={(e) =>
                                    updateDraftItem(item.localId, {
                                      category: e.target.value as NoteCategory,
                                    })
                                  }
                                  className="h-9 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs font-medium text-[#0F172A]"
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
                                  placeholder="Môn học (VD: Toán, LSĐL...)"
                                  maxLength={60}
                                  className="h-9 rounded-lg border border-[#CBD5E1] px-2.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                                />

                                <input
                                  type="date"
                                  value={item.due_date}
                                  onChange={(e) =>
                                    updateDraftItem(item.localId, { due_date: e.target.value })
                                  }
                                  aria-label="Ngày hạn hoàn thành hoặc ngày kiểm tra"
                                  className="h-9 rounded-lg border border-[#CBD5E1] px-2.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                                />
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => removeDraftItem(item.localId)}
                              title="Bỏ dòng này"
                              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#94A3B8] hover:bg-[#FEE2E2] hover:text-[#DC2626]"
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
                        disabled={savingBatch}
                        className="h-10 rounded-xl border border-[#E2E8F0] bg-white px-4 text-sm font-medium text-[#475569] hover:bg-[#F8FAFC]"
                      >
                        Xóa nháp
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveBatchNotes()}
                        disabled={savingBatch}
                        className="h-10 rounded-xl bg-[#16A34A] px-5 text-sm font-semibold text-white shadow-xs hover:bg-[#15803D] disabled:opacity-50"
                      >
                        {savingBatch
                          ? 'Đang lưu...'
                          : `Lưu toàn bộ (${draftItems.filter((i) => i.content.trim().length > 0).length} việc)`}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Danh sách dặn dò đã lưu */}
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 sm:p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <h2 className="text-base font-bold text-[#0F172A]">
                    Sổ dặn dò đã lưu ({notes.length})
                  </h2>
                  <div className="flex gap-1.5">
                    {(
                      [
                        { key: 'all', label: `Tất cả (${notes.length})` },
                        { key: 'pending', label: `Chưa xong (${pendingNotesCount})` },
                        {
                          key: 'done',
                          label: `Đã xong (${notes.length - pendingNotesCount})`,
                        },
                      ] as Array<{ key: NoteFilterStatus; label: string }>
                    ).map((tab) => (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setNoteFilter(tab.key)}
                        className={`h-9 rounded-lg px-3 text-xs font-semibold transition ${
                          noteFilter === tab.key
                            ? 'bg-[#2563EB] text-white'
                            : 'border border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredNotes.length === 0 ? (
                  <div className="mt-4 rounded-xl border border-dashed border-[#CBD5E1] p-8 text-center">
                    <p className="text-sm font-semibold text-[#334155]">
                      Chưa có đầu việc dặn dò nào trong mục này
                    </p>
                    <p className="mt-1 text-xs text-[#64748B]">
                      Hãy dán tin nhắn Zalo hoặc nhập danh sách ở khung phía trên nhé.
                    </p>
                  </div>
                ) : (
                  <div className="mt-4 space-y-2.5">
                    {filteredNotes.map((note) => {
                      const isEditing = editingNoteId === note.id;
                      const meta = CATEGORY_META[note.category] ?? CATEGORY_META.other;
                      return (
                        <div
                          key={note.id}
                          className={`rounded-xl border border-[#E2E8F0] p-3.5 transition ${meta.borderClass} ${
                            note.is_done === 1 ? 'bg-[#F8FAFC] opacity-80' : 'bg-white'
                          }`}
                        >
                          {isEditing ? (
                            <div className="space-y-3">
                              <input
                                type="text"
                                value={editNoteForm.content}
                                onChange={(e) =>
                                  setEditNoteForm((prev) => ({
                                    ...prev,
                                    content: e.target.value,
                                  }))
                                }
                                maxLength={500}
                                className="h-10 w-full rounded-lg border border-[#CBD5E1] px-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                              />
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                                <select
                                  value={editNoteForm.category}
                                  onChange={(e) =>
                                    setEditNoteForm((prev) => ({
                                      ...prev,
                                      category: e.target.value as NoteCategory,
                                    }))
                                  }
                                  className="h-9 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs text-[#0F172A]"
                                >
                                  <option value="exam">Kiểm tra / Khảo bài</option>
                                  <option value="homework">Bài tập / Ôn bài</option>
                                  <option value="bring">Chuẩn bị / Mang đồ dùng</option>
                                  <option value="other">Thông báo khác</option>
                                </select>
                                <input
                                  type="text"
                                  value={editNoteForm.subject}
                                  onChange={(e) =>
                                    setEditNoteForm((prev) => ({
                                      ...prev,
                                      subject: e.target.value,
                                    }))
                                  }
                                  placeholder="Môn học"
                                  maxLength={60}
                                  className="h-9 rounded-lg border border-[#CBD5E1] px-2.5 text-xs text-[#0F172A]"
                                />
                                <input
                                  type="date"
                                  value={editNoteForm.assigned_date}
                                  onChange={(e) =>
                                    setEditNoteForm((prev) => ({
                                      ...prev,
                                      assigned_date: e.target.value,
                                    }))
                                  }
                                  title="Ngày cô dặn"
                                  className="h-9 rounded-lg border border-[#CBD5E1] px-2.5 text-xs text-[#0F172A]"
                                />
                                <input
                                  type="date"
                                  value={editNoteForm.due_date}
                                  onChange={(e) =>
                                    setEditNoteForm((prev) => ({
                                      ...prev,
                                      due_date: e.target.value,
                                    }))
                                  }
                                  title="Ngày hạn / kiểm tra"
                                  className="h-9 rounded-lg border border-[#CBD5E1] px-2.5 text-xs text-[#0F172A]"
                                />
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#334155]">
                                  <input
                                    type="checkbox"
                                    checked={editNoteForm.is_done}
                                    onChange={(e) =>
                                      setEditNoteForm((prev) => ({
                                        ...prev,
                                        is_done: e.target.checked,
                                      }))
                                    }
                                    className="h-4 w-4 rounded border-[#CBD5E1]"
                                  />
                                  Đánh dấu đã hoàn thành
                                </label>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => void handleSaveEditNote(note.id)}
                                    disabled={
                                      savingNoteId === note.id ||
                                      editNoteForm.content.trim().length === 0
                                    }
                                    className="h-9 rounded-lg bg-[#16A34A] px-4 text-xs font-semibold text-white hover:bg-[#15803D] disabled:opacity-50"
                                  >
                                    {savingNoteId === note.id ? 'Đang lưu...' : 'Lưu'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingNoteId(null)}
                                    disabled={savingNoteId === note.id}
                                    className="h-9 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-[#475569]"
                                  >
                                    Hủy
                                  </button>
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                                  >
                                    {meta.label}
                                  </span>
                                  {note.subject && (
                                    <span className="inline-flex rounded-full bg-[#F1F5F9] px-2 py-0.5 text-[11px] font-semibold text-[#334155]">
                                      {note.subject}
                                    </span>
                                  )}
                                  {note.is_done === 1 ? (
                                    <span className="inline-flex rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[11px] font-semibold text-[#15803D]">
                                      ✓ Đã xong
                                    </span>
                                  ) : (
                                    <span className="inline-flex rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-semibold text-[#B45309]">
                                      Chưa xong
                                    </span>
                                  )}
                                  {note.created_by === 'student' ? (
                                    <span className="inline-flex rounded-full border border-[#5EEAD4] bg-[#F0FDFA] px-2 py-0.5 text-[11px] font-semibold text-[#0F766E]">
                                      Con tự thêm
                                    </span>
                                  ) : (
                                    <span className="inline-flex rounded-full border border-[#CBD5E1] bg-[#F8FAFC] px-2 py-0.5 text-[11px] font-semibold text-[#475569]">
                                      Phụ huynh thêm
                                    </span>
                                  )}
                                </div>

                                <p
                                  className={`mt-1.5 text-sm font-medium ${
                                    note.is_done === 1
                                      ? 'text-[#64748B] line-through'
                                      : 'text-[#0F172A]'
                                  }`}
                                >
                                  {note.content}
                                </p>

                                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-[#64748B]">
                                  <span>Ngày dặn: {formatIsoDateVi(note.assigned_date)}</span>
                                  {note.due_date && (
                                    <span className="font-semibold text-[#B91C1C]">
                                      Hạn / KT: {formatIsoDateVi(note.due_date)}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex shrink-0 items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => startEditNote(note)}
                                  className="h-8 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE]"
                                >
                                  Sửa
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteNote(note)}
                                  className="h-8 rounded-lg border border-[#FCA5A5] bg-white px-3 text-xs font-semibold text-[#DC2626] hover:bg-[#FEE2E2]"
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
                )}
              </div>
            </div>
          )}

          {/* ================================================= */}
          {/* MỤC 2: THỜI KHÓA BIỂU THỨ 2 – THỨ 6               */}
          {/* ================================================= */}
          {subTab === 'timetable' && (
            <form
              onSubmit={(e) => void handleSaveTimetable(e)}
              className="space-y-4 rounded-2xl border border-[#E2E8F0] bg-white p-4 sm:p-5"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-bold text-[#0F172A]">
                    Thời khóa biểu của {selectedStudent?.name}
                  </h2>
                  <p className="mt-0.5 text-xs text-[#64748B]">
                    Nhập mỗi môn học trên 1 dòng. Các môn chỉ học <strong>1 ngày/tuần</strong> sẽ tự động tô nền vàng nổi bật.
                  </p>
                </div>
                <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[#FDE047] bg-[#FEF9C3] px-3 py-1 text-xs font-semibold text-[#854D0E]">
                  ⭐ {oncePerWeekSubjectKeys.size} môn học 1 ngày/tuần
                </span>
              </div>

              <div>
                <label
                  htmlFor="timetable-class-name"
                  className="block text-xs font-semibold text-[#475569]"
                >
                  Tên lớp / Trường
                </label>
                <input
                  id="timetable-class-name"
                  type="text"
                  value={className}
                  onChange={(e) => setClassName(e.target.value)}
                  maxLength={120}
                  placeholder="VD: Lớp 6/2 — THCS Trần Hưng Đạo"
                  className="mt-1 h-11 w-full rounded-xl border border-[#CBD5E1] px-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none sm:max-w-md"
                />
              </div>

              {/* Lưới 5 ngày Thứ 2 - Thứ 6 */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                {TIMETABLE_DAYS.map(({ key, label }) => {
                  const subjects = parsedSchedule[key];
                  return (
                    <div
                      key={key}
                      className="flex flex-col rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3"
                    >
                      <div className="mb-2 flex items-center justify-between">
                        <span className="text-sm font-bold text-[#0F172A]">{label}</span>
                        <span className="text-[11px] font-medium text-[#64748B]">
                          {subjects.length} tiết/môn
                        </span>
                      </div>

                      <textarea
                        value={dayTexts[key]}
                        onChange={(e) =>
                          setDayTexts((prev) => ({ ...prev, [key]: e.target.value }))
                        }
                        rows={7}
                        placeholder={'Mỗi dòng 1 môn\nVD:\nTOÁN\nVĂN\nKHTN'}
                        className="w-full rounded-lg border border-[#CBD5E1] bg-white p-2 text-xs leading-relaxed text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                      />

                      {/* Xem trước nhanh & tô nền vàng môn 1 ngày/tuần */}
                      {subjects.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1">
                          {subjects.map((subj, idx) => {
                            const isOnce = oncePerWeekSubjectKeys.has(
                              normalizeSubjectKey(subj)
                            );
                            return (
                              <span
                                key={`${key}-${idx}-${subj}`}
                                className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] ${
                                  isOnce
                                    ? 'border-[#FDE047] bg-[#FEF9C3] font-semibold text-[#854D0E]'
                                    : 'border-[#E2E8F0] bg-white text-[#334155]'
                                }`}
                                title={
                                  isOnce
                                    ? 'Môn chỉ học 1 ngày/tuần'
                                    : 'Môn học nhiều ngày trong tuần'
                                }
                              >
                                {subj}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div>
                <label
                  htmlFor="timetable-subject-notes"
                  className="block text-xs font-semibold text-[#475569]"
                >
                  Ghi chú các môn viết tắt (giúp con dễ nhớ &amp; giúp AI hiểu đúng tên môn)
                </label>
                <textarea
                  id="timetable-subject-notes"
                  value={subjectNotes}
                  onChange={(e) => setSubjectNotes(e.target.value)}
                  rows={3}
                  maxLength={2000}
                  placeholder="VD: HĐTN: Hoạt động trải nghiệm; AVTC: Anh văn tăng cường; LSĐL: Lịch sử địa lý; CN: Công nghệ; GDĐP: Giáo dục địa phương"
                  className="mt-1 w-full rounded-xl border border-[#CBD5E1] p-3 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end">
                <button
                  type="submit"
                  disabled={savingTimetable}
                  className="h-11 rounded-xl bg-[#2563EB] px-6 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1D4ED8] disabled:opacity-50"
                >
                  {savingTimetable ? 'Đang lưu...' : 'Lưu thời khóa biểu'}
                </button>
              </div>
            </form>
          )}

          {/* ================================================= */}
          {/* MỤC 3: QUẢN LÝ VIỆC MỖI NGÀY (DAILY HABITS)       */}
          {/* ================================================= */}
          {subTab === 'habits' && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => void handleCreateHabit(e)}
                className="rounded-2xl border border-[#E2E8F0] bg-white p-4 sm:p-5"
              >
                <h2 className="text-base font-bold text-[#0F172A]">
                  + Thêm việc mỗi ngày cho {selectedStudent?.name}
                </h2>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Các đầu việc cố định này sẽ tự động làm mới vào đầu mỗi ngày (giờ Việt Nam) để con bấm tick hoàn thành.
                </p>

                <div className="mt-3 flex flex-col gap-2.5 sm:flex-row">
                  <input
                    type="text"
                    value={newHabitTitle}
                    onChange={(e) => setNewHabitTitle(e.target.value)}
                    maxLength={200}
                    placeholder="VD: Học K12 — lên mỗi ngày xem có bài mới thì học"
                    className="h-11 flex-1 rounded-xl border border-[#CBD5E1] px-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={creatingHabit || newHabitTitle.trim().length === 0}
                    className="h-11 rounded-xl bg-[#2563EB] px-5 text-sm font-semibold text-white hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:bg-[#93C5FD]"
                  >
                    {creatingHabit ? 'Đang thêm...' : 'Thêm việc'}
                  </button>
                </div>
              </form>

              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 sm:p-5">
                <h3 className="text-sm font-bold text-[#0F172A]">
                  Danh sách việc mỗi ngày ({habits.length})
                </h3>

                {habits.length === 0 ? (
                  <div className="mt-3 rounded-xl border border-dashed border-[#CBD5E1] p-8 text-center">
                    <p className="text-sm font-semibold text-[#334155]">
                      Chưa có việc mỗi ngày nào
                    </p>
                    <p className="mt-1 text-xs text-[#64748B]">
                      Thêm các thói quen học tập hằng ngày như &quot;Học K12&quot;, &quot;Đọc sách 15 phút&quot;...
                    </p>
                  </div>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {habits.map((habit) => {
                      const isEditing = editingHabitId === habit.id;
                      const busySave = savingHabitId === habit.id;
                      const busyDelete = deletingHabitId === habit.id;
                      return (
                        <div
                          key={habit.id}
                          className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5"
                        >
                          {isEditing ? (
                            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                              <input
                                type="text"
                                value={editHabitTitle}
                                onChange={(e) => setEditHabitTitle(e.target.value)}
                                maxLength={200}
                                className="h-10 flex-1 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                              />
                              <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-xs font-medium text-[#334155]">
                                <input
                                  type="checkbox"
                                  checked={editHabitActive}
                                  onChange={(e) => setEditHabitActive(e.target.checked)}
                                  className="h-4 w-4 rounded border-[#CBD5E1]"
                                />
                                Đang bật
                              </label>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => void handleSaveHabit(habit)}
                                  disabled={busySave || editHabitTitle.trim().length === 0}
                                  className="h-9 rounded-lg bg-[#16A34A] px-4 text-xs font-semibold text-white hover:bg-[#15803D] disabled:opacity-50"
                                >
                                  {busySave ? 'Đang lưu...' : 'Lưu'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingHabitId(null)}
                                  disabled={busySave}
                                  className="h-9 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-[#475569]"
                                >
                                  Hủy
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                    habit.is_active === 1
                                      ? 'bg-[#DCFCE7] text-[#15803D]'
                                      : 'bg-[#E2E8F0] text-[#475569]'
                                  }`}
                                >
                                  {habit.is_active === 1 ? 'Đang bật' : 'Tạm ẩn'}
                                </span>
                                <span className="truncate text-sm font-semibold text-[#0F172A]">
                                  {habit.title}
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => startEditHabit(habit)}
                                  disabled={busyDelete}
                                  className="h-8 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE]"
                                >
                                  Sửa
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteHabit(habit)}
                                  disabled={busyDelete}
                                  className="h-8 rounded-lg border border-[#FCA5A5] bg-white px-3 text-xs font-semibold text-[#DC2626] hover:bg-[#FEE2E2] disabled:opacity-50"
                                >
                                  {busyDelete ? 'Đang xóa...' : 'Xóa'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Modal xác nhận xóa đầu việc dặn dò */}
      {confirmDeleteNote && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xl">
            <h2 className="text-lg font-bold text-[#0F172A]">Xóa đầu việc dặn dò?</h2>
            <p className="mt-2 text-sm text-[#475569]">
              Bạn có chắc muốn xóa dặn dò{' '}
              <strong className="text-[#0F172A]">&quot;{confirmDeleteNote.content}&quot;</strong>?
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteNote(null)}
                disabled={deletingNote}
                className="h-10 rounded-xl border border-[#E2E8F0] bg-white px-4 text-sm font-medium text-[#475569]"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteNote()}
                disabled={deletingNote}
                className="h-10 rounded-xl bg-[#DC2626] px-4 text-sm font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50"
              >
                {deletingNote ? 'Đang xóa...' : 'Xác nhận xóa'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
