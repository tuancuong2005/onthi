import { useCallback, useEffect, useRef, useState } from 'react';
import type { StudentAnswerValue, TakeExamQuestion } from '../../shared/types';

export interface StoredExamDraft {
  answers: Record<string, StudentAnswerValue>;
  flaggedIds: number[];
  startedAt: number;
  updatedAt: number;
  elapsedSec: number;
}

const DRAFT_PREFIX = 'onthi_draft_v1';
const ESSAY_DEBOUNCE_MS = 500;

export function getExamDraftKey(
  studentId: number,
  examId: number,
  retryQuestionIds?: number[]
): string {
  if (retryQuestionIds && retryQuestionIds.length > 0) {
    const suffix = [...retryQuestionIds].sort((a, b) => a - b).join('-');
    return `${DRAFT_PREFIX}:${studentId}:${examId}:retry:${suffix}`;
  }
  return `${DRAFT_PREFIX}:${studentId}:${examId}`;
}

export function readExamDraft(
  studentId: number,
  examId: number,
  retryQuestionIds?: number[]
): StoredExamDraft | null {
  try {
    const key = getExamDraftKey(studentId, examId, retryQuestionIds);
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<StoredExamDraft>;
    if (!parsed || typeof parsed !== 'object') return null;

    const answers =
      parsed.answers && typeof parsed.answers === 'object' && !Array.isArray(parsed.answers)
        ? (parsed.answers as Record<string, StudentAnswerValue>)
        : {};
    const flaggedIds = Array.isArray(parsed.flaggedIds)
      ? parsed.flaggedIds.filter((id): id is number => typeof id === 'number')
      : [];
    const startedAt =
      typeof parsed.startedAt === 'number' && Number.isFinite(parsed.startedAt)
        ? parsed.startedAt
        : Date.now();
    const updatedAt =
      typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)
        ? parsed.updatedAt
        : startedAt;
    const elapsedSec =
      typeof parsed.elapsedSec === 'number' && Number.isFinite(parsed.elapsedSec) && parsed.elapsedSec >= 0
        ? Math.floor(parsed.elapsedSec)
        : 0;

    return {
      answers,
      flaggedIds,
      startedAt,
      updatedAt,
      elapsedSec,
    };
  } catch {
    return null;
  }
}

export function hasExamDraft(studentId: number, examId: number): boolean {
  const draft = readExamDraft(studentId, examId);
  if (!draft) return false;

  const hasAnswer = Object.values(draft.answers).some((val) => hasRawAnswerProgress(val));
  return hasAnswer || draft.flaggedIds.length > 0 || draft.elapsedSec >= 10;
}

export function clearExamDraft(
  studentId: number,
  examId: number,
  retryQuestionIds?: number[]
): void {
  try {
    const key = getExamDraftKey(studentId, examId, retryQuestionIds);
    window.localStorage.removeItem(key);
  } catch {
    // Bỏ qua lỗi bộ nhớ cục bộ
  }
}

export function hasRawAnswerProgress(value: StudentAnswerValue | undefined): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'number') return Number.isInteger(value);
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) {
    return value.some((item) => item !== null && item !== undefined);
  }
  return false;
}

export function isQuestionAnswered(
  question: TakeExamQuestion,
  value: StudentAnswerValue | undefined
): boolean {
  if (value === null || value === undefined) return false;

  switch (question.type) {
    case 'single':
      return typeof value === 'number' && Number.isInteger(value) && value >= 0;
    case 'multi':
      return Array.isArray(value) && value.length > 0;
    case 'tf':
      return (
        Array.isArray(value) &&
        question.items.length > 0 &&
        question.items.every((_, idx) => typeof value[idx] === 'boolean')
      );
    case 'essay':
      return typeof value === 'string' && value.trim().length > 0;
  }
}

