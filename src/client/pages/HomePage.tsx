import { useCallback, useEffect, useState } from 'react';
import type { PublicStudent } from '../../shared/types';
import { ApiError, getPublicStudents } from '../lib/api';
import { getStudentAvatarStyle, getStudentInitials } from '../lib/format';
import { useRouter } from '../lib/router';

interface HomePageProps {
  isParent: boolean;
  onOpenParentArea: () => void;
}

export default function HomePage({ isParent, onOpenParentArea }: HomePageProps) {
  const { navigate } = useRouter();
  const [students, setStudents] = useState<PublicStudent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadStudents = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await getPublicStudents();
      setStudents(res.students);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Không thể tải danh sách học sinh lúc này.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStudents();
  }, [loadStudents]);

  return (
    <div className="min-h-dvh bg-[#F8FAFC] flex flex-col">
      {/* Thanh trên cùng */}
      <header className="sticky top-0 z-20 border-b border-[#E2E8F0] bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EFF6FF] text-xl">
              📚
            </span>
            <span className="text-lg font-bold text-[#0F172A] sm:text-xl">
              Ôn Tập Ở Nhà
            </span>
          </div>

          <button
            type="button"
            onClick={onOpenParentArea}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#E2E8F0] bg-white px-3.5 text-sm font-semibold text-[#334155] shadow-2xs transition hover:border-[#2563EB]/40 hover:bg-[#EFF6FF] hover:text-[#2563EB] active:scale-[0.98]"
          >
            <span aria-hidden="true">{isParent ? '🔓' : '🔒'}</span>
            <span>Góc Phụ huynh</span>
          </button>
        </div>
      </header>

      {/* Khu vực chính */}
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center px-4 py-10 sm:px-6">
        <div className="text-center">
          <h1 className="text-2xl font-extrabold tracking-tight text-[#0F172A] sm:text-4xl">
            Hôm nay ai học bài nào?
          </h1>
          <p className="mt-2.5 text-base text-[#475569] sm:text-lg">
            Bấm chọn tên của con để vào xem bài ôn tập ngay nhé.
          </p>
        </div>

        <div className="mt-8 sm:mt-10">
          {loading && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {[1, 2].map((item) => (
                <div
                  key={item}
                  className="h-28 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white p-5"
                />
              ))}
            </div>
          )}

          {!loading && error && (
            <div className="mx-auto max-w-md rounded-2xl border border-[#FCA5A5] bg-[#FEE2E2] p-5 text-center">
              <p className="text-sm font-medium text-[#DC2626]">{error}</p>
              <button
                type="button"
                onClick={() => void loadStudents()}
                className="mt-3 h-10 rounded-xl bg-[#DC2626] px-4 text-sm font-semibold text-white hover:bg-[#B91C1C]"
              >
                Thử tải lại
              </button>
            </div>
          )}

          {!loading && !error && students.length === 0 && (
            <div className="mx-auto max-w-md rounded-2xl border border-dashed border-[#CBD5E1] bg-white p-8 text-center">
              <div className="text-4xl">👨‍👩‍👧‍👦</div>
              <p className="mt-3 text-base font-semibold text-[#0F172A]">
                Chưa có hồ sơ học sinh nào
              </p>
              <p className="mt-1 text-sm text-[#475569]">
                Phụ huynh hãy bấm vào &quot;Góc Phụ huynh&quot; ở góc trên để thêm tên các con nhé.
              </p>
            </div>
          )}

          {!loading && !error && students.length > 0 && (
            <div
              className={`grid grid-cols-1 gap-4 ${
                students.length === 1
                  ? 'mx-auto max-w-sm'
                  : students.length === 2
                    ? 'sm:grid-cols-2 max-w-2xl mx-auto'
                    : 'sm:grid-cols-2 lg:grid-cols-3'
              }`}
            >
              {students.map((student) => {
                const avatar = getStudentAvatarStyle(student.id);
                const isElementary = student.grade <= 5;
                return (
                  <button
                    key={student.id}
                    type="button"
                    onClick={() => navigate(`/hoc-sinh/${student.id}`)}
                    className="group flex min-h-[96px] w-full items-center gap-4 rounded-2xl border-2 border-[#E2E8F0] bg-white p-5 text-left shadow-xs transition hover:border-[#2563EB] hover:bg-[#EFF6FF]/40 hover:shadow-md active:scale-[0.99] sm:flex-col sm:items-center sm:justify-center sm:py-8 sm:text-center"
                  >
                    <div
                      className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border-2 text-2xl font-extrabold transition group-hover:scale-105 sm:h-20 sm:w-20 sm:text-3xl ${avatar.bg} ${avatar.text} ${avatar.ring}`}
                    >
                      {getStudentInitials(student.name)}
                    </div>

                    <div className="min-w-0 flex-1 sm:flex-initial">
                      <div
                        className={`truncate font-bold text-[#0F172A] ${
                          isElementary ? 'text-2xl' : 'text-xl'
                        }`}
                      >
                        {student.name}
                      </div>
                      <div className="mt-1 inline-flex items-center rounded-full bg-[#F1F5F9] px-3 py-0.5 text-sm font-semibold text-[#475569] group-hover:bg-[#DBEAFE] group-hover:text-[#1D4ED8]">
                        Lớp {student.grade}
                      </div>
                    </div>

                    <span
                      aria-hidden="true"
                      className="text-xl text-[#94A3B8] transition group-hover:translate-x-1 group-hover:text-[#2563EB] sm:hidden"
                    >
                      →
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
