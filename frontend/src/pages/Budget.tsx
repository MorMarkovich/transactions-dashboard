import { MonthPlan } from '../components/common/Planning'
import { useState, useMemo, useCallback, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import {
  Target,
  Plus,
  Trash2,
  TrendingUp,
  AlertTriangle,
  CheckCircle,
  PiggyBank,
} from 'lucide-react'
import Select from '../components/ui/Select'
import Card from '../components/ui/Card'
import Button from '../components/ui/Button'
import PageHeader from '../components/common/PageHeader'
import WorkspaceMetrics from '../components/common/WorkspaceMetrics'
import RadialProgress from '../components/ui/RadialProgress'
import EmptyState from '../components/common/EmptyState'
import Skeleton from '../components/ui/Skeleton'
import AnimatedNumber from '../components/ui/AnimatedNumber'
import { formatCurrency, formatPercent } from '../utils/formatting'
import { transactionsApi } from '../services/api'
import { useDashboardFilterSelection } from '../context/FilterContext'
import type { MetricsData, RawDonutData } from '../services/types'
import { useAuth } from '../lib/AuthContext'
import { preserveRawCopy, rawBackupStillBlocking } from '../lib/budgetRawBackup'

// ─── Types ─────────────────────────────────────────────────────────────

interface BudgetGoal {
  id: string
  category: string
  limit: number
}

const STORAGE_KEY_PREFIX = 'budget-goals'

// ─── Helpers ───────────────────────────────────────────────────────────

function getStorageKey(ownerId: string | null): string {
  return ownerId ? `${STORAGE_KEY_PREFIX}-user-${ownerId}` : STORAGE_KEY_PREFIX
}

// Raw-backup registry shared with account deletion: ../lib/budgetRawBackup

function loadGoals(ownerId: string | null, legacySessionId: string | null): BudgetGoal[] {
  const key = getStorageKey(ownerId)
  let stored: string | null
  try {
    stored = localStorage.getItem(key)
    // One-time migration from the old ephemeral-session key. The legacy key
    // itself is never deleted, so this raw copy is inherently recoverable.
    if (!stored && ownerId && legacySessionId) {
      const legacy = localStorage.getItem(`${STORAGE_KEY_PREFIX}-${legacySessionId}`)
      if (legacy) {
        try {
          localStorage.setItem(key, legacy)
        } catch {
          return []
        }
        stored = legacy
      }
    }
  } catch {
    return []
  }
  if (!stored) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(stored)
  } catch {
    preserveRawCopy(key, stored)
    return []
  }
  if (!Array.isArray(parsed)) {
    preserveRawCopy(key, stored)
    return []
  }
  // Tolerate older/partially-corrupt entries: keep only well-formed goals
  // and coerce numeric-looking limits so totals never string-concatenate.
  const repaired = parsed
    .filter(
      (g): g is { id: string; category: string; limit: number | string } =>
        !!g && typeof g === 'object' && typeof (g as { category?: unknown }).category === 'string'
        && Number.isFinite(Number((g as { limit?: unknown }).limit)) && Number((g as { limit?: unknown }).limit) > 0,
    )
    .map((g) => ({ id: String(g.id), category: g.category, limit: Number(g.limit) }))
  const changed =
    repaired.length !== parsed.length ||
    parsed.some((g, i) => !g || typeof g !== 'object' || (g as { limit?: unknown }).limit !== repaired[i].limit)
  if (changed) preserveRawCopy(key, stored)
  return repaired
}

function saveGoals(goals: BudgetGoal[], ownerId: string | null): boolean {
  const key = getStorageKey(ownerId)
  // Block saving while the current raw has no recoverable copy; retry the
  // backup now (it may succeed even though it failed at load time).
  if (rawBackupStillBlocking(key)) {
    return false
  }
  try {
    localStorage.setItem(key, JSON.stringify(goals))
    return true
  } catch {
    // Storage full or blocked (private mode): caller must not claim a save.
    return false
  }
}

// ─── Animation ─────────────────────────────────────────────────────────

const cardVariants = {
  hidden: { opacity: 0, y: 16 },
  visible: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { delay: i * 0.06, duration: 0.35, ease: [0.4, 0, 0.2, 1] as const },
  }),
}

// ─── Component ─────────────────────────────────────────────────────────

