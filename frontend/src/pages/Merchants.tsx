import { useState, useEffect, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import ReportOwners from '../components/common/ReportOwners'
import { Store, DollarSign, Users, Crown } from 'lucide-react'
import { transactionsApi } from '../services/api'
import { useDashboardFilterSelection } from '../context/FilterContext'
import type { MerchantData } from '../services/types'
import ActivityIcon from '../components/common/ActivityIcon'
import Skeleton from '../components/ui/Skeleton'
import EmptyState from '../components/common/EmptyState'
import PageHeader from '../components/common/PageHeader'
import WorkspaceMetrics from '../components/common/WorkspaceMetrics'
import { formatCurrency } from '../utils/formatting'

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

const COUNT_OPTIONS = [5, 8, 10, 15] as const

function MerchantsSkeleton() {
  return (
    <div style={{ direction: 'rtl' }}>
      <PageHeader
        title="בתי עסק"
        subtitle="ניתוח הוצאות לפי בתי עסק"
        icon={Store}
      />
      {/* Stats skeleton */}
      <div className="card-grid-responsive" style={{ marginBottom: 'var(--space-lg)' }}>
        <Skeleton variant="card" />
        <Skeleton variant="card" />
        <Skeleton variant="card" />
      </div>
      {/* Chart skeleton */}
      <Skeleton variant="rectangular" height={300} />

      {/* Count selector skeleton */}
      <div
        style={{
          display: 'flex',
          gap: '8px',
          marginTop: 'var(--space-lg)',
          justifyContent: 'center',
        }}
      >
        {COUNT_OPTIONS.map((n) => (
          <Skeleton key={n} variant="rectangular" width={56} height={36} />
        ))}
      </div>

      {/* Card grid skeleton */}
      <div
        className="responsive-grid-3"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: 'var(--space-md)',
          marginTop: 'var(--space-lg)',
        }}
      >
        <Skeleton variant="card" />
        <Skeleton variant="card" />
        <Skeleton variant="card" />
        <Skeleton variant="card" />
        <Skeleton variant="card" />
        <Skeleton variant="card" />
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/*  Main component                                                     */
/* ------------------------------------------------------------------ */

export default function Merchants() {
  const { owner, category: dashboardCategory, subcategories } = useDashboardFilterSelection()
  const [searchParams] = useSearchParams()
  const sessionId = searchParams.get('session_id')

  const [sort, setSort] = useState<'total'|'count'|'average'>('total')
  const [merchantCount, setMerchantCount] = useState<number>(8)
  const [merchantData, setMerchantData] = useState<MerchantData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!sessionId) return

    const controller = new AbortController()
    const { signal } = controller

    const fetchMerchants = async () => {
      setLoading(true)
      setError(null)
      try {
        const scoped = owner || dashboardCategory || subcategories.length
          ? await transactionsApi.scopeSession(sessionId, owner, signal, dashboardCategory, subcategories)
          : sessionId
        if (signal.aborted) return
        const data = await transactionsApi.getMerchants(scoped, merchantCount, signal)
        if (!signal.aborted) setMerchantData(data)
      } catch (err: unknown) {
        if (signal.aborted) return
        const name = err instanceof Error ? err.name : ''
        if (name !== 'CanceledError' && name !== 'AbortError') {
          console.error('Error loading merchants:', err)
          setError('שגיאה בטעינת בתי העסק')
        }
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    }

    fetchMerchants()
    return () => controller.abort()
  }, [sessionId, merchantCount, owner, dashboardCategory, subcategories])

  // ── Computed summary stats ──────────────────────────────────────────
  const summaryStats = useMemo(() => {
    if (!merchantData?.merchants.length) return null
    const { merchants } = merchantData
    const uniqueCount = merchants.length
    const totalSpending = merchants.reduce((sum, m) => sum + m.total, 0)
    const mostFrequent = merchants.reduce((prev, curr) =>
      curr.count > prev.count ? curr : prev, merchants[0])
    return { uniqueCount, totalSpending, mostFrequent }
  }, [merchantData])

  // ── No session ────────────────────────────────────────────────────────
  if (!sessionId) {
    return (
      <EmptyState
        icon="🏪"
        title="בתי עסק מובילים"
        text="העלה קובץ כדי לראות ניתוח של בתי העסק שלך"
      />
    )
  }

  // ── Loading ───────────────────────────────────────────────────────────
  if (loading) {
    return <MerchantsSkeleton />
  }

  // ── Error ─────────────────────────────────────────────────────────────
  if (error) {
    return <EmptyState icon="⚠️" title="שגיאה" text={error} />
  }

  // ── No data ───────────────────────────────────────────────────────────
  if (!merchantData || !merchantData.merchants.length) {
    return (
      <EmptyState
        icon="🏪"
        title="אין נתונים"
        text="לא נמצאו בתי עסק בסינון הזה"
        action={<ReportOwners key={sessionId} sessionId={sessionId}/>}
      />
    )
  }

  const merchants = [...merchantData.merchants].sort((a,b) => b[sort] - a[sort])
  const peak = Math.max(1, ...merchants.map(m => Math.abs(m[sort])))
  return (
    <div style={{ direction: 'rtl' }}>
      <PageHeader
        title="בתי עסק"
        subtitle="ניתוח הוצאות לפי בתי עסק"
        icon={Store}
        actions={<ReportOwners key={sessionId} sessionId={sessionId}/>}
      />
      <p style={{ margin: 'calc(var(--space-md) * -0.5) 0 var(--space-md)', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
        {['כל התקופה', owner === 'joint' ? 'משותף' : owner || 'כל הבעלים', dashboardCategory, ...subcategories].filter(Boolean).join(' · ')}
      </p>

      {summaryStats && (
        <WorkspaceMetrics label="סיכום בתי עסק" metrics={[
          { label: 'בתי עסק מובילים', value: summaryStats.uniqueCount, icon: Users },
          { label: 'סה"כ הוצאות (בתי העסק המוצגים)', value: formatCurrency(summaryStats.totalSpending), icon: DollarSign },
          {
            label: 'הכי תדיר',
            value: summaryStats.mostFrequent.name.replace(/ב(?=[A-Z])/g, 'ב-'),
            icon: Crown,
            detail: `${summaryStats.mostFrequent.count} תנועות`,
          },
        ]} />
      )}

      <section className="rank-board">
        <header className="desk-title">
          <h2>בתי העסק המובילים בהוצאה נטו</h2>
          <div className="view-pills" aria-label="מספר בתי עסק">
            {COUNT_OPTIONS.map(n => <button key={n} aria-pressed={merchantCount === n} onClick={()=>setMerchantCount(n)}>{n}</button>)}
          </div>
        </header>
        <div className="view-pills" aria-label="מיון בתי העסק המוצגים">
          {([['total','הוצאה נטו'],['count','מספר תנועות'],['average','ממוצע לתנועה']] as const).map(([id,label])=>
            <button key={id} aria-pressed={sort===id} onClick={()=>setSort(id)}>{label}</button>)}
        </div>
        <small>המיון חל על הרשימה המוצגת. מספר התנועות כולל גם זיכויים.</small>
        {merchants.map((merchant,index) =>
          <div className="rank-row" key={merchant.name}>
            <span>{index+1}</span>
            <ActivityIcon category="" name={merchant.name}/>
            <div><strong>{merchant.name}</strong>
              <div className="rank-track"><i style={{width:Math.abs(merchant[sort])/peak*100+'%'}}/></div>
            </div>
            <div><small>תנועות</small>{merchant.count}</div>
            <div><small>ממוצע</small><bdi dir="ltr">{formatCurrency(merchant.average)}</bdi></div>
            <div><small>נטו</small><bdi dir="ltr">{formatCurrency(merchant.total)}</bdi></div>
          </div>
        )}
      </section>
    </div>
  )
}