export function formatClockMMSS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatTimeHHMM(timestampMs: number): string {
  const date = new Date(timestampMs);
  if (Number.isNaN(date.getTime())) return '';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

interface UseExamDraftOptions {
  studentId: number | null;
  examId: number | null;
  timeLimitMinutes: number;
  retryQuestionIds?: number[];
  enabled: boolean;
  locked: boolean;
  onTimeUp: () => void;
}

export function useExamDraft({
  studentId,
  examId,
  timeLimitMinutes,
  retryQuestionIds,
  enabled,
  locked,
  onTimeUp,
}: UseExamDraftOptions) {
  const [answers, setAnswers] = useState<Record<string, StudentAnswerValue>>({});
  const [flaggedIds, setFlaggedIds] = useState<number[]>([]);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [restoredMessage, setRestoredMessage] = useState<string>('');
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [shakeTimer, setShakeTimer] = useState<boolean>(false);

  const startedAtRef = useRef<number>(Date.now());
  const elapsedSecRef = useRef<number>(0);
  const answersRef = useRef<Record<string, StudentAnswerValue>>({});
  const flaggedIdsRef = useRef<number[]>([]);
  const debounceTimerRef = useRef<number | null>(null);
  const initializedKeyRef = useRef<string | null>(null);
  const timeUpFiredRef = useRef<boolean>(false);
  const dangerShakenRef = useRef<boolean>(false);
  const onTimeUpRef = useRef(onTimeUp);
  onTimeUpRef.current = onTimeUp;

  const storageKey =
    studentId && examId ? getExamDraftKey(studentId, examId, retryQuestionIds) : null;

  const persistNow = useCallback(
    (customAnswers?: Record<string, StudentAnswerValue>, customFlagged?: number[]) => {
      if (!storageKey) return;
      try {
        const payload: StoredExamDraft = {
          answers: customAnswers ?? answersRef.current,
          flaggedIds: customFlagged ?? flaggedIdsRef.current,
          startedAt: startedAtRef.current,
          updatedAt: Date.now(),
          elapsedSec: elapsedSecRef.current,
        };
        window.localStorage.setItem(storageKey, JSON.stringify(payload));
      } catch {
        // Bỏ qua nếu bộ nhớ đầy hoặc ở chế độ hạn chế
      }
    },
    [storageKey]
  );

  // Khôi phục bản nháp từ localStorage ngay khi đề thi sẵn sàng
  useEffect(() => {
    if (!enabled || !studentId || !examId || !storageKey) return;
    if (initializedKeyRef.current === storageKey) return;

    initializedKeyRef.current = storageKey;
    timeUpFiredRef.current = false;
    dangerShakenRef.current = false;

    const existing = readExamDraft(studentId, examId, retryQuestionIds);
    if (existing) {
      const hasProgress =
        Object.values(existing.answers).some((v) => hasRawAnswerProgress(v)) ||
        existing.flaggedIds.length > 0;

      const totalLimitSec = timeLimitMinutes > 0 ? timeLimitMinutes * 60 : 0;
      const safeElapsed =
        totalLimitSec > 0
          ? Math.min(existing.elapsedSec, Math.max(0, totalLimitSec - 1))
          : existing.elapsedSec;

      answersRef.current = existing.answers;
      flaggedIdsRef.current = existing.flaggedIds;
      startedAtRef.current = existing.startedAt;
      elapsedSecRef.current = safeElapsed;

      setAnswers(existing.answers);
      setFlaggedIds(existing.flaggedIds);
      setElapsedSec(safeElapsed);

      if (hasProgress) {
        const timeStr = formatTimeHHMM(existing.updatedAt);
        const msg = timeStr
          ? `Đã khôi phục bài con đang làm dở lúc ${timeStr}`
          : 'Đã khôi phục bài con đang làm dở';
        setRestoredMessage(msg);
      }
    } else {
      const now = Date.now();
      answersRef.current = {};
      flaggedIdsRef.current = [];
      startedAtRef.current = now;
      elapsedSecRef.current = 0;

      setAnswers({});
      setFlaggedIds([]);
      setElapsedSec(0);
    }
  }, [enabled, examId, retryQuestionIds, storageKey, studentId, timeLimitMinutes]);

  // Ẩn thông báo khôi phục bản nháp sau 4 giây
  useEffect(() => {
    if (!restoredMessage) return;
    const timer = window.setTimeout(() => setRestoredMessage(''), 4000);
    return () => window.clearTimeout(timer);
  }, [restoredMessage]);

  // Lắng nghe trạng thái mạng online / offline
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Đồng hồ đếm thời gian làm bài & tự động nộp khi hết giờ
  useEffect(() => {
    if (!enabled || locked || !storageKey) return;

    const totalLimitSec = timeLimitMinutes > 0 ? timeLimitMinutes * 60 : 0;

    const intervalId = window.setInterval(() => {
      const nextElapsed = elapsedSecRef.current + 1;
      elapsedSecRef.current = nextElapsed;
      setElapsedSec(nextElapsed);

      // Lưu thời gian mỗi 5 giây để chống mất mốc giờ khi tắt trình duyệt di động
      if (nextElapsed % 5 === 0) {
        persistNow();
      }

      if (totalLimitSec > 0) {
        const remaining = totalLimitSec - nextElapsed;
        if (remaining <= 120 && remaining > 0 && !dangerShakenRef.current) {
          dangerShakenRef.current = true;
          setShakeTimer(true);
          window.setTimeout(() => setShakeTimer(false), 600);
        }

        if (remaining <= 0 && !timeUpFiredRef.current) {
          timeUpFiredRef.current = true;
          persistNow();
          onTimeUpRef.current();
        }
      }
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [enabled, locked, persistNow, storageKey, timeLimitMinutes]);

  // Lưu ngay lập tức trước khi đóng trang / chuyển ứng dụng trên di động + cảnh báo beforeunload
  useEffect(() => {
    if (!enabled || !storageKey) return;

    const flushDraft = () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      persistNow();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushDraft();
      }
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      flushDraft();
      if (locked) return;
      const hasProgress = Object.values(answersRef.current).some((v) =>
        hasRawAnswerProgress(v)
      );
      if (hasProgress) {
        e.preventDefault();
        e.returnValue = '';
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', flushDraft);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', flushDraft);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [enabled, locked, persistNow, storageKey]);

  const setAnswer = useCallback(
    (questionId: number, value: StudentAnswerValue, immediate: boolean) => {
      if (locked) return;
      const key = String(questionId);
      const nextAnswers: Record<string, StudentAnswerValue> = {
        ...answersRef.current,
        [key]: value,
      };
      answersRef.current = nextAnswers;
      setAnswers(nextAnswers);

      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      if (immediate) {
        persistNow(nextAnswers, flaggedIdsRef.current);
      } else {
        debounceTimerRef.current = window.setTimeout(() => {
          debounceTimerRef.current = null;
          persistNow();
        }, ESSAY_DEBOUNCE_MS);
      }
    },
    [locked, persistNow]
  );

  const toggleFlag = useCallback(
    (questionId: number) => {
      if (locked) return;
      const exists = flaggedIdsRef.current.includes(questionId);
      const nextFlags = exists
        ? flaggedIdsRef.current.filter((id) => id !== questionId)
        : [...flaggedIdsRef.current, questionId];

      flaggedIdsRef.current = nextFlags;
      setFlaggedIds(nextFlags);
      persistNow(answersRef.current, nextFlags);
    },
    [locked, persistNow]
  );

  const removeDraft = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (studentId && examId) {
      clearExamDraft(studentId, examId, retryQuestionIds);
    }
  }, [examId, retryQuestionIds, studentId]);

  const totalLimitSec = timeLimitMinutes > 0 ? timeLimitMinutes * 60 : 0;
  const remainingSec =
    totalLimitSec > 0 ? Math.max(0, totalLimitSec - elapsedSec) : null;
  const isTimerDanger = remainingSec !== null && remainingSec <= 120;

  return {
    answers,
    flaggedIds,
    elapsedSec,
    remainingSec,
    isTimerDanger,
    shakeTimer,
    isOnline,
    restoredMessage,
    dismissRestoredMessage: () => setRestoredMessage(''),
    setAnswer,
    toggleFlag,
    removeDraft,
    flushDraftNow: () => persistNow(),
  };
}
