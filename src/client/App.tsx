import { useEffect, useState } from 'react';
import { getAuthMe } from './lib/api';
import { matchNumericParam, RouterProvider, useRouter } from './lib/router';
import PinModal from './components/PinModal';
import HomePage from './pages/HomePage';
import AdminPage from './pages/AdminPage';

function PhasePlaceholder({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  const { navigate } = useRouter();
  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#F8FAFC] px-4">
      <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 text-center shadow-sm">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#EFF6FF] text-2xl">
          🚧
        </div>
        <h1 className="mt-4 text-xl font-bold text-[#0F172A]">{title}</h1>
        <p className="mt-2 text-sm text-[#475569]">{description}</p>
        <div className="mt-5 flex justify-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="h-11 rounded-xl bg-[#2563EB] px-5 text-sm font-semibold text-white hover:bg-[#1D4ED8]"
          >
            Về trang chọn người học
          </button>
        </div>
      </div>
    </div>
  );
}

function AppRoutes() {
  const { location, navigate } = useRouter();
  const [isParent, setIsParent] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [homePinModalOpen, setHomePinModalOpen] = useState(false);

  useEffect(() => {
    let active = true;
    async function checkAuth() {
      try {
        const res = await getAuthMe();
        if (active) {
          setIsParent(Boolean(res.isParent));
        }
      } catch {
        if (active) {
          setIsParent(false);
        }
      } finally {
        if (active) {
          setAuthChecked(true);
        }
      }
    }
    void checkAuth();
    return () => {
      active = false;
    };
  }, []);

  const handleOpenParentArea = () => {
    if (isParent) {
      navigate('/phu-huynh');
    } else {
      setHomePinModalOpen(true);
    }
  };

  const pathname = location.pathname;

  if (pathname === '/phu-huynh' || pathname.startsWith('/phu-huynh/')) {
    return (
      <AdminPage
        isParent={isParent}
        authChecked={authChecked}
        onAuthChange={setIsParent}
      />
    );
  }

  const studentId = matchNumericParam(pathname, '/hoc-sinh/');
  if (studentId) {
    return (
      <PhasePlaceholder
        title="Danh sách bài tập của con"
        description="Màn hình Học sinh và Phòng làm bài sẽ được mở ở Phase 5 ngay sau khi bạn xác nhận xong Góc Phụ huynh."
      />
    );
  }

  const examId = matchNumericParam(pathname, '/lam-bai/');
  if (examId) {
    return (
      <PhasePlaceholder
        title="Phòng làm bài"
        description="Màn hình làm bài đa thiết bị sẽ được hoàn thiện ở Phase 5."
      />
    );
  }

  const attemptId = matchNumericParam(pathname, '/ket-qua/');
  if (attemptId) {
    return (
      <PhasePlaceholder
        title={`Chi tiết bài làm #${attemptId}`}
        description="Màn hình Kết quả, lời giải chi tiết và sửa điểm tự luận sẽ được mở ở Phase 6."
      />
    );
  }

  return (
    <>
      <HomePage
        isParent={isParent}
        onOpenParentArea={handleOpenParentArea}
      />
      <PinModal
        open={homePinModalOpen}
        onClose={() => setHomePinModalOpen(false)}
        onSuccess={() => {
          setIsParent(true);
          setHomePinModalOpen(false);
          navigate('/phu-huynh');
        }}
      />
    </>
  );
}

export default function App() {
  return (
    <RouterProvider>
      <AppRoutes />
    </RouterProvider>
  );
}
