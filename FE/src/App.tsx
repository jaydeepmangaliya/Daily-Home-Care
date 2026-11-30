import type { ReactElement } from 'react';
import { Navigate, Route, Routes, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth, type User } from './auth';
import Landing from './pages/Landing';
import Login from './pages/Login';
import Role from './pages/Role';
import Search from './pages/Search';
import CarerHome from './pages/CarerHome';
import BookingConfirm from './pages/BookingConfirm';
import BookingDetail from './pages/BookingDetail';
import BookingsList from './pages/BookingsList';
import CarerOnboarding from './pages/CarerOnboarding';
import PatientProfile from './pages/PatientProfile';
import AdminPanel from './pages/AdminPanel';
import CaregiverPortfolio from './pages/CaregiverPortfolio';

export function defaultHome(user: User | null): string {
  if (!user) return '/';
  if (user.roles.length === 0) return '/role';
  if (user.roles.includes('ADMIN')) return '/admin';
  if (user.roles.includes('PATIENT')) return '/search';
  if (user.roles.includes('CARER')) return '/carer';
  return '/role';
}

function Gate({ children, needRole = true, allow }: { children: ReactElement; needRole?: boolean; allow?: string[] }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12">
        <div className="h-32 animate-pulse rounded-2xl bg-slate-200/80" />
      </div>
    );
  }
  if (!user) {
    const next = encodeURIComponent(`${loc.pathname}${loc.search}`);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  if (needRole && user.roles.length === 0) return <Navigate to="/role" replace />;
  if (!needRole && user.roles.length > 0) return <Navigate to={defaultHome(user)} replace />;
  if (allow && !user.roles.some((r) => allow.includes(r))) return <Navigate to={defaultHome(user)} replace />;
  return children;
}

function AuthRoute({ initialAuthMode }: { initialAuthMode?: 'signin' | 'signup' }) {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const nextParam = params.get('next');
  const safeNext = nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : null;
  if (user) {
    if (safeNext && user.roles.includes('PATIENT')) return <Navigate to={safeNext} replace />;
    return <Navigate to={defaultHome(user)} replace />;
  }
  return <Login initialAuthMode={initialAuthMode} />;
}

export default function App() {
  const { user } = useAuth();
  return (
    <Routes>
      {/* Public pages — no login required */}
      <Route path="/" element={user ? <Navigate to={defaultHome(user)} replace /> : <Landing />} />
      <Route path="/c/:slug" element={<CaregiverPortfolio />} />
      <Route path="/login" element={<AuthRoute />} />
      <Route path="/signup" element={<AuthRoute initialAuthMode="signup" />} />
      <Route path="/role" element={<Gate needRole={false}><Role /></Gate>} />

      {/* STRICTLY ISOLATED PATIENT PORTAL */}
      <Route path="/onboarding" element={<Gate allow={['PATIENT']}><PatientProfile isOnboarding /></Gate>} />
      <Route path="/profile" element={<Gate allow={['PATIENT']}><PatientProfile /></Gate>} />
      <Route path="/search" element={<Gate allow={['PATIENT']}><Search /></Gate>} />
      <Route path="/book" element={<Gate allow={['PATIENT']}><BookingConfirm /></Gate>} />
      <Route path="/bookings" element={<Gate allow={['PATIENT']}><BookingsList /></Gate>} />
      <Route path="/bookings/:id" element={<Gate allow={['PATIENT']}><BookingDetail /></Gate>} />

      {/* STRICTLY ISOLATED CARER PORTAL */}
      <Route path="/carer" element={<Gate allow={['CARER']}><CarerHome /></Gate>} />
      <Route path="/carer/onboarding" element={<Gate allow={['CARER']}><CarerOnboarding /></Gate>} />
      <Route path="/carer/jobs" element={<Gate allow={['CARER']}><BookingsList /></Gate>} />
      <Route path="/carer/jobs/:id" element={<Gate allow={['CARER']}><BookingDetail /></Gate>} />

      {/* STRICTLY ISOLATED ADMIN PORTAL */}
      <Route path="/admin" element={<Gate allow={['ADMIN']}><AdminPanel /></Gate>} />
      <Route path="/admin/bookings/:id" element={<Gate allow={['ADMIN']}><BookingDetail /></Gate>} />

      <Route path="*" element={<Navigate to={defaultHome(user)} replace />} />
    </Routes>
  );
}
