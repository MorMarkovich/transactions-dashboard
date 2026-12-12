import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { AuthProvider, useAuth } from './lib/AuthContext'
import { ThemeProvider } from './context/ThemeContext'
import { NotificationProvider } from './context/NotificationContext'
import { FilterProvider } from './context/FilterContext'
import { safeReturnTo } from './lib/returnTo'
import ErrorBoundary from './components/ui/ErrorBoundary'
import { Loader2 } from 'lucide-react'

// Lazy-loaded pages for code splitting
const Layout = lazy(() => import('./components/common/Layout'))
const Landing = lazy(() => import('./pages/Landing'))
const Login = lazy(() => import('./pages/Login'))
const ResetPassword = lazy(() => import('./pages/ResetPassword'))
const SocialCallback = lazy(() => import('./pages/SocialCallback'))
const AccountSettings = lazy(() => import('./pages/AccountSettings'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Cards = lazy(() => import('./pages/Cards'))
const Transactions = lazy(() => import('./pages/Transactions'))
const Trends = lazy(() => import('./pages/Trends'))
const MonthlyBreakdown = lazy(() => import('./pages/MonthlyBreakdown'))
const Merchants = lazy(() => import('./pages/Merchants'))
const Income = lazy(() => import('./pages/Income'))
const DataManagement = lazy(() => import('./pages/DataManagement'))
const Budget = lazy(() => import('./pages/Budget'))
const SavingsGoals = lazy(() => import('./pages/SavingsGoals'))

// Full-screen loader — used only for auth state and the Login page
function PageLoader() {
  return (
    <div
      className="min-h-screen flex items-center justify-center"
      style={{ background: 'var(--bg-primary)' }}
    >
      <div className="text-center">
        <Loader2
          className="w-8 h-8 animate-spin mx-auto mb-3"
          style={{ color: 'var(--accent-primary)' }}
        />
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          ...טוען
        </p>
      </div>
    </div>
  )
}

// Inline content loader — renders inside the Layout so the header/sidebar stay visible
function ContentLoader() {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '280px',
      }}
    >
      <Loader2
        size={28}
        className="animate-spin"
        style={{ color: 'var(--accent-primary)' }}
      />
    </div>
  )
}

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth()
  const location = useLocation()

  if (loading) {
    return <PageLoader />
  }

  // Carry the requested page (path + query only, never the hash) so a
  // deep link survives the trip through the login page.
  if (!user) {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />
  }
  return <>{children}</>
}

function LoginRoute() {
  const { user, loading } = useAuth()
  const location = useLocation()
  // A signed-in user with a resolving session must never see the login form
  // flash by; wait for the auth state to settle first.
  if (loading) return <PageLoader />
  if (user) return <Navigate to={safeReturnTo((location.state as { from?: unknown } | null)?.from)} replace />
  return <Login />
}

// Wraps every protected page: auth guard + shared Layout + per-route Suspense
// so the header and sidebar are never unmounted during page transitions.
function ProtectedPage({ children }: { children: ReactNode }) {
  return (
    <ProtectedRoute>
      <Layout>
        <Suspense fallback={<ContentLoader />}>
          {children}
        </Suspense>
      </Layout>
    </ProtectedRoute>
  )
}

function HomeRoute() {
  const { user, loading } = useAuth()
  if (loading) return <PageLoader />
  return user ? <ProtectedPage><Dashboard /></ProtectedPage> : <Landing />
}

function AppRoutes() {
  const { user } = useAuth()
  usePrefetchPages(Boolean(user))
  return (
    // Outer Suspense handles the lazy Login page (no Layout needed there)
    <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route path="/login" element={<LoginRoute />} />
        <Route path="/auth/callback" element={<SocialCallback />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/" element={<HomeRoute />} />
        <Route path="/cards" element={<ProtectedPage><Cards /></ProtectedPage>} />
        <Route path="/transactions" element={<ProtectedPage><Transactions /></ProtectedPage>} />
        <Route path="/monthly" element={<ProtectedPage><MonthlyBreakdown /></ProtectedPage>} />
        <Route path="/trends" element={<ProtectedPage><Trends /></ProtectedPage>} />
        <Route path="/merchants" element={<ProtectedPage><Merchants /></ProtectedPage>} />
        <Route path="/income" element={<ProtectedPage><Income /></ProtectedPage>} />
        <Route path="/budget" element={<ProtectedPage><Budget /></ProtectedPage>} />
        <Route path="/savings" element={<ProtectedPage><SavingsGoals /></ProtectedPage>} />
        <Route path="/data-management" element={<ProtectedPage><DataManagement /></ProtectedPage>} />
        <Route path="/account" element={<ProtectedPage><AccountSettings /></ProtectedPage>} />
        <Route path="*" element={
          <ProtectedPage>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', textAlign: 'center', direction: 'rtl' }}>
              <div style={{ fontSize: '4rem', marginBottom: '16px' }}>404</div>
              <h2 style={{ margin: '0 0 8px', fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)' }}>הדף לא נמצא</h2>
              <p style={{ margin: '0 0 24px', color: 'var(--text-muted)', fontSize: '0.875rem' }}>הכתובת שהזנת אינה קיימת</p>
              <a href="/" style={{ color: 'var(--accent)', fontWeight: 600, fontSize: '0.875rem', textDecoration: 'none' }}>חזרה לדשבורד</a>
            </div>
          </ProtectedPage>
        } />
      </Routes>
    </Suspense>
  )
}

// After the first screen is up, fetch the other pages' code in idle time so
// the first tap on a tab does not wait for a chunk download.
const PAGE_LOADERS = [
  () => import('./pages/Transactions'),
  () => import('./pages/MonthlyBreakdown'),
  () => import('./pages/Income'),
  () => import('./pages/Merchants'),
  () => import('./pages/Trends'),
  () => import('./pages/Budget'),
  () => import('./pages/SavingsGoals'),
  () => import('./pages/DataManagement'),
]

function usePrefetchPages(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    let idleHandle: number | undefined
    const timers: number[] = []
    const run = () => {
      PAGE_LOADERS.forEach((load, i) => {
        timers.push(window.setTimeout(() => { load().catch(() => {}) }, i * 250))
      })
    }
    const handle = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') idleHandle = window.requestIdleCallback(run)
      else run()
    }, 2500)
    return () => {
      window.clearTimeout(handle)
      if (idleHandle !== undefined) window.cancelIdleCallback(idleHandle)
      timers.forEach(window.clearTimeout)
    }
  }, [enabled])
}

export default function App() {
  return (
    <ThemeProvider>
      <ErrorBoundary>
        <NotificationProvider>
          <AuthProvider>
            <FilterProvider>
              <BrowserRouter>
              <AppRoutes />
            </BrowserRouter>
            </FilterProvider>
          </AuthProvider>
        </NotificationProvider>
      </ErrorBoundary>
    </ThemeProvider>
  )
}
