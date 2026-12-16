import { useCallback, useEffect, useState } from 'react';
import { ApiError, loginParent } from '../lib/api';

interface PinModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  title?: string;
  subtitle?: string;
}

const MAX_PIN_LENGTH = 8;

export default function PinModal({
  open,
  onClose,
  onSuccess,
  title = 'Vào Góc Phụ huynh',
  subtitle = 'Nhập mã PIN để quản lý đề thi và xem kết quả của các con.',
}: PinModalProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setPin('');
      setError('');
      setSubmitting(false);
    }
  }, [open]);

  const handleSubmit = useCallback(async () => {
    if (submitting) return;
    if (pin.trim().length === 0) {
      setError('Vui lòng nhập mã PIN Phụ huynh.');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      await loginParent(pin);
      onSuccess();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Mã PIN chưa đúng, vui lòng thử lại.');
      }
      setPin('');
    } finally {
      setSubmitting(false);
    }
  }, [onSuccess, pin, submitting]);

  const appendDigit = useCallback(
    (digit: string) => {
      if (submitting) return;
      setError('');
      setPin((prev) => (prev.length < MAX_PIN_LENGTH ? prev + digit : prev));
    },
    [submitting]
  );

  const removeLastDigit = useCallback(() => {
    if (submitting) return;
    setError('');
    setPin((prev) => prev.slice(0, -1));
  }, [submitting]);

  // Hỗ trợ gõ trực tiếp bằng bàn phím cứng trên PC/Laptop
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key >= '0' && event.key <= '9') {
        event.preventDefault();
        appendDigit(event.key);
        return;
      }
      if (event.key === 'Backspace') {
        event.preventDefault();
        removeLastDigit();
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        void handleSubmit();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!submitting) onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [appendDigit, handleSubmit, onClose, open, removeLastDigit, submitting]);

  if (!open) return null;

  const dotCount = Math.max(4, Math.min(MAX_PIN_LENGTH, pin.length || 4));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/50 px-4 py-6 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pin-modal-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="pin-modal-title" className="text-xl font-bold text-[#0F172A]">
              {title}
            </h2>
            <p className="mt-1 text-sm text-[#475569]">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A] disabled:opacity-50"
            aria-label="Đóng hộp thoại"
          >
            ✕
          </button>
        </div>

        {/* Hàng chấm tròn hiển thị mã PIN */}
        <div className="mt-5 flex items-center justify-center gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-4">
          {Array.from({ length: dotCount }).map((_, index) => {
            const filled = index < pin.length;
            return (
              <span
                key={index}
                className={`h-4 w-4 rounded-full border-2 transition-all ${
                  filled
                    ? 'scale-110 border-[#2563EB] bg-[#2563EB]'
                    : 'border-[#CBD5E1] bg-white'
                }`}
              />
            );
          })}
        </div>

        <p className="mt-2 text-center text-xs text-[#64748B]">
          Bấm phím số bên dưới hoặc gõ trực tiếp từ bàn phím rồi nhấn Enter
        </p>

        {error && (
          <div className="mt-3 rounded-xl border border-[#FCA5A5] bg-[#FEE2E2] px-3.5 py-2.5 text-center text-sm font-medium text-[#DC2626]">
            {error}
          </div>
        )}

        {/* Bàn phím số lớn cho điện thoại & máy tính bảng */}
        <div className="mt-4 grid grid-cols-3 gap-2.5">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <button
              key={digit}
              type="button"
              onClick={() => appendDigit(digit)}
              disabled={submitting}
              className="flex h-13 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white text-xl font-semibold text-[#0F172A] shadow-2xs transition active:scale-95 active:bg-[#EFF6FF] hover:border-[#2563EB]/40 hover:bg-[#F8FAFC] disabled:opacity-50"
            >
              {digit}
            </button>
          ))}

          <button
            type="button"
            onClick={() => {
              if (!submitting) {
                setPin('');
                setError('');
              }
            }}
            disabled={submitting || pin.length === 0}
            className="flex h-13 items-center justify-center rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] text-sm font-medium text-[#475569] transition active:scale-95 hover:bg-[#F1F5F9] disabled:opacity-40"
          >
            Nhập lại
          </button>

          <button
            type="button"
            onClick={() => appendDigit('0')}
            disabled={submitting}
            className="flex h-13 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white text-xl font-semibold text-[#0F172A] shadow-2xs transition active:scale-95 active:bg-[#EFF6FF] hover:border-[#2563EB]/40 hover:bg-[#F8FAFC] disabled:opacity-50"
          >
            0
          </button>

          <button
            type="button"
            onClick={removeLastDigit}
            disabled={submitting || pin.length === 0}
            className="flex h-13 items-center justify-center rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] text-base font-medium text-[#475569] transition active:scale-95 hover:bg-[#F1F5F9] disabled:opacity-40"
            aria-label="Xóa một số"
          >
            ⌫
          </button>
        </div>

        <button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={submitting || pin.length === 0}
          className="mt-4 flex h-12 w-full items-center justify-center rounded-xl bg-[#2563EB] text-base font-semibold text-white transition hover:bg-[#1D4ED8] active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-[#93C5FD]"
        >
          {submitting ? 'Đang kiểm tra mã PIN...' : 'Mở khóa'}
        </button>
      </div>
    </div>
  );
}
