import { useState, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { TrendingUp, ArrowUpRight, Activity, Hash, Calculator, type LucideIcon } from 'lucide-react'
import { MonthlyHistory } from '../components/common/MonthInsights'
import ReportOwners from '../components/common/ReportOwners'
import EmptyState from '../components/common/EmptyState'
import Button from '../components/ui/Button'
import PageHeader from '../components/common/PageHeader'
import WorkspaceMetrics from '../components/common/WorkspaceMetrics'
import Skeleton from '../components/ui/Skeleton'
import { transactionsApi } from '../services/api'
import { useDashboardFilterSelection } from '../context/FilterContext'
import { formatCurrency } from '../utils/formatting'
import type { RawMonthlyData, TrendStats } from '../services/types'

// ---------------------------------------------------------------------------
// Stat card configuration
// ---------------------------------------------------------------------------
interface StatCard {
  label: string
  icon: LucideIcon
  getNumericValue: (s: TrendStats) => number
  formatter: (v: number) => string
}

const STAT_CARDS: StatCard[] = [
  {
    label: '\u05D4\u05D5\u05E6\u05D0\u05D4 \u05D2\u05D3\u05D5\u05DC\u05D4',
    icon: ArrowUpRight,
    getNumericValue: (s) => Math.abs(s.max_expense),
    formatter: formatCurrency,
  },
  {
    label: 'ממוצע ליום עם פעילות',
    icon: Calculator,
    getNumericValue: (s) => s.daily_avg,
    formatter: formatCurrency,
  },
  {
    label: '\u05D7\u05E6\u05D9\u05D5\u05DF',
    icon: Activity,
    getNumericValue: (s) => s.median,
    formatter: formatCurrency,
  },
  {
    label: '\u05E2\u05E1\u05E7\u05D0\u05D5\u05EA \u05D4\u05D5\u05E6\u05D0\u05D4',
    icon: Hash,
    getNumericValue: (s) => s.transaction_count,
    formatter: (v) => v.toLocaleString('he-IL'),
  },
]

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
export default function Trends() {
  const { owner, category: dashboardCategory, subcategories } = useDashboardFilterSelection()
  const [searchParams] = useSearchParams()
  const sessionId = searchParams.get('session_id')

  // Data state
  const [trendData, setTrendData] = useState<RawMonthlyData | null>(null)
  const [trendStats, setTrendStats] = useState<TrendStats | null>(null)

  // UI state
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [retryNonce, setRetryNonce] = useState(0)

  // ---- Fetch trend data and stats in parallel with AbortController --------
  useEffect(() => {
    if (!sessionId) return

    const controller = new AbortController()
    const { signal } = controller

    const fetchData = async () => {
      setLoading(true)
      setLoadError(false)

      try {
        const scoped = owner || dashboardCategory || subcategories.length
          ? await transactionsApi.scopeSession(sessionId, owner, signal, dashboardCategory, subcategories)
          : sessionId
        if (signal.aborted) return
        const [trendRes, statsRes] = await Promise.all([
          transactionsApi.getMonthlyChartV2(scoped, 'transaction', signal, true),
          transactionsApi.getTrendStats(scoped, signal).catch(() => null),
        ])

        if (signal.aborted) return
        setTrendData(trendRes)
        setTrendStats(statsRes)
        setLoadError(false)
      } catch (err: unknown) {
        if (signal.aborted) return
        if ((err instanceof DOMException && err.name === 'AbortError') || (err as { name?: string })?.name === 'CanceledError') return
        console.error('Error loading trend data:', err)
        setLoadError(true)
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    }

    fetchData()

    return () => controller.abort()
  }, [sessionId, retryNonce, owner, dashboardCategory, subcategories])

  // ---- No session: empty state --------------------------------------------
  if (!sessionId) {
    return (
      <EmptyState
        icon={'\u{1F4C8}'}
        title={'\u05DE\u05D2\u05DE\u05D5\u05EA \u05D5\u05E0\u05EA\u05D5\u05E0\u05D9\u05DD'}
        text={'\u05D4\u05E2\u05DC\u05D4 \u05E7\u05D5\u05D1\u05E5 \u05DB\u05D3\u05D9 \u05DC\u05E8\u05D0\u05D5\u05EA \u05DE\u05D2\u05DE\u05D5\u05EA'}
      />
    )
  }

  // ---- Load failure: distinct from the no-session empty state ------------
  if (loadError) {
    return (
      <EmptyState
        icon={'\u{26A0}\u{FE0F}'}
        title={'\u05DC\u05D0 \u05D4\u05E6\u05DC\u05D7\u05E0\u05D5 \u05DC\u05D8\u05E2\u05D5\u05DF \u05D0\u05EA \u05D4\u05DE\u05D2\u05DE\u05D5\u05EA'}
        text={'\u05D0\u05D9\u05E8\u05E2\u05D4 \u05E9\u05D2\u05D9\u05D0\u05D4 \u05D1\u05D8\u05E2\u05D9\u05E0\u05EA \u05D4\u05E0\u05EA\u05D5\u05E0\u05D9\u05DD. \u05D1\u05D3\u05E7\u05D5 \u05D0\u05EA \u05D4\u05D7\u05D9\u05D1\u05D5\u05E8 \u05D5\u05E0\u05E1\u05D5 \u05E9\u05D5\u05D1.'}
        action={
          <Button variant="primary" size="sm" onClick={() => setRetryNonce((n) => n + 1)}>
            {'\u05E0\u05E1\u05D4 \u05E9\u05D5\u05D1'}
          </Button>
        }
      />
    )
  }

  // ---- Loading skeleton ---------------------------------------------------
  if (loading) {
    return (
      <div>
        <PageHeader
          title="מגמות"
          subtitle="ניתוח מגמות ההוצאות לאורך זמן"
          icon={TrendingUp}
        />
        {/* Stats skeleton */}
        <div className="card-grid-responsive">
          <Skeleton variant="card" count={4} />
        </div>
        {/* Chart skeleton */}
        <div style={{ marginTop: 'var(--space-xl)' }}>
          <Skeleton variant="rectangular" height={300} />
        </div>
        {/* Table skeleton */}
        <div style={{ marginTop: 'var(--space-xl)' }}>
          <Skeleton variant="rectangular" height={200} />
        </div>
      </div>
    )
  }

  // ---- Render -------------------------------------------------------------
  return (
    <div>
      <PageHeader
        title="מגמות"
        subtitle="לפי תאריך העסקה · כל התקופה"
        actions={<ReportOwners key={sessionId} sessionId={sessionId}/>}
        icon={TrendingUp}
      />

      {dashboardCategory && <p>{[dashboardCategory, ...subcategories].join(' · ')}</p>}
      {trendData && trendData.months.some(m => m.spending_partial || m.possible_debit_repeats) ?
        <p role="status">בחלק מהחודשים יש פירוט חסר או חשש לכפל חיובים. סטטיסטיקות ההוצאות לתקופה כולה לא מוצגות.</p> :
        trendData && trendData.months.length > 0 && !trendStats &&
          <p role="status">טעינת הסטטיסטיקות נכשלה. <button type="button" onClick={() => setRetryNonce(n => n + 1)}>נסו שוב</button></p>}
      {trendStats && trendData && trendData.months.length > 0 && !trendData.months.some(m => m.spending_partial || m.possible_debit_repeats) && (
        <WorkspaceMetrics label="סיכום מגמות" metrics={STAT_CARDS.map(card => ({
          label: card.label,
          value: card.formatter(card.getNumericValue(trendStats)),
          icon: card.icon,
        }))} />
      )}

      {trendData && <MonthlyHistory months={trendData.months}/>}
    </div>
  )
}
