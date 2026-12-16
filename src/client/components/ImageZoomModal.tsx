import { useEffect, useState } from 'react';

interface ImageZoomModalProps {
  src: string | null;
  alt?: string;
  onClose: () => void;
}

export default function ImageZoomModal({
  src,
  alt = 'Ảnh minh họa đề bài',
  onClose,
}: ImageZoomModalProps) {
  const [scale, setScale] = useState<number>(1);

  useEffect(() => {
    if (src) {
      setScale(1);
    }
  }, [src]);

  useEffect(() => {
    if (!src) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        setScale((prev) => Math.min(3, Math.round((prev + 0.5) * 10) / 10));
      } else if (event.key === '-') {
        event.preventDefault();
        setScale((prev) => Math.max(1, Math.round((prev - 0.5) * 10) / 10));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, src]);

  if (!src) return null;

  const zoomIn = () => setScale((prev) => Math.min(3, Math.round((prev + 0.5) * 10) / 10));
  const zoomOut = () => setScale((prev) => Math.max(1, Math.round((prev - 0.5) * 10) / 10));
  const toggleZoom = () => setScale((prev) => (prev > 1 ? 1 : 2));

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#0F172A]/90 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Phóng to hình minh họa"
      onClick={onClose}
    >
      {/* Thanh điều khiển phóng to / thu nhỏ */}
      <div
        className="flex items-center justify-between gap-2 px-4 py-3 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={zoomOut}
            disabled={scale <= 1}
            className="flex h-10 min-w-10 items-center justify-center rounded-xl bg-white/15 px-3 text-base font-bold text-white transition hover:bg-white/25 disabled:opacity-40"
            aria-label="Thu nhỏ"
          >
            −
          </button>
          <button
            type="button"
            onClick={() => setScale(1)}
            className="flex h-10 items-center justify-center rounded-xl bg-white/15 px-3 text-sm font-semibold text-white transition hover:bg-white/25"
          >
            {Math.round(scale * 100)}%
          </button>
          <button
            type="button"
            onClick={zoomIn}
            disabled={scale >= 3}
            className="flex h-10 min-w-10 items-center justify-center rounded-xl bg-white/15 px-3 text-base font-bold text-white transition hover:bg-white/25 disabled:opacity-40"
            aria-label="Phóng to"
          >
            +
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="flex h-10 items-center gap-1.5 rounded-xl bg-white/20 px-4 text-sm font-semibold text-white transition hover:bg-white/30"
        >
          <span>Đóng</span>
          <span aria-hidden="true">✕</span>
        </button>
      </div>

      {/* Vùng hiển thị ảnh cho phép cuộn khi phóng to */}
      <div
        className="flex flex-1 items-center justify-center overflow-auto p-4"
        onClick={onClose}
      >
        <img
          src={src}
          alt={alt}
          onClick={(e) => {
            e.stopPropagation();
            toggleZoom();
          }}
          style={{
            transform: `scale(${scale})`,
            transformOrigin: 'center center',
          }}
          className="max-h-[80dvh] max-w-full cursor-zoom-in rounded-xl bg-white object-contain shadow-2xl transition-transform duration-200"
        />
      </div>

      <p className="pb-4 text-center text-xs text-white/75">
        Chạm vào ảnh để phóng to nhanh, hoặc bấm nền tối để đóng
      </p>
    </div>
  );
}
