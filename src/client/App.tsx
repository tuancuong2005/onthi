import { useEffect, useState } from 'react';

interface HealthResponse {
  ok: boolean;
  students_count?: number;
  error?: string;
}

export default function App() {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [studentsCount, setStudentsCount] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string>('');

  useEffect(() => {
    const controller = new AbortController();

    async function checkHealth() {
      try {
        const res = await fetch('/api/health', { signal: controller.signal });
        const data = (await res.json()) as HealthResponse;
        if (res.ok && data.ok) {
          setStudentsCount(data.students_count ?? 0);
          setStatus('ready');
        } else {
          setErrorMessage(
            data.error ?? 'Chưa kết nối được máy chủ dữ liệu. Vui lòng kiểm tra lại cấu hình D1.'
          );
          setStatus('error');
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setErrorMessage('Không thể kết nối tới máy chủ. Vui lòng thử tải lại trang.');
          setStatus('error');
        }
      }
    }

    void checkHealth();
    return () => controller.abort();
  }, []);

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center px-4 py-8 bg-[#F8FAFC]">
      <div className="w-full max-w-md rounded-2xl bg-white border border-[#E2E8F0] p-6 sm:p-8 shadow-sm text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#EFF6FF] text-2xl font-bold text-[#2563EB]">
          📚
        </div>
        <h1 className="text-2xl font-bold text-[#0F172A]">Ôn Tập Ở Nhà</h1>
        <p className="mt-2 text-base text-[#475569]">
          Hệ thống đang ở giai đoạn khởi tạo hạ tầng (Phase 1).
        </p>

        <div className="mt-6">
          {status === 'loading' && (
            <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] px-4 py-3 text-sm text-[#475569]">
              Đang kiểm tra kết nối hệ thống...
            </div>
          )}

          {status === 'ready' && (
            <div className="rounded-xl bg-[#DCFCE7] border border-[#86EFAC] px-4 py-3 text-sm font-medium text-[#16A34A]">
              Kết nối sẵn sàng • Đã có {studentsCount} hồ sơ học sinh
            </div>
          )}

          {status === 'error' && (
            <div className="rounded-xl bg-[#FEE2E2] border border-[#FCA5A5] px-4 py-3 text-sm font-medium text-[#DC2626]">
              {errorMessage}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
