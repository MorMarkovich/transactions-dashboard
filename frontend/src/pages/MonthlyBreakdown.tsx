import { MonthDifference } from '../components/common/MonthInsights'
import { useState, useEffect, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import {
  CalendarRange,
  CreditCard,
  Layers,
  PieChart,
  BarChart3,
} from 'lucide-react'
import PageHeader from '../components/common/PageHeader'
import OwnerSwitch from '../components/common/OwnerSwitch'
import EmptyState from '../components/common/EmptyState'
import Card from '../components/ui/Card'
import Skeleton from '../components/ui/Skeleton'
import { useCategoryColor } from '../hooks/useCategoryColor'
import DonutChart from '../components/charts/DonutChart'
import MultiSelect from '../components/ui/MultiSelect'
import Select from '../components/ui/Select'
import BarChart from '../components/charts/BarChart'
import IndustryMonthlyChart from '../components/charts/IndustryMonthlyChart'
import CategoryMonthlyComparison from '../components/charts/CategoryMonthlyComparison'
import { get_icon } from '../utils/constants'
import { currentMonthKey, formatCurrency, monthKeyNum } from '../utils/formatting'
import { isFutureMonth } from '../utils/monthComparison'
import { transactionsApi } from '../services/api'
import { useDashboardFilters } from '../context/FilterContext'
import type {
  IndustryMonthlyData,
  CategoryMonthlyComparisonData,
} from '../services/types'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Format MM/YYYY → Hebrew-friendly label, e.g. "01/2024" → "ינואר 2024" */
const HEBREW_MONTHS: Record<string, string> = {
  '01': 'ינואר', '02': 'פברואר', '03': 'מרץ', '04': 'אפריל',
  '05': 'מאי', '06': 'יוני', '07': 'יולי', '08': 'אוגוסט',
  '09': 'ספטמבר', '10': 'אוקטובר', '11': 'נובמבר', '12': 'דצמבר',
}
function formatMonthLabel(mmYYYY: string): string {
  const [mm, yyyy] = mmYYYY.split('/')
  return `${HEBREW_MONTHS[mm] ?? mm} ${yyyy}`
}

// Negative category balances cannot be slices. Keep their sum visible and
// calculate every percentage against exactly the slices in the chart.
function spendingPie(rows: {name: string; value: number}[], maxSlices = Infinity) {
  const sum = (items: typeof rows) => items.reduce((amount, row) => amount + Math.round(row.value * 100), 0) / 100
  const credits = -sum(rows.filter(row => row.value < 0))
  const positive = rows.filter(row => row.value > 0).sort((a,b) => b.value - a.value)
  const total = sum(positive)
  if (positive.length > maxSlices) {
    const rest = positive.splice(maxSlices - 1)
    positive.push({ name: 'יתר הקטגוריות', value: sum(rest) })
  }
  return {
    slices: positive.map(row => ({ ...row, pct: total ? row.value / total * 100 : 0 })),
    total, credits, net: sum(rows),
  }
}

function CreditNote({pie}: {pie: ReturnType<typeof spendingPie>}) {
  if (!pie.credits) return null
  return <p>האחוזים מחושבים מתוך הסכומים החיוביים בלבד. יתרות זכות מחוץ לתרשים · <bdi dir="ltr">{formatCurrency(pie.credits)}</bdi> · נטו לאחר זיכויים · <bdi dir="ltr">{formatCurrency(pie.net)}</bdi></p>
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
export default function MonthlyBreakdown() {
  const [searchParams] = useSearchParams()
  const categoryColor = useCategoryColor()
  const sessionId = searchParams.get('session_id')
  const { category, subcategories, setCategory, setSubcategories, clearFilters, owner: selectedOwner } = useDashboardFilters()

  // ── Data state ────────────────────────────────────────────────────
  const [comparison, setComparison] = useState<CategoryMonthlyComparisonData | null>(null)
  const [industryMonthly, setIndustryMonthly] = useState<IndustryMonthlyData | null>(null)
  const [subcategoryMonthly, setSubcategoryMonthly] = useState<IndustryMonthlyData | null>(null)
  const [hasBillingDate, setHasBillingDate] = useState(false)
  const [owners, setOwners] = useState<string[]>([])
  const [subcategoryMap, setSubcategoryMap] = useState<Record<string, string[]>>({})

  // ── UI state ──────────────────────────────────────────────────────
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dateType, setDateType] = useState<'transaction' | 'billing'>('billing')
  // Month subset for the stacked comparison chart
  const [selectedComparisonMonths, setSelectedComparisonMonths] = useState<Set<string>>(new Set())
  // Month whose category pie is shown
  const [pieMonth, setPieMonth] = useState<string | null>(null)
  // Category whose per-month bars are shown
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null)

  // ── Load the list of people (owners) for the per-person filter ──
  // Keep the selected month pill visible inside its horizontally scrollable strip.
  useEffect(() => {
    document.querySelectorAll<HTMLElement>('.month-strip').forEach((strip) => {
      const active = strip.querySelector<HTMLElement>('[aria-pressed="true"]')
      if (!active) return
      const s = strip.getBoundingClientRect()
      const a = active.getBoundingClientRect()
      if (a.left < s.left || a.right > s.right) {
        strip.scrollLeft += a.left - s.left - (s.width - a.width) / 2
      }
    })
  })

  useEffect(() => {
    if (!sessionId) { setOwners([]); return }
    const controller = new AbortController()
    transactionsApi.getOwners(sessionId, controller.signal)
      .then(setOwners)
      .catch(() => setOwners([]))
    return () => controller.abort()
  }, [sessionId])

  useEffect(() => {
    if (!sessionId) return
    const controller = new AbortController()
    transactionsApi.getCategoryCatalog(controller.signal, sessionId)
      .then((catalog) => setSubcategoryMap(Object.fromEntries(
        Object.entries(catalog.subcategories).map(([parent, values]) => [parent, values.map((item) => item.name)]),
      )))
      .catch(() => setSubcategoryMap({}))
    return () => controller.abort()
  }, [sessionId])

  // ── Fetch all data ─────────────────────────────────────────────────
  useEffect(() => {
    if (!sessionId) return
    const controller = new AbortController()
    const { signal } = controller

    const fetchData = async () => {
      setLoading(true)
      setError(null)
      try {
        const sid = await transactionsApi.scopeSession(sessionId, selectedOwner, signal, category, subcategories)
        const [metrics, comparisonData, industryData] = await Promise.all([
          transactionsApi.getMetrics(sid, signal),
          transactionsApi.getCategoryMonthlyComparison(sid, dateType, signal),
          transactionsApi.getIndustryMonthly(sid, dateType, signal).catch(() => null),
        ])
        if (signal.aborted) return
        setHasBillingDate(metrics.has_billing_date ?? false)
        setComparison(comparisonData)
        setIndustryMonthly(industryData)
      } catch (err: unknown) {
        if ((err instanceof DOMException && err.name === 'AbortError') || (err as { name?: string })?.name === 'CanceledError') return
        if (typeof err === 'object' && err !== null && 'name' in err && (err as { name: string }).name === 'CanceledError') return
        if (signal.aborted) return
        setError(err instanceof Error ? err.message : 'שגיאה בטעינת הנתונים')
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    }

    fetchData()
    return () => controller.abort()
  }, [sessionId, dateType, selectedOwner, category, subcategories])

  useEffect(() => {
    if (!sessionId || !selectedCategory) { setSubcategoryMonthly(null); return }
    setSubcategoryMonthly(null)
    const controller = new AbortController()
    // Scope by the per-person filter, same as the main comparison fetch above:
    // an owner-filtered view must show that owner's subcategory split, or the
    // subcategory pie contradicts the category row it drills into. The stale
    // flag covers responses that were already resolving when the selection
    // changed — an aborted request must never overwrite the newer one.
    let stale = false
    const fetchSubcategories = async () => {
      try {
        const sid = await transactionsApi.scopeSession(sessionId, selectedOwner, controller.signal, category, subcategories)
        const data = await transactionsApi.getSubcategoryMonthly(sid, selectedCategory, dateType, controller.signal)
        if (!stale) setSubcategoryMonthly(data)
      } catch {
        if (!stale) setSubcategoryMonthly(null)
      }
    }
    fetchSubcategories()
    return () => { stale = true; controller.abort() }
  }, [sessionId, selectedCategory, dateType, selectedOwner, category, subcategories])

  // Sync month/category defaults when comparison data (re)loads
  useEffect(() => {
    if (!comparison) return
    // Months entirely in the future (a billing cycle dated next month) are
    // not selectable on this page.
    const selectableMonths = comparison.months.filter((m) => !isFutureMonth(m))
    if (selectableMonths.length) {
      // Default to the latest month with real data, not a barely-started billing month
      const totals = selectableMonths.map((m) => comparison.month_totals[m] ?? 0)
      const maxTotal = Math.max(...totals, 0)
      let defaultIdx = selectableMonths.length - 1
      while (defaultIdx > 0 && totals[defaultIdx] < maxTotal * 0.2) defaultIdx--
      setPieMonth((prev) =>
        prev && selectableMonths.includes(prev)
          ? prev
          : selectableMonths[defaultIdx])
    }
    if (comparison.categories.length) {
      setSelectedCategory((prev) =>
        prev && comparison.categories.some((c) => c.name === prev)
          ? prev
          : (category && comparison.categories.some((c) => c.name === category) ? category : comparison.categories[0].name))
    }
  }, [comparison, category])

  // Sync stacked-chart month selection when industry data loads
  useEffect(() => {
    if (industryMonthly?.months.length) {
      setSelectedComparisonMonths(new Set(industryMonthly.months.filter((m) => !isFutureMonth(m))))
    }
  }, [industryMonthly])

  const filteredIndustryMonthly = useMemo<IndustryMonthlyData | null>(() => {
    if (!industryMonthly) return null
    // Future months are excluded even before a selection exists (the raw
    // passthrough used to leak a next-month billing cycle into the chart).
    const monthIndices = industryMonthly.months
      .map((m, i) => (!isFutureMonth(m)
        && (!selectedComparisonMonths.size || selectedComparisonMonths.has(m)) ? i : -1))
      .filter((i): i is number => i >= 0)
    if (monthIndices.length === industryMonthly.months.length) {
      return industryMonthly
    }
    return {
      months: monthIndices.map(i => industryMonthly.months[i]),
      series: industryMonthly.series.map(s => ({
        ...s,
        data: monthIndices.map(i => s.data[i]),
      })),
    }
  }, [industryMonthly, selectedComparisonMonths])

  // ── Pie: category breakdown of the selected month ──────────────────
  const pieData = useMemo(() => spendingPie(
    comparison && pieMonth ? comparison.categories.map(cat => ({name: cat.name, value: cat.months[pieMonth]?.amount ?? 0})) : [], 10,
  ), [comparison, pieMonth])

  // Subcategory series with future months removed (months and data stay
  // aligned), so neither the chart nor the pie can show a next-month cycle.
  const visibleSubcategoryMonthly = useMemo<IndustryMonthlyData | null>(() => {
    if (!subcategoryMonthly) return null
    const monthIndices = subcategoryMonthly.months
      .map((m, i) => (!isFutureMonth(m) ? i : -1))
      .filter((i): i is number => i >= 0)
    if (monthIndices.length === subcategoryMonthly.months.length) return subcategoryMonthly
    return {
      months: monthIndices.map(i => subcategoryMonthly.months[i]),
      series: subcategoryMonthly.series.map(s => ({
        ...s,
        data: monthIndices.map(i => s.data[i]),
      })),
    }
  }, [subcategoryMonthly])

  const subcategoryPieData = useMemo(() => {
    if (!visibleSubcategoryMonthly || !pieMonth) return spendingPie([])
    const index = visibleSubcategoryMonthly.months.indexOf(pieMonth)
    return spendingPie(index < 0 ? [] : visibleSubcategoryMonthly.series.map(series => ({
      name: series.name, value: series.data[index] ?? 0,
    })))
  }, [visibleSubcategoryMonthly, pieMonth])

  // ── Bars: the selected category's spend in every month ─────────────
  const categoryRow = useMemo(
    () => comparison?.categories.find((c) => c.name === selectedCategory) ?? null,
    [comparison, selectedCategory],
  )

  const categoryBars = useMemo(() => {
    if (!comparison || !categoryRow) return []
    return [...comparison.months]
      .filter((m) => !isFutureMonth(m))
      .sort((a, b) => (monthKeyNum(a) ?? 0) - (monthKeyNum(b) ?? 0))
      .map((m) => ({
        label: m,
        value: categoryRow.months[m]?.amount ?? 0,
      }))
  }, [comparison, categoryRow])

  const categoryStats = useMemo(() => {
    if (!categoryRow || !categoryBars.length) return null
    const activeMonths = categoryBars.filter((b) => b.value > 0)
    const peak = categoryBars.reduce((best, b) => (b.value > best.value ? b : best), categoryBars[0])
    return {
      total: categoryRow.total,
      monthlyAvg: activeMonths.length ? categoryRow.total / activeMonths.length : 0,
      peakMonth: peak.value > 0 ? peak : null,
      pctOfGrand: categoryRow.pct_of_grand,
    }
  }, [categoryRow, categoryBars])

  // ── No session ────────────────────────────────────────────────────
  if (!sessionId) {
    return (
      <EmptyState
        icon="📅"
        title="אין נתונים להצגה"
        text="חזרו לדשבורד וטענו את העסקאות — ואז הפילוח החודשי יופיע כאן."
      />
    )
  }

  // ── Loading ───────────────────────────────────────────────────────
  if (loading) {
    return (
      <div>
        <Skeleton variant="rectangular" height={60} />
        <div style={{ marginTop: 'var(--space-lg)' }}><Skeleton variant="rectangular" height={320} /></div>
        <div style={{ marginTop: 'var(--space-lg)' }}><Skeleton variant="rectangular" height={340} /></div>
      </div>
    )
  }

  const partialMonths = comparison?.partial_months ?? []
  const ownerSwitch = <OwnerSwitch owners={owners} />
  if (error || !comparison || (!partialMonths.length && (!comparison.months.length || !comparison.categories.length))) {
    return (
      <div className="monthly-report" dir="rtl">
        <PageHeader title="השוואת חודשים" icon={CalendarRange} actions={ownerSwitch} />
        {(category || subcategories.length > 0) &&
          <button type="button" className="filter-clear-button" onClick={clearFilters}>ניקוי סינון קטגוריות</button>}
        <EmptyState icon={error ? '⚠️' : '📅'} title={error ? 'שגיאה בטעינת הנתונים' : 'אין הוצאות לפילוח'}
          text={error || 'אין הוצאות בסינון הנוכחי. אפשר לבחור בעלים אחרים או לנקות את הסינון.'} />
      </div>
    )
  }

  const monthChip = (m: string, active: boolean, onClick: () => void) => (
    <button
      key={m}
      onClick={onClick}
      aria-pressed={active}
      style={{
        padding: '4px 10px',
        borderRadius: 'var(--radius-full)',
        border: '1px solid',
        borderColor: active ? 'var(--accent)' : 'var(--border)',
        background: active ? 'var(--accent-muted)' : 'transparent',
        color: active ? 'var(--accent)' : 'var(--text-muted)',
        fontSize: '0.75rem',
        fontWeight: active ? 600 : 400,
        cursor: 'pointer',
        fontFamily: 'var(--font-mono)',
        transition: 'all 0.15s',
      }}
    >
      {m}
    </button>
  )

  return (
    <div className="monthly-report" style={{ direction: 'rtl', position: 'relative' }}>
      <PageHeader
        title="השוואת חודשים"
        subtitle="השוואת הרכב ההוצאות בין חודשים שונים, לפי קטגוריה ותת-קטגוריה"
        icon={CalendarRange}
        actions={ownerSwitch}
      />
      {partialMonths.length > 0 && (
        <section className="finance-panel" role="status">
          <h2>{comparison.months.length ? 'חודשים עם פירוט חלקי נכללים בהשוואה' : 'השוואת ההוצאות אינה זמינה'}</h2>
          <p>סיכום ההוצאות חלקי בחודשים {partialMonths.join(', ')}. חיובי אשראי בבנק טרם הותאמו לפירוט; הסכומים מוצגים כפי שנקלטו ומסומנים †.</p>
        </section>
      )}

      <MonthDifference key={JSON.stringify([selectedOwner,category,subcategories,dateType])} data={comparison} basis={dateType}/>
      <section className="dashboard-filter-bar sector-filter-bar" aria-label="בחירת ענפים להשוואה">
        <div className="dashboard-filter-heading">
          <div>
            <strong>סינון ההשוואה</strong>
          </div>
          {(Boolean(category) || subcategories.length > 0) && <button type="button" className="filter-clear-button" onClick={clearFilters}>הצג הכל</button>}
        </div>
        <div className="dashboard-filter-fields">
          <label>
            <span>ענף</span>
            <Select ariaLabel="ענף" options={[{ value: '', label: 'כל הענפים' }, ...comparison.categories.map((item) => ({ value: item.name, label: `${get_icon(item.name)} ${item.name}` }))]} value={category} onChange={setCategory} />
          </label>
          <label>
            <span>תת-ענף</span>
            <MultiSelect
              options={subcategoryMap[category] ?? []}
              value={subcategories}
              onChange={setSubcategories}
              placeholder="כל תתי-הענפים"
              ariaLabel="בחירת מספר תתי-ענפים"
              disabled={!category}
            />
          </label>
        </div>
        {(Boolean(category) || subcategories.length > 0) && <div className="active-filter-summary">משווה לאורך זמן: {[category, subcategories].filter(Boolean).join(' / ')}</div>}
      </section>

      {category && selectedCategory === category && visibleSubcategoryMonthly && visibleSubcategoryMonthly.series.length > 0 && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} style={{ marginBottom: 'var(--space-lg)' }}>
          <div className="section-header-v2">
            <Layers size={18} />
            <span>{category} - השוואת תתי-ענפים לאורך זמן</span>
          </div>
          <Card className="glass-card" padding="md">
            <IndustryMonthlyChart
              data={subcategories.length ? {
                months: visibleSubcategoryMonthly.months,
                series: visibleSubcategoryMonthly.series.filter((item) => subcategories.includes(item.name)),
              } : visibleSubcategoryMonthly}
              height={320}
            />
          </Card>
        </motion.div>
      )}

      {/* ── Date type toggle (billing / transaction) ───────────────── */}
      {hasBillingDate && (
        <div style={{ marginBottom: 'var(--space-md)', display: 'flex', alignItems: 'center', gap: 'var(--space-sm)' }}>
          <CreditCard size={15} style={{ color: 'var(--text-muted)' }} />
          <span style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', fontWeight: 500 }}>קיבוץ לפי:</span>
          <div style={{ display: 'flex', borderRadius: 'var(--radius-full)', border: '1px solid var(--border)', overflow: 'hidden' }}>
            {(['transaction', 'billing'] as const).map((type) => (
              <button
                key={type}
                onClick={() => setDateType(type)}
                style={{
                  padding: '5px 14px',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  fontFamily: 'var(--font-family)',
                  border: 'none',
                  cursor: 'pointer',
                  transition: 'all 0.15s',
                  background: dateType === type ? 'var(--accent)' : 'transparent',
                  color: dateType === type ? 'var(--on-accent, #fff)' : 'var(--text-secondary)',
                }}
              >
                {type === 'transaction' ? 'תאריך עסקה' : 'תאריך חיוב'}
              </button>
            ))}
          </div>
        </div>
      )}

      {comparison.months.length > 0 && <>
      {/* ── Pie: category breakdown for a chosen month ─────────────── */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
        style={{ marginTop: 'var(--space-lg)' }}
      >
        <div className="section-header-v2">
          <PieChart size={18} />
          <span>עוגת קטגוריות לפי חודש</span>
          {pieMonth && (
            <span style={{ fontSize: '0.7rem', padding: '2px 8px', borderRadius: 'var(--radius-full)', background: 'var(--accent-muted)', color: 'var(--accent)', fontWeight: 600 }}>
              {formatMonthLabel(pieMonth)}
            </span>
          )}
          {pieMonth && monthKeyNum(pieMonth) !== null && monthKeyNum(pieMonth)! > (monthKeyNum(currentMonthKey()) ?? 0) && (
            <span style={{ fontSize: '0.7rem', padding: '2px 8px', borderRadius: 'var(--radius-full)', background: 'var(--border)', color: 'var(--text-secondary)', fontWeight: 600 }}>
              חודש עתידי
            </span>
          )}
          {pieMonth === currentMonthKey() && (
            <span style={{ fontSize: '0.7rem', padding: '2px 8px', borderRadius: 'var(--radius-full)', background: 'var(--border)', color: 'var(--text-secondary)', fontWeight: 600 }}>
              חודש חלקי
            </span>
          )}
        </div>
        <div className="month-strip" dir="ltr" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: 'var(--space-sm)' }}>
          {[...comparison.months]
            .filter((m) => !isFutureMonth(m))
            .sort((a, b) => (monthKeyNum(a) ?? 0) - (monthKeyNum(b) ?? 0))
            .map((m) => monthChip(m, m === pieMonth, () => setPieMonth(m)))}
        </div>
        <Card className="glass-card" padding="md">
          <CreditNote pie={pieData}/>
          <div
            className="monthly-pie-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 1.2fr) minmax(0, 1fr)',
              gap: 'var(--space-lg)',
              alignItems: 'center',
            }}
          >
            {pieData.total > 0 ? <DonutChart data={pieData.slices} total={pieData.total} /> : <p>אין הוצאות חיוביות להצגה בחודש הזה.</p>}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {pieData.slices.map((slice) => (
                <button
                  key={slice.name}
                  type="button"
                  disabled={slice.name === 'יתר הקטגוריות'}
                  aria-pressed={selectedCategory === slice.name}
                  onClick={slice.name === 'יתר הקטגוריות' ? undefined : () => setSelectedCategory((current) => current === slice.name ? null : slice.name)}
                  title={slice.name === 'יתר הקטגוריות' ? undefined : 'הצגת הקטגוריה לאורך זמן'}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    cursor: slice.name === 'יתר הקטגוריות' ? 'default' : 'pointer',
                    padding: '4px 8px',
                    borderRadius: 'var(--radius-sm)',
                    border: 'none',
                    width: '100%',
                    textAlign: 'start',
                    font: 'inherit',
                    background: selectedCategory === slice.name ? 'var(--accent-muted)' : 'transparent',
                  }}
                >
                  <span className="category-dot" style={{ background: categoryColor(slice.name), flexShrink: 0 }} />
                  <span style={{ flex: 1, minWidth: 0, fontSize: '0.8125rem', color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {slice.name}
                  </span>
                  <span style={{ fontSize: '0.6875rem', color: 'var(--text-muted)', flexShrink: 0 }}>
                    {slice.pct.toFixed(1)}%
                  </span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8125rem', fontWeight: 600, color: 'var(--text-primary)', direction: 'ltr', flexShrink: 0 }}>
                    {formatCurrency(slice.value)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </Card>
      </motion.div>

      {selectedCategory && (subcategoryPieData.total > 0 || subcategoryPieData.credits > 0) && (
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} style={{ marginTop: 'var(--space-lg)' }}>
          <div className="section-header-v2">
            <PieChart size={18} />
            <span>פירוט {selectedCategory} לפי תתי-קטגוריות</span>
            <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>לחצו על קטגוריה ברשימה שליד העוגה למעלה כדי להיכנס אליה</span>
          </div>
          <Card className="glass-card" padding="md">
            <CreditNote pie={subcategoryPieData}/>
            <div className="monthly-pie-grid" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.2fr) minmax(0, 1fr)', gap: 'var(--space-lg)', alignItems: 'center' }}>
              {subcategoryPieData.total > 0 && <DonutChart data={subcategoryPieData.slices} total={subcategoryPieData.total} />}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {subcategoryPieData.slices.map((slice) => (
                  <div key={slice.name} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 8px' }}>
                    <span className="category-dot" style={{ background: categoryColor(slice.name) }} />
                    <span style={{ flex: 1 }}>{slice.name}</span>
                    <span style={{ color: 'var(--text-muted)', fontSize: '.75rem' }}>{slice.pct.toFixed(1)}%</span>
                    <strong style={{ fontFamily: 'var(--font-mono)', direction: 'ltr' }}>{formatCurrency(slice.value)}</strong>
                  </div>
                ))}
              </div>
            </div>
          </Card>
        </motion.div>
      )}

      {/* ── Selected category across months (bar chart) ────────────── */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.08, duration: 0.35 }}
        style={{ marginTop: 'var(--space-lg)' }}
      >
        <div className="section-header-v2">
          <BarChart3 size={18} />
          <span>קטגוריה לאורך זמן</span>
          <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 500 }}>
            בחרו קטגוריה כדי לראות את ההוצאות שלה בכל חודש; לחיצה נוספת תחזיר לתצוגה הכללית
          </span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px', marginBottom: 'var(--space-sm)' }}>
          {comparison.categories.map((cat) => {
            const active = cat.name === selectedCategory
            return (
              <button
                key={cat.name}
                onClick={() => setSelectedCategory((current) => current === cat.name ? null : cat.name)}
                style={{
                  padding: '3px 10px',
                  borderRadius: 'var(--radius-full)',
                  border: '1px solid',
                  borderColor: active ? 'var(--accent)' : 'var(--border)',
                  background: active ? 'var(--accent-muted)' : 'transparent',
                  color: active ? 'var(--accent)' : 'var(--text-muted)',
                  fontSize: '0.6875rem',
                  fontWeight: active ? 600 : 400,
                  cursor: 'pointer',
                  fontFamily: 'var(--font-family)',
                  transition: 'all 0.15s',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                <span style={{ fontSize: '0.8rem' }}>{get_icon(cat.name)}</span>
                {cat.name}
              </button>
            )
          })}
        </div>
        {categoryRow && (
          <Card className="glass-card" padding="md">
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-lg)', flexWrap: 'wrap', marginBottom: 'var(--space-sm)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '1.3rem' }}>{get_icon(categoryRow.name)}</span>
                <span style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)' }}>{categoryRow.name}</span>
              </div>
              {categoryStats && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-md)', flexWrap: 'wrap', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  <span>
                    סה״כ: <strong style={{ color: 'var(--text-primary)', fontFamily: 'var(--font-mono)', direction: 'ltr' }}>{formatCurrency(categoryStats.total)}</strong>
                    {' '}({categoryStats.pctOfGrand.toFixed(1)}% מכלל ההוצאות)
                  </span>
                  <span>
                    ממוצע חודשי: <strong style={{ color: 'var(--text-primary)', fontFamily: 'var(--font-mono)', direction: 'ltr' }}>{formatCurrency(categoryStats.monthlyAvg)}</strong>
                  </span>
                  {categoryStats.peakMonth && (
                    <span>
                      חודש שיא: <strong style={{ color: 'var(--text-primary)' }}>{categoryStats.peakMonth.label}</strong>
                      {' '}(<span style={{ fontFamily: 'var(--font-mono)', direction: 'ltr', display: 'inline-block' }}>{formatCurrency(categoryStats.peakMonth.value)}</span>)
                    </span>
                  )}
                </div>
              )}
            </div>
            <BarChart data={categoryBars} height={280} color={categoryColor(categoryRow.name)} />
          </Card>
        )}
      </motion.div>

      {/* ── Month-by-month comparison table ────────────────────────── */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.12, duration: 0.35 }}
        style={{ marginTop: 'var(--space-lg)' }}
      >
        <div className="section-header-v2">
          <CalendarRange size={18} />
          <span>השוואת חודשים לפי קטגוריה</span>
          <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 500 }}>
            ולכמה אחוז מההוצאות החודשיות
          </span>
        </div>
        <Card className="glass-card" padding="md">
          <CategoryMonthlyComparison
            data={comparison}
            dateType={dateType}
            hasBillingDate={hasBillingDate}
            onCategoryClick={setSelectedCategory}
          />
        </Card>
      </motion.div>

      {/* ── Stacked bars: all categories per month ─────────────────── */}
      {industryMonthly && industryMonthly.months.length >= 2 && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15, duration: 0.35 }}
          style={{ marginTop: 'var(--space-lg)' }}
        >
          <div className="section-header-v2">
            <Layers size={18} />
            <span>השוואת הוצאות לפי קטגוריה</span>
            {hasBillingDate && (
              <span style={{ fontSize: '0.7rem', padding: '2px 8px', borderRadius: 'var(--radius-full)', background: 'var(--accent-muted)', color: 'var(--accent)', fontWeight: 600 }}>
                {dateType === 'billing' ? 'תאריך חיוב' : 'תאריך עסקה'}
              </span>
            )}
          </div>
          {/* Month selector pills */}
          <div className="month-strip" dir="ltr" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: 'var(--space-sm)' }}>
            {[...industryMonthly.months]
              .filter((m) => !isFutureMonth(m))
              .sort((a, b) => (monthKeyNum(a) ?? 0) - (monthKeyNum(b) ?? 0))
              .map((m) =>
              monthChip(m, selectedComparisonMonths.has(m), () => setSelectedComparisonMonths(prev => {
                const next = new Set(prev)
                if (next.has(m)) {
                  if (next.size > 1) next.delete(m)
                } else {
                  next.add(m)
                }
                return next
              })))}
          </div>
          <Card className="glass-card" padding="md">
            <IndustryMonthlyChart data={filteredIndustryMonthly!} height={320} />
          </Card>
        </motion.div>
      )}
      </>}
    </div>
  )
                                  }
