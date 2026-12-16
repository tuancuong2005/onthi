import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export interface RouteLocation {
  pathname: string;
  search: string;
}

interface RouterContextValue {
  location: RouteLocation;
  navigate: (to: string, options?: { replace?: boolean }) => void;
}

const RouterContext = createContext<RouterContextValue | null>(null);

function readWindowLocation(): RouteLocation {
  return {
    pathname: window.location.pathname || '/',
    search: window.location.search || '',
  };
}

export function RouterProvider({ children }: { children: ReactNode }) {
  const [location, setLocation] = useState<RouteLocation>(readWindowLocation);

  useEffect(() => {
    const handlePopState = () => {
      setLocation(readWindowLocation());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((to: string, options?: { replace?: boolean }) => {
    const nextUrl = new URL(to, window.location.origin);
    const nextPathWithSearch = `${nextUrl.pathname}${nextUrl.search}`;

    if (options?.replace) {
      window.history.replaceState(null, '', nextPathWithSearch);
    } else {
      window.history.pushState(null, '', nextPathWithSearch);
    }

    setLocation({
      pathname: nextUrl.pathname,
      search: nextUrl.search,
    });
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  const value = useMemo(
    () => ({ location, navigate }),
    [location, navigate]
  );

  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function useRouter(): RouterContextValue {
  const ctx = useContext(RouterContext);
  if (!ctx) {
    throw new Error('useRouter phải được dùng bên trong RouterProvider');
  }
  return ctx;
}

export function matchNumericParam(pathname: string, prefix: string): number | null {
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length).replace(/\/+$/, '');
  if (!/^\d+$/.test(rest)) return null;
  const num = Number(rest);
  return Number.isInteger(num) && num > 0 ? num : null;
}
