import { useEffect, useState } from 'react';
import { getAuthMe } from './lib/api';
import { matchNumericParam, RouterProvider, useRouter } from './lib/router';
import PinModal from './components/PinModal';
import HomePage from './pages/HomePage';
import AdminPage from './pages/AdminPage';
import StudentDashboard from './pages/StudentDashboard';
import ExamRunnerPage from './pages/ExamRunnerPage';
import ResultPage from './pages/ResultPage';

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
    return <StudentDashboard studentId={studentId} />;
  }

  const examId = matchNumericParam(pathname, '/lam-bai/');
  if (examId) {
    return <ExamRunnerPage examId={examId} />;
  }

  const attemptId = matchNumericParam(pathname, '/ket-qua/');
  if (attemptId) {
    return (
      <ResultPage
        attemptId={attemptId}
        isParent={isParent}
        onAuthChange={setIsParent}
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