export default function Budget() {
  const { owner, category: dashboardCategory, subcategories } = useDashboardFilterSelection()
  const [searchParams] = useSearchParams()
  const { user } = useAuth()
  const sessionId = searchParams.get('session_id')
  const ownerId = user?.id ?? null

  // Data
  const [metrics, setMetrics] = useState<MetricsData | null>(null)
  const [donutData, setDonutData] = useState<RawDonutData | null>(null)
  const [allCategoryTotals, setAllCategoryTotals] = useState<{ name: string; total: number }[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)

  // Budget goals
  const [goals, setGoals] = useState<BudgetGoal[]>(() => loadGoals(ownerId, sessionId))
  const [newCategory, setNewCategory] = useState('')
  const [newLimit, setNewLimit] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [saveError, setSaveError] = useState(false)

  // Account switch without an unmount (D29's intentional mid-mount switch):
  // reload keyed on the new owner during render so the previous owner's
  // goals never flash and can never be saved into the new owner's key.
  const [goalsOwner, setGoalsOwner] = useState(ownerId)
  if (goalsOwner !== ownerId) {
    setGoalsOwner(ownerId)
    setGoals(loadGoals(ownerId, sessionId))
    setSaveError(false)
    setShowForm(false)
    setNewCategory('')
    setNewLimit('')
  }

  // Fetch data
  const [reloadToken, setReloadToken] = useState(0)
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
        const [metricsRes, donutRes, snapshotRes] = await Promise.all([
          transactionsApi.getMetrics(scoped, signal),
          transactionsApi.getDonutChartV2(scoped, signal),
          transactionsApi.getCategorySnapshot(scoped, signal),
        ])
        if (signal.aborted) return
        setMetrics(metricsRes)
        setDonutData(donutRes)
        setAllCategoryTotals((snapshotRes?.categories ?? []).map((c) => ({ name: c.name, total: c.total })))
      } catch (err: unknown) {
        if (signal.aborted) return
        if ((err instanceof DOMException && err.name === 'AbortError') || (err as { name?: string })?.name === 'CanceledError') return
        console.error('Error loading budget data:', err)
        setMetrics(null)
        setDonutData(null)
        setAllCategoryTotals([])
        setLoadError(true)
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    }
    fetchData()
    return () => controller.abort()
  }, [sessionId, reloadToken, owner, dashboardCategory, subcategories])

  // Category spending map
  const categorySpending = useMemo(() => {
    const map = new Map<string, number>()
    if (!allCategoryTotals.length && donutData?.categories) {
      donutData.categories.forEach((c) => map.set(c.name, c.value))
    }
    // The donut only holds the top 10; the snapshot has every category
    allCategoryTotals.forEach((c) => map.set(c.name, c.total))
    return map
  }, [donutData, allCategoryTotals])

  // Available categories for new goals
  const availableCategories = useMemo(() => {
    // Every spending category (the donut only has the top 10 plus "אחר")
    const names = allCategoryTotals.length > 0 ? allCategoryTotals.map((c) => c.name) : (donutData?.categories ?? []).map((c) => c.name)
    const usedCategories = new Set(goals.map((g) => g.category))
    return names.filter((name) => !usedCategories.has(name))
  }, [donutData, goals, allCategoryTotals])

  // Budget summary
  const budgetSummary = useMemo(() => {
    let totalBudget = 0
    let totalSpent = 0
    let overBudgetCount = 0

    goals.forEach((goal) => {
      totalBudget += goal.limit
      const spent = categorySpending.get(goal.category) ?? 0
      totalSpent += spent
      if (spent > goal.limit) overBudgetCount++
    })

    return {
      totalBudget,
      totalSpent,
      remaining: totalBudget - totalSpent,
      overBudgetCount,
      utilization: totalBudget > 0 ? (totalSpent / totalBudget) * 100 : 0,
    }
  }, [goals, categorySpending])

  // Overall budget health: average of all individual goal percentages
  const overallBudgetHealth = useMemo(() => {
    if (goals.length === 0) return 0
    const totalPct = goals.reduce((sum, goal) => {
      const spent = categorySpending.get(goal.category) ?? 0
      return sum + Math.min(100, (spent / goal.limit) * 100)
    }, 0)
    return totalPct / goals.length
  }, [goals, categorySpending])

  // Handlers
  const addGoal = useCallback(() => {
    if (!newCategory || !newLimit || Number(newLimit) <= 0 || Number(newLimit) > 10_000_000) return
    const goal: BudgetGoal = {
      id: `goal-${Date.now()}`,
      category: newCategory,
      limit: Number(newLimit),
    }
    const updated = [...goals, goal]
    if (!saveGoals(updated, ownerId)) {
      // Persist failed: leave state and the stored list untouched, say so.
      setSaveError(true)
      return
    }
    setSaveError(false)
    setGoals(updated)
    setNewCategory('')
    setNewLimit('')
    setShowForm(false)
  }, [newCategory, newLimit, goals, ownerId])

  const removeGoal = useCallback(
    (id: string) => {
      const updated = goals.filter((g) => g.id !== id)
      if (!saveGoals(updated, ownerId)) {
        setSaveError(true)
        return
      }
      setSaveError(false)
      setGoals(updated)
    },
    [goals, ownerId],
  )

  const filters = [owner === 'joint' ? 'משותף' : owner, dashboardCategory, ...subcategories].filter(Boolean)
  const hideComparisons = loadError || !metrics?.total_transactions || metrics.spending_partial || filters.length > 0

  // ── No session ──────────────────────────────────────────────────────
  if (!sessionId) {
    return (
      <EmptyState
        icon="🎯"
        title="ניהול תקציב"
        text="העלה קובץ כדי להגדיר יעדי תקציב ולעקוב אחרי ההוצאות שלך"
      />
    )
  }

  if (loading) {
    return (
      <div style={{ direction: 'rtl' }}>
        <div className="metrics-grid">
          <Skeleton variant="card" count={3} />
        </div>
        <div style={{ marginTop: 'var(--space-xl)' }}>
          <Skeleton variant="rectangular" height={300} />
        </div>
      </div>
    )
  }

  return (
    <div style={{ direction: 'rtl' }}>
      {/* ─── Header ─────────────────────────────────────────────────── */}
      <PageHeader title="תקציב" subtitle="הגדרת יעדי תקציב ומעקב · ההוצאה מצטברת על כל תקופת הנתונים" icon={Target} />

      {filters.length > 0 && <p role="status">סינון פעיל · {filters.join(' · ')}. יתרה מול כלל היעדים לא מוצגת בסינון הזה.</p>}
      {sessionId && !loadError && <MonthPlan sessionId={sessionId} goals={goals}/>}
      {/* ─── Load error: never present missing spend data as zeros ─── */}
      {loadError && (
        <Card className="glass-card" padding="md" >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-md)', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <AlertTriangle size={16} style={{ color: 'var(--danger, #ef4444)' }} />
              <span style={{ color: 'var(--text-primary)', fontSize: '0.875rem' }}>
                שגיאה בטעינת נתוני ההוצאות - הנתונים המוצגים להלן אינם מלאים
              </span>
            </div>
            <Button variant="secondary" size="sm" onClick={() => setReloadToken((t) => t + 1)}>
              נסה שוב
            </Button>
          </div>
        </Card>
      )}

      {metrics?.spending_partial && <p role="status">פירוט ההוצאות לתקופה חלקי. הסכומים כוללים רק עסקאות שנקלטו. יתרה וניצול תקציב לתקופה לא מוצגים.</p>}
      {metrics && !metrics.total_transactions && !metrics.spending_partial && <p role="status">אין תנועות בסינון הזה.</p>}
      {goals.length > 0 && (
        <div className="budget-overview">
          <h2 className="all-period-label">כל תקופת הנתונים</h2>
          <WorkspaceMetrics label="סיכום תקציב" metrics={[
            { label: 'תקציב כולל', value: formatCurrency(budgetSummary.totalBudget), icon: PiggyBank },
            {
              label: 'ניצול תקציב',
              value: hideComparisons ? '—' : formatPercent(Math.min(budgetSummary.utilization, 999)),
              icon: TrendingUp,
            },
            {
              label: hideComparisons ? 'לא זמין' : budgetSummary.remaining >= 0 ? 'נותר' : 'חריגה',
              value: hideComparisons ? '—' : formatCurrency(Math.abs(budgetSummary.remaining)),
              icon: hideComparisons || budgetSummary.remaining < 0 ? AlertTriangle : CheckCircle,
              tone: hideComparisons ? undefined : budgetSummary.remaining >= 0 ? 'positive' : 'negative',
            },
          ]} />
          {!hideComparisons && (
            <div className="budget-health">
              <RadialProgress
                value={overallBudgetHealth}
                size={82}
                color={overallBudgetHealth > 90 ? 'var(--danger)' : overallBudgetHealth > 70 ? 'var(--warning)' : 'var(--success)'}
              />
              <span>ממוצע ניצול ליעד</span>
            </div>
          )}
        </div>
      )}

      {/* ─── Budget Goals List ─────────────────────────────────────── */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 'var(--space-md)' }}>
        <div className="section-header-v2" style={{ marginBottom: 0 }}>
          <span>📊</span>
          <span>יעדי תקציב ({goals.length})</span>
        </div>
        <Button
          variant="primary"
          size="sm"
          icon={<Plus size={14} />}
          onClick={() => setShowForm((v) => !v)}
          disabled={availableCategories.length === 0 && !showForm}
        >
          הוסף יעד
        </Button>
      </div>

      {/* ─── Save failure: state was NOT persisted, say so ─── */}
      {saveError && (
        <Card className="glass-card" padding="md">
          <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <AlertTriangle size={16} style={{ color: 'var(--danger, #ef4444)' }} />
            <span style={{ color: 'var(--text-primary)', fontSize: '0.875rem' }}>
              שגיאה בשמירת יעד התקציב - השינוי לא נשמר, בדקו שהאחסון במכשיר זמין
            </span>
          </div>
        </Card>
      )}

      {/* ─── Add Goal Form ─────────────────────────────────────────── */}
      {showForm && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.2 }}
          style={{ marginBottom: 'var(--space-md)' }}
        >
          <Card className="glass-card" padding="md">
            <div style={{ display: 'flex', gap: 'var(--space-sm)', alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 200px' }}>
                <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                  קטגוריה
                </label>
                <Select ariaLabel="קטגוריה" options={[{ value: '', label: 'בחר קטגוריה...' }, ...availableCategories.map((cat) => ({ value: cat, label: cat }))]} value={newCategory} onChange={setNewCategory} />
              </div>

              <div style={{ flex: '0 0 160px' }}>
                <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                  תקציב (₪)
                </label>
                <input
                  type="number"
                  min="0"
                  max="10000000"
                  step="100"
                  value={newLimit}
                  onChange={(e) => setNewLimit(e.target.value)}
                  placeholder="0"
                  aria-label="תקציב (₪)"
                  style={{
                    width: '100%',
                    height: '40px',
                    padding: '0 12px',
                    paddingInlineEnd: '34px',
                    borderRadius: 'var(--radius-md, 8px)',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input, var(--bg-card))',
                    color: 'var(--text-primary)',
                    fontSize: '0.875rem',
                    fontFamily: 'var(--font-mono, monospace)',
                    direction: 'ltr',
                    textAlign: 'right',
                  }}
                />
              </div>

              <Button variant="primary" size="sm" onClick={addGoal} disabled={!newCategory || !newLimit || Number(newLimit) <= 0 || Number(newLimit) > 10_000_000}>
                הוסף
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setShowForm(false)}>
                ביטול
              </Button>
            </div>
          </Card>
        </motion.div>
      )}

      {/* ─── Goals Grid ────────────────────────────────────────────── */}
      {goals.length === 0 ? (
        <Card className="glass-card" padding="lg">
          <div style={{ textAlign: 'center', padding: 'var(--space-lg)' }}>
            <Target size={48} style={{ color: 'var(--text-muted)', marginBottom: '12px', display: 'block', marginInline: 'auto' }} />
            <p style={{ color: 'var(--text-secondary)', fontSize: '1rem', fontWeight: 500 }}>
              עדיין לא הגדרת יעדי תקציב
            </p>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.875rem' }}>
              הוסף יעדים כדי לעקוב אחרי ההוצאות שלך בכל קטגוריה
            </p>
          </div>
        </Card>
      ) : (
        <div
          className="budget-goals-grid responsive-card-grid"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 280px), 1fr))',
            gap: 'var(--space-md)',
          }}
        >
          {goals.map((goal, idx) => {
            const spent = categorySpending.get(goal.category) ?? 0
            const pct = goal.limit > 0 ? (spent / goal.limit) * 100 : 0
            const isOver = !hideComparisons && pct > 100
            const isWarning = pct > 80 && !isOver

            return (
              <motion.div
                key={goal.id}
                custom={idx}
                initial="hidden"
                animate="visible"
                variants={cardVariants}
              >
                <Card className="glass-card" hover padding="md">
                  {/* Header */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                    <h3 style={{ margin: 0, fontSize: '0.9375rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                      {goal.category}
                    </h3>
                    <button
                      onClick={() => removeGoal(goal.id)}
                      style={{
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        padding: '4px',
                        color: 'var(--text-muted)',
                        borderRadius: '6px',
                        transition: 'color 0.15s',
                      }}
                      title="מחק יעד"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>

                  {/* Radial Progress + Stats */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '12px' }}>
                    {!hideComparisons && <RadialProgress
                      value={Math.max(0, Math.min(100, pct))}
                      showValue
                      size={80}
                      color={
                        isOver
                          ? 'var(--danger)'
                          : isWarning
                          ? 'var(--warning)'
                          : 'var(--success)'
                      }
                    />}
                    <div style={{ flex: 1 }}>
                      <div style={{ marginBottom: '6px' }}>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '2px' }}>הוצאה</div>
                        <span
                          style={{
                            fontSize: '1.125rem',
                            fontWeight: 700,
                            color: isOver ? 'var(--accent-danger, #ef4444)' : 'var(--text-primary)',
                          }}
                        >
                          {loadError || !metrics?.total_transactions || (dashboardCategory && dashboardCategory !== goal.category) ? '—' : formatCurrency(spent)}
                        </span>
                      </div>
                      <div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '2px' }}>תקציב</div>
                        <span style={{ fontSize: '1.125rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                          {formatCurrency(goal.limit)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Status badge */}
                  <div style={{ marginTop: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {hideComparisons ? (
                      <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)' }}>
                        {loadError || !metrics?.total_transactions ? 'אין נתוני הוצאות לחישוב' : 'אין יתרה לחישוב לפי הנתונים המוצגים'}
                      </span>
                    ) : isOver ? (
                      <>
                        <AlertTriangle size={14} style={{ color: '#ef4444' }} />
                        <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#ef4444' }}>
                          חריגה של {formatCurrency(spent - goal.limit)}
                        </span>
                      </>
                    ) : isWarning ? (
                      <>
                        <AlertTriangle size={14} style={{ color: '#f59e0b' }} />
                        <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#f59e0b' }}>
                          {formatPercent(pct)} מהתקציב נוצל
                        </span>
                      </>
                    ) : (
                      <>
                        <CheckCircle size={14} style={{ color: '#10b981' }} />
                        <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#10b981' }}>
                          נותרו {formatCurrency(goal.limit - spent)}
                        </span>
                      </>
                    )}
                  </div>
                </Card>
              </motion.div>
            )
          })}
        </div>
      )}

      {/* ─── Overall Budget Overview ───────────────────────────────── */}
      {metrics && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3, duration: 0.35 }}
          style={{ marginTop: 'var(--space-xl)' }}
        >
          <div className="section-header-v2">
            <span>💰</span>
            <span>סיכום כללי</span>
          </div>
          <Card className="glass-card" padding="md">
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))',
                gap: 'var(--space-lg)',
                textAlign: 'center',
              }}
            >
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>הוצאות שנקלטו</div>
                <AnimatedNumber
                  value={metrics.total_expenses}
                  formatter={formatCurrency}
                  style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--accent-danger, #ef4444)' }}
                />
              </div>
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>הכנסות שנקלטו</div>
                <AnimatedNumber
                  value={metrics.total_income}
                  formatter={formatCurrency}
                  style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--success)' }}
                />
              </div>
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>ממוצע לעסקה שנקלטה</div>
                <AnimatedNumber
                  value={metrics.average_transaction}
                  formatter={formatCurrency}
                  style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)' }}
                />
              </div>
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>סה"כ עסקאות</div>
                <span style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                  {metrics.total_transactions.toLocaleString('he-IL')}
                </span>
              </div>
            </div>
          </Card>
        </motion.div>
      )}

    </div>
  )
                      }
